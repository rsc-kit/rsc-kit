import { expect, test, type Page } from '@playwright/test'
import { hydrated } from './helpers'

// `vite dev` runs the app in React's StrictMode, which runs each effect, its
// cleanup and the effect again as a component mounts. A build does not.
const mounts = (page: Page, name: string) =>
  page.evaluate(
    (of) => ((window as { __mounts?: string[] }).__mounts ?? []).filter((said) => said.startsWith(of)),
    name,
  )

for (const [where, origin, expected] of [
  ['development', 'http://localhost:4620', ['on', 'off', 'on']],
  ['production', '', ['on']],
] as const) {
  test(`in ${where}, an effect runs ${expected.length === 1 ? 'once' : 'twice'} as its page mounts, loaded or navigated to`, async ({
    page,
  }) => {
    const errors: string[] = []

    // The app has no favicon, and the browser says so.
    page.on('console', (said) => {
      if (said.type() === 'error' && !said.text().startsWith('Failed to load resource')) errors.push(said.text())
    })
    page.on('pageerror', (error) => errors.push(String(error)))

    await page.goto(`${origin}/strict`)
    await hydrated(page)
    await expect.poll(() => mounts(page, 'first')).toEqual(expected.map((said) => `first ${said}`))

    await page.locator('a[href="/strict/next"]').click()
    await expect(page.locator('#mounts', { hasText: 'second' })).toBeVisible()
    await expect.poll(() => mounts(page, 'second')).toEqual(expected.map((said) => `second ${said}`))

    expect(errors).toEqual([])
  })
}
