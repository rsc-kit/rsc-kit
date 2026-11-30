import { expect, test } from '@playwright/test'
import { headingFor } from '../src/data'

// A boundary that was not ready when the shell left is swapped in by script.
// A browser that runs none follows the page's <noscript> refresh to the same
// url, marked, and is answered with the page whole - see whole.ts.
test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  test('content under Suspense arrives, in place, at the marked url', async ({ page }) => {
    await page.goto('/slow')

    await expect(page.locator('#late')).toBeVisible()
    await expect(page.locator('#late-loading')).toHaveCount(0)
    expect(new URL(page.url()).search).toBe('?_nojs=1')
    expect(await page.locator('main').innerHTML()).toMatch(/<h1>Slow<\/h1>(<!--.*?-->)*<p id="late">arrived<\/p>/)
  })

  test('a long boundary that was ready at once arrives too', async ({ page }) => {
    await page.goto('/long')

    await expect(page.locator('#long li')).toHaveCount(400)
    await expect(page.locator('#long-loading')).toHaveCount(0)
  })

  // One shell, stored for /c/[category]/[sub]/[product] at build and so for
  // no url, served at two: each must send the browser to its own page.
  test("a pattern's stored shell sends each url to its own whole page", async ({ page }) => {
    for (const path of ['/c/clay/travel/two', '/c/paper/basic/three']) {
      await page.goto(path)

      await expect(page.locator('#detail')).toHaveText(`Detail for ${path.split('/').pop()}`)
      await expect(page.locator('h1')).toHaveText(headingFor(path))
      await expect(page.locator('.loading')).toHaveCount(0)
      expect(new URL(page.url()).pathname).toBe(path)
      expect(new URL(page.url()).search).toBe('?_nojs=1')
    }
  })

  test('a page with nothing pending is loaded once', async ({ page }) => {
    await page.goto('/about')
    await page.waitForLoadState('load')
    await page.waitForTimeout(300)

    expect(new URL(page.url()).search).toBe('')
  })
})

test('the marked page is whole, carries no refresh, and is not one to index', async ({ request }) => {
  const streamed = await (await request.get('/slow')).text()

  expect(streamed).toContain(`<noscript><meta http-equiv="refresh" content="0;url='/slow?_nojs=1'"></noscript>`)

  const whole = await request.get('/slow?_nojs=1')
  const html = await whole.text()

  expect(html).not.toContain('http-equiv="refresh"')
  expect(html).not.toContain('<p id="late-loading"')
  expect(whole.headers()['x-robots-tag']).toBe('noindex')
})

test("a pattern's stored shell is served with the tag for the url it was served at", async ({ request }) => {
  for (const [path, marked] of [
    ['/c/clay/travel/two', '/c/clay/travel/two?_nojs=1'],
    ['/c/paper/basic/three?ref=a', '/c/paper/basic/three?ref=a&amp;_nojs=1'],
  ]) {
    const streamed = await (await request.get(path)).text()

    expect(streamed).toContain(`<noscript><meta http-equiv="refresh" content="0;url='${marked}'"></noscript>`)
  }
})

test('with JavaScript the tag is never followed, and the page hydrates without complaint', async ({ page }) => {
  const errors: string[] = []

  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(String(error)))

  await page.goto('/slow')
  await expect(page.locator('#late')).toBeVisible()

  expect(new URL(page.url()).search).toBe('')
  expect(errors).toEqual([])
})
