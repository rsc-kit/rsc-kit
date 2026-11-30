import { expect, test } from '@playwright/test'
import { hydrated } from './helpers'

// A page rendered per request has the visitor's query on the server, so a
// client component reading useSearchParams() is in the server's HTML. It
// used to be refused there on every request and rendered in the browser
// after a flash - a settings form reading ?root= lost its server render.
test('a per-request page renders the query on the server', async ({ request }) => {
  // The document as it is streamed, read as text: a browser with JavaScript
  // off is sent on to the page rendered whole - see nojs.spec.ts.
  const html = await (await request.get('/filters?root=%2Fapps%2Fweb')).text()

  expect(html).toMatch(/<[^>]*id="root-picker"[^>]*>root: (<!-- -->)?\/apps\/web</)

  // The same component in the stored part of the page: the server has no
  // query for it, and the fallback is what it sends.
  expect(html).toMatch(/<p id="shell-loading">reading…<\/p>/)
  expect(html).not.toContain('id="shell-picker"')
})

// Asked for whole, the page is rendered for this request from top to bottom,
// so the part a shell stores for everyone has the query too.
test('without JavaScript both pickers are in the page, each with the query', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()

  await page.goto('/filters?root=%2Fapps%2Fweb')
  await expect(page.locator('#shell-picker')).toHaveText('root: /apps/web')
  await expect(page.locator('#root-picker')).toBeVisible()
  await expect(page.locator('#root-picker')).toHaveText('root: /apps/web')
  expect(new URL(page.url()).searchParams.get('root')).toBe('/apps/web')
  await context.close()
})

test('and hydrates on it without a mismatch', async ({ page }) => {
  const errors: string[] = []

  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(e.message))

  await page.goto('/filters?root=%2Fapps%2Fweb')
  await hydrated(page)
  await expect(page.locator('#root-picker')).toHaveText('root: /apps/web')
  await expect(page.locator('#shell-picker')).toHaveText('root: /apps/web')
  expect(errors).toEqual([])
})
