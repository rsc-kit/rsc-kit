import { expect, test } from '@playwright/test'
import { hydrated } from './helpers'

// Draft mode: an editor sees the page rendered now, everyone else the copy
// the build stored. /draft is stored at build, where draft mode is off, so
// the stored copy says "published" and only a fresh render can say "draft".

const mode = (page: import('@playwright/test').Page) => page.locator('#mode:visible')

test('a stored page is served from the build until draft mode is on, then rendered fresh and private', async ({
  page,
}) => {
  const stored = (await page.goto('/draft'))!

  expect(stored.headers()['x-rsc-kit']).toBe('stored')
  await expect(mode(page)).toHaveText('published')

  // The preview link a CMS sends the editor to.
  const fresh = (await page.goto('/api/draft'))!

  expect(new URL(page.url()).pathname).toBe('/draft')
  expect(fresh.headers()['x-rsc-kit']).toBe('rendered')
  expect(fresh.headers()['cache-control']).toBe('private, no-store')
  await expect(mode(page)).toHaveText('draft')

  // Every request, not just the first.
  const again = (await page.reload())!

  expect(again.headers()['x-rsc-kit']).toBe('rendered')
  await expect(mode(page)).toHaveText('draft')

  // Off again, from an action on the page: it comes back published in place.
  await hydrated(page)
  await page.click('#leave')
  await expect(mode(page)).toHaveText('published')

  const after = (await page.reload())!

  expect(after.headers()['x-rsc-kit']).toBe('stored')
  await expect(mode(page)).toHaveText('published')
})

test('a draft cookie the visitor made up is served the stored page', async ({ page, context, baseURL }) => {
  const expires = Math.floor(Date.now() / 1000) + 3600

  await context.addCookies([{ name: 'rsc-draft', value: `${expires}.AAAAAAAAAAAAAAAAAAAAAA`, url: baseURL! }])

  const response = (await page.goto('/draft'))!

  expect(response.headers()['x-rsc-kit']).toBe('stored')
  await expect(mode(page)).toHaveText('published')
})

test('another visitor is served the stored page while an editor is in draft mode', async ({ browser, page }) => {
  await page.goto('/api/draft')
  await expect(mode(page)).toHaveText('draft')

  const someoneElse = await browser.newContext()
  const theirs = await someoneElse.newPage()
  const response = (await theirs.goto('/draft'))!

  expect(response.headers()['x-rsc-kit']).toBe('stored')
  await expect(mode(theirs)).toHaveText('published')
  await someoneElse.close()
})
