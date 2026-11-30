import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { nitro } from 'nitro/vite'
import { rscKit } from '@rsc-kit/core/vite'

// The internationalisation guide's app, built on its own because its root
// layout is app/[locale]/layout.tsx - the journey app's root writes one
// <html lang> for every page. Served on 4630; see playwright.config.ts.
export default defineConfig({
  plugins: [nitro({ preset: 'bun', serveStatic: 'inline' }), rscKit({ sourceDir: 'src' }), react()],
})
