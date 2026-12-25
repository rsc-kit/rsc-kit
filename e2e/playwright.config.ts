import { defineConfig, devices } from '@playwright/test'

// The browser journeys. Each one is a bug that passed every unit test and was
// found by tapping through a real build on a phone - so these tap through a
// real build, as a phone, and assert what is ON SCREEN.
//
// Two servers from one build: the built server, and the same output compiled
// into a single binary - which merges module scopes, and once broke every
// resumed page. Build first: `bun run build`.
//
// In the three engines, a project each. WebKit is Safari's, and every browser's
// on an iPhone; Firefox has no phone emulation, so there it is the same size
// of window with touch.
const { isMobile: _, defaultBrowserType: __, ...phone } = devices['iPhone 13']

export default defineConfig({
  testDir: 'tests',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: 'http://localhost:4600',
    trace: 'retain-on-failure',
  },
  projects: [
    // The one with a phone's CPU: slowCpu() needs CDP.
    { name: 'chromium', use: { ...devices['iPhone 13'], browserName: 'chromium' } },
    { name: 'webkit', use: { ...devices['iPhone 13'], browserName: 'webkit' } },
    { name: 'firefox', use: { ...phone, browserName: 'firefox' } },
  ],
  webServer: [
    {
      command: 'bun .output/server/index.mjs',
      port: 4600,
      env: { PORT: '4600', RSC_SIGNING_SECRET: 'e2e-signing-secret' },
      reuseExistingServer: !process.env.CI,
    },
    // Another site, for the journeys that leave the app.
    {
      command: 'bun tests/standin.ts',
      port: 4610,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'bun build --compile .output/server/compile.mjs --outfile .e2e-binary && ./.e2e-binary',
      port: 4601,
      env: { PORT: '4601', RSC_SIGNING_SECRET: 'e2e-signing-secret' },
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    // The internationalisation guide's app: its root layout is
    // app/[locale]/layout.tsx, so it is built on its own (fixtures/i18n).
    {
      command: 'bun fixtures/i18n/.output/server/index.mjs',
      port: 4630,
      env: { PORT: '4630' },
      reuseExistingServer: !process.env.CI,
    },
    // The same app under `vite dev`, for the policy in development.
    {
      command: 'bunx vite --port 4620 --strictPort',
      port: 4620,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
})
