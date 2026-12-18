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

  // /nowhere is app/[collection], which shows no form: the action is unknown
  // there and does not run, though the same id runs at /subscribe.
  test('a post to a page that does not show the action does not run it', async () => {
    const response = await handle(
      new Request('https://app.test/nowhere', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ ...fields, email: 'ada@example.com', then: 'stay' }),
      }),
    )

    expect(response?.status).toBe(404)
    expect(response?.headers.get('set-cookie')).toBeNull()
  })
})

describe('a <Form> posted without a runtime', () => {
  test('a plain action that refuses is an answer too, not a failure', async () => {
    // fieldErrors() thrown by a function with no action client around it:
    // converted on the way out when it is called with a runtime, and thrown
    // straight through this path - a 500 for a handle that was taken.
    const id = Object.keys(fields)
      .find((name) => name.startsWith('$ACTION_ID_'))!
      .slice('$ACTION_ID_'.length)
      .split('#')[0]
    const response = await handle(
      new Request('https://app.test/actions', {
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

  async function signUp(typed: Record<string, string>): Promise<{ status: number; html: string }> {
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
        body: new URLSearchParams({ ...posted, ...typed }),
      }),
    )

    return { status: response!.status, html: await response!.text() }
  }

  test('shows the refusal in the re-rendered page, seated in the form', async () => {
    // The action refused with a field error. With javascript that lands on
    // the field through the submit handler; without it the page renders
    // again and React seats the answer into the form that posted - which
    // is what the render props read.
    const { status, html } = await signUp({ email: 'not-an-email', password: 'hunter2' })

    expect(status).toBe(200)
    expect(html).toContain('<p id="email-error">Needs an @</p>')
  })

  test('keeps what was typed beside the refusal, but never a password', async () => {
    // A refused email came back as an empty field with an error under it:
    // the visitor typed it again from memory. The page after the post starts
    // the field from what was sent - and the password from nothing, as
    // Laravel's withInput() does.
    const { html } = await signUp({ email: 'not-an-email', password: 'hunter2' })

    expect(html).toContain('value="not-an-email"')
    expect(html).not.toContain('hunter2')
  })

  test('shows a refusal about the whole form as formError, with what was typed', async () => {
    // A refusal with no field - refuse(), an action's serverError - reached
    // formError after a javascript submit, and nowhere without one: the
    // visitor saw their form again with no word of why.
    const { html } = await signUp({ email: 'taken@example.com', password: 'hunter2' })

    expect(html).toContain('<p id="form-error">That address already has an account.</p>')
    expect(html).toContain('value="taken@example.com"')
    expect(html).not.toContain('signed-up')
  })

  test('says it went through when the action accepted it', async () => {
    // It rendered the empty form again, as though nothing had happened:
    // succeeded was client state that only a submit with javascript set.
    const { status, html } = await signUp({ email: 'ada@example.com', password: 'hunter2' })

    expect(status).toBe(200)
    expect(html).toContain('<p id="signed-up">Check your inbox.</p>')
    expect(html).not.toContain('hunter2')
  })
})

// An action's host calls go alone, because a batch cannot set a cookie: an
// action that signs someone in, sharing one, signs nobody in. Decided by
// whether a page was named, an action posted with none - and every form
// posted with no JavaScript - had its calls batched.
describe("an action's host calls", () => {
  async function sent(run: () => Promise<unknown>): Promise<unknown[]> {
    const { httpHostCalls } = await import('../../src/hostCalls')
    const bodies: unknown[] = []
    const uninstall = engine.installHostFn(
      httpHostCalls({
        endpoint: 'http://127.0.0.1:9999/__rsc/host-call',
        secret: 's3cret',
        fetch: (async (_url: unknown, init: { body: string }) => {
          const body = JSON.parse(init.body)

          bodies.push(body)

          return Array.isArray(body.calls)
            ? Response.json({ replies: body.calls.map(() => ({ result: 1 })) })
            : Response.json({ result: 1 })
        }) as never,
      }),
    )

    try {
      await run()
    } finally {
      uninstall()
    }

    return bodies
  }

  const actionId = () =>
    Object.keys(fields)
      .find((name) => name.startsWith('$ACTION_ID_'))!
      .slice('$ACTION_ID_'.length)
      .split('#')[0] + '#twoCallsAtOnce'

  test('go alone from an action posted to a page that does not re-render', async () => {
    const { withRequest } = await import('../../src/request')
    const page = {
      component: 'app/actions/page',
      props: {},
      url: '/actions',
      href: 'http://app.test/actions',
      layouts: ['app/layout'],
      loadings: [],
      parallelSlots: {},
    }
    const bodies = await sent(() =>
      withRequest({ url: 'http://app.test/actions', headers: {} }, async () =>
        new Response((await engine.handleAction(actionId(), JSON.stringify([]), 'text/plain', page)).stream).text(),
      ),
    )

    expect(bodies).toEqual([
      { function: 'Registration.store', args: [] },
      { function: 'Audit.write', args: [] },
    ])
  })

  test('go alone from a form posted with no JavaScript', async () => {
    const bodies = await sent(async () => {
      const response = await handle(
        new Request('https://app.test/actions', {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://app.test' },
          body: new URLSearchParams({
            $ACTION_REF_1: '',
            '$ACTION_1:0': JSON.stringify({ id: actionId(), bound: '$@1' }),
            '$ACTION_1:1': JSON.stringify([]),
          }),
        }),
      )

      await response!.text()
    })

    expect(bodies.slice(0, 2)).toEqual([
      { function: 'Registration.store', args: [] },
      { function: 'Audit.write', args: [] },
    ])
  })
})

// The action endpoint only runs what the build registered as a server
// reference under that id. The same form posted to the page went straight
// to React's decoder, which loads whatever an id names: <module>#toString
// found Object's own function and called it with the form.
describe('a form that names an action the build never registered', () => {
  const moduleId = () =>
    Object.keys(fields)
      .find((name) => name.startsWith('$ACTION_ID_'))!
      .slice('$ACTION_ID_'.length)
      .split('#')[0]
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
    const response = await postForm({
      ...fields,
      email: 'ada@example.com',
      then: 'stay',
      [`$ACTION_ID_${moduleId()}#toString`]: '',
    })

    expect(response?.status).toBe(404)
    expect(response?.headers.get('set-cookie')).toBeNull()
  })
})
