// Reads over GET: what may be invoked, how it travels, and who may trigger it.
//
// The client half runs against fake references rather than a real bundle. That
// is not a shortcut — what is being tested is that a read claims the slot React
// opens when it hands over an id, and a fake reference reproduces that exactly:
// its whole body is `callServer(id, args)`, which is all a real stub's body is.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { isQuery, queryCacheControl } from '../../src/query'
import { createActionClient } from '../../src/action'
import { claimRead, fetchQuery, setQueryCodec } from '../../src/js/queryClient'
import { createRscHandler } from '../../src/host'
import { HEADER } from '../../src/headers'
import type { RouteManifest } from '../../src/manifest'
import { assertServerRuntime } from './serverRuntime'

assertServerRuntime('query.test.ts')

const open = createActionClient().public()

describe('declaring a read', () => {
  test('a query is marked and a bare function is not', () => {
    expect(isQuery(open.query(async () => 'ok'))).toBe(true)
    expect(isQuery(async () => 'ok')).toBe(false)
    expect(isQuery(null)).toBe(false)
  })

  test('the mark survives a second copy of the module', () => {
    // The seam this exists for: an app's server functions are bundled apart
    // from the engine, so each side evaluates its own copy of query.ts. A
    // WeakSet or an instanceof check is empty across that seam and every query
    // would answer "not a query" with nothing logged. Symbol.for is registry-
    // wide, which is what this builds by hand.
    const marked = async () => 'ok'

    Object.defineProperty(marked, Symbol.for('@rsc-kit/core.query'), { value: true })

    expect(isQuery(marked)).toBe(true)
  })

  test('the default is the one that cannot leak', () => {
    expect(queryCacheControl(open.query(async () => 1))).toBe('private, no-store')
  })

  test('a query may widen, per query', () => {
    expect(queryCacheControl(open.query(async () => 1, { cache: 'public', maxAge: 60 }))).toBe(
      'public, max-age=60',
    )
  })
})

// A stand-in for what @vitejs/plugin-rsc gives a client component: a function
// whose body calls callServer with the id React kept private.
function reference(id: string) {
  const stub = (...args: unknown[]) => {
    const claimed = claimRead(id, args)

    // A real stub posts when nothing claimed the call. Recorded rather than
    // performed, so a test can assert a read never took that path.
    if (!claimed) {
      posted.push(id)

      return Promise.resolve('POSTED')
    }

    return claimed
  }

  return stub as unknown as (...args: unknown[]) => Promise<unknown>
}

let posted: string[] = []
let sent: { url: string; headers: Record<string, string> }[] = []
let priorFetch: typeof fetch
let priorWindow: PropertyDescriptor | undefined
let encodeAs: (args: unknown[]) => Promise<string | FormData> = async (a) => JSON.stringify(a)

beforeEach(() => {
  posted = []
  sent = []
  encodeAs = async (a) => JSON.stringify(a)

  setQueryCodec({
    encode: (args) => encodeAs(args),
    deserialize: async (stream) => `answered:${await new Response(stream).text()}`,
    asAction: async (id) => {
      posted.push(id)

      return 'POSTED'
    },
  })

  priorFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
    })

    return new Response('body', { headers: { 'X-RSC-Answered': '1' } })
  }) as typeof fetch

  // Saved and put back: every test file here shares one process, so a `window`
  // left behind is one the DOM tests get instead of happy-dom's.
  priorWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    value: { location: { pathname: '/listings', search: '?a=1' } },
    configurable: true,
    writable: true,
  })
})

afterEach(() => {
  globalThis.fetch = priorFetch

  if (priorWindow) Object.defineProperty(globalThis, 'window', priorWindow)
  else delete (globalThis as { window?: unknown }).window
})

describe('sending a read', () => {
  test('goes out as a GET, never a POST', async () => {
    const getListings = reference('m#getListings')

    await fetchQuery(getListings, [{ city: 'Kingston' }])

    expect(posted).toEqual([])
    expect(sent).toHaveLength(1)
    // At the page it was read from, by its path alone: its own ?a=1 would
    // split one read into an entry per filter in every cache in front.
    expect(sent[0].url.startsWith('/listings?_rsc_query=m%23getListings&_rsc_args=')).toBe(true)
  })

  test('carries no page in a header: the url is the page', async () => {
    await fetchQuery(reference('m#getListings'), [])

    expect(sent[0].headers['X-RSC-Referer']).toBeUndefined()
  })

  test('carries the header the endpoint requires', async () => {
    await fetchQuery(reference('m#getListings'), [])

    // Without it a GET is a simple request, so any page could trigger the read
    // with an <img> and the visitor's cookies.
    expect(sent[0].headers['X-RSC-Query']).toBe('1')
  })

  test('every call reaches the server', async () => {
    const getListings = reference('m#getListings')

    await fetchQuery(getListings, [])
    await fetchQuery(getListings, [])

    // No cache here on purpose. A cache library decides whether to ask again,
    // and one that could not actually re-read would have its revalidation
    // silently do nothing.
    expect(sent).toHaveLength(2)
  })

  test('falls back to a POST when the arguments cannot ride in a url', async () => {
    encodeAs = async () => new FormData()

    const upload = reference('m#withFile')

    // A File cannot go in a url. Refusing would break a call that works fine as
    // an action, so the read still happens — it just stops being cacheable.
    expect(await fetchQuery(upload, [])).toBe('POSTED')
    expect(sent).toHaveLength(0)
    expect(posted).toEqual(['m#withFile'])
  })

  test('falls back to a POST when the url would be too long', async () => {
    encodeAs = async () => 'x'.repeat(7_000)

    expect(await fetchQuery(reference('m#big'), [])).toBe('POSTED')
    expect(posted).toEqual(['m#big'])
  })

  test('a bound reference is refused rather than quietly posted', async () => {
    const bound = (() => Promise.resolve('never claimed')) as never as (
      ...a: never[]
    ) => Promise<unknown>

    expect(() => fetchQuery(bound, [])).toThrow('bound reference')
  })
})

function manifest(): RouteManifest {
  return {
    version: 1,
    build: { output: 'server', exportPath: 'dist', payloadName: '' },
    routes: [
      {
        component: 'app/page',
        segments: [],
        layouts: [],
        loadings: [],
        middleware: [],
        slots: {},
        sections: [],
        staticParams: false,
      },
    ],
    intercepts: [],
  }
}

function hostWith(handleQuery?: unknown) {
  const empty = () => new ReadableStream({ start: (c) => c.close() })

  return createRscHandler({
    manifest: manifest(),
    engine: {
      installHostFn() {},
      async handleRscStream() {
        return { stream: empty(), segmentDepth: 0 }
      },
      async handleRscHtmlStream() {
        return { htmlStream: empty() }
      },
      async handleAction() {
        return { stream: empty() }
      },
      ...(handleQuery ? { handleQuery } : {}),
    } as never,
  })
}

const answering = async () => ({
  stream: new ReadableStream<Uint8Array>({ start: (c) => c.close() }),
  cacheControl: 'private, no-store',
})

describe('the endpoint', () => {
  const get = (search: string, headers: Record<string, string> = { [HEADER.query]: '1' }) =>
    new Request(`https://app.test/listings${search}`, { headers })

  test('answers a read and passes its cache-control through', async () => {
    let seen: unknown = null

    const handle = hostWith(async (id: string, args: string) => {
      seen = { id, args }

      return await answering()
    })

    const res = await handle(get('?_rsc_query=m%23one&_rsc_args=%5B%5D'))

    expect(res?.status).toBe(200)
    expect(seen).toEqual({ id: 'm#one', args: '[]' })
    expect(res?.headers.get('Cache-Control')).toBe('private, no-store')
    expect(res?.headers.get('Vary')).toContain('Cookie')
  })

  test('refuses a read with no X-RSC-Query header', async () => {
    let ran = false

    const handle = hostWith(async () => {
      ran = true

      return await answering()
    })

    // This is the CSRF guard. An <img src> can send the url but not the header,
    // and a browser preflights the header rather than sending it blind.
    // Without it the url is the page's, and nothing is read.
    const res = await handle(get('?_rsc_query=m%23one&_rsc_args=%5B%5D', {}))

    expect(res?.headers.get('Content-Type') ?? '').not.toContain('x-component')
    expect(ran).toBe(false)
  })

  test('answers 404 for an id that is not a query', async () => {
    // The engine returns null for both "no such id" and "registered, but an
    // action". Saying which would tell whoever is probing this endpoint what
    // the real action ids are, and ids are stable for a build.
    const handle = hostWith(async () => null)

    expect((await handle(get('?_rsc_query=m%23mutate&_rsc_args=%5B%5D')))?.status).toBe(404)
  })

  test('refuses a missing id or args', async () => {
    const handle = hostWith(answering)

    expect((await handle(get('?_rsc_args=%5B%5D')))?.status).toBe(400)
    expect((await handle(get('?_rsc_query=m%23one')))?.status).toBe(400)
  })

  test('refuses an oversized url before anything decodes it', async () => {
    let ran = false

    const handle = hostWith(async () => {
      ran = true

      return await answering()
    })

    const res = await handle(get(`?_rsc_query=m%23one&_rsc_args=${'x'.repeat(9_000)}`))

    expect(res?.status).toBe(414)
    expect(ran).toBe(false)
  })

  test('a bundle built before queries existed answers 404 instead of throwing', async () => {
    // Not the page: the url is one, but what was asked was a read. A throw
    // here would turn an old bundle into a 500.
    expect((await hostWith(undefined)(get('?_rsc_query=m%23one&_rsc_args=%5B%5D')))?.status).toBe(404)
  })
})

describe('a read that refuses', () => {
  const get = (search: string) =>
    new Request(`https://app.test/listings${search}`, { headers: { [HEADER.query]: '1' } })

  test('answers 422 with the fields, not a 200 carrying an error', async () => {
    // React strips a thrown message in production, so a refusal rendered into
    // the payload would reach the browser as "an error occurred" with the
    // fields gone. It has to be a status line.
    const handle = hostWith(async () => ({
      status: 422,
      message: 'Validation failed',
      errors: { kind: ['must be stay or experience'] },
    }))

    const res = await handle(get('?_rsc_query=m%23read&_rsc_args=%5B%5D'))

    expect(res?.status).toBe(422)
    expect(res?.headers.get('Content-Type')).toContain('application/json')
    expect(await res?.json()).toEqual({
      message: 'Validation failed',
      errors: { kind: ['must be stay or experience'] },
    })
  })

  test('and an unexpected failure is a 500 with the sanitised message', async () => {
    const handle = hostWith(async () => ({ status: 500, message: 'Something went wrong.' }))
    const res = await handle(get('?_rsc_query=m%23read&_rsc_args=%5B%5D'))

    expect(res?.status).toBe(500)
    expect((await res?.json()) as { message: string }).toMatchObject({
      message: 'Something went wrong.',
    })
  })

  test('a refusal with a status keeps it, and its checked data rides beside the message', async () => {
    const handle = hostWith(async () => ({ status: 429, message: 'Slow down', refusal: { retryIn: 30 } }))
    const res = await handle(get('?_rsc_query=m%23read&_rsc_args=%5B%5D'))

    expect(res?.status).toBe(429)
    expect(await res?.json()).toEqual({ message: 'Slow down', refusal: { retryIn: 30 } })
  })

  test('a refusal is never cached', async () => {
    const handle = hostWith(async () => ({ status: 422, message: 'no' }))
    const res = await handle(get('?_rsc_query=m%23read&_rsc_args=%5B%5D'))

    expect(res?.headers.get('Cache-Control')).toBe('private, no-store')
  })
})

describe('what the browser is given when a read refuses', () => {
  test('an Error carrying the message and the fields', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ message: 'Validation failed', errors: { kind: ['bad'] } }), {
        status: 422,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch

    try {
      await fetchQuery(reference('m#read'), [])
      throw new Error('should have rejected')
    } catch (error) {
      // A cache library reports failure by rejection, so this has to be an
      // Error — and one a person can read, rather than a status code.
      expect((error as Error).message).toBe('Validation failed')
      expect((error as Error & { errors?: unknown }).errors).toEqual({ kind: ['bad'] })
    }
  })

  test('a refusal: its message, its status and its data', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ message: 'Slow down', refusal: { retryIn: 30 } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch

    const error = (await fetchQuery(reference('m#read'), []).catch((e) => e)) as Error & {
      status?: number
      refusal?: unknown
    }

    expect(error.message).toBe('Slow down')
    expect(error.status).toBe(429)
    expect(error.refusal).toEqual({ retryIn: 30 })
  })

  test('and a plain-text failure still says something useful', async () => {
    globalThis.fetch = (async () =>
      new Response('Database unavailable', { status: 500, headers: { 'X-RSC-Answered': '1' } })) as unknown as typeof fetch

    expect(fetchQuery(reference('m#read'), [])).rejects.toThrow('Database unavailable')
  })
})

describe('an answer the app did not give', () => {
  let reloads: number

  beforeEach(() => {
    reloads = 0
    ;(window as unknown as { location: Record<string, unknown> }).location = {
      pathname: '/listings',
      search: '',
      href: 'https://shop.test/listings?' + Math.random(),
      reload: () => reloads++,
    }
  })

  const answering = (response: () => Response) => {
    globalThis.fetch = (async (_: unknown, init?: RequestInit) => {
      // Never followed: a sign-in on another origin fails CORS, one on this
      // origin hands its HTML to the decoder.
      expect(init?.redirect).toBe('manual')

      return response()
    }) as unknown as typeof fetch
  }

  // What a pending read looks like: still unsettled once everything queued has run.
  const pending = async (read: Promise<unknown>) => {
    let settled = false

    read.then(() => (settled = true), () => (settled = true))
    await new Promise((resolve) => setTimeout(resolve, 5))

    return !settled
  }

  test('a redirect from in front of the app loads the page, and the read waits for it', async () => {
    // What a browser gives for a redirect it was told not to follow - no
    // status, no headers - and what a server runtime's fetch gives.
    const opaque = { type: 'opaqueredirect', status: 0, ok: false, headers: new Headers(), body: null } as unknown as Response

    for (const response of [() => opaque, () => new Response(null, { status: 302, headers: { Location: '/login' } })]) {
      window.location.href += '#again'
      answering(response)

      expect(await pending(fetchQuery(reference('m#read'), []))).toBe(true)
    }

    expect(reloads).toBe(2)
  })

  test("a sign-in page, a 401 or a 403 without the app's mark", async () => {
    for (const response of [
      () => new Response('<html>Sign in</html>', { headers: { 'Content-Type': 'text/html' } }),
      () => new Response('Unauthorized', { status: 401 }),
      () => new Response('Forbidden', { status: 403 }),
    ]) {
      window.location.href += '#again'
      answering(response)

      expect(await pending(fetchQuery(reference('m#read'), []))).toBe(true)
    }

    expect(reloads).toBe(3)
  })

  test('a 404: an id from before a deploy, which the new build loads over', async () => {
    answering(() => new Response('No such query', { status: 404 }))

    expect(await pending(fetchQuery(reference('m#gone'), []))).toBe(true)
    expect(reloads).toBe(1)
  })

  test("the app's own refusal is the read's to report", async () => {
    answering(() => new Response(JSON.stringify({ message: 'Sign in first' }), { status: 401, headers: { 'X-RSC-Answered': '1' } }))
    expect(fetchQuery(reference('m#read'), [])).rejects.toThrow('Sign in first')

    // A backend's own 404 is not a stale tab.
    answering(() => new Response(JSON.stringify({ message: 'No longer exists' }), { status: 404, headers: { 'X-RSC-Answered': '1' } }))
    expect(fetchQuery(reference('m#read'), [])).rejects.toThrow('No longer exists')

    expect(reloads).toBe(0)
  })

  test('a payload kept before answers were marked is still the app\'s', async () => {
    // A read that set cache, stored by the browser, a CDN or the service
    // worker before 0.58: no mark, until it expires. Loading the page for it
    // found the same copy, and the read failed.
    answering(() => new Response('kept', { headers: { 'Content-Type': 'text/x-component' } }))

    expect(await fetchQuery(reference('m#read'), [])).toBe('answered:kept')
    expect(reloads).toBe(0)
  })

  test('a 413, a 429 or a 5xx from in front keep their own handling', async () => {
    for (const status of [413, 429, 502]) {
      answering(() => new Response('From the edge', { status }))

      expect(fetchQuery(reference('m#read'), [])).rejects.toThrow('From the edge')
    }

    expect(reloads).toBe(0)
  })
})

describe('what an action or a read is answered with', () => {
  const read = (search: string) =>
    new Request(`https://app.test/listings${search}`, { headers: { [HEADER.query]: '1' } })

  test("marked as the app's, so the browser can tell it from an edge's sign-in", async () => {
    const res = await hostWith(answering)(read('?_rsc_query=m%23read&_rsc_args=%5B%5D'))

    expect(res?.headers.get(HEADER.answered)).toBe('1')
  })

  test('a read that opted into caching keeps its own Cache-Control, and never a CDN one', async () => {
    const res = await hostWith(async () => ({
      stream: new ReadableStream({ start: (c) => c.close() }),
      cacheControl: 'public, max-age=60',
    }))(read('?_rsc_query=m%23read&_rsc_args=%5B%5D'))

    expect(res?.headers.get('Cache-Control')).toBe('public, max-age=60')
    expect(res?.headers.get('CDN-Cache-Control')).toBeNull()
  })

  test('an answer that never reached the query is private too, and still marked', async () => {
    // Missing arguments: answered before anything ran, and before this it
    // carried no Cache-Control at all - whatever was in front decided.
    const res = await hostWith(answering)(read('?_rsc_query=m%23read'))

    expect(res?.status).toBe(400)
    expect(res?.headers.get('Cache-Control')).toBe('private, no-store')
    expect(res?.headers.get(HEADER.answered)).toBe('1')
  })

  test('a 404 is left unmarked: the browser loads the page for an id from an earlier build', async () => {
    const res = await hostWith(undefined)(read('?_rsc_query=m%23gone&_rsc_args=%5B%5D'))

    expect(res?.status).toBe(404)
    expect(res?.headers.get(HEADER.answered)).toBeNull()
    expect(res?.headers.get('Cache-Control')).toBe('private, no-store')
  })

  test("but a backend's own 404 is the app's answer, marked, for the read to report", async () => {
    // Go's Refuse(404), Laravel's abort(404): not a stale tab, and a load
    // would only hide the message.
    const res = await hostWith(async () => ({ status: 404, message: 'That cron job no longer exists' }))(
      read('?_rsc_query=m%23read&_rsc_args=%5B%5D'),
    )

    expect(res?.status).toBe(404)
    expect(res?.headers.get(HEADER.answered)).toBe('1')
  })

  test('an action is marked and private', async () => {
    const res = await hostWith(answering)(
      new Request('https://app.test/listings', {
        method: 'POST',
        headers: { [HEADER.action]: 'm#save', 'Sec-Fetch-Site': 'same-origin' },
        body: '[]',
      }),
    )

    expect(res?.headers.get(HEADER.answered)).toBe('1')
    expect(res?.headers.get('Cache-Control')).toBe('private, no-store')
    expect(res?.headers.get('CDN-Cache-Control')).toBeNull()
  })
})
