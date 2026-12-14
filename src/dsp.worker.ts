import init, { Receiver } from '../pkg/receiver'
import type { Config } from './session.svelte'
const ready = init().catch((error) => {
  console.error(error)
  postMessage({ error: true })
  return null
})
let rx: Receiver,
  key = '',
  last = 0
onmessage = async ({ data }: { data: Config & { bytes?: ArrayBuffer } }) => {
  if (!(await ready)) return
  const { bytes, format, mode, volume, sql, nr, voice, scan, center, rate, epoch } = data
  const id = [mode, center, rate, format].join('/')
  if (id !== key) {
    rx?.free()
    rx = new Receiver(rate)
    if (mode === 1) rx.offset_tuning()
    key = id
    last = 0
  }
  if (!bytes) {
    postMessage({ epoch, pcm: rx.demo(165 + ((center + data.offsetHz / 1000) % 80), volume, true) })
    return
  }
  const now = Date.now()
  if (mode < 2) rx.tune(data.offsetHz, mode === 1 && data.wideAM)
  rx.process(new Uint8Array(bytes), format, mode, volume, sql, nr, voice, now)
  const spectrum =
    mode < 2 && now - last >= 50 ? { bins: rx.spectrum(), floor: rx.noise_floor() } : null
  if (spectrum) last = now
  const hits = scan
    ? rx.scan(mode === 1, mode === 1 ? data.spacing : 100000, mode === 1 ? data.radius : 700000)
    : null
  postMessage({
    epoch,
    level: rx.level(),
    snr: rx.snr(),
    spectrum,
    hits,
    pcm: rx.pcm(),
    packets: mode > 1 ? JSON.parse(rx.packets()) : [],
  })
}
