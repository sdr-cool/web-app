import { Hardware, usb, devices } from './usb'

export type Packet = {
  id: string
  kind: number
  channel?: string
  name?: string
  lat?: number
  lon?: number
  course?: number
  heading?: number
  speed?: number
  alt?: number
  raw?: string
}
export type Entry = Packet & { time: number; mode: number; freq: number; level?: number }
export type Station = { mode: number; freq: number; name: string; folder: string }
export type Config = {
  format: number
  mode: number
  volume: number
  sql: number
  nr: number
  voice: boolean
  scan: boolean
  center: number
  offsetHz: number
  wideAM: boolean
  rate: number
  epoch: number
  spacing: number
  radius: number
}
export const modes = ['FM', 'AM', 'AIS', 'ADS-B']
export const mhz = (f: number) => (f / 1000).toFixed(3)
export const clock = (t: number) => new Date(t).toTimeString().slice(0, 8)
export function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem('waveband.' + key) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}
export function store(key: string, value: unknown) {
  try {
    localStorage.setItem('waveband.' + key, JSON.stringify(value))
  } catch {
    session.notify('存储空间不足', 'Storage unavailable')
  }
}
const preset = [89900, 93400, 98100, 101700, 103700, 107700]
function useEnglish(locale: string): boolean {
  try {
    const { language, script, region } = new Intl.Locale(locale)
    if (language !== 'zh') return true
    if (script) return script !== 'Hans'
    return !region || !['CN', 'SG', 'MY'].includes(region)
  } catch {
    return true
  }
}
const defaults = () => ({
  volume: 65,
  squelch: [4, 10],
  noise: [30, 65],
  voice: [false, true],
  step: [100, 25],
  gain: -1,
  ppm: 0,
  radius: 500,
  spacing: 25000,
  wideAM: true,
})
export class Session {
  private english = $state(read('en', useEnglish(navigator.language)))
  get en() {
    return this.english
  }
  set en(value: boolean) {
    this.english = value
    store('en', value)
  }
  t = (zh: string, en: string) => (this.en ? en : zh)
  radioMode = read<number>('radioMode', 0) === 1 ? 1 : 0
  mode = $state(this.radioMode)
  frequencies = $state(read('frequencies', [98100, 121500, 162000, 1090000]))
  freq = $derived(this.frequencies[this.mode])
  settings = $state({ ...defaults(), ...read('settings', {}) })
  history = $state.raw<Entry[]>(read('history', []))
  demo = $state(true)
  busy = $state(false)
  playing = $state(false)
  device = $state('')
  rate = $state(2e6)
  level = $state(-42)
  snr = $state(32)
  scan = $state(false)
  hits = $state<{ freq: number; power: number; time: number }[]>([])
  center = $state(this.freq)
  // Frequencies in the UI are kHz. Compare integer Hz so the endpoints are inclusive.
  dial = $derived(this.scan && this.mode === 0 ? this.center : this.freq)
  offsetHz = $derived(Math.round((this.dial - this.center) * 1000))
  private get hardwareHz() {
    // Keep the AM DC avoidance offset fixed throughout each capture.
    return Math.round(this.center * 1000) + (this.mode === 1 ? 62500 : 0)
  }
  progress = $state(0)
  spectrum = $state.raw<{ bins: Float32Array; floor: number } | null>(null)
  toast = $state('')
  hardware?: Hardware
  private audio?: AudioContext
  private next = 0
  private worker?: Worker
  private epoch = 0
  private timer = 0
  private toastTimer = 0
  private saveTimer = 0
  private lastLogged = ''
  private lastTime = 0
  private switchId = 0
  private pending = 0
  private streamEnd = Promise.resolve()
  notify(zh: string, en: string) {
    this.toast = this.t(zh, en)
    clearTimeout(this.toastTimer)
    this.toastTimer = window.setTimeout(() => (this.toast = ''), 4200)
  }
  resetAudio() {
    const { volume, squelch, noise, voice, wideAM } = defaults()
    Object.assign(this.settings, { volume, squelch, noise, voice, wideAM })
  }
  private log(entry: Entry) {
    this.history = [entry, ...this.history.slice(0, 499)]
    if (!this.saveTimer)
      this.saveTimer = window.setTimeout(() => {
        this.saveTimer = 0
        store('history', this.history)
      }, 1500)
  }
  private addHit(freq: number, power: number) {
    if (this.mode === 0 && (freq < 87500 || freq > 108000)) return
    if (this.mode === 1 && Math.abs(freq - this.freq) > this.settings.radius + 0.001) return
    const time = Date.now()
    const old = this.hits.find((h) => h.freq === freq)
    if (old) {
      if (!this.demo && time - old.time > 2000)
        this.log({ id: mhz(freq), mode: this.mode, kind: 0, freq, level: power, time })
      old.time = time
      old.power = Math.max(old.power, power)
      return
    }
    this.hits = [...this.hits, { freq, power, time }].sort((a, b) => a.freq - b.freq)
    if (!this.demo) this.log({ id: mhz(freq), mode: this.mode, kind: 0, freq, level: power, time })
  }
  setMode(mode: number) {
    if (this.mode === mode) return
    this.stopScan()
    this.mode = mode
    if (mode < 2 && mode !== this.radioMode) {
      this.radioMode = mode
      store('radioMode', mode)
    }
    if (this.playing && mode < 2) this.sound()
    this.hits = []
    this.retune(true)
  }
  tune(freq: number) {
    if (!Number.isFinite(freq)) return
    this.scan = false
    const min = this.mode === 0 ? 87500 : this.device === 'HackRF One' ? 1000 : 24000
    const max = this.mode === 0 ? 108000 : 1700000
    this.frequencies[this.mode] = Math.round(Math.min(max, Math.max(min, freq)) * 1000) / 1000
    this.retune()
  }
  step(dir: number) {
    const step = this.settings.step[this.mode]
    const f =
      step === 8.333 ? ((Math.round((this.freq * 3) / 25) + dir) * 25) / 3 : this.freq + step * dir
    this.tune(this.mode === 0 && f > 108000 ? 87500 : this.mode === 0 && f < 87500 ? 108000 : f)
  }
  private retune(force = false) {
    if (force || this.mode > 1 || Math.abs(this.offsetHz) > 500000) {
      this.center = this.freq
      this.spectrum = null
    }
    // Discard stale worker replies even for a pure software tune.
    this.epoch++
    this.level = this.demo ? -42 : -120
    this.snr = this.demo ? 32 : 0
    this.lastLogged = ''
  }
  startScan() {
    this.hits = []
    this.scan = true
    this.progress = 0
    if (this.mode === 0) {
      this.center = 88200
      this.spectrum = null
    } else if (
      Math.max(Math.abs(this.offsetHz), Math.abs(this.offsetHz - 62500)) +
        this.settings.radius * 1000 +
        4000 >
      this.rate / 2
    ) {
      // An explicit AM sweep must fit both the RF passband and the shifted FFT.
      this.retune(true)
    }
    this.epoch++
    if (!this.playing) this.start()
  }
  stopScan() {
    if (this.scan) {
      this.scan = false
      this.retune()
    }
  }
  private advance() {
    this.progress = Math.min(100, Math.round((this.center + 700 - 87500) / 205))
    if (this.center >= 107300) {
      this.stopScan()
      this.notify(
        '搜索完成 · ' + this.hits.length + ' 个频道',
        'Scan complete · ' + this.hits.length + ' channels',
      )
    } else {
      this.center += 1500
      this.epoch++
    }
  }
  private config(): Config {
    const { volume, squelch, noise, voice, radius, spacing } = this.settings
    return {
      epoch: this.epoch,
      mode: this.mode,
      center: this.center,
      offsetHz: this.offsetHz,
      wideAM: this.mode === 1 && this.settings.wideAM,
      rate: this.rate,
      format: this.hardware?.format ?? 0,
      volume: volume / 100,
      sql: squelch[this.mode] || 0,
      nr: (noise[this.mode] || 0) / 100,
      voice: !!voice[this.mode],
      scan: this.scan,
      radius: radius * 1000,
      spacing,
    }
  }
  private sound() {
    this.audio ??= new AudioContext()
    this.audio.resume().catch(() => this.notify('请重新点击播放', 'Press play again'))
  }
  async connect() {
    if (this.busy) return
    if (!usb) {
      this.notify(
        '需要支持 WebUSB 的 Chrome 浏览器及 HTTPS 或 localhost',
        'Use WebUSB in Chrome over HTTPS or localhost',
      )
      return
    }
    this.pause()
    this.busy = true
    const hw = new Hardware()
    try {
      this.sound()
      await hw.open(this.settings.ppm, this.settings.gain)
      this.hardware = hw
      this.device = devices[hw.format]
      this.rate = hw.rate
      this.demo = false
      this.hits = []
      this.retune(true)
      this.start()
    } catch (e) {
      this.pause()
      await hw.close().catch(() => {})
      if ((e as Error).name !== 'NotFoundError')
        this.notify('连接失败 · ' + String(e), 'Connection failed · ' + String(e))
    } finally {
      this.busy = false
    }
  }
  async disconnect() {
    this.pause()
    const hw = this.hardware
    this.hardware = undefined
    this.device = ''
    this.demo = true
    this.rate = 2e6
    this.hits = []
    this.retune(true)
    try {
      await hw?.close()
    } catch {}
  }
  pause() {
    this.playing = false
    this.switchId++
    this.stopScan()
    this.epoch++
    clearInterval(this.timer)
    this.worker?.terminate()
    this.worker = undefined
    this.audio?.close().catch(() => {})
    this.audio = undefined
    this.next = 0
  }
  start() {
    if (this.playing || (this.demo && this.mode > 1)) return
    if (this.mode < 2) this.sound()
    this.playing = true
    const id = ++this.switchId
    const worker = (this.worker = new Worker(new URL('./dsp.worker.ts', import.meta.url), {
      type: 'module',
    }))
    this.pending = 0
    const failed = () => {
      this.pause()
      this.notify('WASM 加载失败，请刷新', 'WASM unavailable. Reload the page.')
    }
    worker.onerror = failed
    let blocks = 0
    worker.onmessage = ({ data: d }) => {
      if (d.error) {
        failed()
        return
      }
      this.pending--
      if (!this.playing || d.epoch !== this.epoch) return
      if (!this.demo) {
        this.level = d.level
        this.snr = d.snr
        if (d.spectrum) this.spectrum = d.spectrum
        const time = Date.now(),
          mode = this.mode,
          freq = this.freq
        for (const msg of d.packets) this.log({ ...msg, time, mode, freq })
        if (this.scan) {
          for (let j = 0; j < d.hits.length; j += 2)
            this.addHit(Math.round(this.dial * 1000 + d.hits[j]) / 1000, d.hits[j + 1])
          if (this.mode === 0 && ++blocks >= 5) {
            blocks = 0
            this.advance()
          }
        } else if (mode < 2 && d.snr > Math.max(8, this.settings.squelch[mode])) {
          const key = mode + ' ' + freq
          if (this.lastLogged !== key || time - this.lastTime > 2000)
            this.log({ id: mhz(freq), time, mode, freq, kind: 0, level: d.level })
          this.lastTime = time
          this.lastLogged = key
        }
      }
      const ctx = this.audio
      if (!ctx || !d.pcm.length || this.mode > 1 || (this.scan && this.mode === 0)) return
      if (this.next > ctx.currentTime + 0.35) return
      const buf = ctx.createBuffer(1, d.pcm.length, 50000)
      buf.copyToChannel(d.pcm, 0)
      const src = ctx.createBufferSource()
      src.buffer = buf
      src.connect(ctx.destination)
      if (this.next <= ctx.currentTime) this.next = ctx.currentTime + 0.075
      src.start(this.next)
      this.next += buf.duration
    }
    if (this.demo) {
      let n = 0
      this.timer = window.setInterval(() => {
        if (this.mode > 1) return
        if (this.scan && ++n % 7 === 0) {
          if (this.mode === 0) {
            for (const f of [...preset, 95000, 97200, 99000, 105700])
              if (Math.abs(this.center - f) <= 700) this.addHit(f, -38 - (f % 17))
            this.advance()
          } else if (n % 21 === 0) {
            this.addHit(
              this.freq + ([-2, 1, 0, 4, -5][(n / 21) % 5] * this.settings.spacing) / 1000,
              -35 - (n % 25),
            )
          }
        }
        if (this.pending < 3) {
          this.pending++
          worker.postMessage(this.config())
        }
      }, 50)
    } else {
      const hw = this.hardware!
      this.streamEnd = this.streamEnd
        .then(() => this.stream(hw, worker, id))
        .catch((e) => {
          if (this.switchId === id) {
            this.disconnect()
            this.notify('接收中断 · ' + String(e), 'RX stopped · ' + String(e))
          }
        })
    }
  }
  private async stream(hw: Hardware, worker: Worker, id: number) {
    while (id === this.switchId) {
      const hardwareHz = this.hardwareHz
      await hw.tune(hardwareHz)
      if (id !== this.switchId) break
      // Keep multiple transfers in flight. Discard settling buffers on retune.
      const read = () =>
        hw.read().then(
          (bytes) => ({ bytes }),
          (error) => ({ error }),
        )
      const queue = Array.from({ length: 3 }, read)
      let skip = 2
      try {
        while (id === this.switchId && hardwareHz === this.hardwareHz) {
          const result = await queue.shift()!
          if ('error' in result) throw result.error
          const { bytes } = result
          if (id !== this.switchId || hardwareHz !== this.hardwareHz) break
          queue.push(read())
          if (skip-- > 0 || this.pending >= 12) continue
          this.pending++
          worker.postMessage({ ...this.config(), bytes }, [bytes])
        }
      } finally {
        await Promise.allSettled(queue)
      }
    }
  }
}
export const session = new Session()
window.addEventListener('pagehide', () => {
  store('history', session.history)
  session.disconnect()
})
