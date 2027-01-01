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

/** What the browser said of it: Safari's error does not name the file. */
const lostNamed = (file: string) => new RegExp(`${file}|Importing a module script failed`)

const keptError = (page: Page) => page.evaluate(() => localStorage.getItem('rsc-kit:error'))

test('a file that fails for good leaves the page readable, and says why after the tab is gone', async ({
  page,
  context,
}) => {
  const lost = await lose(page, 'Counter')

  await page.goto('/vitals')
  await expect.poll(() => keptError(page), { timeout: 15_000 }).toMatch(lostNamed('Counter'))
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
  await expect.poll(() => keptError(page), { timeout: 15_000 }).toMatch(lostNamed('Counter'))
  lost.failing = false

  await expect(async () => {
    await page.locator('#count').tap()
    await expect(page.locator('#count')).not.toHaveText('Clicked 0', { timeout: 500 })
  }).toPass({ timeout: 20_000 })
  expect(lost.documents).toBe(2)
})

/**
 * Safari's half, in Chromium: it never imports a module again that failed as a
 * preload, though the file is there to download. Scripts fail; fetch() does not.
 */
async function holdOn(page: Page) {
  const state = { back: false, documents: 0 }

  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) state.documents++
  })
  await page.route('**/assets/Counter-*.js', async (route) => {
    if (state.back && route.request().resourceType() === 'fetch') await route.continue()
    else await route.abort('connectionreset')
  })

  return state
}

test('a browser that holds on to the failure gets one more document, once the file is back', async ({ page }) => {
  const held = await holdOn(page)

  await page.goto('/vitals')
  await expect.poll(() => keptError(page), { timeout: 15_000 }).toMatch(lostNamed('Counter'))
  await page.waitForTimeout(6000)
  // The file is still gone: nothing to load the page for.
  expect(held.documents).toBe(2)

  held.back = true
  await expect.poll(() => held.documents, { timeout: 12_000 }).toBe(3)
  // And no more, though the import goes on failing.
  await page.waitForTimeout(9000)
  expect(held.documents).toBe(3)
  await expect(page.locator('#count')).toHaveText('Clicked 0')
})

test('a page with something typed in it is not loaded again under the visitor', async ({ page }) => {
  const held = await holdOn(page)

  await page.goto('/vitals')
  await expect.poll(() => keptError(page), { timeout: 15_000 }).toMatch(lostNamed('Counter'))
  await page.evaluate(() => {
    const field = document.createElement('input')

    document.body.append(field)
    field.value = 'half a message'
  })
  held.back = true
  await page.waitForTimeout(8000)
  expect(held.documents).toBe(2)
})

test('files that take long to fail do not load the page for ever', async ({ page }) => {
  let documents = 0

  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++
  })
  // Longer ago than the reload is remembered for, as it is by the time a slow
  // connection has failed three times.
  await page.addInitScript(() => {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith('rsc-kit:reloaded')) sessionStorage.setItem(key, '1')
    }
  })
  await page.route('**/assets/Counter-*.js', (route) => route.abort('connectionreset'))
  await page.goto('/vitals')
  await expect.poll(() => keptError(page), { timeout: 15_000 }).toMatch(lostNamed('Counter'))
  await page.waitForTimeout(3000)
  expect(documents).toBe(2)
})

test('several files lost at once are one failure, kept once', async ({ page }) => {
  const kept: string[] = []

  await page.exposeFunction('__kept', (value: string) => void kept.push(value))
  await page.addInitScript(() => {
    const set = Storage.prototype.setItem

    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === 'rsc-kit:error') void (window as unknown as { __kept: (v: string) => void }).__kept(value)
      set.call(this, key, value)
    }
  })
  await page.route(/\/assets\/(Counter|Link|PageTransition|DocumentTitle)-[^/]*\.js/, (route) => route.abort())
  await page.goto('/vitals')
  const marked = () => kept.map((error) => (JSON.parse(error) as { recovered?: true }).recovered === true)

  // One that the page was loaded again for, and one that was no help.
  await expect.poll(() => kept.length, { timeout: 15_000 }).toBeGreaterThan(1)
  await page.waitForTimeout(1500)
  expect(marked()).toEqual([true, false])
})

test("on a page left waiting, a link is the browser's, at once", async ({ page }) => {
  const lost = await lose(page, 'Counter')

  await page.goto('/vitals')
  await expect.poll(() => keptError(page), { timeout: 15_000 }).toMatch(lostNamed('Counter'))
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
  await expect.poll(() => keptError(page), { timeout: 20_000 }).toMatch(lostNamed('Mounts'))
  await expect.poll(() => page.evaluate(() => document.body.innerText.trim().length)).toBeGreaterThan(0)

  lost.failing = false
  await expect(page.locator('#mounts')).toHaveText('first', { timeout: 20_000 })
})

test("the runtime's own file, lost to a connection that drops, is asked for again", async ({ page }) => {
  const lost = await lose(page, 'index')

  await page.goto('/vitals', { waitUntil: 'commit' })
  await expect.poll(() => lost.asked).toBeGreaterThanOrEqual(2)
  lost.failing = false

  await hydrated(page)
  await page.locator('#count').tap()
  await expect(page.locator('#count')).toHaveText('Clicked 1')
})

test("the runtime's own file, gone for a while, costs one document and no more", async ({ page }) => {
  const lost = await lose(page, 'index')

  await page.goto('/vitals', { waitUntil: 'commit' })
  await expect.poll(() => lost.documents, { timeout: 10_000 }).toBe(2)
  await page.waitForTimeout(3000)
  expect(lost.documents).toBe(2)
  await expect(heading(page)).toBeVisible()

  lost.failing = false
  await hydrated(page)
  expect(lost.documents).toBe(2)
})
