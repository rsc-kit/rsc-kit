import { expect, test, type Page } from '@playwright/test'
import { hydrated } from './helpers'

// `vite dev`'s render badge (devRenderOverlay.ts): how production will answer
// the page on screen, and what this render read that decides it. Against the
// app under vite dev (port 4620), with the default policy enforced - the
// badge's styles are a constructed sheet, which the policy does not judge.
const dev = 'http://localhost:4620'

const badge = (page: Page) => page.locator('rsc-kit-dev-render')
const toggle = (page: Page) => badge(page).locator('button.toggle')

async function open(page: Page): Promise<void> {
  if ((await toggle(page).getAttribute('aria-expanded')) !== 'true') await toggle(page).click()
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

  await expect(toggle(page)).toHaveText(/Stored whole/)
  await open(page)
  await expect(badge(page).locator('.reasons')).toHaveText(/reads nothing a build cannot answer/)
  await expect(badge(page).locator('.file')).toHaveText('/badge → app/badge/page')

  // Fixed to the bottom edge, out of the page's flow.
  expect(await badge(page).evaluate((el) => getComputedStyle(el).position)).toBe('fixed')

  await page.locator('a[href="/badge/visitor"]').click()
  await expect(page.locator('#greeting')).toHaveText('Hello, stranger')

  await expect(toggle(page)).toHaveText(/Not stored whole/)
  // The press on the link closed the panel.
  await open(page)
  await expect(badge(page).locator('.reasons')).toHaveText(/reads cookies\(\) in Greeting/)
  await expect(badge(page).locator('.basis')).toHaveText(/Seen in this dev render/)

  // Collapsed, and remembered across a load.
  await toggle(page).click()
  await expect(badge(page).locator('.panel')).toHaveCount(0)
  await page.reload()
  await hydrated(page)
  await expect(toggle(page)).toHaveText(/Not stored whole/)
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false')

  // And back to the stored page: the badge follows.
  await page.locator('a[href="/badge"]').click()
  await expect(toggle(page)).toHaveText(/Stored whole/)

  violations.push(...((await page.evaluate(() => (window as { __v?: string[] }).__v)) ?? []))
  expect(violations).toEqual([])
})

test('a page is stored whole when only its middleware reads the request, and the badge says the middleware still runs', async ({
  page,
}) => {
  await page.goto(`${dev}/badge/guarded`)
  await hydrated(page)

  await expect(toggle(page)).toHaveText(/Stored whole/)
  await open(page)
  await expect(badge(page).locator('.reasons')).toHaveText(/middleware\.ts still runs on every request/)
})

test('the panel closes with its button, with Escape and with a press outside it, and not with one inside', async ({
  page,
}) => {
  const panel = badge(page).locator('.panel')

  await page.goto(`${dev}/badge/guarded`)
  await hydrated(page)

  await open(page)
  await panel.click()
  await expect(panel).toBeVisible()

  await badge(page).getByRole('button', { name: 'Close' }).click()
  await expect(panel).toHaveCount(0)

  await open(page)
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)

  await open(page)
  await page.locator('#outside').click()
  await expect(panel).toHaveCount(0)
})
