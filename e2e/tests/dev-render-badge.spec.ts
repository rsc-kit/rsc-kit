import { expect, test, type Page } from '@playwright/test'
import { hydrated } from './helpers'

// `vite dev`'s render badge (devRenderOverlay.ts): how production will answer
// the page on screen, and what this render read that decides it. Against the
// app under vite dev (port 4620), with the default policy enforced - the
// badge's styles are a constructed sheet, which the policy does not judge.
const dev = 'http://localhost:4620'

const badge = (page: Page) => page.locator('rsc-kit-dev-render')

async function open(page: Page): Promise<void> {
  if ((await badge(page).locator('button').getAttribute('aria-expanded')) !== 'true')
    await badge(page).locator('button').click()
}

test('the badge says a page that reads nothing is stored whole, and names the cookie a page reads - after a client navigation too', async ({
  page,
}) => {
  const violations: string[] = []

  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      ;((window as { __v?: string[] }).__v ??= []).push(`${e.violatedDirective}: ${e.sample || e.blockedURI}`)
    })
  })

  await page.goto(`${dev}/badge`)
  await hydrated(page)

  await expect(badge(page).locator('button')).toHaveText(/Stored whole/)
  await open(page)
  await expect(badge(page).locator('.reasons')).toHaveText(/reads nothing a build cannot answer/)
  await expect(badge(page).locator('.file')).toHaveText('/badge → app/badge/page')

  // Fixed to the corner, out of the page's flow.
  expect(await badge(page).evaluate((el) => getComputedStyle(el).position)).toBe('fixed')

  await page.locator('a[href="/badge/visitor"]').click()
  await expect(page.locator('#greeting')).toHaveText('Hello, stranger')

  await expect(badge(page).locator('button')).toHaveText(/Not stored whole/)
  await expect(badge(page).locator('.reasons')).toHaveText(/reads cookies\(\) in Greeting/)
  await expect(badge(page).locator('.basis')).toHaveText(/Seen in this dev render/)

  // Collapsed, and remembered across a load.
  await badge(page).locator('button').click()
  await expect(badge(page).locator('.panel')).toHaveCount(0)
  await page.reload()
  await hydrated(page)
  await expect(badge(page).locator('button')).toHaveText(/Not stored whole/)
  await expect(badge(page).locator('button')).toHaveAttribute('aria-expanded', 'false')

  // And back to the stored page: the badge follows.
  await page.locator('a[href="/badge"]').click()
  await expect(badge(page).locator('button')).toHaveText(/Stored whole/)

  violations.push(...((await page.evaluate(() => (window as { __v?: string[] }).__v)) ?? []))
  expect(violations).toEqual([])
})
