import { expect, test, type Page } from '@playwright/test'
import { hydrated } from './helpers'

// A page that sends someone out of the app: to another site outright, or to a
// url the backend owns (named in backendPaths) that bounces on to another site,
// as an OAuth start does. Decided before the page's boundary (a 3xx, or
// X-RSC-Redirect on a navigation) or inside it (an error digest, after the
// shell was shown and pushed).
//
// The router used to follow the backend's url by fetching it as a payload. The
// backend bounced that to the other site, the browser refused the hop - a fetch
// cannot follow a redirect to another origin with the header it added - and the
// tap did nothing: the old page stayed, the url did not move. And a link on a
// page whose own redirect named the backend's url had that url fetched on
// sight, as a prefetch, which started the flow in the background.
//
// The other site is tests/standin.ts. The backend is the same stand-in, which
// the app on 4602 forwards /gitlab/connect to (RSC_BACKEND).
const OTHER_SITE = 'http://127.0.0.1:4610/oauth/authorize?state=1'

/** Every request the page makes for the backend's url as a payload. */
function payloadRequests(page: Page): string[] {
  const asked: string[] = []

  page.on('request', (request) => {
    if (request.url().includes('/gitlab/connect') && request.headers()['x-rsc']) asked.push(request.url())
  })

  return asked
}

/** Tap through to the redirecting page, land on the other site, and come Back. */
async function leaveAndReturn(page: Page, href: string): Promise<void> {
  const asked = payloadRequests(page)

  await page.goto('/handoff')
  await hydrated(page)
  await page.locator(`a[href="${href}"]`).tap()

  await expect(page).toHaveURL(OTHER_SITE)
  await expect(page.locator('h1')).toHaveText('gitlab sign in')
  expect(asked).toEqual([])

  // The url that redirected is not in history: Back would land on a page that
  // sends the visitor straight out again.
  await page.goBack()
  await expect(page).toHaveURL(/\/handoff$/)
  await expect(page.locator('h1:visible')).toHaveText('Handoff')
}

// Nothing behind this server: it is the whole application, as a Node or Bun
// host is. A redirect to another site is the client's alone to perform.
test.describe('to another site, from a server with no backend', () => {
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

// The same build with a backend behind it, forwarding /gitlab to the stand-in.
test.describe("to the backend's url, which bounces to another site", () => {
  test.use({ baseURL: 'http://localhost:4602' })

  for (const when of ['early', 'late'] as const) {
    test(`a ${when} redirect leaves the app, and Back returns to the page it was tapped on`, async ({ page }) => {
      await leaveAndReturn(page, `/handoff/${when}/backend`)
    })

    test(`a ${when} redirect met on a first visit goes the same way`, async ({ page }) => {
      await page.goto(`/handoff/${when}/backend`)

      await expect(page).toHaveURL(OTHER_SITE)
      await expect(page.locator('h1')).toHaveText('gitlab sign in')
    })
  }
})

// The backend's host-call endpoint is the renderer's to call, straight to the
// backend. Asked for here by a browser, it was a url nothing owns and was
// handed on - the shared secret all that stood in front of it.
test('a browser asking the app for the host-call endpoint is not handed to the backend', async ({ request }) => {
  for (const path of ['/__rsc/host-call', '/__rsc/host-call/', '/__rsc/host-call/batch']) {
    const answer = await request.post(`http://127.0.0.1:4602${path}`, { data: { function: 'x' } })

    expect(answer.status(), path).toBe(404)
    expect(await answer.text(), path).not.toContain('reached the backend')
  }

  // A url the backend does own still reaches it.
  expect((await request.get('http://127.0.0.1:4602/gitlab/connect', { maxRedirects: 0 })).status()).toBe(302)
})

// A platform in front of the backend - a private preview's edge - lets the
// renderer through on a fixed header, RSC_BACKEND_HEADERS. It rides on every
// url handed to the backend, over whatever the browser sent by that name.
test("a url handed to the backend carries the deployment's fixed headers, not the visitor's", async ({ request }) => {
  const answer = await request.get('http://127.0.0.1:4602/preview-token', {
    headers: { 'x-preview-token': 'from-the-visitor' },
  })

  expect(await answer.text()).toBe('from-the-deployment')
})
