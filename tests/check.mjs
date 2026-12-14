import assert from 'node:assert/strict'
import fs from 'node:fs'
import { initSync, Receiver } from '../pkg/receiver.js'
initSync({ module: fs.readFileSync('pkg/receiver_bg.wasm') })
const rate = 2e6,
  tau = 2 * Math.PI,
  block = 32768
let seed = 1157
function noise() {
  seed = (1664525 * seed + 1013904223) >>> 0
  return seed / 4294967296 - 0.5
}
function signal(mode, offset = 0, strength = 64, n = block, start = 0) {
  const bytes = new Uint8Array(n * 2)
  for (let i = 0; i < n; i++) {
    const time = (i + start) / rate
    const tone = Math.sin(tau * 1000 * time)
    const a = strength * (mode === 1 ? 1 + 0.45 * tone : 1)
    const p = tau * offset * time + (mode === 0 ? 37 * tone : 0)
    bytes[i * 2] = Math.round(127.5 + a * Math.cos(p) + 6 * noise())
    bytes[i * 2 + 1] = Math.round(127.5 + a * Math.sin(p) + 6 * noise())
  }
  return bytes
}
function rms(samples) {
  return Math.sqrt(samples.reduce((a, b) => a + b * b, 0) / samples.length)
}
function tone(samples, frequency) {
  let a = 0,
    b = 0
  samples.forEach((v, i) => {
    a += v * Math.cos((tau * frequency * i) / 5e4)
    b += v * Math.sin((tau * frequency * i) / 5e4)
  })
  return (Math.hypot(a, b) * 2) / samples.length
}
for (const mode of [0, 1]) {
  const r = new Receiver(rate)
  let audio = []
  for (let i = 0; i < 35; i++) {
    r.process(
      signal(mode, mode ? 1200 : 0, 64, block, i * block),
      0,
      mode,
      0.8,
      mode ? 10 : 4,
      0.55,
      true,
      0,
    )
    audio.push(...r.pcm())
  }
  assert.equal(audio.length, Math.floor((35 * block) / 40))
  audio = audio.slice(-15000)
  console.log(mode ? 'AM' : 'FM', 'RMS', rms(audio), '1 kHz', tone(audio, 1000), 'SNR', r.snr())
  assert(tone(audio, 1000) > 0.045 && tone(audio, 1000) > tone(audio, 2000) * 5)
  for (let i = 0; i < 30; i++) r.process(signal(mode, 0, 0), 0, mode, 0.8, mode ? 10 : 4, 0.55, true, 0)
  console.log('no signal RMS', rms(r.pcm()))
  assert(rms(r.pcm()) < 1e-6)
  r.process(signal(mode, mode ? 125000 : 300000), 0, mode, 0.8, 10, 0.55, true, 0)
  const scan = r.scan(mode === 1, mode ? 25000 : 100000, 500000)
  console.log('scan', scan)
  assert(scan.includes(mode ? 125000 : 300000))
  r.free()
}
// Retuning the demodulator must leave the FFT and scan coordinates attached
// to the captured band, even at the inclusive tuning limits.
for (const mode of [0, 1]) {
  const rx = new Receiver(rate)
  if (mode === 1) rx.offset_tuning()
  for (const offset of [500000, -500000, 125000, 0]) {
    rx.tune(offset, mode === 1)
    const pcm = []
    for (let i = 0; i < 10; i++) {
      const carrier = offset - (mode === 1 ? 62500 : 0)
      rx.process(signal(mode, carrier, 54, block, i * block), 0, mode, 0.8, 10, 0.55, true, 0)
      pcm.push(...rx.pcm())
    }
    const power = rx.spectrum()
    const peak = power.indexOf(Math.max(...power))
    assert(Math.abs(((peak - 1024) * rate) / 2048 - offset) < (mode ? 1100 : 43000))
    assert(rx.scan(mode === 1, mode ? 25000 : 100000, 250000).includes(0))
    assert(tone(pcm.slice(-5000), 1000) > 0.04)
  }
  rx.free()
}

// A shared AM dial with adjacent, simultaneous and alternating speakers.
function conversation(channels, start, offset = 0) {
  const bytes = new Uint8Array(block * 2)
  for (let i = 0; i < block; i++) {
    const t = (tau * (i + start)) / rate
    let x = 127.5 + 5 * noise(),
      y = 127.5 + 5 * noise()
    for (const [hz, voice] of channels) {
      const phase = t * (offset - 62500 + hz)
      const amp = 23 * (1 + 0.45 * Math.sin(voice * t))
      x += amp * Math.cos(phase)
      y += amp * Math.sin(phase)
    }
    bytes[2 * i] = Math.round(x)
    bytes[2 * i + 1] = Math.round(y)
  }
  return bytes
}
{
  const rx = new Receiver(rate)
  rx.offset_tuning()
  let pos = 0
  const receive = (channels, n = 12, offset = 0, wide = true) => {
    rx.tune(offset, wide)
    const pcm = []
    for (let i = 0; i < n; i++) {
      rx.process(conversation(channels, pos, offset), 0, 1, 0.8, 10, 0.65, true, 0)
      pos += block
      pcm.push(...rx.pcm())
    }
    return pcm.slice(-5000)
  }
  for (const hz of [-5000, 0, 5000, -4333, 3325]) {
    const pcm = receive([[hz, 900]], 8)
    assert(tone(pcm, 900) > 0.05, 'Missing AM at ' + hz + ' Hz')
  }
  const both = receive(
    [
      [-5000, 700],
      [5000, 1500],
    ],
    14,
    -500000,
  )
  const three = receive(
    [
      [-5000, 600],
      [0, 1200],
      [5000, 1700],
    ],
    14,
    500000,
  )
  for (const [a, f] of [
    [both, 700],
    [both, 1500],
    [three, 600],
    [three, 1200],
    [three, 1700],
  ]) {
    assert(tone(a, f) > 0.05, 'Missing simultaneous voice ' + f)
  }
  assert(tone(both, 10000) < 0.003)
  assert(rms(receive([], 24, 500000)) < 0.0001)
  for (const hz of [-10000, -5100, 5100, 10000, 12500]) {
    assert(rms(receive([[hz, 900]])) < 0.0001, 'Out-of-band AM at ' + hz + ' Hz')
  }
  assert(rms(receive([[5000, 900]], 12, 0, false)) < 0.0001)
  assert(rms(receive([], 36)) < 0.0001)
  console.log('Digital tuning, wide AM and squelch passed')
  rx.free()
}

function pulses(hex) {
  const bits = [1, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0]
  for (const b of Buffer.from(hex, 'hex'))
    for (let i = 7; i >= 0; i--) bits.push((b >> i) & 1, 1 - ((b >> i) & 1))
  return Uint8Array.from(bits.flatMap((high) => [high ? 220 : 128, 128]))
}
const r = new Receiver(rate)
function decode(data, mode = 3) {
  r.process(data, 0, mode, 0, 0, 0, false, Date.now())
  return JSON.parse(r.packets())
}
const first = pulses('8D40621D58C386435CC412692AD6')
assert.deepEqual(decode(first.slice(0, 168)), [])
assert.equal(decode(first.slice(168))[0].id, '40621D')
const second = decode(pulses('8D40621D58C382D690C8AC2863A7'))[0]
console.log('CPR', second)
assert(Math.abs(second.lat - 52.2572) < 0.0001 && Math.abs(second.lon - 3.91937) < 0.0001)
assert.equal(second.alt, 38000)
assert.equal(decode(pulses('8D4840D6202CC371C32CE0576098'))[0].name, 'KLM1023')
assert.equal(Math.round(decode(pulses('8D485020994409940838175B284F'))[0].course), 183)
assert.deepEqual(decode(pulses('8D40621D58C382D690C8AC2863A6')), [])
// Construct a class A position, HDLC FCS and stuffed, NRZI coded burst.
function burst(channel, corrupt = false) {
  const bytes = new Uint8Array(21)
  function field(start, n, value) {
    for (let i = 0; i < n; i++)
      bytes[(i + start) >> 3] |= ((value >> (n - 1 - i)) & 1) << (7 - ((i + start) % 8))
  }
  field(0, 6, 1)
  field(8, 30, 123456789)
  field(50, 10, 125)
  field(61, 28, 121.5 * 600000)
  field(89, 27, 31.5 * 600000)
  field(116, 12, 1293)
  field(128, 9, 130)
  let fcs = 65535
  for (const b of bytes) {
    fcs ^= b
    for (let i = 0; i < 8; i++) fcs = (fcs >>> 1) ^ (fcs & 1 ? 0x8408 : 0)
  }
  fcs ^= 65535
  if (corrupt) bytes[5] ^= 1
  const flag = [0, 1, 1, 1, 1, 1, 1, 0]
  const bits = [...Array.from({ length: 24 }, (_, i) => i % 2), ...flag]
  let ones = 0
  for (const b of [...bytes, fcs & 255, fcs >> 8])
    for (let i = 0; i < 8; i++) {
      const bit = (b >> i) & 1
      bits.push(bit)
      ones = bit ? ones + 1 : 0
      if (ones === 5) {
        bits.push(0)
        ones = 0
      }
    }
  bits.push(...flag, ...flag)
  let state = 1,
    phi = 0,
    f = 0
  const symbols = bits.map((bit) => (state = bit ? state : -state))
  const iq = new Uint8Array(2 * Math.floor((symbols.length * rate) / 9600))
  for (let i = 0; i < iq.length / 2; i++) {
    f += 0.035 * (symbols[Math.floor((i * 9600) / rate)] - f)
    phi += (tau * (channel + 2400 * f)) / rate
    iq[2 * i] = Math.round(127.5 + 65 * Math.cos(phi) + 2 * noise())
    iq[2 * i + 1] = Math.round(127.5 + 65 * Math.sin(phi) + 2 * noise())
  }
  return iq
}
for (const offset of [-25000, 25000]) {
  const iq = burst(offset)
  const packets = [...decode(iq.slice(0, 65536), 2), ...decode(iq.slice(65536), 2)]
  console.log('AIS', packets)
  assert.equal(packets.length, 1)
  const [x] = packets
  assert.equal(x.id, '123456789')
  assert.equal(x.channel, offset > 0 ? 'B' : 'A')
  assert.equal(x.course, 129.3)
  assert.equal(x.lat, 31.5)
  assert.equal(x.lon, 121.5)
  assert.equal(x.heading, 130)
  assert.deepEqual(decode(burst(offset, true), 2), [])
}
console.log('WASM checks passed')
// Test the worker shipped inside the offline HTML, including its WASM loader.
const html = fs.readFileSync('dist/Waveband.html', 'utf8')
const worker = html.match(/data:text\/javascript;base64,[a-zA-Z0-9+/=]+/)[0]
globalThis.onmessage = null
let last
globalThis.postMessage = (data) => {
  last = data
}
await import(worker)
const config = {
  epoch: 1,
  mode: 1,
  format: 0,
  rate,
  volume: 0.5,
  sql: 10,
  nr: 0.6,
  voice: true,
  center: 121500,
  offsetHz: 0,
  wideAM: true,
  scan: true,
  spacing: 25000,
  radius: 500000,
}
for (let i = 0; i < 28; i++) {
  await onmessage({ data: { ...config, bytes: signal(1, -62500, 65, block, i * block).buffer } })
  if (i === 0) {
    const { bins, floor } = last.spectrum
    assert.equal(bins.length, 2048)
    assert.equal(floor, bins.slice().sort()[512])
    assert(bins.filter((db) => db <= floor + 5).length > bins.length * 0.95)
    assert(bins[1024] - floor > 40)
  }
}
assert(last.hits.includes(0))
assert(tone(last.pcm, 1000) > 0.04)
// The worker receives a new generation on a fine tune, while the USB centre
// is unchanged. Scan hits stay relative to the requested channel.
for (let i = 0; i < 12; i++) {
  await onmessage({
    data: {
      ...config,
      epoch: 2,
      offsetHz: 250000,
      bytes: conversation(
        [
          [5000, 900],
          [50000, 1300],
        ],
        i * block,
        250000,
      ).buffer,
    },
  })
}
assert(last.hits.includes(50000))
assert(tone(last.pcm, 900) > 0.04)
await onmessage({ data: { ...config, epoch: 2, mode: 0 } })
assert.equal(last.pcm.length, 2500)
console.log('Standalone worker passed')

// Exercise the generated service worker's installation and cache-first radio routing.
const listeners = {}
const saved = new Set()
const cache = {
  async addAll(paths) {
    for (const path of paths) {
      const file = path === './' ? 'index.html' : path
      assert(fs.existsSync('dist/' + file), 'Missing asset ' + file)
      saved.add(path)
    }
  },
  async match(request) {
    const path = typeof request === 'string' ? request : new URL(request.url).pathname.slice(1)
    if (saved.has(path)) return { path }
  },
}
globalThis.self = { addEventListener: (type, handler) => (listeners[type] = handler), skipWaiting() {} }
globalThis.caches = { open: async () => cache }
globalThis.location = new URL('https://localhost/')
await import('../dist/sw.js')
let pending
listeners.install({ waitUntil: (promise) => (pending = promise) })
await pending
assert([...saved].some((key) => key.endsWith('.wasm')))
assert([...saved].some((key) => key.includes('dsp.worker')))
assert(![...saved].some((key) => key.includes('Tracker')))
for (const path of saved) {
  const request = {
    url: new URL(path, location).href,
    method: 'GET',
    mode: path === './' ? 'navigate' : 'same-origin',
  }
  listeners.fetch({ request, respondWith: (promise) => (pending = promise) })
  assert.equal((await pending).path, path)
}
console.log('Offline cache routes passed')
