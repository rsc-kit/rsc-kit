import { expect, test, type Page } from '@playwright/test'
import { heading, hydrated, tapLink } from './helpers'

// A file that does not arrive, on a page that already did. The server's page
// is whole before any of its JavaScript is, so losing a component's file may
// cost the visitor that component's clicks - never the page they are reading.
// It did: the document was loaded again once, and when the file failed a
// second time React unmounted everything, leaving a phone on a bad connection
// with a blank screen.

/** Fail a component's file until told not to, and count the times it was asked for and the documents loaded. */
async function lose(page: Page, file: string) {
  const state = { failing: true, asked: 0, documents: 0 }

  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) state.documents++
  })
  await page.route(`**/assets/${file}-*.js`, async (route) => {
    state.asked++
    if (state.failing) await route.abort('connectionreset')
    else await route.continue()
  })

  return state
}

const keptError = (page: Page) => page.evaluate(() => localStorage.getItem('rsc-kit:error'))

test('a file that fails for good leaves the page readable, and says why after the tab is gone', async ({
  page,
  context,
}) => {
  const lost = await lose(page, 'Counter')

  await page.goto('/vitals')
  await expect.poll(() => keptError(page), { timeout: 15_000 }).toContain('Counter')
  await expect(heading(page)).toBeVisible()
  await expect(page.locator('#count')).toHaveText('Clicked 0')
  // Loaded again once, for a deploy that replaced the file - and not for ever.
  expect(lost.documents).toBe(2)

  const later = await context.newPage()

  await page.close()
  await later.goto('/about')
  expect(await keptError(later)).toContain('/vitals')
})

test('a file that arrives after a few failures is used, with no document load', async ({ page }) => {
  const lost = await lose(page, 'Counter')

  await page.goto('/vitals', { waitUntil: 'commit' })
  // Past the preload and the first import of it: what used to load the document.
  await expect.poll(() => lost.asked).toBeGreaterThanOrEqual(2)
  lost.failing = false

  await hydrated(page)
  await expect(async () => {
    await page.locator('#count').tap()
    await expect(page.locator('#count')).not.toHaveText('Clicked 0', { timeout: 500 })
  }).toPass({ timeout: 10_000 })
  expect(lost.documents).toBe(1)
})

test('a page left waiting for a file comes alive when the connection does', async ({ page }) => {
  const lost = await lose(page, 'Counter')

  await page.goto('/vitals')
  await expect.poll(() => keptError(page), { timeout: 15_000 }).toContain('Counter')
  lost.failing = false

  await expect(async () => {
    await page.locator('#count').tap()
    await expect(page.locator('#count')).not.toHaveText('Clicked 0', { timeout: 500 })
  }).toPass({ timeout: 20_000 })
  expect(lost.documents).toBe(2)
})

test("on a page left waiting, a link is the browser's, at once", async ({ page }) => {
  const lost = await lose(page, 'Counter')

  await page.goto('/vitals')
  await expect.poll(() => keptError(page), { timeout: 15_000 }).toContain('Counter')
  await tapLink(page, '/vitals/next')
  // Held for hydration, it waited fifteen seconds.
  await expect(page).toHaveURL(/\/vitals\/next$/, { timeout: 3000 })
  expect(lost.documents).toBe(3)
})

test('offline, the page is not loaded again: there is nothing to load it from', async ({ page, context }) => {
  const lost = await lose(page, 'Counter')

  await page.goto('/vitals', { waitUntil: 'commit' })
  await expect.poll(() => lost.asked).toBeGreaterThanOrEqual(1)
  await context.setOffline(true)
  await page.waitForTimeout(4000)
  await expect(heading(page)).toBeVisible()
  await context.setOffline(false)
  lost.failing = false
  await hydrated(page)
  expect(lost.documents).toBe(1)
})

test('a link to a page whose file is lost does not blank the one it left', async ({ page }) => {
  const lost = await lose(page, 'Mounts')

  await page.goto('/')
  await hydrated(page)
  await page.evaluate(() => (window as unknown as { __rsc_navigate: (url: string) => void }).__rsc_navigate('/strict'))
  await expect.poll(() => keptError(page), { timeout: 20_000 }).toContain('Mounts')
  await expect.poll(() => page.evaluate(() => document.body.innerText.trim().length)).toBeGreaterThan(0)

  lost.failing = false
  await expect(page.locator('#mounts')).toHaveText('first', { timeout: 20_000 })
})
