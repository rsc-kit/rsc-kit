import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

// <WebVitals endpoint>: the real web-vitals, in Chromium, posting to a route.ts
// of the app's own - through the engine's cross-site rule for a POST and the
// enforced CSP this app runs under.
type Batch = {
  path: string
  navigations: number
  metrics: Array<{ name: string; value: number; rating: string; id: string }>
}

const received = async (request: APIRequestContext) => (await (await request.get('/api/vitals')).json()) as Batch[]
const names = (batches: Batch[]) => batches.flatMap((b) => b.metrics.map((m) => m.name)).sort()

/** Layout shifts are measured by Chromium alone: the other two have no CLS to report. */
const cls = (page: Page) => (page.context().browser()?.browserType().name() === 'chromium' ? ['CLS'] : [])

/**
 * web-vitals leaves TTFB out where the browser says the answer began at 0 - as
 * Firefox does, whose clock is coarse, for a server on the same machine that
 * answered within its first tick.
 */
const ttfb = (page: Page) =>
  page.evaluate(() =>
    (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).responseStart > 0 ? ['TTFB'] : [],
  )

/** web-vitals has loaded and reported the first paint: it is listening. */
async function measuring(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as { __vitalsHeard?: string[] }).__vitalsHeard?.includes('FCP'))
}

/**
 * A tab switched away from. A headless page is never hidden, so this is what
 * web-vitals' own tests do. The event is untrusted, which LCP will not
 * finalize on - the journeys that need LCP get it from a real unload or a tap.
 */
async function hide(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
  })
}

// One log on the server, cleared before each: two of these at once read each
// other's batches.
test.describe.configure({ mode: 'default' })

test.beforeEach(async ({ request }) => {
  await request.delete('/api/vitals')
})

test('leaving for another document sends LCP, CLS, FCP and TTFB in one batch, for the page loaded', async ({
  page,
  request,
}) => {
  await page.goto('/vitals')
  await measuring(page)
  const timed = await ttfb(page)
  // A real hidden: the browser unloads the document.
  await page.goto('/about')

  await expect.poll(async () => names(await received(request))).toEqual([...cls(page), 'FCP', 'LCP', ...timed])

  const batches = await received(request)
  expect(batches).toHaveLength(1)
  expect(batches[0]).toMatchObject({ path: '/vitals', navigations: 0 })
  for (const metric of batches[0]!.metrics) {
    expect(metric.value).toBeGreaterThanOrEqual(0)
    expect(['good', 'needs-improvement', 'poor']).toContain(metric.rating)
  }
})

test('an interaction is reported as INP when the tab is hidden', async ({ page, request }) => {
  await page.goto('/vitals')
  await measuring(page)
  // The browser times an interaction after the frame it caused: hide before
  // that and there is nothing to report yet.
  await page.evaluate(() => {
    new PerformanceObserver((list) => {
      if (list.getEntries().some((e) => (e as PerformanceEventTiming).interactionId))
        (window as { __timed?: boolean }).__timed = true
    }).observe({ type: 'event', durationThreshold: 40 } as PerformanceObserverInit)
  })
  await page.locator('#count').tap()
  await expect(page.locator('#count')).toHaveText('Clicked 1')
  await page.waitForFunction(() => (window as { __timed?: boolean }).__timed)
  // web-vitals reads the entry in an idle callback, queued before this one.
  await page.evaluate(() => new Promise((resolve) => requestIdleCallback(resolve, { timeout: 2000 })))
  const timed = await ttfb(page)
  await hide(page)

  await expect.poll(async () => names(await received(request))).toEqual([...cls(page), 'FCP', 'INP', 'LCP', ...timed])

  const inp = (await received(request)).flatMap((b) => b.metrics).find((m) => m.name === 'INP')!
  expect(inp.value).toBeGreaterThanOrEqual(80)
})

test('a client navigation is the same document: the batch names the page loaded and counts the move', async ({
  page,
  request,
}) => {
  await page.goto('/vitals')
  await measuring(page)
  await page.locator('a[href="/vitals/next"]').tap()
  await expect(page.locator('h1:visible')).toHaveText('Vitals, next')
  await hide(page)

  await expect.poll(async () => names(await received(request))).toEqual(expect.arrayContaining([...cls(page), 'FCP']))

  const batches = await received(request)
  expect(batches).toHaveLength(1)
  expect(batches[0]).toMatchObject({ path: '/vitals', navigations: 1 })
})
