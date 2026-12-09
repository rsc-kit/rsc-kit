import { expect, test } from '@playwright/test'
import { hydrated } from './helpers'

// A stub the build generates for a backend action is a plain "use server"
// function, and when the backend refuses it the stub throws. Only a validation
// error thrown from one was turned into a result; a refusal reached the browser
// as React's opaque error, and the message the backend wrote for the person
// asking - "busy, try again in a minute" - never reached the form.
test('a refusal thrown from a plain action reaches the form as its message', async ({ page }) => {
  await page.goto('/refusal')
  await hydrated(page)

  await page.locator('#submit').click()

  await expect(page.locator('#form-error')).toHaveText('The queue is busy, try again in a minute')
  await expect(page.getByText('An error occurred')).toHaveCount(0)
})

// The same stub awaited directly. It resolves with the refusal as its result's
// serverError, as an action built on the client does - nothing thrown, and the
// success path does not run.
test('a refusal awaited directly resolves with its message, and the success path does not run', async ({ page }) => {
  await page.goto('/refusal')
  await hydrated(page)

  await page.locator('#direct').click()

  await expect(page.locator('#direct')).toHaveText('refused: The queue is busy, try again in a minute')
})

// An input the backend refused, from a stub: { validationErrors }, read the same
// way awaited directly, in a form and through useAction.
test('a stub whose input was refused resolves with its fields; the form and useAction show them', async ({ page }) => {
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

// A backend that cannot find the record - Go's Refuse(404), Laravel's abort(404)
// - is raised as notFound(), and a plain function's notFound() was rethrown: the
// action answered 500 and the form said "Something went wrong.". The backend's
// message reaches the form, and a direct await resolves with it.
test('a backend 404 behind a plain action reaches the form as its message, not a 500', async ({ page }) => {
  await page.goto('/refusal')
  await hydrated(page)

  const answered = page.waitForResponse((response) => response.request().method() === 'POST')
  await page.locator('#gone-submit').click()

  expect((await answered).status()).toBeLessThan(500)
  await expect(page.locator('#gone-error')).toHaveText('That cron job no longer exists')

  await page.locator('#gone-direct').click()
  await expect(page.locator('#gone-direct')).toHaveText('refused: That cron job no longer exists')
})

// Laravel's Rsc::refuse('Still in use', $data), Go's RefuseWith: the message
// is the form's error and the data its formRefusal, for the page to act on.
test("a backend's refusal with data reaches the form as formRefusal", async ({ page }) => {
  await page.goto('/refusal')
  await hydrated(page)

  await page.locator('#blocked-submit').click()

  await expect(page.locator('#blocked-error')).toHaveText('Still in use')
  await expect(page.locator('.blocker')).toHaveText(['Order 7'])
  await expect(page.locator('.blocker')).toHaveAttribute('href', '/orders/7')
})
