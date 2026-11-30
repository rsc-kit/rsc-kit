import { defineConfig, devices } from '@playwright/test'

// The browser journeys. Each one is a bug that passed every unit test and was
// found by tapping through a real build on a phone - so these tap through a
// real build, as a phone, and assert what is ON SCREEN.
//
// Two servers from one build: the built server, and the same output compiled
// into a single binary - which merges module scopes, and once broke every
// resumed page. Build first: `bun run build`.
export default defineConfig({
  testDir: 'tests',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    ...devices['iPhone 13'],
    // Chromium, emulating the phone: the CPU throttle below needs CDP.
    browserName: 'chromium',
    baseURL: 'http://localhost:4600',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'bun .output/server/index.mjs',
      port: 4600,
      env: { PORT: '4600', RSC_SIGNING_SECRET: 'e2e-signing-secret' },
      reuseExistingServer: !process.env.CI,
    },
    // The same build with a backend behind it, for the journeys that leave the app.
    {
      command: 'bun tests/standin.ts',
      port: 4610,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'bun .output/server/index.mjs',
      port: 4602,
      env: {
        PORT: '4602',
        RSC_SIGNING_SECRET: 'e2e-signing-secret',
        RSC_BACKEND: 'http://127.0.0.1:4610',
        RSC_BACKEND_HEADERS: '{"X-Preview-Token":"from-the-deployment"}',
      },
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
