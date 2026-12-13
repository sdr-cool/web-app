import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

export default defineConfig({
  plugins: [
    svelte(),
    {
      name: 'radio-offline',
      generateBundle(_, bundle) {
        const files = Object.keys(bundle).filter((k) => !k.includes('Tracker-') && !k.endsWith('.png'))
        const hash = createHash('sha256')
          .update(JSON.stringify(Object.keys(bundle)))
          .digest('hex')
          .slice(0, 12)
        const sw = readFileSync('sw.js', 'utf8')
          .replace('VERSION', hash)
          .replace('ASSETS', JSON.stringify(['./', 'logo.svg', 'manifest.webmanifest', ...files]))
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: sw })
      },
    },
  ],
  base: './',
  worker: { format: 'es' },
  build: { assetsInlineLimit: 0 },
})
