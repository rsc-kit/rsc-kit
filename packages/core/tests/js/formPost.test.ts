// A form submitted before the page had a runtime.
//
// React writes the action's id into the form it emits for a server action
// and points the form at the page's own url, so a browser with no javascript
// yet - a slow connection, a stored page mid-hydration, a visitor with it
// off - posts there. Until this existed the host answered that post with
// "Not found", which the forms guide had promised would not happen.

import { beforeAll, describe, expect, test } from 'bun:test'
import { createRscHandler } from '../../src/host'
import { assertServerRuntime } from './serverRuntime'

assertServerRuntime('formPost.test.ts')

let engine: any
let handle: (request: Request) => Promise<Response | null>
let fields: Record<string, string>

beforeAll(async () => {
  const { buildFixtureOnce, bundlePath } = await import('./goHost')

  await buildFixtureOnce()
  engine = await import(bundlePath)
  handle = createRscHandler({ engine, manifest: engine.manifest() })

  // What the browser would post: every hidden field React put in the form.
  const html = await (await handle(new Request('https://app.test/subscribe')))!.text()

  fields = Object.fromEntries(
    [...html.matchAll(/<input type="hidden" name="([^"]+)"(?: value="([^"]*)")?/g)].map((m) => [
      m[1].replace(/&amp;/g, '&'),
      (m[2] ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&'),
    ]),
  )
}, 300_000)

const post = (extra: Record<string, string>, headers: Record<string, string> = {}) => {
  const body = new URLSearchParams({ ...fields, ...extra })

  return handle(
    new Request('https://app.test/subscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://app.test', ...headers },
      body,
    }),
  )
}

describe('a form posted to the page', () => {
  test('carries the action id React wrote into it', () => {
    expect(Object.keys(fields).some((name) => name.startsWith('$ACTION_ID_'))).toBe(true)
  })

  test('runs the action, sets its cookie, and renders the page again', async () => {
    const response = await post({ email: 'ada@example.com', then: 'stay' })

    expect(response?.status).toBe(200)
    expect(response?.headers.get('content-type')).toContain('text/html')
    expect(response?.headers.get('set-cookie')).toContain('subscribed=ada%40example.com')
    expect(response?.headers.get('cache-control')).toBe('no-store')
    expect(await response!.text()).toContain('<form')
  })

  test('follows the redirect the action threw with a GET, as a form should', async () => {
    const response = await post({ email: 'ada@example.com', then: 'go' })

    expect(response?.status).toBe(303)
    expect(response?.headers.get('location')).toBe('/subscribed')
    expect(response?.headers.get('set-cookie')).toContain('subscribed=')
  })

  test('from another origin is not a form post at all', async () => {
    const response = await post({ email: 'ada@example.com', then: 'stay' }, { origin: 'https://evil.test' })

    expect(response).toBeNull()
  })

  test('a post that names no action just renders the page', async () => {
    const body = new URLSearchParams({ email: 'x' })
    const response = await handle(
      new Request('https://app.test/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
      }),
    )

    expect(response?.status).toBe(200)
    expect(response?.headers.get('set-cookie')).toBeNull()
  })

  test('a post to a url that is not a page is still nothing of ours', async () => {
    const response = await handle(
      new Request('https://app.test/nowhere', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields),
      }),
    )

    expect(response).toBeNull()
  })
})

describe('a <Form> posted without a runtime', () => {
  test('a plain action that refuses is an answer too, not a failure', async () => {
    // fieldErrors() thrown by a function with no action client around it:
    // converted on the way out when it is called with a runtime, and thrown
    // straight through this path - a 500 for a handle that was taken.
    const id = Object.keys(fields).find((name) => name.startsWith('$ACTION_ID_'))!.slice('$ACTION_ID_'.length).split('#')[0]
    const response = await handle(
      new Request('https://app.test/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://app.test' },
        body: new URLSearchParams({
          $ACTION_REF_1: '',
          '$ACTION_1:0': JSON.stringify({ id: `${id}#claim`, bound: '$@1' }),
          '$ACTION_1:1': JSON.stringify(['taken']),
        }),
      }),
    )

    expect(response?.status).toBe(200)
  })

  test('shows the refusal in the re-rendered page, seated in the form', async () => {
    // The action refused with a field error. With javascript that lands on
    // the field through the submit handler; without it the page renders
    // again and React seats the answer into the form that posted - which
    // is what the render props read.
    const html = await (await handle(new Request('https://app.test/signup')))!.text()
    const posted = Object.fromEntries(
      [...html.matchAll(/<input type="hidden" name="([^"]+)"(?: value="([^"]*)")?/g)].map((m) => [
        m[1].replace(/&amp;/g, '&'),
        (m[2] ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&'),
      ]),
    )

    expect(Object.keys(posted).some((name) => name.startsWith('$ACTION_'))).toBe(true)

    const response = await handle(
      new Request('https://app.test/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://app.test' },
        body: new URLSearchParams({ ...posted, email: 'not-an-email' }),
      }),
    )
    const rendered = await response!.text()

    expect(response!.status).toBe(200)
    expect(rendered).toContain('<p id="email-error">Needs an @</p>')
  })
})

// The action endpoint only runs what the build registered as a server
// reference under that id. The same form posted to the page went straight
// to React's decoder, which loads whatever an id names: <module>#toString
// found Object's own function and called it with the form.
describe('a form that names an action the build never registered', () => {
  const moduleId = () => Object.keys(fields).find((name) => name.startsWith('$ACTION_ID_'))!.slice('$ACTION_ID_'.length).split('#')[0]
  const postForm = (body: Record<string, string>) =>
    handle(
      new Request('https://app.test/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://app.test' },
        body: new URLSearchParams(body),
      }),
    )

  test('is not found, by id', async () => {
    for (const name of ['toString', 'constructor', '__proto__', 'nothing']) {
      const response = await postForm({ email: 'x', [`$ACTION_ID_${moduleId()}#${name}`]: '' })

      expect(response?.status).toBe(404)
    }
  })

  test('is not found, by a bound reference', async () => {
    const response = await postForm({
      $ACTION_REF_1: '',
      '$ACTION_1:0': JSON.stringify({ id: `${moduleId()}#constructor`, bound: '$@1' }),
      '$ACTION_1:1': JSON.stringify([]),
    })

    expect(response?.status).toBe(404)
  })

  test('nor when it hides one behind a registered action', async () => {
    const response = await postForm({ ...fields, email: 'ada@example.com', then: 'stay', [`$ACTION_ID_${moduleId()}#toString`]: '' })

    expect(response?.status).toBe(404)
    expect(response?.headers.get('set-cookie')).toBeNull()
  })
})
