import { expect, test, type Page } from '@playwright/test'
import { heading, hydrated } from './helpers'

const toggle = (page: Page, id = 'info-header') => page.locator(`#${id}:visible button`).first()
const go = (page: Page, href: string) => page.locator(`nav a[href="${href}"]:visible`).click()

/** Anything React says about a document that did not match, or a page that threw. */
function complaints(page: Page): string[] {
  const said: string[] = []

  page.on('console', (message) => {
    // A desktop browser asks for a favicon this app has none of.
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) said.push(message.text())
  })
  page.on('pageerror', (error) => said.push(String(error)))

  return said
}

test('the first HTML has the value, and hydration agrees with it', async ({ page, request }) => {
  for (const [path, label, section] of [
    ['/info/live', 'Live only', 'live'],
    ['/info', 'Live or test', 'none'],
    ['/info/slow', 'Live only', 'slow'],
    ['/info/hole', 'Live or test', 'hole'],
    ['/info/team/one', 'Live only', 'one'],
    // One stored page for every id: no path to match on in the first HTML.
    ['/info/order/7', 'Live only', 'order'],
  ] as const) {
    const html = await (await request.get(path)).text()

    expect(html).toContain(`data-section="${section}"><button${label === 'Live only' ? ' disabled=""' : ''}>${label}<`)
    if (path === '/info/hole') expect(html).toContain('id="hole-header" data-section="hole"')

    const said = complaints(page)

    await page.goto(path)
    await hydrated(page)
    await expect(heading(page)).toHaveText(path)
    await expect(toggle(page)).toHaveText(label)
    expect(said).toEqual([])
  }
})

test('a navigation changes it in the frame the page changes, and the layout keeps its state', async ({ page }) => {
  await page.goto('/info')
  await hydrated(page)
  await page.locator('#info-header .count').click()

  // What each painted frame showed: the page and the header together, or a frame was wrong.
  await page.evaluate(() => {
    const frames = ((window as unknown as { frames_: string[] }).frames_ = [] as string[])
    const look = () => {
      const h1 = [...document.querySelectorAll('h1')].find((el) => el.checkVisibility())?.textContent
      const label = document.querySelector('#info-header button')?.textContent

      if (h1) frames.push(`${h1} ${label}`)
      requestAnimationFrame(look)
    }

    requestAnimationFrame(look)
  })

  await go(page, '/info/live')
  await expect(heading(page)).toHaveText('/info/live')
  await expect(toggle(page)).toHaveText('Live only')
  await go(page, '/info/team/two')
  await expect(heading(page)).toHaveText('/info/team/two')
  await expect(toggle(page)).toHaveText('Live or test')
  await go(page, '/info/team/one')
  await expect(heading(page)).toHaveText('/info/team/one')
  await expect(toggle(page)).toHaveText('Live only')
  await expect(toggle(page, 'team-header')).toHaveText('Live only')
  await go(page, '/info')
  await expect(heading(page)).toHaveText('/info')
  await expect(toggle(page)).toHaveText('Live or test')

  const frames = await page.evaluate(() => [...new Set((window as unknown as { frames_: string[] }).frames_)])

  expect(frames).toEqual([
    '/info Live or test',
    '/info/live Live only',
    '/info/team/two Live or test',
    '/info/team/one Live only',
  ])
  await expect(page.locator('#info-header .count')).toHaveText('1')
})

test('Back and Forward change it with the page', async ({ page }) => {
  await page.goto('/info/live')
  await hydrated(page)

  for (const path of ['/info/team/one', '/info/team/two', '/info']) {
    await go(page, path)
    await expect(heading(page)).toHaveText(path)
  }

  for (const [path, label] of [
    ['/info/team/two', 'Live or test'],
    ['/info/team/one', 'Live only'],
    ['/info/live', 'Live only'],
  ] as const) {
    await page.goBack()
    await expect(heading(page)).toHaveText(path)
    await expect(toggle(page)).toHaveText(label)
  }

  await page.goForward()
  await page.goForward()
  await expect(heading(page)).toHaveText('/info/team/two')
  await expect(toggle(page)).toHaveText('Live or test')
})

test('it does not wait for a slow page', async ({ page }) => {
  await page.goto('/info')
  await hydrated(page)
  await go(page, '/info/slow')
  await expect(page.locator('#info-loading:visible')).toBeVisible()
  await expect(toggle(page)).toHaveText('Live only')
  await expect(heading(page)).toHaveText('/info/slow')
})
