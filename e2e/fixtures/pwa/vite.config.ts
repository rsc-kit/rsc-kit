import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { nitro } from 'nitro/vite'
import { rscKit } from '@rsc-kit/core/vite'

// An app with a service worker, built on its own: with one, every other
// journey would be answered from its cache. Built twice, as `v1` and `v2`,
// so tests/pwa.spec.ts can deploy the second over the first. The test starts
// and stops the servers itself: a stopped one is offline in every engine.
const release = process.env.RELEASE ?? 'v1'

export default defineConfig({
  define: { __RELEASE__: JSON.stringify(release) },
  plugins: [
    nitro({ preset: 'bun', serveStatic: 'inline', output: { dir: `.output/${release}` } }),
    rscKit({ sourceDir: 'src', offline: true }),
    react(),
  ],
})
