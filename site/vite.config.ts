import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { rscKit } from '@rsc-kit/core/vite'
import { nitro } from 'nitro/vite'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// The version the page names is the one it was built with, read from the
// installed package: written by hand, it said 0.20 for thirty releases.
const { version } = JSON.parse(
  readFileSync(fileURLToPath(new URL('./node_modules/@rsc-kit/core/package.json', import.meta.url)), 'utf8'),
) as { version: string }

// An export: one stored page and its files in dist/, served by Cloudflare as
// they are (wrangler.jsonc), with no Worker code. The 301s from the old
// documentation urls and the security headers are Cloudflare's to send, from
// public/_redirects and public/_headers.
export default defineConfig(({ command }) => ({
  plugins: [
    // The dev server's alone: Nitro is what answers a page there, and a build
    // of files has no server for it to make.
    command === 'serve' && nitro({ preset: 'node' }),
    rscKit({ sourceDir: 'src', output: 'export' }),
    react(),
  ],
  define: {
    __RSC_KIT_VERSION__: JSON.stringify(version.split('.').slice(0, 2).join('.')),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
}))
