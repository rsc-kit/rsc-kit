import { expect, test } from '@playwright/test'

// Bun.serve() closes a connection that has written nothing for its
// idleTimeout - 10 s unless set, and Nitro's bun preset does not set it -
// mid-response included. A Suspense boundary waiting on a slow call lost the
// whole page to the route's error boundary; on Node the page finished late.
test('a page that writes nothing for longer than ten seconds still finishes', async ({ request }) => {
  test.setTimeout(40_000)

  const started = Date.now()
  const response = await request.get('/quiet', { timeout: 30_000 })
  const body = await response.text()

  expect(Date.now() - started).toBeGreaterThan(12_000)
  expect(body).toContain('arrived')
  // What tells the browser that this is a slow page, not a broken connection.
  expect(body.split('data-rsc>""</script>').length).toBeGreaterThan(2)
})
