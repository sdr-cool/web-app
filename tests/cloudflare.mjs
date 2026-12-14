// Validate the split website, independently of the embedded standalone worker.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { basename } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const files = readdirSync('dist/assets')
function asset(pattern) {
  const matches = files.filter((name) => pattern.test(name))
  assert.equal(matches.length, 1, 'Expected one asset matching ' + pattern)
  return 'assets/' + matches[0]
}

const wasm = asset(/^receiver_bg-.*\.wasm$/)
const worker = asset(/^dsp\.worker-.*\.js$/)
const binary = readFileSync('dist/' + wasm)
assert(WebAssembly.validate(binary), 'Invalid WASM binary')
assert(binary.equals(readFileSync('pkg/receiver_bg.wasm')), 'Vite emitted stale WASM')
assert(readFileSync('dist/' + worker, 'utf8').includes(basename(wasm)), 'Missing WASM reference in worker')
const sw = readFileSync('dist/sw.js', 'utf8')
assert(sw.includes(wasm) && sw.includes(worker), 'Missing offline DSP assets')
assert.match(readFileSync('dist/_headers', 'utf8'), /^\/assets\/\*\.wasm\s+Content-Type: application\/wasm$/m)
console.log('Checked', worker, wasm, binary.length, 'bytes')

// Allow a short interval for a newly deployed version to reach the edge.
if (process.argv.length > 2) {
  const url = new URL(process.argv[2])
  assert.equal(url.protocol, 'https:')
  async function get(path) {
    const res = await fetch(new URL('/' + path, url), { signal: AbortSignal.timeout(10000) })
    assert.equal(res.status, 200, path + ' returned HTTP ' + res.status)
    return res
  }
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await get(wasm)
      assert.equal(res.headers.get('content-type'), 'application/wasm')
      assert(binary.equals(Buffer.from(await res.arrayBuffer())), 'Published WASM differs from build')
      const workerSource = await (await get(worker)).text()
      const cacheSource = await (await get('sw.js')).text()
      assert(workerSource.includes(basename(wasm)), 'Published worker references stale WASM')
      assert(cacheSource.includes(wasm) && cacheSource.includes(worker), 'Published offline cache is stale')
      console.log('Verified', url.origin)
      break
    } catch (error) {
      if (attempt >= 6) throw error
      console.warn(error.message)
      await delay(5000)
    }
  }
}
