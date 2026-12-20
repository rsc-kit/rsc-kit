import { expect, test } from '@playwright/test'
import { hydrated } from './helpers'

// An action is a fetch from a page already on screen, and a failure left it as
// the server's generic 500: the page said nothing, and the error was in the
// terminal. In development it opens Vite's overlay with the error.
test('in development, an action that failed opens the overlay with its error', async ({ page }) => {
  await page.goto('http://localhost:4620/action-error')
  await hydrated(page)

  await page.locator('#notify').click()

  const overlay = page.locator('vite-error-overlay')

  await expect(overlay).toHaveCount(1)
  await expect(overlay.locator('.message-body')).toContainText('The notification request could not be saved')
  await expect(overlay.locator('.file')).toContainText('src/actions.ts')
  // The caller still sees it fail.
  await expect(page.locator('#notify')).toContainText('failed:')
})

test('in production, nothing about the failure reaches the page', async ({ page }) => {
  await page.goto('/action-error')
  await hydrated(page)

  const answer = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.request().headers()['x-rsc-action'] !== undefined,
  )

  await page.locator('#notify').click()

  const response = await answer

  expect(response.headers()['x-rsc-dev-error']).toBeUndefined()
  expect(await response.text()).not.toContain('could not be saved')
  await expect(page.locator('#notify')).toHaveText('failed: Server action failed with 500')
  await expect(page.locator('vite-error-overlay')).toHaveCount(0)
})
