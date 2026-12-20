import { expect, test, type Page } from '@playwright/test'
import { hydrated } from './helpers'

// A page that sends someone out of the app, to another site. Decided before
// the page's boundary (a 3xx, or X-RSC-Redirect on a navigation) or inside it
// (an error digest, after the shell was shown and pushed). The other site is
// tests/standin.ts.
const OTHER_SITE = 'http://127.0.0.1:4610/oauth/authorize?state=1'

/** Tap through to the redirecting page, land on the other site, and come Back. */
async function leaveAndReturn(page: Page, href: string): Promise<void> {
  await page.goto('/handoff')
  await hydrated(page)
  await page.locator(`a[href="${href}"]`).tap()

  await expect(page).toHaveURL(OTHER_SITE)
  await expect(page.locator('h1')).toHaveText('gitlab sign in')

  // The url that redirected is not in history: Back would land on a page that
  // sends the visitor straight out again.
  await page.goBack()
  await expect(page).toHaveURL(/\/handoff$/)
  await expect(page.locator('h1:visible')).toHaveText('Handoff')
}

// A redirect to another site is the client's alone to perform.
test.describe('to another site', () => {
  for (const when of ['early', 'late'] as const) {
    test(`a ${when} redirect leaves the app, and Back returns to the page it was tapped on`, async ({ page }) => {
      await leaveAndReturn(page, `/handoff/${when}/external`)
    })

    test(`a ${when} redirect met on a first visit goes the same way`, async ({ page }) => {
      await page.goto(`/handoff/${when}/external`)

      await expect(page).toHaveURL(OTHER_SITE)
      await expect(page.locator('h1')).toHaveText('gitlab sign in')
    })
  }
})
