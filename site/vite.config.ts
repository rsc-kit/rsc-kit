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

// The documentation lived at rsc-kit.dev before it moved to docs.rsc-kit.dev,
// and every one of its urls is in someone's bookmarks, an AGENTS.md, a
// README on npm. They all answer with a 301 to the same path on the new host.
// Route rules run in the Worker before anything renders, so the redirect
// costs nothing here and the page itself stays the one route.
const DOCS = 'https://docs.rsc-kit.dev'
const MOVED = [
  'introduction',
  'quick-start',
  'installation',
  'getting-started',
  'coming-from-next',
  'guides',
  'hosts',
  'reference',
  'llms.txt',
  'llms-full.txt',
  'og',
]

export default defineConfig({
  plugins: [
    nitro({
      preset: 'cloudflare_module',
      serveStatic: 'inline',
      routeRules: Object.fromEntries(
        MOVED.flatMap((path) => [
          [`/${path}`, { redirect: { to: `${DOCS}/${path}`, status: 301 } }],
          [`/${path}/**`, { redirect: { to: `${DOCS}/${path}/**`, status: 301 } }],
        ]),
      ),
      cloudflare: {
        wrangler: {
          // Pinned. Left out, Nitro gives the Worker the day it was built as
          // its compatibility date, so every deploy moved the site onto
          // whatever the Workers runtime changed that day. Moved on purpose,
          // with a deploy that is checked, not by the calendar.
          //
          // Not the cause of the 2026-12-12 outage, though it was pinned
          // because of it: the same build renders on Cloudflare's runtime
          // under both 2026-12-11 and 2026-12-12 (wrangler dev --remote).
          //
          // Here rather than as Nitro's compatibilityDate, which it parses
          // into a Date and formats back in local time: west of UTC each round
          // trip loses a day, and a build there wrote 2026-12-05 for
          // 2026-12-11. This is copied to wrangler.json as written.
          compatibility_date: '2026-12-11',
          routes: [
            { pattern: 'rsc-kit.dev', custom_domain: true },
            { pattern: 'www.rsc-kit.dev', custom_domain: true },
          ],
        },
      },
    }),
    rscKit({
      sourceDir: 'src',
      // The same on every page, so the stored page keeps its place in a cache.
      headers: {
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'X-Frame-Options': 'DENY',
        'Strict-Transport-Security': 'max-age=63072000',
      },
    }),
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
})
