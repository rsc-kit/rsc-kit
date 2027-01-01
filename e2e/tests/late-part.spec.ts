import { expect, test, type Page } from '@playwright/test'
import { heading, hydrated } from './helpers'

// A part of the page an app loads itself - lazy(() => import('./Chat')) - after
// a deploy took its file away. The page is loaded again and has it, but the
// error screen was drawn while that load was on its way: a red "Something went
// wrong" for a moment, on a page that was about to be fine, and nothing kept to
// say why.

/** Says each time the error screen, or a page with no heading, is on screen - from before the page's own code runs. */
async function watch(page: Page): Promise<string[]> {
  const seen: string[] = []

  await page.exposeFunction('__seen', (what: string) => void seen.push(what))
  await page.addInitScript(() => {
    let had = false

    new MutationObserver(() => {
      const say = (window as unknown as { __seen: (what: string) => void }).__seen
      const heading = document.querySelector('h1') as HTMLElement | null

      if (document.querySelector('[data-rsc-kit-error]')) say('error')
      if (heading?.checkVisibility()) had = true
      else if (had) say('blank')
    }).observe(document, { childList: true, subtree: true, attributes: true })
  })

  return seen
}

const keptError = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('rsc-kit:error') ?? 'null') as Record<string, unknown> | null)

test('a late part whose file a deploy took away loads the page again, with no error on the way', async ({ page }) => {
  const seen = await watch(page)
  let documents = 0

  page.on('request', (request) => {
    if (request.isNavigationRequest()) documents++
  })
  // Gone for the page that is open, and there for the one that replaces it.
  await page.route('**/assets/LateNote-*.js', (route) =>
    documents < 2 ? route.fulfill({ status: 404, body: 'gone' }) : route.continue(),
  )
  await page.goto('/late')
  await hydrated(page)
  // A document slow enough to come that what is shown meanwhile is seen.
  await page.route('**/late', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500))
    await route.continue()
  })
  await page.locator('#want').tap()
  await expect.poll(() => documents).toBe(2)
  await page.waitForLoadState('load')
  await hydrated(page)
  await expect(heading(page)).toHaveText('Late')
  expect(seen).toEqual([])

  const kept = await keptError(page)

  expect(kept).toMatchObject({ recovered: true })
  expect(String(kept!.url)).toContain('/late')

  await page.locator('#want').tap()
  await expect(page.locator('#note')).toHaveText('The late part is here')
})

test('a late part whose file is gone for good shows the error, after one load', async ({ page }) => {
  let documents = 0

  page.on('request', (request) => {
    if (request.isNavigationRequest()) documents++
  })
  await page.route('**/assets/LateNote-*.js', (route) => route.fulfill({ status: 404, body: 'gone' }))
  await page.goto('/late')
  await hydrated(page)
  await page.locator('#want').tap()
  await expect.poll(() => documents).toBe(2)
  await page.waitForLoadState('load')
  await hydrated(page)
  await page.locator('#want').tap()
  await expect(page.locator('[data-rsc-kit-error]')).toBeVisible()
  expect(documents).toBe(2)
  expect(await keptError(page)).not.toHaveProperty('recovered')
})

// Where rsc-kit's own error boundary is not the one that catches it, React's
// handlers are what loads the page again.
for (const [where, button] of [
  ["inside the app's own error boundary", '#want-in-boundary'],
  ['in a layout, with no error boundary above it', '#want-in-layout'],
] as const) {
  test(`a late part ${where} loads the page again too, once`, async ({ page }) => {
    let documents = 0

    page.on('request', (request) => {
      if (request.isNavigationRequest()) documents++
    })
    await page.route('**/assets/LateNote-*.js', (route) =>
      documents < 2 ? route.fulfill({ status: 404, body: 'gone' }) : route.continue(),
    )
    await page.goto('/late')
    await hydrated(page)
    await page.locator(button).tap()
    await expect.poll(() => documents).toBe(2)
    await page.waitForLoadState('load')
    await hydrated(page)
    expect(await keptError(page)).toMatchObject({ recovered: true })
    await page.locator(button).tap()
    await expect(page.locator('#note')).toHaveText('The late part is here')
    expect(documents).toBe(2)
  })
}
