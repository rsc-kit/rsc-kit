import { expect, test } from '@playwright/test'
import { hydrated } from './helpers'

// A refusal reaches the form as the message written for the person asking -
// "busy, try again in a minute" - not as React's opaque error.
test('a refusal reaches the form as its message', async ({ page }) => {
  await page.goto('/refusal')
  await hydrated(page)

  await page.locator('#submit').click()

  await expect(page.locator('#form-error')).toHaveText('The queue is busy, try again in a minute')
  await expect(page.getByText('An error occurred')).toHaveCount(0)
})

// The same action awaited directly resolves with the refusal as its result's
// serverError - nothing thrown, and the success path does not run.
test('a refusal awaited directly resolves with its message, and the success path does not run', async ({ page }) => {
  await page.goto('/refusal')
  await hydrated(page)

  await page.locator('#direct').click()

  await expect(page.locator('#direct')).toHaveText('refused: The queue is busy, try again in a minute')
})

// An input refused: { validationErrors }, read the same way awaited directly,
// in a form and through useAction.
test('an action whose input was refused resolves with its fields; the form and useAction show them', async ({
  page,
}) => {
  await page.goto('/refusal')
  await hydrated(page)

  await page.locator('#invalid-direct').click()
  await expect(page.locator('#invalid-direct')).toHaveText('invalid: Name is required / Check the form')

  await page.locator('#invalid-submit').click()
  await expect(page.locator('#invalid-field')).toHaveText('Name is required')
  await expect(page.locator('#invalid-form')).toHaveText('Check the form')

  await page.locator('#invalid-action').click()
  await expect(page.locator('#invalid-action')).toHaveText('Name is required')
})

// A refusal with status 404 reaches the form as its message, not a 500, and a
// direct await resolves with it.
test('a 404 refusal reaches the form as its message, not a 500', async ({ page }) => {
  await page.goto('/refusal')
  await hydrated(page)

  const answered = page.waitForResponse((response) => response.request().method() === 'POST')
  await page.locator('#gone-submit').click()

  expect((await answered).status()).toBeLessThan(500)
  await expect(page.locator('#gone-error')).toHaveText('That cron job no longer exists')

  await page.locator('#gone-direct').click()
  await expect(page.locator('#gone-direct')).toHaveText('refused: That cron job no longer exists')
})

// refuse('Still in use', data): the message is the form's error and the data
// its formRefusal, for the page to act on.
test('a refusal with data reaches the form as formRefusal', async ({ page }) => {
  await page.goto('/refusal')
  await hydrated(page)

  await page.locator('#blocked-submit').click()

  await expect(page.locator('#blocked-error')).toHaveText('Still in use')
  await expect(page.locator('.blocker')).toHaveText(['Order 7'])
  await expect(page.locator('.blocker')).toHaveAttribute('href', '/orders/7')
})
