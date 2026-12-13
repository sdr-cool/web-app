// Ship a self-contained HTML alongside the smaller, code-split PWA.
// Vite library mode embeds worker assets (including the wasm) as data URLs.
import { build } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { readFileSync, writeFileSync } from 'node:fs'
const worker = (
  await build({
    configFile: false,
    build: { write: false, lib: { entry: 'src/dsp.worker.ts', formats: ['es'] } },
  })
)[0].output[0].code
if (!worker.includes('data:application/wasm;base64,')) throw Error('Worker is missing WASM')
const url = 'data:text/javascript;base64,' + Buffer.from(worker).toString('base64')
const output = (
  await build({
    configFile: false,
    plugins: [
      svelte(),
      {
        name: 'embed-worker',
        enforce: 'pre',
        transform(source, id) {
          if (!id.endsWith('/session.svelte.ts')) return
          const updated = source.replace(
            /new URL\(\s*['"]\.\/dsp\.worker\.ts['"],\s*import\.meta\.url,?\s*\)/,
            JSON.stringify(url),
          )
          if (updated === source) throw Error('Missing worker URL')
          return updated
        },
      },
    ],
    build: {
      write: false,
      assetsInlineLimit: 1e6,
      cssCodeSplit: false,
      rolldownOptions: { output: { codeSplitting: false } },
    },
  })
).output
const js = output.find((x) => x.type === 'chunk').code,
  css = output.find((x) => x.fileName.endsWith('.css')).source
const logo = 'data:image/svg+xml;base64,' + readFileSync('public/logo.svg').toString('base64')
const licenses = ['RTL', 'LUCIDE', 'LEAFLET']
  .map((key) => readFileSync('public/' + key + '-LICENSE.txt', 'utf8'))
  .join('\n')
const html = readFileSync('index.html', 'utf8')
  .replace(/<link rel="manifest".*?>/, '')
  .replace('</head>', () => '<style>' + css + '</style></head>')
  .replace(
    /<script.*?<\/script>/,
    () => '<script type="module">' + js.replaceAll('</script', '<\\/script') + '</script>',
  )
  .replaceAll('./logo.svg', logo)
writeFileSync('dist/Waveband.html', html + '\n<!--\n' + licenses + '\n-->')
