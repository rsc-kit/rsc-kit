import { expect, test, type Page } from '@playwright/test'
import { heading, hydrated, tapLink } from './helpers'

// What each engine does its own way: history, scroll, and a page come back to.

const errors = (page: Page): string[] => {
  const seen: string[] = []

  page.on('pageerror', (error) => seen.push(error.message))

  return seen
}

const scrollY = (page: Page) => page.evaluate(() => Math.round(window.scrollY))

/** Scrolled to row 60, and settled there. */
async function scrolled(page: Page): Promise<number> {
  await page.evaluate(() => document.getElementById('row-60')!.scrollIntoView({ block: 'center' }))
  await page.waitForTimeout(300)

  const at = await scrollY(page)

  expect(at).toBeGreaterThan(2000)

  return at
}

const PAGES = [
  '/',
  '/about',
  '/c/paper',
  '/c/inks/studio',
  '/c/inks/studio/one',
  '/projects/first',
  '/long',
  '/slow',
  '/feed',
  '/feed/3',
  '/filters?q=1',
  '/lookup?q=a',
  '/desk/7/inbox',
  '/watched/1',
  '/nonce/live',
  '/unsaved',
  '/vitals',
  '/refusal',
  '/no-such-page',
]

for (const path of PAGES) {
  test(`${path} opens, and opens again on reload, with something on screen and nothing thrown`, async ({ page }) => {
    const seen = errors(page)

    for (const open of [() => page.goto(path), () => page.reload()]) {
      await open()
      await expect.poll(() => page.locator('body').innerText()).toMatch(/\w/)
      await page.waitForTimeout(400)
      expect(await page.locator('body').innerText()).toMatch(/\w/)
    }

    expect(seen).toEqual([])
  })
}

test('Back returns to where the page was scrolled, and a new page starts at the top', async ({ page }) => {
  await page.goto('/feed')
  await hydrated(page)

  const at = await scrolled(page)

  await tapLink(page, '/feed/60')
  await expect(heading(page)).toHaveText('Row 60')
  await expect.poll(() => scrollY(page)).toBe(0)

  await page.goBack()
  await expect(heading(page)).toHaveText('Feed')
  await expect.poll(async () => Math.abs((await scrollY(page)) - at)).toBeLessThan(80)
})

test('Back after a reload returns to the page, and to where it was scrolled', async ({ page }) => {
  const seen = errors(page)

  await page.goto('/feed')
  await hydrated(page)

  const at = await scrolled(page)

  await tapLink(page, '/feed/60')
  await expect(heading(page)).toHaveText('Row 60')
  await page.reload()
  await hydrated(page)

  await page.goBack()
  await expect(heading(page)).toHaveText('Feed')
  await expect.poll(async () => Math.abs((await scrollY(page)) - at)).toBeLessThan(80)

  await page.goForward()
  await expect(heading(page)).toHaveText('Row 60')
  expect(seen).toEqual([])
})

for (const touched of [false, true]) {
  test(`a page still arriving ${touched ? 'is left to a visitor who scrolls it' : 'is waited for'}`, async ({
    page,
  }) => {
    await page.goto('/feed')
    await hydrated(page)
    const at = await scrolled(page)

    await tapLink(page, '/feed/60')
    await expect(heading(page)).toHaveText('Row 60')
    await page.reload()
    await hydrated(page)
    // The list is yet to come.
    await page.evaluate(() => {
      const sheet = new CSSStyleSheet()

      sheet.replaceSync('ul { display: none }')
      document.adoptedStyleSheets = [sheet]
    })

    await page.goBack()
    await expect(heading(page)).toHaveText('Feed')
    if (touched) await page.evaluate(() => window.dispatchEvent(new Event('touchstart')))
    await page.waitForTimeout(300)
    await page.evaluate(() => void (document.adoptedStyleSheets = []))
    await page.waitForTimeout(300)
    expect(Math.abs((await scrollY(page)) - (touched ? 0 : at))).toBeLessThan(80)
  })
}

test('two visits to one page are two places, and the last one it was left at wins', async ({ page }) => {
  await page.goto('/feed')
  await hydrated(page)
  await scrolled(page)
  await tapLink(page, '/feed/60')
  await expect(heading(page)).toHaveText('Row 60')

  // Come back to, moved, and left by Forward: that is its place now.
  await page.goBack()
  await expect(heading(page)).toHaveText('Feed')
  await page.waitForTimeout(300)
  await page.evaluate(() => window.scrollTo(0, 500))
  await page.waitForTimeout(300)
  await page.goForward()
  await expect(heading(page)).toHaveText('Row 60')
  await tapLink(page, '/feed')
  await expect(heading(page)).toHaveText('Feed')
  await expect.poll(() => scrollY(page)).toBe(0)

  // Both entries are /feed, so the url says nothing about having arrived.
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        addEventListener('popstate', resolve, { once: true })
        history.go(-2)
      }),
  )
  await expect.poll(async () => Math.abs((await scrollY(page)) - 500)).toBeLessThan(80)
})

test('Back pressed before a busy page gave a frame is where the reader was, and stays there', async ({ page }) => {
  await page.goto('/feed')
  await hydrated(page)
  await page.evaluate(() => window.scrollTo(0, 500))
  await page.waitForTimeout(300)
  await tapLink(page, '/feed/9')
  await expect(heading(page)).toHaveText('Row 9')

  // Every frame from here is late, as on a page busy with something else.
  await page.evaluate(() => {
    const frame = window.requestAnimationFrame.bind(window)

    window.requestAnimationFrame = (then) => window.setTimeout(() => frame(then), 400)
  })
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        addEventListener('rsc-navigate', () => setTimeout(() => history.go(-2), 50), { once: true })
        addEventListener('popstate', resolve, { once: true })
        ;[...document.querySelectorAll<HTMLElement>('a[href="/feed"]')].find((link) => link.offsetParent)!.click()
      }),
  )
  await expect.poll(async () => Math.abs((await scrollY(page)) - 500)).toBeLessThan(80)
  // Past the frame that was late.
  await page.waitForTimeout(800)
  expect(Math.abs((await scrollY(page)) - 500)).toBeLessThan(80)
})

test("a place on the page is the browser's: Back leaves it, and the page stays", async ({ page }) => {
  await page.goto('/feed')
  await hydrated(page)
  await page.locator('#count').tap()
  await page.locator('#to-90').tap()
  await expect(page).toHaveURL(/#row-90$/)
  await expect.poll(() => scrollY(page)).toBeGreaterThan(4000)

  await page.goBack()
  await expect(page).toHaveURL(/\/feed$/)
  await expect.poll(() => scrollY(page)).toBeLessThan(80)
  await expect(page.locator('#count')).toContainText('1')
})

test('Back from another site: the page is there, and answers a tap', async ({ page }) => {
  const seen = errors(page)

  await page.goto('/feed')
  await hydrated(page)
  await page.locator('#elsewhere').tap()
  await expect(page.locator('h1')).toHaveText('gitlab sign in')

  await page.goBack()
  await expect(heading(page)).toHaveText('Feed')
  await hydrated(page)
  await page.locator('#count').tap()
  await expect(page.locator('#count')).toContainText('1')
  await tapLink(page, '/feed/2')
  await expect(heading(page)).toHaveText('Row 2')
  expect(seen).toEqual([])
})

test('Back and Forward pressed faster than a page can answer end on the page the url names', async ({ page }) => {
  const seen = errors(page)

  await page.goto('/feed')
  await hydrated(page)
  for (const n of [1, 2, 3]) {
    await tapLink(page, `/feed/${n}`)
    await expect(heading(page)).toHaveText(`Row ${n}`)
    if (n < 3) {
      await tapLink(page, '/feed')
      await expect(heading(page)).toHaveText('Feed')
    }
  }

  for (const by of [-1, -1, -1, 1, 1, -1, 1, 1]) {
    await page.evaluate((n) => history.go(n), by)
    await page.waitForTimeout(40)
  }

  await expect(page).toHaveURL(/\/feed\/3$/)
  await expect(heading(page)).toHaveText('Row 3')
  await page.evaluate(() => history.go(-5))
  await expect(page).toHaveURL(/\/feed$/)
  await expect(heading(page)).toHaveText('Feed')
  expect(seen).toEqual([])
})

test('what changes under an open page arrives, and still does after coming back to it', async ({ page, request }) => {
  const move = async () => String((await (await request.post('/api/live')).json()).n)
  const shows = async (n: string) => {
    await expect(page.locator('#stream')).toHaveText(n)
    await expect(page.locator('#total')).toHaveText(n)
  }

  await page.goto('/live')
  await hydrated(page)
  await shows(await move())
  await shows(await move())

  await page.locator('#elsewhere').tap()
  await expect(page.locator('h1')).toHaveText('gitlab sign in')

  const missed = await move()

  await page.goBack()
  await hydrated(page)
  await shows(missed)
  await shows(await move())
})
