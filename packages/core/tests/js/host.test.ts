// The JS host adapter: url → route, and the header protocol around it.
//
// Every host would otherwise write this, and each would get the same things
// subtly wrong — matching /docs/new against [slug], answering a navigation
// with a whole document. A fake engine stands in for the bundle, so these run
// without a build and assert on what the adapter decided rather than on
// rendered output.

import { ActionRefusal, createActionClient, limitOf, refuse } from '../../src/action'
import { limitedResult, throwForFailedAction } from '../../src/js/errors'
import { after, cookies } from '../../src/request'
import { redirect } from '../../src/redirect'
import { cache } from '../../src/cache'
import { recordNotFound } from '../../src/notFound'
import { interpretReply } from '../../src/hostCalls'
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const packageRoot = join(import.meta.dir, '../..')
import { createRscHandler, matchRoute, notFoundRouteOf, pageSaidNotFound, sharedDepth } from '../../src/host'
import { resolveScope, revalidate, withRevalidation } from '../../src/revalidate'
import { retentionKey } from '../../src/routing'
import type { RouteManifest } from '../../src/manifest'
import { assertServerRuntime } from './serverRuntime'

assertServerRuntime('host.test.ts')

const segments = (spec: string) =>
  spec
    .split('/')
    .filter(Boolean)
    .map((part) =>
      part.startsWith('[...')
        ? { type: 'catchAll' as const, value: part.slice(4, -1) }
        : part.startsWith('[')
          ? { type: 'param' as const, value: part.slice(1, -1) }
          : { type: 'static' as const, value: part },
    )

function manifestOf(specs: Record<string, string[]>): RouteManifest {
  return {
    version: 1,
    build: { output: 'server', exportPath: 'dist', payloadName: '' },
    routes: Object.entries(specs).map(([url, layouts]) => ({
      component: `app${url === '/' ? '' : url}/page`,
      segments: segments(url),
      layouts,
      loadings: [],
      middleware: [],
      slots: {},
      sections: [],
      staticParams: false,
    })),
    intercepts: [],
  }
}

/**
 * Records what it was asked to render, and answers with an empty stream.
 *
 * `onAction` stands in for the body of a server action. Per engine rather than
 * shared, so two actions can be in flight without one overwriting the other's
 * behaviour — which is the only way to test that their marks stay apart.
 */
function fakeEngine(onAction?: () => void | Promise<void>) {
  const calls: Record<string, unknown[]> = { rsc: [], html: [], action: [], revalidate: [], resume: [] }
  let hostFn: ((name: string, ...args: unknown[]) => unknown) | null = null

  const empty = () => new ReadableStream({ start: (c) => c.close() })
  // Set by a test to say React refused the replay - what a second bundler
  // between the build and the server produces.
  const fake: { resumeReplayed?: boolean } = {}

  return Object.assign(fake, {
    calls,
    callHost: (name: string, ...args: unknown[]) => hostFn!(name, ...args),
    installHostFn(fn: (name: string, ...args: unknown[]) => unknown) {
      hostFn = fn
    },
    async handleRscStream(
      component: string,
      props: unknown,
      layouts: unknown,
      loadings: unknown,
      slots: unknown,
      overrides: unknown,
      from: number,
      pageKey?: string,
      pathname?: string | null,
    ) {
      calls.rsc.push({ component, props, layouts, slots, overrides, from, pageKey, pathname })

      // The engine decides the real depth; here it agrees with the proposal.
      return { stream: empty(), segmentDepth: from }
    },
    async handleRscHtmlStream(
      component: string,
      props: unknown,
      layouts: unknown,
      loadings: unknown,
      slots: unknown,
      overrides: unknown,
      nonce: unknown,
      pageKey: unknown,
      bootstrap?: boolean,
    ) {
      calls.html.push({ component, props, bootstrap })

      return { htmlStream: empty() }
    },
    async handleRscResume(
      component: string,
      props: unknown,
      layouts: unknown,
      loadings: unknown,
      slots: unknown,
      overrides: unknown,
      postponed: unknown,
      nonce: unknown,
      pageKey: unknown,
      pathname: unknown,
      params: unknown,
    ) {
      calls.resume.push({ component, props, layouts, postponed, pageKey, pathname, params })

      // Whether React could replay, as the engine reports it: false is a
      // refused replay - see the compiled-binary case.
      const replayed = () => (fake as { resumeReplayed?: boolean }).resumeReplayed !== false

      return {
        htmlStream: new ReadableStream({
          start: (c) => {
            c.enqueue(new TextEncoder().encode('<!--holes-->'))
            c.close()
          },
        }),
        replayed,
      }
    },
    async handleAction(
      actionId: string,
      body: Uint8Array,
      contentType: string,
      page: unknown,
      takeRevalidated?: () => string[],
    ) {
      // Awaited, so marking and reading are separated by a suspension point —
      // marks that leaked between requests would show up here and nowhere in a
      // synchronous test.
      await onAction?.()
      calls.action.push({
        actionId,
        body: new TextDecoder().decode(body),
        contentType,
        page,
        revalidated: takeRevalidated?.() ?? [],
      })

      return { stream: empty() }
    },
    async handleRscRevalidate(target: string, page: unknown) {
      calls.revalidate.push({ target, page })

      return { rscPayload: `payload for ${target}` }
    },
  })
}

describe('matching a url to a route', () => {
  // The dynamic route is declared first deliberately: taking the first match
  // rather than the most specific one would then answer /docs/new with [slug],
  // and this ordering is what the manifest actually produces — it is sorted by
  // component name, and '[' sorts before 'n'.
  const manifest = manifestOf({
    '/': [],
    '/docs': ['app/layout'],
    '/docs/[slug]': ['app/layout'],
    '/docs/new': ['app/layout'],
    '/files/[...path]': ['app/layout'],
  })

  test('binds a dynamic segment as a param', () => {
    expect(matchRoute(manifest, '/docs/routing')?.params).toEqual({ slug: 'routing' })
    // Not a percent-encoding of anything: no page's, where it used to throw.
    expect(matchRoute(manifest, '/docs/%E0%A4%A')).toBeNull()
    expect(matchRoute(manifest, '/docs/%')).toBeNull()
  })

  test('prefers the static page over the dynamic one', () => {
    // /docs/new is the page called new, not [slug] with slug="new". Manifest
    // order must not decide this: it is sorted by component name, so the
    // dynamic route can perfectly well come first.
    expect(matchRoute(manifest, '/docs/new')?.route.component).toBe('app/docs/new/page')
  })

  test('a catch-all takes the rest of the path', () => {
    expect(matchRoute(manifest, '/files/a/b/c.txt')?.params).toEqual({ path: 'a/b/c.txt' })
  })

  test('decodes what the url encoded', () => {
    expect(matchRoute(manifest, '/docs/hello%20world')?.params).toEqual({ slug: 'hello world' })
  })

  test('matches the root', () => {
    expect(matchRoute(manifest, '/')?.route.component).toBe('app/page')
  })

  test('does not match a longer path against a shorter route', () => {
    // Without the length check /docs would answer for /docs/a/b as well.
    expect(matchRoute(manifest, '/nope')).toBeNull()
    expect(matchRoute(manifest, '/docs/a/b')).toBeNull()
  })
})

describe('how much of the page to send', () => {
  test('nothing held means a whole document', () => {
    expect(sharedDepth(null, ['app/layout'])).toBe(0)
  })

  test('the shared prefix is what the client can keep', () => {
    expect(sharedDepth('app/layout,app/docs/layout', ['app/layout', 'app/docs/layout'])).toBe(2)
  })

  test('stops at the first difference rather than counting matches', () => {
    expect(sharedDepth('app/layout,app/blog/layout', ['app/layout', 'app/docs/layout'])).toBe(1)
  })

  test('shares nothing with the same layouts in a different order', () => {
    // Depth is a position in the chain, not a set. Asking whether the chain
    // merely contains each held layout says 2 here — and the client would be
    // handed a segment for a boundary it does not have at that depth.
    expect(sharedDepth('app/docs/layout,app/layout', ['app/layout', 'app/docs/layout'])).toBe(0)
  })

  test('never claims more than either chain has', () => {
    expect(sharedDepth('app/layout,app/docs/layout', ['app/layout'])).toBe(1)
  })
})

describe('the request the browser makes', () => {
  const manifest = manifestOf({ '/': [], '/docs/[slug]': ['app/layout'] })

  function handlerFor(engine: ReturnType<typeof fakeEngine>) {
    return createRscHandler({ engine: engine as never, manifest, version: 'build-1' })
  }

  test('a plain request gets the document', async () => {
    const engine = fakeEngine()
    const res = await handlerFor(engine)(new Request('http://x/docs/routing'))

    expect(res?.headers.get('Content-Type')).toStartWith('text/html')
    expect(engine.calls.html).toHaveLength(1)
    expect(engine.calls.rsc).toHaveLength(0)
  })

  test('X-RSC gets a payload on the same url', async () => {
    const engine = fakeEngine()
    const res = await handlerFor(engine)(new Request('http://x/docs/routing', { headers: { 'X-RSC': '1' } }))

    expect(res?.headers.get('Content-Type')).toStartWith('text/x-component')
    expect(engine.calls.rsc).toHaveLength(1)
  })

  test('a client of another build asking for a payload is sent to load the document', async () => {
    // Its manifest cannot load what this build's payload names - a client
    // component added since is "client reference not found" and the route's
    // error boundary. A 409 with where to go; the client loads the document.
    const res = await handlerFor(fakeEngine())(
      new Request('http://x/docs/routing?tab=2', { headers: { 'X-RSC': '1', 'X-RSC-Version': 'build-0' } }),
    )

    expect(res?.status).toBe(409)
    expect(res?.headers.get('X-RSC-Location')).toBe('/docs/routing?tab=2')
    expect(res?.headers.get('X-RSC-Version')).toBe('build-1')
    expect(res?.headers.get('Cache-Control')).toBe('no-store')
  })

  test('the same build, or a client with no opinion, gets the payload', async () => {
    for (const claimed of ['build-1', '']) {
      const engine = fakeEngine()
      const res = await handlerFor(engine)(
        new Request('http://x/docs/routing', { headers: { 'X-RSC': '1', 'X-RSC-Version': claimed } }),
      )

      expect(res?.status).toBe(200)
      expect(engine.calls.rsc).toHaveLength(1)
    }
  })

  test("a page that said it is missing, after its shell, is answered as not this app's page", async () => {
    // The browser's boundary caught notFound() decided inside a Suspense
    // boundary and asks for the not-found page to put where the page was. null
    // is how the host says "not mine"; the entry in front renders not-found.tsx.
    const engine = fakeEngine()
    const request = new Request('http://x/docs/routing', {
      headers: { 'X-RSC': '1', 'X-RSC-Not-Found': '1', 'X-RSC-Version': 'build-1' },
    })
    const res = await handlerFor(engine)(request)

    expect(res).toBeNull()
    expect(pageSaidNotFound(request)).toBe(true)
    expect(engine.calls.rsc).toHaveLength(0)

    // And which route said it, so the nearest not-found.tsx above it answers.
    expect(notFoundRouteOf(request)).toBe('app/docs/[slug]/page')
  })

  test('a url no route owns names no route, and is answered by the root not-found.tsx', async () => {
    const request = new Request('http://x/nothing/here', { headers: { 'X-RSC': '1', 'X-RSC-Not-Found': '1' } })

    expect(await handlerFor(fakeEngine())(request)).toBeNull()
    expect(notFoundRouteOf(request)).toBeUndefined()
  })

  test('but never to a client of another build, and never without X-RSC', async () => {
    const stale = await handlerFor(fakeEngine())(
      new Request('http://x/docs/routing', {
        headers: { 'X-RSC': '1', 'X-RSC-Not-Found': '1', 'X-RSC-Version': 'build-0' },
      }),
    )

    expect(stale?.status).toBe(409)

    const document = await handlerFor(fakeEngine())(
      new Request('http://x/docs/routing', { headers: { 'X-RSC-Not-Found': '1' } }),
    )

    expect(document?.headers.get('Content-Type')).toStartWith('text/html')
  })

  test('and a document request is never refused for it - a document is the way out', async () => {
    const res = await handlerFor(fakeEngine())(
      new Request('http://x/docs/routing', { headers: { 'X-RSC-Version': 'build-0' } }),
    )

    expect(res?.status).toBe(200)
    expect(res?.headers.get('Content-Type')).toStartWith('text/html')
  })

  test("with no version named, the engine's build id is the version", async () => {
    const engine = Object.assign(fakeEngine(), { buildId: async () => 'c0ffee42' })
    const handler = createRscHandler({ engine: engine as never, manifest })

    const fresh = await handler(new Request('http://x/', { headers: { 'X-RSC': '1' } }))
    const stale = await handler(new Request('http://x/', { headers: { 'X-RSC': '1', 'X-RSC-Version': 'deadbeef' } }))

    expect(fresh?.headers.get('X-RSC-Version')).toBe('c0ffee42')
    expect(stale?.status).toBe(409)
  })

  test("and the engine's build id wins over a version named, since the document says the id", async () => {
    // The generated handler once passed process.env.RSC_BUILD_VERSION here
    // while the document's meta carried the derived id: a client's honest
    // claim was then a 409 on every payload request, every navigation a
    // document load. Measured by a port before it could ship.
    const engine = Object.assign(fakeEngine(), { buildId: async () => 'c0ffee42' })
    const handler = createRscHandler({ engine: engine as never, manifest, version: 'abc123' })

    const honest = await handler(new Request('http://x/', { headers: { 'X-RSC': '1', 'X-RSC-Version': 'c0ffee42' } }))

    expect(honest?.status).toBe(200)
    expect(honest?.headers.get('X-RSC-Version')).toBe('c0ffee42')
  })

  test('a document carries the Link header a CDN sends ahead; a payload does not', async () => {
    const engine = Object.assign(fakeEngine(), {
      criticalAssets: () => ({ styles: ['/assets/index-abc.css'], modules: ['/assets/index-def.js'], fonts: [] }),
    })
    const handler = createRscHandler({ engine: engine as never, manifest })

    const document = await handler(new Request('http://x/docs/routing'))
    const payload = await handler(new Request('http://x/docs/routing', { headers: { 'X-RSC': '1' } }))

    expect(document?.headers.get('Link')).toBe(
      '</assets/index-abc.css>; rel=preload; as=style, </assets/index-def.js>; rel=preload; as=script; crossorigin',
    )
    expect(payload?.headers.get('Link')).toBeNull()
  })

  test('a stored document names its own fonts as well', async () => {
    const engine = Object.assign(fakeEngine(), {
      criticalAssets: () => ({ styles: ['/assets/index-abc.css'], modules: ['/assets/index-def.js'], fonts: [] }),
    })
    const stored =
      '<html><head><link rel="preload" href="/assets/geist.woff2" as="font" crossorigin="anonymous"/>' +
      '<link rel="stylesheet" href="/assets/index-abc.css"/></head><body>hi<script id="_R_">import("/assets/index-def.js")</script></body></html>'
    const handler = createRscHandler({
      engine: engine as never,
      manifest,
      prerendered: (name: string) => (name === 'docs/routing.html' ? stored : null),
    })

    const res = await handler(new Request('http://x/docs/routing'))

    expect(res?.headers.get('X-RSC-Kit')).toBe('stored')
    expect(res?.headers.get('Link')).toBe(
      '</assets/index-abc.css>; rel=preload; as=style, </assets/index-def.js>; rel=preload; as=script; crossorigin, ' +
        '</assets/geist.woff2>; rel=preload; as=font; crossorigin',
    )
  })

  test('a stored answer carries an ETag of its bytes, and a visitor who holds them is answered 304', async () => {
    // Sent max-age=0, must-revalidate, a stored page is asked for again on
    // every visit; without a tag every one of those was the whole body.
    const stored = '<html><head></head><body>one</body></html>'
    const handler = createRscHandler({
      engine: fakeEngine() as never,
      manifest,
      prerendered: (name: string) => (name === 'docs/routing.html' ? stored : null),
    })

    const first = (await handler(new Request('http://x/docs/routing')))!
    const etag = first.headers.get('ETag')!

    expect(first.headers.get('X-RSC-Kit')).toBe('stored')
    expect(etag).toMatch(/^"[A-Za-z0-9+/=_-]+"$/)
    expect(await first.text()).toBe(stored)

    const again = (await handler(new Request('http://x/docs/routing', { headers: { 'If-None-Match': etag } })))!

    expect(again.status).toBe(304)
    expect(again.headers.get('ETag')).toBe(etag)
    expect(again.headers.get('Vary')).toBe(first.headers.get('Vary'))
    expect(await again.text()).toBe('')

    const other = (await handler(new Request('http://x/docs/routing', { headers: { 'If-None-Match': '"nope"' } })))!

    expect(other.status).toBe(200)
    expect(await other.text()).toBe(stored)

    // The payload is another file, with a tag of its own.
    const payload = (await handler(
      new Request('http://x/docs/routing', { headers: { 'X-RSC': '1', 'If-None-Match': etag } }),
    ))!

    expect(payload.status).not.toBe(304)
  })

  test('both answers vary on the header that chose between them', async () => {
    // One url, two representations. Without Vary on *both* a cache serves the
    // Flight payload to a browser asking for the page, or the page to a
    // navigation asking for the payload.
    const document = await handlerFor(fakeEngine())(new Request('http://x/'))
    const payload = await handlerFor(fakeEngine())(new Request('http://x/', { headers: { 'X-RSC': '1' } }))

    // Contains, not equals: the answer also varies on the headers that choose
    // between a partial, a named region and an interceptor — a cache keyed on
    // X-RSC alone hands one client another's body.
    expect(document?.headers.get('Vary')).toContain('X-RSC')
    expect(payload?.headers.get('Vary')).toContain('X-RSC-Revalidate')
  })

  test('the url params reach the page as props', async () => {
    const engine = fakeEngine()
    await handlerFor(engine)(new Request('http://x/docs/routing'))

    expect(engine.calls.html[0]).toMatchObject({ props: { slug: 'routing' } })
  })

  test('the held chain becomes the depth to render from', async () => {
    const engine = fakeEngine()
    const res = await handlerFor(engine)(
      new Request('http://x/docs/routing', {
        headers: { 'X-RSC': '1', 'X-RSC-Segments': 'app/layout' },
      }),
    )

    expect(engine.calls.rsc[0]).toMatchObject({ from: 1 })
    expect(res?.headers.get('X-RSC-Segment-Depth')).toBe('1')
    // What to send back next time.
    expect(res?.headers.get('X-RSC-Layouts')).toBe('app/layout')
  })

  test('the build is named on every answer', async () => {
    // The client compares it and falls back to a full load when it changes;
    // without it a session keeps talking to a deployment that is gone.
    const res = await handlerFor(fakeEngine())(new Request('http://x/'))

    expect(res?.headers.get('X-RSC-Version')).toBe('build-1')
  })

  test('a url the manifest does not claim falls through', async () => {
    // Null, not 404: the host may have its own routes below this one.
    expect(await handlerFor(fakeEngine())(new Request('http://x/health'))).toBeNull()
  })
})

// A read is asked of the page that reads it, as an action is posted to it, and
// for the same reason: the page's middleware - a proxy's in front, the route's
// own middleware.ts here, the backend's through hostMiddleware - is its guard.
describe('queries', () => {
  const answered = () => ({
    stream: new ReadableStream({ start: (c) => c.close() }),
    cacheControl: 'private, no-store',
  })

  function guardedBy(middleware: (component: string) => Promise<void>) {
    const engine = fakeEngine() as ReturnType<typeof fakeEngine> & Record<string, unknown>
    const read: { id: string; page: string }[] = []
    const guarded: string[] = []

    engine.handleQuery = async (id: string, _args: string, page: string) => {
      read.push({ id, page })

      return answered()
    }
    engine.runRouteMiddleware = async (component: string) => {
      guarded.push(component)
      await middleware(component)
    }

    const admin = manifestOf({ '/admin': ['app/layout'], '/': [] })

    for (const route of admin.routes)
      if (route.component === 'app/admin/page') route.middleware = ['app/admin/middleware']

    const handle = createRscHandler({ engine: engine as never, manifest: admin })
    const ask = (path: string, headers: Record<string, string> = {}) =>
      handle(
        new Request(`http://x${path}?_rsc_query=file%23orders&_rsc_args=%5B%5D`, {
          headers: { 'X-RSC-Query': '1', ...headers },
        }),
      )

    return { ask, read, guarded }
  }

  test('are asked of their page, which runs its middleware first and names itself to the engine', async () => {
    const { ask, read, guarded } = guardedBy(async () => {})
    const res = (await ask('/admin'))!

    expect(res.status).toBe(200)
    expect(guarded).toEqual(['app/admin/page'])
    expect(read).toEqual([{ id: 'file#orders', page: 'app/admin/page' }])
    // The url without the header is the page; a cache must keep them apart.
    expect(res.headers.get('Vary')).toBe('Cookie, X-RSC-Query')
  })

  test("a page's middleware that redirects keeps the read from running", async () => {
    const { ask, read } = guardedBy(async () => redirect('/login' as never))
    const res = (await ask('/admin'))!

    expect(read).toHaveLength(0)
    // Where to, for the app to decide: fetchQuery rejects with it.
    expect(res.status).toBe(204)
    expect(res.headers.get('X-RSC-Redirect')).toBe('/login')
  })

  test("a page's middleware that refuses answers with the refusal's status", async () => {
    const { ask, read } = guardedBy(async () => {
      throw Object.assign(new Error('Not yours'), { refusalStatus: 403 })
    })

    expect((await ask('/admin'))?.status).toBe(403)
    expect(read).toHaveLength(0)
  })

  test("the backend's middleware guards a read as it guards the page", async () => {
    // hostMiddleware is run by the same runRouteMiddleware: a route guarded
    // only by Laravel's auth is guarded for its reads too.
    const engine = fakeEngine() as ReturnType<typeof fakeEngine> & Record<string, unknown>
    let read = false

    engine.handleQuery = async () => {
      read = true

      return answered()
    }
    engine.runRouteMiddleware = async () => {
      throw Object.assign(new Error('Unauthenticated.'), { name: 'ServerAuthenticationError' })
    }

    const m = manifestOf({ '/billing': [] })

    m.routes[0]!.hostMiddleware = ['auth']

    const res = await createRscHandler({ engine: engine as never, manifest: m })(
      new Request('http://x/billing?_rsc_query=file%23invoices&_rsc_args=%5B%5D', { headers: { 'X-RSC-Query': '1' } }),
    )

    expect(res?.status).toBe(401)
    expect(read).toBe(false)
  })

  test('a public page runs no middleware, and the engine decides whether it reads that query', async () => {
    // The engine answers null for a query the page does not import, which is
    // how an admin read asked of / stays an unknown id there.
    const { ask, read, guarded } = guardedBy(async () => {})

    await ask('/')

    expect(guarded).toEqual([])
    expect(read).toEqual([{ id: 'file#orders', page: 'app/page' }])
  })

  test('a query the page does not read is a 404', async () => {
    const engine = fakeEngine() as ReturnType<typeof fakeEngine> & Record<string, unknown>

    engine.handleQuery = async () => null

    const res = await createRscHandler({ engine: engine as never, manifest: manifestOf({ '/': [] }) })(
      new Request('http://x/?_rsc_query=admin%23orders&_rsc_args=%5B%5D', { headers: { 'X-RSC-Query': '1' } }),
    )

    expect(res?.status).toBe(404)
  })

  // The pattern the guides recommend: the page's middleware and the read's
  // own guard ask the same question, and cache() answers it once a request.
  test("a lookup the page's middleware and the query both make runs once", async () => {
    let looked = 0
    const currentUser = cache(async () => {
      looked++

      return { id: 1 }
    })
    const engine = fakeEngine() as ReturnType<typeof fakeEngine> & Record<string, unknown>

    engine.handleQuery = async () => {
      await currentUser()

      return answered()
    }
    engine.runRouteMiddleware = async () => {
      await currentUser()
    }

    const m = manifestOf({ '/admin': [] })

    m.routes[0]!.middleware = ['app/admin/middleware']

    const handle = createRscHandler({ engine: engine as never, manifest: m })
    const get = () =>
      handle(
        new Request('http://x/admin?_rsc_query=file%23orders&_rsc_args=%5B%5D', { headers: { 'X-RSC-Query': '1' } }),
      )

    expect((await get())?.status).toBe(200)
    expect(looked).toBe(1)
    // And per request, never across two.
    await get()
    expect(looked).toBe(2)
  })

  test('a cross-site read is refused before any middleware runs', async () => {
    const { ask, read, guarded } = guardedBy(async () => {})
    const res = await ask('/admin', { 'Sec-Fetch-Site': 'cross-site' })

    expect(res?.status).toBe(403)
    expect(guarded).toEqual([])
    expect(read).toHaveLength(0)
  })
})

describe('server actions', () => {
  const manifest = manifestOf({ '/': [], '/docs/[slug]': ['app/layout'] })

  test('are taken at the page they were posted from', async () => {
    // createViteRscApp posts to the page the visitor is on. A POST without
    // the header is a form posted without JavaScript, not an action.
    const engine = fakeEngine()
    const handle = createRscHandler({ engine: engine as never, manifest })

    const answer = await handle(
      new Request('http://x/docs/intro?tab=2', {
        method: 'POST',
        headers: { 'X-RSC-Action': 'file#greet' },
        body: '["ada"]',
      }),
    )

    expect(answer?.status).toBe(200)
    expect(engine.calls.action[0]).toMatchObject({ actionId: 'file#greet', body: '["ada"]' })
    // The page it re-renders into is the one in the url, not one the browser
    // says it came from.
    expect(engine.calls.action[0]).toMatchObject({ page: { component: 'app/docs/[slug]/page' } })
  })

  test("run behind the page's middleware, which can refuse them", async () => {
    // What makes a guard on /admin a guard on the actions it shows: a proxy
    // in front protects the url, and the route's own middleware.ts runs here.
    const engine = fakeEngine()
    const guarded: string[] = []

    ;(engine as { runRouteMiddleware?: unknown }).runRouteMiddleware = async (component: string) => {
      guarded.push(component)
      redirect('/login' as never)
    }

    const admin = manifestOf({ '/admin': ['app/layout'] })

    for (const route of admin.routes) route.middleware = ['app/admin/middleware']

    const handle = createRscHandler({ engine: engine as never, manifest: admin })
    const answer = (await handle(
      new Request('http://x/admin', { method: 'POST', headers: { 'X-RSC-Action': 'file#save' }, body: '[]' }),
    ))!

    expect(guarded).toEqual(['app/admin/page'])
    expect(engine.calls.action).toHaveLength(0)
    // Answered as an action's redirect is: the destination in a header.
    expect(answer.status).toBe(204)
    expect(answer.headers.get('X-RSC-Redirect')).toBe('/login')
  })

  test("a page's middleware that refuses answers the action with the refusal's status", async () => {
    const engine = fakeEngine()

    ;(engine as { runRouteMiddleware?: unknown }).runRouteMiddleware = async () => {
      throw Object.assign(new Error('Not yours'), { refusalStatus: 403 })
    }

    const admin = manifestOf({ '/admin': ['app/layout'] })

    for (const route of admin.routes) route.middleware = ['app/admin/middleware']

    const answer = await createRscHandler({ engine: engine as never, manifest: admin })(
      new Request('http://x/admin', { method: 'POST', headers: { 'X-RSC-Action': 'file#save' }, body: '[]' }),
    )

    expect(answer?.status).toBe(403)
    expect(engine.calls.action).toHaveLength(0)
  })

  test("the backend's middleware guards the action as it guards the page", async () => {
    const engine = fakeEngine()

    ;(engine as { runRouteMiddleware?: unknown }).runRouteMiddleware = async () => {
      throw Object.assign(new Error('Unauthenticated.'), { name: 'ServerAuthenticationError' })
    }

    const billing = manifestOf({ '/billing': [] })

    billing.routes[0]!.hostMiddleware = ['auth']

    const answer = await createRscHandler({ engine: engine as never, manifest: billing })(
      new Request('http://x/billing', { method: 'POST', headers: { 'X-RSC-Action': 'file#pay' }, body: '[]' }),
    )

    expect(answer?.status).toBe(401)
    expect(engine.calls.action).toHaveLength(0)
  })

  test("a lookup the page's middleware and the action both make runs once", async () => {
    let looked = 0
    const currentUser = cache(async () => {
      looked++

      return { id: 1 }
    })
    const engine = fakeEngine(async () => {
      await currentUser()
    })

    ;(engine as { runRouteMiddleware?: unknown }).runRouteMiddleware = async () => {
      await currentUser()
    }

    const admin = manifestOf({ '/admin': [] })

    admin.routes[0]!.middleware = ['app/admin/middleware']

    const answer = await createRscHandler({ engine: engine as never, manifest: admin })(
      new Request('http://x/admin', { method: 'POST', headers: { 'X-RSC-Action': 'file#save' }, body: '[]' }),
    )

    expect(answer?.status).toBe(200)
    expect(engine.calls.action).toHaveLength(1)
    expect(looked).toBe(1)
  })

  test('a redirect thrown from the action is the instruction the client follows, not a 500', async () => {
    // The guide says "throw from the action and the client follows it", and
    // the client does follow an X-RSC-Redirect on an action's response. The
    // signal the throw raises was never caught on the host, so every login
    // that redirected after signing in answered 500.
    const engine = fakeEngine(async () => {
      const jar = await cookies()

      jar.set('session', 'abc', { httpOnly: true })
      redirect('/dashboard' as never)
    })
    const handle = createRscHandler({ engine: engine as never, manifest })

    const response = await handle(
      new Request('http://x/', {
        method: 'POST',
        headers: { 'X-RSC-Action': 'file#login' },
        body: '[]',
      }),
    )

    // The shape a payload request gets: no body to decode, the destination
    // in the header. A 3xx here would be followed by fetch and hand the
    // dashboard's HTML back as the action's result.
    expect(response?.status).toBe(204)
    expect(response?.headers.get('X-RSC-Redirect')).toBe('/dashboard')
    // The cookie the action set before redirecting still lands - signing in
    // and going somewhere is the whole point of the pair.
    expect(response?.headers.get('Set-Cookie')).toContain('session=abc')

    // And the client reads that answer as the instruction it is. Both halves
    // were tested apart, and the client's half checked `ok` before the
    // header: a 204 is ok, so the answer went to the Flight decoder with no
    // body, and the form hung. The wire is what has to agree.
    const { throwForFailedAction, ServerRedirectError } = await import('../../src/js/errors')
    const seen = await throwForFailedAction(response!).catch((e) => e)

    expect(seen).toBeInstanceOf(ServerRedirectError)
    expect((seen as { location: string }).location).toBe('/dashboard')
  })

  test('what an action revalidated before redirecting goes with the redirect', async () => {
    // revalidate('all') then redirect(): a team switch, whose name is in the
    // layout. Dropped, the client had no way to know the layouts were stale.
    const send = async (run: () => Promise<void>) => {
      const handle = createRscHandler({ engine: fakeEngine(run) as never, manifest })

      return (await handle(
        new Request('http://x/', { method: 'POST', headers: { 'X-RSC-Action': 'file#switch' }, body: '[]' }),
      ))!
    }

    const switched = await send(async () => {
      revalidate('all' as never)
      redirect('/admin' as never)
    })

    expect(switched.headers.get('X-RSC-Revalidate')).toBe('all')

    const { throwForFailedAction } = await import('../../src/js/errors')
    const seen = (await throwForFailedAction(switched).catch((e) => e)) as { location: string; revalidated: string[] }

    expect(seen).toMatchObject({ location: '/admin', revalidated: ['all'] })

    // And one that revalidated nothing says nothing: the client keeps its layouts.
    const saved = await send(async () => {
      redirect('/orders' as never)
    })

    expect(saved.headers.get('X-RSC-Revalidate')).toBeNull()
    expect(((await throwForFailedAction(saved).catch((e) => e)) as { revalidated: string[] }).revalidated).toEqual([])
  })

  test('an action id the build never registered is a 404, not a failure', async () => {
    const engine = fakeEngine(async () => {
      throw Object.assign(new Error('Unknown server action'), { unknownAction: true })
    })
    const handle = createRscHandler({ engine: engine as never, manifest })
    const response = (await handle(
      new Request('http://x/', { method: 'POST', headers: { 'X-RSC-Action': 'toString#constructor' }, body: '[]' }),
    ))!

    expect(response.status).toBe(404)
  })

  test('an action that throws anything else still fails as before', async () => {
    const engine = fakeEngine(async () => {
      throw new Error('orders table is missing')
    })
    const handle = createRscHandler({ engine: engine as never, manifest })

    await expect(
      handle(new Request('http://x/', { method: 'POST', headers: { 'X-RSC-Action': 'file#x' }, body: '[]' })),
    ).rejects.toThrow('orders table is missing')
  })

  // The queue was taken once, when the answer existed. A component under a
  // Suspense boundary renders after that, as the body streams, and what it
  // queued waited for a second taking that never came.
  test('after() from a component that renders as the body streams still runs, and a Worker waits for it', async () => {
    const ran: string[] = []
    const kept: Promise<unknown>[] = []
    const pages = {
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
    const streamed = () =>
      new ReadableStream({
        start(controller) {
          after(() => void ran.push('shell'))
          controller.enqueue(new TextEncoder().encode('shell'))

          setTimeout(() => {
            after(() => void ran.push('suspended'))
            controller.enqueue(new TextEncoder().encode('late'))
            controller.close()
          }, 10)
        },
      })
    const handle = createRscHandler({
      engine: {
        installHostFn() {},
        callHost() {},
        async handleRscStream() {
          return { stream: streamed(), segmentDepth: 0 }
        },
        async handleRscHtmlStream() {
          return { htmlStream: streamed() }
        },
      } as never,
      manifest: pages as never,
    })
    const request = new Request('http://x/')
    ;(request as Request & { context?: unknown }).context = { waitUntil: (p: Promise<unknown>) => kept.push(p) }

    await (await handle(request))!.text()
    await Promise.all(kept)

    expect(ran).toEqual(['shell', 'suspended'])
    expect(kept).toHaveLength(2)
  })

  test('after() runs once the answer exists, and on a Worker is handed to waitUntil', async () => {
    // A detached promise runs to completion on a process and dies with the
    // isolate on a Worker unless the platform is told to wait. Nitro's
    // Cloudflare preset puts the execution context on the request; the host
    // hands the queued work there when it is.
    const ran: string[] = []
    const engine = fakeEngine(async () => {
      after(async () => {
        await new Promise((r) => setTimeout(r, 5))
        ran.push('audit')
      })
      after(() => {
        throw new Error('mail server down')
      })
    })
    const handle = createRscHandler({ engine: engine as never, manifest })
    const kept: Promise<unknown>[] = []
    const request = new Request('http://x/', {
      method: 'POST',
      headers: { 'X-RSC-Action': 'file#signup' },
      body: '[]',
    })
    ;(request as Request & { context?: unknown }).context = { waitUntil: (p: Promise<unknown>) => kept.push(p) }

    const errors: unknown[] = []
    const original = console.error
    console.error = (...args: unknown[]) => errors.push(args.join(' '))

    try {
      const response = await handle(request)

      // The answer did not wait for the work.
      expect(response?.status).toBe(200)
      expect(ran).toEqual([])
      // The Worker was told to wait for exactly one promise: all the work.
      expect(kept).toHaveLength(1)
      await kept[0]
      expect(ran).toEqual(['audit'])
      // The failure was reported and reached nothing else.
      expect(errors.join('\n')).toContain('mail server down')
    } finally {
      console.error = original
    }
  })

  test('a cookie the action set lands on its own response', async () => {
    // Signing someone in is a mutation whose whole result is a cookie. The
    // action body runs inside the window where a response can still be
    // changed; nothing about that is visible from the action's own return.
    const engine = fakeEngine(async () => {
      const jar = await cookies()

      jar.set('session', 'abc', { httpOnly: true })
      jar.set('locale', 'fr')
    })
    const handle = createRscHandler({ engine: engine as never, manifest })

    const response = await handle(
      new Request('http://x/', {
        method: 'POST',
        headers: { 'X-RSC-Action': 'file#login' },
        body: '[]',
      }),
    )

    // Several cookies are several headers: joining them gives the browser one
    // malformed cookie and no session.
    expect(response?.headers.getSetCookie()).toEqual(['session=abc; Path=/; HttpOnly', 'locale=fr; Path=/'])
  })

  test('carry the real content type, which the body does not', async () => {
    // The body goes out as octet-stream so a host that parses multipart cannot
    // consume it first; treating that as the real type leaves an upload
    // undecodable.
    const engine = fakeEngine()

    await createRscHandler({ engine: engine as never, manifest })(
      new Request('http://x/', {
        method: 'POST',
        headers: {
          'X-RSC-Action': 'a#b',
          'X-RSC-Content-Type': 'multipart/form-data; boundary=xyz',
          'Content-Type': 'application/octet-stream',
        },
        body: 'x',
      }),
    )

    expect(engine.calls.action[0]).toMatchObject({ contentType: 'multipart/form-data; boundary=xyz' })
  })

  test('know the page they were posted to, so they can re-render part of it', async () => {
    const engine = fakeEngine()

    await createRscHandler({ engine: engine as never, manifest })(
      new Request('http://x/docs/routing', { method: 'POST', headers: { 'X-RSC-Action': 'a#b' }, body: '[]' }),
    )

    expect(engine.calls.action[0]).toMatchObject({
      page: { component: 'app/docs/[slug]/page', props: { slug: 'routing' } },
    })
  })

  test('and its query string, for what they re-render', async () => {
    // An action on /agent/test?c=25 that revalidated the page re-rendered it
    // for /agent/test, and the open thread's slot came back as a new chat.
    // Routing uses the path; the render gets the whole url.
    const engine = fakeEngine()

    await createRscHandler({ engine: engine as never, manifest })(
      new Request('http://x/docs/routing?c=25', { method: 'POST', headers: { 'X-RSC-Action': 'a#b' }, body: '[]' }),
    )

    expect(engine.calls.action[0]).toMatchObject({
      page: { component: 'app/docs/[slug]/page', href: 'http://x/docs/routing?c=25' },
    })
  })

  test('refuse a body over the ceiling before holding it', async () => {
    // Everything an action receives arrives in one body, read whole. With no
    // ceiling one request could ask the process to hold as much as a caller
    // cares to send. Announced or not, the answer is 413 and the action never
    // runs.
    const engine = fakeEngine()
    const handle = createRscHandler({ engine: engine as never, manifest, maxActionBody: 16 })

    const announced = await handle(
      new Request('http://x/', {
        method: 'POST',
        headers: { 'X-RSC-Action': 'file#greet', 'Content-Length': '1000' },
        body: 'x'.repeat(1000),
      }),
    )

    expect(announced?.status).toBe(413)

    // A stream that never said its size and is over the ceiling anyway.
    const stream = new ReadableStream({
      start(controller) {
        for (let i = 0; i < 4; i++) controller.enqueue(new TextEncoder().encode('0123456789'))
        controller.close()
      },
    })
    const quiet = await handle(
      new Request('http://x/', {
        method: 'POST',
        headers: { 'X-RSC-Action': 'file#greet' },
        body: stream,
        // @ts-expect-error - Node needs to be told a streamed body is half-duplex
        duplex: 'half',
      }),
    )

    expect(quiet?.status).toBe(413)
    expect(engine.calls.action).toHaveLength(0)

    // Under it, the same route works as before.
    const fine = await handle(
      new Request('http://x/', {
        method: 'POST',
        headers: { 'X-RSC-Action': 'file#greet' },
        body: '["ada"]',
      }),
    )

    expect(fine?.status).toBe(200)
  })

  test('take no page from a header the browser sends', async () => {
    // The page is the url the action was posted to - the one its middleware
    // ran for. A page named in a header would be one nothing checked.
    const engine = fakeEngine()

    await createRscHandler({ engine: engine as never, manifest })(
      new Request('http://x/', {
        method: 'POST',
        headers: { 'X-RSC-Action': 'a#b', 'X-RSC-Referer': '/docs/routing' },
        body: '[]',
      }),
    )

    expect(engine.calls.action[0]).toMatchObject({ page: { component: 'app/page' } })
  })

  test('are not what a post without the header is', async () => {
    // A form posted without JavaScript, to the page it is on.
    const engine = fakeEngine()

    await createRscHandler({ engine: engine as never, manifest })(
      new Request('http://x/', { method: 'POST', body: '[]' }),
    )

    expect(engine.calls.action).toHaveLength(0)
  })
})

describe('host functions', () => {
  const manifest = manifestOf({ '/': [] })

  test('are reached by the name a server component calls', async () => {
    const engine = fakeEngine()

    createRscHandler({
      engine: engine as never,
      manifest,
      rpc: { getUser: (id) => ({ id, name: 'ada' }) },
    })

    expect(await engine.callHost('getUser', 7)).toEqual({ id: 7, name: 'ada' })
  })

  test('say so when the name is not one of them', async () => {
    // Returning null instead renders as missing data, with nothing anywhere
    // saying the name was wrong.
    const engine = fakeEngine()

    createRscHandler({ engine: engine as never, manifest, rpc: { known: () => 1 } })

    await expect(engine.callHost('typo')).rejects.toThrow(/No host function named "typo"/)
  })
})

describe('route interception', () => {
  const manifest: RouteManifest = {
    ...manifestOf({ '/': [], '/feed': ['app/layout'], '/posts/[slug]': ['app/layout'] }),
    intercepts: [
      {
        component: 'app/@modal/(.)posts/[slug]/page',
        slot: 'modal',
        segments: segments('/posts/[slug]'),
        marker: '(.)',
      },
    ],
  }

  // The page the modal opens over declares the slot.
  manifest.routes.find((r) => r.component === 'app/feed/page')!.slots = { modal: 'app/@modal/default' }

  const intercepting = (headers: Record<string, string>) =>
    new Request('http://x/posts/hello', { headers: { 'X-RSC': '1', ...headers } })

  test('renders the interceptor alone, not the page it opens over', async () => {
    // The page underneath is already mounted and still correct. Re-rendering
    // it to place the modal rebuilds everything below the layout that owns
    // the slot — so opening a modal from a half-filled form throws the form
    // away.
    const engine = fakeEngine()

    await createRscHandler({ engine: engine as never, manifest })(
      intercepting({ 'X-RSC-Intercept': 'modal', 'X-RSC-Referer': '/feed' }),
    )

    expect(engine.calls.rsc).toHaveLength(0)
    expect(engine.calls.revalidate[0]).toMatchObject({
      target: 'modal',
      page: { parallelSlots: { modal: 'app/@modal/(.)posts/[slug]/page' } },
    })
  })

  test('the interceptor gets the target url params, not the page it opens over', async () => {
    // A modal for /posts/hello opened from /feed is about hello.
    const engine = fakeEngine()

    await createRscHandler({ engine: engine as never, manifest })(
      intercepting({ 'X-RSC-Intercept': 'modal', 'X-RSC-Referer': '/feed' }),
    )

    expect(engine.calls.revalidate[0]).toMatchObject({ page: { props: { slug: 'hello' } } })
  })

  test('says which region the answer fills', async () => {
    // Without it the client has no way to tell a region from a segment of the
    // page, and applying one as the other replaces the page it was meant to
    // open over.
    const engine = fakeEngine()

    const res = await createRscHandler({ engine: engine as never, manifest })(
      intercepting({ 'X-RSC-Intercept': 'modal', 'X-RSC-Referer': '/feed' }),
    )

    expect(res?.headers.get('X-RSC-Revalidate')).toBe('modal')
  })

  test('falls back to rendering the page for a build that cannot render a region', async () => {
    // An older bundle has no handleRscRevalidate. Refusing would be worse than
    // the behaviour it replaces, which put the modal on screen at the cost of
    // the page beneath.
    const engine = fakeEngine()

    delete (engine as { handleRscRevalidate?: unknown }).handleRscRevalidate

    await createRscHandler({ engine: engine as never, manifest })(
      intercepting({ 'X-RSC-Intercept': 'modal', 'X-RSC-Referer': '/feed' }),
    )

    expect(engine.calls.rsc[0]).toMatchObject({
      component: 'app/feed/page',
      pageKey: '__intercept:modal:/posts/hello',
    })
  })

  test('falls back to the interceptor alone when there is no page to open over', async () => {
    const engine = fakeEngine()

    await createRscHandler({ engine: engine as never, manifest })(intercepting({ 'X-RSC-Intercept': 'modal' }))

    expect(engine.calls.rsc[0]).toMatchObject({
      component: 'app/@modal/(.)posts/[slug]/page',
      props: { slug: 'hello' },
    })
  })

  test('a slot with no interceptor for this url is a 404, not the plain page', async () => {
    const res = await createRscHandler({ engine: fakeEngine() as never, manifest })(
      intercepting({ 'X-RSC-Intercept': 'sidebar', 'X-RSC-Referer': '/feed' }),
    )

    expect(res?.status).toBe(404)
  })

  test('a plain request for the same url gets the real page', async () => {
    // A hard load, or opening the link in a new tab. Nothing to open over, and
    // the header the client sends on an intercepted navigation is absent.
    const engine = fakeEngine()

    await createRscHandler({ engine: engine as never, manifest })(
      new Request('http://x/posts/hello', { headers: { 'X-RSC': '1' } }),
    )

    expect(engine.calls.rsc[0]).toMatchObject({ component: 'app/posts/[slug]/page' })
  })

  test('only ever intercepts a client navigation, never a document load', async () => {
    // The header can arrive on a full page load — a restored tab, a proxy that
    // replays headers. Without the X-RSC check that serves an interception as
    // the whole document: a modal with no page behind it and no way back.
    const engine = fakeEngine()

    await createRscHandler({ engine: engine as never, manifest })(
      new Request('http://x/posts/hello', { headers: { 'X-RSC-Intercept': 'modal', 'X-RSC-Referer': '/feed' } }),
    )

    expect(engine.calls.rsc).toHaveLength(0)
    expect(engine.calls.html[0]).toMatchObject({ component: 'app/posts/[slug]/page' })
  })

  test('the slots a page declares reach the render', async () => {
    // Parallel slots are not interception: the feed renders its @modal/default
    // whether or not anything is intercepting.
    const engine = fakeEngine()

    await createRscHandler({ engine: engine as never, manifest })(
      new Request('http://x/feed', { headers: { 'X-RSC': '1' } }),
    )

    expect(engine.calls.rsc[0]).toMatchObject({ slots: { modal: 'app/@modal/default' } })
  })
})

describe('where the route table comes from', () => {
  test('defaults to the one the bundle carries', async () => {
    // An adapter passes the engine and nothing else. Requiring the manifest
    // separately is the version-skew bug waiting to happen.
    const engine = Object.assign(fakeEngine(), {
      manifest: () => manifestOf({ '/only-in-bundle': [] }),
    })

    const res = await createRscHandler({ engine: engine as never })(new Request('http://x/only-in-bundle'))

    expect(res?.status).toBe(200)
  })

  test('an explicit one still wins, for a host that builds its own', async () => {
    const engine = Object.assign(fakeEngine(), {
      manifest: () => manifestOf({ '/from-bundle': [] }),
    })

    const handle = createRscHandler({
      engine: engine as never,
      manifest: manifestOf({ '/from-option': [] }),
    })

    expect(await handle(new Request('http://x/from-option'))).not.toBeNull()
    expect(await handle(new Request('http://x/from-bundle'))).toBeNull()
  })

  test('says so when there is no table at all', async () => {
    // Rather than matching nothing and 404ing every page, which reads as a
    // routing bug in the app.
    expect(() => createRscHandler({ engine: fakeEngine() as never })).toThrow(/No route table/)
  })
})

describe('host functions already installed', () => {
  test('are left alone by a handler that brings none', async () => {
    // A prerenderer sharing this engine instance installs its own, and a host
    // may set one up before building the handler. Installing unconditionally
    // replaces it, and every call then fails as unregistered — which reads as
    // the app calling a name it never registered.
    const engine = fakeEngine()

    engine.installHostFn(async () => 'from the host')

    createRscHandler({ engine: engine as never, manifest: manifestOf({ '/': [] }) })

    expect(await engine.callHost('anything')).toBe('from the host')
  })

  test('are replaced when the handler brings its own', async () => {
    const engine = fakeEngine()

    engine.installHostFn(async () => 'from the host')

    createRscHandler({
      engine: engine as never,
      manifest: manifestOf({ '/': [] }),
      rpc: { greet: () => 'from the handler' },
    })

    expect(await engine.callHost('greet')).toBe('from the handler')
  })

  test('an unknown name falls through to the remote transport', async () => {
    // A remote host cannot enumerate what the backend registered, so the name
    // is its to reject — with a message that can say which function, which
    // this side could not.
    const engine = fakeEngine()
    const asked: string[] = []

    createRscHandler({
      engine: engine as never,
      manifest: manifestOf({ '/': [] }),
      rpc: { local: () => 'js' },
      hostCalls: async (name) => {
        asked.push(name)
        return 'go'
      },
    })

    expect(await engine.callHost('local')).toBe('js')
    expect(await engine.callHost('Orders.recent')).toBe('go')
    expect(asked).toEqual(['Orders.recent'])
  })

  test('a remote transport alone still installs', async () => {
    const engine = fakeEngine()

    createRscHandler({
      engine: engine as never,
      manifest: manifestOf({ '/': [] }),
      hostCalls: async (name, ...args) => `${name}:${args.join(',')}`,
    })

    expect(await engine.callHost('Orders.recent', 1, 2)).toBe('Orders.recent:1,2')
  })
})

describe('revalidating part of a page', () => {
  const manifest = manifestOf({ '/': [], '/orders/[id]': ['app/layout'] })

  test('a request naming a region gets that region alone', async () => {
    const engine = fakeEngine()

    const res = await createRscHandler({ engine: engine as never, manifest })(
      new Request('http://x/orders/7', {
        headers: { 'X-RSC': '1', 'X-RSC-Revalidate': 'orders' },
      }),
    )

    expect(await res!.text()).toBe('payload for orders')
    expect(engine.calls.rsc).toHaveLength(0)
  })

  test('rendered against the page it belongs to', async () => {
    // A section is a region *of a page*, so it needs that page's props — the
    // orders list for order 7, not for whatever page happens to be first.
    const engine = fakeEngine()

    await createRscHandler({ engine: engine as never, manifest })(
      new Request('http://x/orders/7', {
        headers: { 'X-RSC': '1', 'X-RSC-Revalidate': 'orders' },
      }),
    )

    expect(engine.calls.revalidate[0]).toMatchObject({
      target: 'orders',
      page: { component: 'app/orders/[id]/page', props: { id: '7' } },
    })
  })

  test('says which region it is answering with', async () => {
    // The client applies it to a named boundary; an answer that does not say
    // which one would have to be guessed at.
    const res = await createRscHandler({ engine: fakeEngine() as never, manifest })(
      new Request('http://x/', { headers: { 'X-RSC': '1', 'X-RSC-Revalidate': 'orders' } }),
    )

    expect(res?.headers.get('X-RSC-Revalidate')).toBe('orders')
  })

  test('is only ever a payload request, never a document one', async () => {
    // The header can arrive on a navigation. Answering a document request with
    // a bare region replaces the page with a fragment.
    const engine = fakeEngine()

    await createRscHandler({ engine: engine as never, manifest })(
      new Request('http://x/', { headers: { 'X-RSC-Revalidate': 'orders' } }),
    )

    expect(engine.calls.revalidate).toHaveLength(0)
    expect(engine.calls.html).toHaveLength(1)
  })
})

describe('what an action marks while it runs', () => {
  const manifest = manifestOf({ '/': [], '/orders/[id]': ['app/layout'] })

  const invoke = (engine: ReturnType<typeof fakeEngine>) =>
    createRscHandler({ engine: engine as never, manifest })(
      new Request('http://x/', {
        method: 'POST',
        headers: { 'X-RSC-Action': 'a#b', 'X-RSC-Referer': '/orders/7' },
        body: '[]',
      }),
    )

  test('comes back with the action, rather than being fetched afterwards', async () => {
    // One round trip: the answer the user is waiting on carries the
    // re-rendered region with it. Telling the client to go and ask means the
    // result arrives before the screen is right.
    const engine = fakeEngine(() => revalidate('orders'))

    await invoke(engine)

    expect(engine.calls.action[0]).toMatchObject({ revalidated: ['orders'] })
  })

  test('marking nothing marks nothing', async () => {
    const engine = fakeEngine()

    await invoke(engine)

    expect(engine.calls.action[0]).toMatchObject({ revalidated: [] })
  })

  test('the same region marked twice is one region', async () => {
    const engine = fakeEngine(() => {
      revalidate('orders')
      revalidate('orders')
    })

    await invoke(engine)

    expect(engine.calls.action[0]).toMatchObject({ revalidated: ['orders'] })
  })

  test('marking outside an action is ignored rather than fatal', () => {
    // Shared code may mark; being called during an ordinary render must not
    // make it throw.
    expect(() => revalidate('orders')).not.toThrow()
  })

  test('marks belong to the action that made them', async () => {
    // Two actions in flight at once must not see each other's marks. Global
    // state would hand one request the other's regions.
    const first = fakeEngine(async () => {
      revalidate('orders')
      // Yield mid-action, so the other request is running when this one reads.
      await new Promise((r) => setTimeout(r, 5))
    })
    const second = fakeEngine(async () => {
      revalidate('invoices')
      await new Promise((r) => setTimeout(r, 5))
    })

    await Promise.all([invoke(first), invoke(second)])

    expect(first.calls.action[0]).toMatchObject({ revalidated: ['orders'] })
    expect(second.calls.action[0]).toMatchObject({ revalidated: ['invoices'] })
  })
})

describe('two actions in flight at once', () => {
  test("each writes its own cookies, not the other request's", async () => {
    // Nothing sequences actions here, so two are genuinely inside at the same
    // moment. A response draft that was module state rather than request state
    // would hand one visitor the other's session — and only under load, which
    // is where it would never be found.
    const first = fakeEngine(async () => {
      ;(await cookies()).set('session', 'alice')
      // Yield mid-action, so the other request is running when this one writes.
      await new Promise((r) => setTimeout(r, 5))
      ;(await cookies()).set('role', 'admin')
    })
    const second = fakeEngine(async () => {
      ;(await cookies()).set('session', 'bob')
      await new Promise((r) => setTimeout(r, 5))
      ;(await cookies()).set('role', 'guest')
    })

    const post = (engine: ReturnType<typeof fakeEngine>) =>
      createRscHandler({ engine: engine as never, manifest: manifestOf({ '/': [] }) })(
        new Request('http://x/', {
          method: 'POST',
          headers: { 'X-RSC-Action': 'file#act' },
          body: '[]',
        }),
      )

    const [a, b] = await Promise.all([post(first), post(second)])

    expect(a?.headers.getSetCookie()).toEqual(['session=alice; Path=/', 'role=admin; Path=/'])
    expect(b?.headers.getSetCookie()).toEqual(['session=bob; Path=/', 'role=guest; Path=/'])
  })
})

describe('marking across module copies', () => {
  test('a second copy of the module marks into the same place', async () => {
    // The app's actions are bundled into the server bundle; the host running
    // them is not. So this module is loaded twice, and a store per copy means
    // the action marks in one and the host reads the other. Nothing errors —
    // the action's answer simply never carries anything back, which reads as
    // revalidation not being implemented.
    const other = (await import('../../src/revalidate.ts?copy=2')) as typeof import('../../src/revalidate')

    // Genuinely a different module object, or this proves nothing.
    expect(other.revalidate).not.toBe(revalidate)

    const taken = await withRevalidation(async (take) => {
      other.revalidate('orders')

      return take()
    })

    expect(taken).toEqual(['orders'])
  })
})

describe('a client built to ask for payload files', () => {
  const exportBuilt = (): RouteManifest => ({
    ...manifestOf({ '/': [], '/docs': ['app/layout'] }),
    build: { output: 'export', exportPath: 'dist', payloadName: 'index.rsc' },
  })

  test('is answered by a server too', async () => {
    // Previewing an export, or one build served both ways. Without this the
    // page renders and every navigation 404s in the console — the only place
    // it shows.
    const engine = fakeEngine()

    const res = await createRscHandler({ engine: engine as never, manifest: exportBuilt() })(
      new Request('http://x/docs/index.rsc'),
    )

    expect(res?.headers.get('Content-Type')).toStartWith('text/x-component')
    expect(engine.calls.rsc[0]).toMatchObject({ component: 'app/docs/page' })
  })

  test('at the root as well', async () => {
    const engine = fakeEngine()

    await createRscHandler({ engine: engine as never, manifest: exportBuilt() })(new Request('http://x/index.rsc'))

    expect(engine.calls.rsc[0]).toMatchObject({ component: 'app/page' })
  })

  test('and a server build still reads the header', async () => {
    // With no payload filename, a url ending in index.rsc is just a url.
    const engine = fakeEngine()

    const res = await createRscHandler({
      engine: engine as never,
      manifest: manifestOf({ '/': [] }),
    })(new Request('http://x/index.rsc'))

    expect(res).toBeNull()
  })
})

describe('the key a page is remembered by', () => {
  test('is the same however the url is written', async () => {
    // A static host serves /orders as a directory, so the browser's url ends
    // in a slash while the build wrote the page down as /orders. Unequal keys
    // mean the retained page is never the one found on the way back: it stays
    // hidden in the document while a second copy renders beside it.
    expect(retentionKey('/orders/')).toBe(retentionKey('/orders'))
    expect(retentionKey('http://x/orders/')).toBe(retentionKey('/orders'))
  })

  test('keeps the root distinguishable from nothing', () => {
    expect(retentionKey('/')).toBe('/')
    expect(retentionKey('http://x/')).toBe('/')
  })

  test('keeps a query, which is part of what makes the page', () => {
    expect(retentionKey('/search/?q=a')).toBe('/search?q=a')
    expect(retentionKey('/search?q=a')).not.toBe(retentionKey('/search?q=b'))
  })

  test('and an interception is still its own thing', () => {
    expect(retentionKey('/posts/1/', 'modal')).toBe('__intercept:modal:/posts/1')
  })
})

describe('where marking finds its async context', () => {
  test('prefers the one the platform exposes globally', async () => {
    // A Worker has it on globalThis rather than as node:async_hooks — and so
    // does the engine, which assigns it there for React's edge build.
    // Reaching for the import first would work here and fail there.
    class Ambient {
      static used = false
      getStore() {
        return undefined
      }
      run<T>(_store: unknown, fn: () => T): T {
        Ambient.used = true

        return fn()
      }
    }

    const resolved = await resolveScope({ AsyncLocalStorage: Ambient })

    resolved.run(new Set(), () => null)

    expect(Ambient.used).toBe(true)
  })

  test('and keeps two overlapping actions apart', async () => {
    // The reason it is scoped at all: two requests can be in flight, and
    // marking is per-request state.
    const marks = await Promise.all([
      withRevalidation(async (take) => {
        revalidate('orders')
        await new Promise((r) => setTimeout(r, 20))

        return take()
      }),
      withRevalidation(async (take) => {
        await new Promise((r) => setTimeout(r, 5))
        revalidate('invoices')

        return take()
      }),
    ])

    expect(marks).toEqual([['orders'], ['invoices']])
  })
})

describe('marking across module copies', () => {
  test('a second copy of the module marks into the same place', async () => {
    // The app's actions are bundled into the server bundle; the host running
    // them is not. So this module is loaded twice, and a store per copy means
    // the action marks in one and the host reads the other. Nothing errors —
    // the action's answer simply never carries anything back, which reads as
    // revalidation not being implemented.
    const other = (await import('../../src/revalidate.ts?copy=2')) as typeof import('../../src/revalidate')

    // Genuinely a different module object, or this proves nothing.
    expect(other.revalidate).not.toBe(revalidate)

    const taken = await withRevalidation(async (take) => {
      other.revalidate('orders')

      return take()
    })

    expect(taken).toEqual(['orders'])
  })
})

describe('a client built to ask for payload files', () => {
  const exportBuilt = (): RouteManifest => ({
    ...manifestOf({ '/': [], '/docs': ['app/layout'] }),
    build: { output: 'export', exportPath: 'dist', payloadName: 'index.rsc' },
  })

  test('is answered by a server too', async () => {
    // Previewing an export, or one build served both ways. Without this the
    // page renders and every navigation 404s in the console — the only place
    // it shows.
    const engine = fakeEngine()

    const res = await createRscHandler({ engine: engine as never, manifest: exportBuilt() })(
      new Request('http://x/docs/index.rsc'),
    )

    expect(res?.headers.get('Content-Type')).toStartWith('text/x-component')
    expect(engine.calls.rsc[0]).toMatchObject({ component: 'app/docs/page' })
  })

  test('at the root as well', async () => {
    const engine = fakeEngine()

    await createRscHandler({ engine: engine as never, manifest: exportBuilt() })(new Request('http://x/index.rsc'))

    expect(engine.calls.rsc[0]).toMatchObject({ component: 'app/page' })
  })

  test('and a server build still reads the header', async () => {
    // With no payload filename, a url ending in index.rsc is just a url.
    const engine = fakeEngine()

    const res = await createRscHandler({
      engine: engine as never,
      manifest: manifestOf({ '/': [] }),
    })(new Request('http://x/index.rsc'))

    expect(res).toBeNull()
  })
})

describe('the key a page is remembered by', () => {
  test('is the same however the url is written', async () => {
    // A static host serves /orders as a directory, so the browser's url ends
    // in a slash while the build wrote the page down as /orders. Unequal keys
    // mean the retained page is never the one found on the way back: it stays
    // hidden in the document while a second copy renders beside it.
    expect(retentionKey('/orders/')).toBe(retentionKey('/orders'))
    expect(retentionKey('http://x/orders/')).toBe(retentionKey('/orders'))
  })

  test('keeps the root distinguishable from nothing', () => {
    expect(retentionKey('/')).toBe('/')
    expect(retentionKey('http://x/')).toBe('/')
  })

  test('keeps a query, which is part of what makes the page', () => {
    expect(retentionKey('/search/?q=a')).toBe('/search?q=a')
    expect(retentionKey('/search?q=a')).not.toBe(retentionKey('/search?q=b'))
  })

  test('and an interception is still its own thing', () => {
    expect(retentionKey('/posts/1/', 'modal')).toBe('__intercept:modal:/posts/1')
  })
})

describe('running where there is no filesystem', () => {
  test('the adapter names no platform module', () => {
    // A Worker reads its assets from a binding, not from a disk. Anything the
    // handler imports has to exist there — and a bundler that finds `node:fs`
    // in the graph fails the build, or worse, ships a shim that returns
    // nothing and turns every asset into a silent 404.
    const source = readFileSync(join(packageRoot, 'src/host.ts'), 'utf-8')

    expect(source).not.toContain('node:')
  })

  test('and neither do the pieces it is built from', () => {
    for (const shared of ['routing.ts', 'headers.ts', 'manifest.ts']) {
      expect(readFileSync(join(packageRoot, 'src', shared), 'utf-8')).not.toContain('node:')
    }
  })

  test('prerendered pages come from whatever the host can read', async () => {
    // A store, a binding, a map in memory — the handler only asks for a name.
    const store = new Map([
      ['docs.html', '<html><body>from a store</body></html>'],
      ['docs.meta.json', JSON.stringify({ layouts: ['app/layout'] })],
      ['docs.seg1.flight', 'segment payload'],
    ])

    const handle = createRscHandler({
      engine: fakeEngine() as never,
      manifest: manifestOf({ '/docs': ['app/layout'] }),
      prerendered: (name) => store.get(name) ?? null,
    })

    const document = await handle(new Request('http://x/docs'))
    expect(await document!.text()).toContain('from a store')

    const payload = await handle(
      new Request('http://x/docs', { headers: { 'X-RSC': '1', 'X-RSC-Segments': 'app/layout' } }),
    )

    expect(await payload!.text()).toBe('segment payload')
    expect(payload!.headers.get('X-RSC-Segment-Depth')).toBe('1')
  })

  test('a shell whose replay React refused is not resumed again', async () => {
    // What a second bundler does: bun build --compile merges module scopes
    // and renames components, and a name is how a replay matches a slot. The
    // first request pays for finding out - its holes go to the browser - and
    // every one after it renders the page whole.
    const store = new Map([
      ['posts/_slug_.ppr.html', '<html><body>chrome'],
      ['posts/_slug_.postponed.json', JSON.stringify({ resumableState: {} })],
    ])

    const engine = fakeEngine()

    engine.resumeReplayed = false

    const warnings: string[] = []
    const warn = console.warn

    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(' '))

    try {
      const handler = createRscHandler({
        engine: engine as never,
        manifest: manifestOf({ '/posts/[slug]': ['app/layout'] }),
        prerendered: (name) => store.get(name) ?? null,
      })

      // The stream has to be read for React to have reported anything.
      await (await handler(new Request('http://x/posts/hello')))!.text()

      expect(engine.calls.resume).toHaveLength(1)
      expect(warnings.join('\n')).toContain('cannot be finished by this server')

      await (await handler(new Request('http://x/posts/other')))!.text()

      // Not attempted twice.
      expect(engine.calls.resume).toHaveLength(1)
      expect(engine.calls.html).toHaveLength(1)
    } finally {
      console.warn = warn
    }
  })

  test('a shell frozen by another build is not resumed; the page is rendered whole', async () => {
    // The fingerprint is in React's own message: "Expected the resume to
    // render <J> ... instead it rendered <J2>" - one component, two
    // builds, because a postponed state names components by whatever that
    // build's minifier called them. A cached .output beside a rebuilt
    // server bundle is how the two drift apart.
    const store = new Map([
      ['posts/_slug_.ppr.html', '<html><body>chrome'],
      ['posts/_slug_.postponed.json', JSON.stringify({ resumableState: {} })],
      ['posts/_slug_.ppr-meta.json', JSON.stringify({ version: 'an-older-build' })],
    ])

    const engine = Object.assign(fakeEngine(), { buildId: async () => 'this-build' })
    const warnings: string[] = []
    const warn = console.warn

    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(' '))

    try {
      const res = await createRscHandler({
        engine: engine as never,
        manifest: manifestOf({ '/posts/[slug]': ['app/layout'] }),
        prerendered: (name) => store.get(name) ?? null,
      })(new Request('http://x/posts/hello'))

      expect(res!.status).toBe(200)
      // Rendered, not resumed: the shell's tree belongs to a build this
      // server does not have.
      expect(engine.calls.resume).toHaveLength(0)
      expect(engine.calls.html).toHaveLength(1)
      expect(warnings.join('\n')).toContain('was built by an-older-build')
    } finally {
      console.warn = warn
    }
  })

  test('a shell frozen by this build is resumed as usual', async () => {
    const store = new Map([
      ['posts/_slug_.ppr.html', '<html><body>chrome'],
      ['posts/_slug_.postponed.json', JSON.stringify({ resumableState: {} })],
      ['posts/_slug_.ppr-meta.json', JSON.stringify({ version: 'this-build' })],
    ])

    const engine = Object.assign(fakeEngine(), { buildId: async () => 'this-build' })

    await createRscHandler({
      engine: engine as never,
      manifest: manifestOf({ '/posts/[slug]': ['app/layout'] }),
      prerendered: (name) => store.get(name) ?? null,
    })(new Request('http://x/posts/hello'))

    expect(engine.calls.resume).toHaveLength(1)
  })

  test('a shell is finished at the origin, not left for the client', async () => {
    // The shell is served, and the boundaries it could not finish are rendered
    // now and written straight after it. One response: the holes arrive with
    // the document rather than after a payload fetch and hydration.
    // A parameterised route on purpose. Its params are non-empty, which is the
    // only way the layout-props assertion below can fail — on a static route
    // `route.params` is already {} and a wrong argument looks identical to a
    // right one.
    const store = new Map([
      ['posts/_slug_.ppr.html', '<html><body>chrome'],
      ['posts/_slug_.postponed.json', JSON.stringify({ resumableState: {} })],
    ])

    const engine = fakeEngine()

    const res = await createRscHandler({
      engine: engine as never,
      manifest: manifestOf({ '/posts/[slug]': ['app/layout'] }),
      prerendered: (name) => store.get(name) ?? null,
    })(new Request('http://x/posts/hello'))

    expect(await res!.text()).toBe('<html><body>chrome<!--holes-->')

    // Resumed, not re-rendered. Rendering the page whole would throw the shell
    // away and cost exactly what freezing it was meant to save.
    expect(engine.calls.resume).toHaveLength(1)
    expect(engine.calls.html).toHaveLength(0)

    // A resume replays against the slots the shell left, and React matches
    // those by key — so the arguments have to be the ones the BUILD used, not
    // the ones this request would suggest. Layout props are empty for that
    // reason, and getting it wrong fails silently: every boundary falls back to
    // client rendering and the page still looks fine.
    const resumed = engine.calls.resume[0] as {
      props: unknown
      layouts: { props: unknown }[]
      pageKey: unknown
      params?: unknown
    }

    expect(resumed.layouts[0].props).toEqual({})

    // The page's props are the shape the build froze: a placeholder per
    // param, because a pattern shell was rendered for no url. Handing the
    // real ones over renders a different tree wherever anything branches on
    // a param above a boundary - "Expected the resume to render <X> in this
    // slot but instead it rendered <Y>" - and every hole is then
    // client-rendered.
    expect(resumed.props).toEqual({ slug: '_' })

    // The values the holes need travel separately. Anything that reads them
    // is inside a hole by construction: at build the params never settled,
    // so reading them postponed.
    expect(resumed.params).toEqual({ slug: 'hello' })

    // And no page key, because a pattern shell was frozen without one. Handing
    // this url over now would key the tree differently from the frozen render.
    expect(resumed.pageKey).toBe('')

    // Carries the holes, which were rendered for whoever asked. The shell is
    // cacheable; this response is not.
    expect(res!.headers.get('Cache-Control')).toBe('private, no-store')
  })

  test('a pattern shell leaves at once: nothing is looked up before it', async () => {
    // It used to wait for the page's generateMetadata - a database read on a
    // product page - to write the real title in. The metadata streams under
    // its own boundary now, and the resume fills it.
    const store = new Map([
      ['posts/_slug_.ppr.html', '<html><head><title>Blog</title></head><body>chrome'],
      ['posts/_slug_.postponed.json', JSON.stringify({ resumableState: {} })],
    ])

    const engine = fakeEngine()
    let looked = false

    ;(engine as { resolveMetadata?: unknown }).resolveMetadata = async () => {
      looked = true

      return null
    }

    const res = await createRscHandler({
      engine: engine as never,
      manifest: manifestOf({ '/posts/[slug]': ['app/layout'] }),
      prerendered: (name) => store.get(name) ?? null,
    })(new Request('http://x/posts/hello'))

    expect(await res!.text()).toBe('<html><head><title>Blog</title></head><body>chrome<!--holes-->')
    expect(looked).toBe(false)
  })

  test("the document carries its render's payload, so the browser hydrates without a second render", async () => {
    const engine = fakeEngine()
    const text = (body: string) =>
      new ReadableStream({
        start: (c) => {
          c.enqueue(new TextEncoder().encode(body))
          c.close()
        },
      })

    engine.handleRscHtmlStream = (async () => ({
      htmlStream: text('<!DOCTYPE html><html><body>document'),
      rscPayload: text('0:"the-tree"'),
    })) as never

    const html = await (await createRscHandler({
      engine: engine as never,
      manifest: manifestOf({ '/posts': ['app/layout'] }),
    })(new Request('http://x/posts')))!.text()

    // After the first flush, never ahead of the doctype.
    expect(html).toBe(
      '<!DOCTYPE html><html><body>document' +
        '<script type="application/json" data-rsc="l">"app/layout"</script><!---->' +
        '<script type="application/json" data-rsc>"0:\\"the-tree\\""</script><!---->' +
        '<script type="application/json" data-rsc>null</script><!---->',
    )
    expect(engine.calls.rsc).toHaveLength(0)
  })

  test('a document that redirects lets its payload go', async () => {
    const engine = fakeEngine()
    let cancelled = 0

    engine.handleRscHtmlStream = (async () => {
      try {
        redirect('/elsewhere' as never)
      } catch {}

      return {
        htmlStream: new ReadableStream({ start: (c) => c.close() }),
        rscPayload: new ReadableStream({ start: () => {}, cancel: () => void cancelled++ }),
      }
    }) as never

    const res = await createRscHandler({ engine: engine as never, manifest: manifestOf({ '/posts': ['app/layout'] }) })(
      new Request('http://x/posts'),
    )

    expect(res!.status).toBe(307)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(cancelled).toBe(1)
  })

  test("a stored shell is followed by its render's payload, streamed with the holes", async () => {
    const text = (body: string) =>
      new ReadableStream({
        start: (c) => {
          c.enqueue(new TextEncoder().encode(body))
          c.close()
        },
      })
    const noop = () => {}
    const serve = async (shell: string, onCancel: () => void, stored = 'posts/one') => {
      const store = new Map([
        [`${stored}.ppr.html`, shell],
        [`${stored}.postponed.json`, JSON.stringify({ resumableState: {} })],
      ])
      const engine = fakeEngine()

      engine.handleRscResume = (async () => ({
        htmlStream: text('<!--holes-->'),
        rscPayload: onCancel === noop ? text('0:1') : new ReadableStream({ start: () => {}, cancel: onCancel }),
      })) as never

      return await (await createRscHandler({
        engine: engine as never,
        manifest: manifestOf({ '/posts/[slug]': ['app/layout'] }),
        prerendered: (name) => store.get(name) ?? null,
      })(new Request('http://x/posts/one')))!.text()
    }

    // With a runtime - a shell stored for the url, or one for the pattern:
    // the shell, the declaration straight after it, then holes and payload.
    for (const stored of ['posts/one', 'posts/_slug_']) {
      expect(await serve('<html><body>chrome<script>import("/x.js")</script>', noop, stored)).toBe(
        '<html><body>chrome<script>import("/x.js")</script>' +
          '<script type="application/json" data-rsc="l">"app/layout"</script><!---->' +
          '<!--holes--><script type="application/json" data-rsc>"0:1"</script><!----><script type="application/json" data-rsc>null</script><!---->',
      )
    }

    // Without one there is nothing to hydrate: no payload, and it is let go.
    let cancelled = false

    expect(await serve('<html><body>no scripts here', () => (cancelled = true))).toBe(
      '<html><body>no scripts here<!--holes-->',
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(cancelled).toBe(true)
  })

  test('a page never answers an image, a script or a stylesheet - not even its middleware runs', async () => {
    // /[team] and /[team]/[app] claim nearly every path: a browser's
    // /favicon.ico, a missing image, a stale chunk under /assets/ ran the
    // team's guard, its backend calls and every layout, to stream a
    // not-found page into an <img>.
    const engine = fakeEngine()
    let guarded = 0

    ;(engine as { runRouteMiddleware?: unknown }).runRouteMiddleware = async () => {
      guarded++
    }

    const manifest = manifestOf({ '/[team]': ['app/layout'], '/[team]/[app]': ['app/layout'] })

    for (const route of manifest.routes) route.middleware = ['app/[team]/middleware']

    const handler = createRscHandler({ engine: engine as never, manifest })

    for (const [path, dest] of [
      ['/favicon.ico', 'image'],
      ['/missing.png', 'image'],
      ['/assets/index-old.js', 'script'],
      ['/team/theme.css', 'style'],
      ['/team/font.woff2', 'font'],
    ]) {
      const res = await handler(new Request('http://x' + path, { headers: { 'Sec-Fetch-Dest': dest } }))

      expect(res!.status).toBe(404)
      expect(await res!.text()).toBe('Not found')
    }

    expect(engine.calls.html).toHaveLength(0)
    expect(guarded).toBe(0)

    // A navigation, a fetch() and a request that does not say are pages, as
    // they always were.
    for (const headers of [{ 'Sec-Fetch-Dest': 'document' }, { 'Sec-Fetch-Dest': 'empty' }, {}] as Record<
      string,
      string
    >[]) {
      await handler(new Request('http://x/acme', { headers }))
    }

    expect(engine.calls.html).toHaveLength(3)
  })

  test('a crawler is answered with the page rendered whole, not with the shell', async () => {
    // The shell's 200 leaves before its holes know whether the page exists;
    // a crawler is told the status the finished render decided.
    const store = new Map([
      ['posts/_slug_.ppr.html', '<html><head></head><body>chrome'],
      ['posts/_slug_.postponed.json', JSON.stringify({ resumableState: {} })],
    ])
    const engine = fakeEngine()
    const handler = createRscHandler({
      engine: engine as never,
      manifest: manifestOf({ '/posts/[slug]': ['app/layout'] }),
      prerendered: (name) => store.get(name) ?? null,
    })

    await handler(
      new Request('http://x/posts/hello', {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
      }),
    )

    expect(engine.calls.resume).toHaveLength(0)
    expect(engine.calls.html).toHaveLength(1)

    await handler(new Request('http://x/posts/hello', { headers: { 'User-Agent': 'Mozilla/5.0 Safari/605' } }))

    expect(engine.calls.resume).toHaveLength(1)
  })

  test('a hole that says notFound() ends the shell with noindex', async () => {
    // Its 200 is spent; a search engine keeping it would be a soft 404.
    const store = new Map([
      ['posts/_slug_.ppr.html', '<html><head></head><body>chrome'],
      ['posts/_slug_.postponed.json', JSON.stringify({ resumableState: {} })],
    ])
    const engine = fakeEngine()

    engine.handleRscResume = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
      recordNotFound()

      return { htmlStream: new ReadableStream({ start: (c) => c.close() }) }
    }) as never

    const res = await createRscHandler({
      engine: engine as never,
      manifest: manifestOf({ '/posts/[slug]': ['app/layout'] }),
      prerendered: (name) => store.get(name) ?? null,
    })(new Request('http://x/posts/missing'))

    expect(res!.status).toBe(200)
    expect(await res!.text()).toContain('<meta name="robots" content="noindex">')
  })

  test('a page that says notFound() after its shell ends with noindex; one that does not, without', async () => {
    const late = (missing: boolean) => {
      const engine = fakeEngine()

      engine.handleRscHtmlStream = (async () => {
        // Said by a component inside a boundary, after the shell resolved.
        const said = new Promise<void>((resolve) =>
          setTimeout(() => {
            if (missing) recordNotFound()
            resolve()
          }, 5),
        )

        return {
          htmlStream: new ReadableStream({
            start: (c) => c.enqueue(new TextEncoder().encode('<html><body>shell')),
            pull: async (c) => {
              await said
              c.close()
            },
          }),
        }
      }) as never

      return createRscHandler({ engine: engine as never, manifest: manifestOf({ '/posts/[slug]': ['app/layout'] }) })(
        new Request('http://x/posts/one'),
      )
    }

    const gone = await late(true)

    expect(gone!.status).toBe(200)
    expect(await gone!.text()).toEndWith(
      '<meta name="robots" content="noindex"><script>document.head.appendChild(document.currentScript.previousSibling)</script>',
    )
    expect(await (await late(false))!.text()).not.toContain('noindex')
  })

  test("the payload a pattern shell's document boots from is rendered for no url, and a navigation's for the url", async () => {
    // The shell was rendered for no url, so a hook in it - an active link, a
    // breadcrumb - rendered nothing. The client hydrates this payload against
    // that shell and has to agree with it; usePathname moves to the browser's
    // url once hydration is done. A navigation to the same url is
    // client-rendered, and gets the url.
    const store = new Map([
      ['posts/_slug_.ppr.html', '<html><body>chrome'],
      ['posts/_slug_.postponed.json', JSON.stringify({ resumableState: {} })],
    ])
    const engine = fakeEngine()
    const handle = createRscHandler({
      engine: engine as never,
      manifest: manifestOf({ '/posts/[slug]': ['app/layout'] }),
      prerendered: (name) => store.get(name) ?? null,
    })

    await handle(new Request('http://x/posts/hello', { headers: { 'X-RSC': '1' } }))
    await handle(new Request('http://x/posts/hello', { headers: { 'X-RSC': '1', 'X-RSC-Segments': 'app/layout' } }))

    const [boot, navigation] = engine.calls.rsc as { pageKey: string; pathname: string | null }[]

    expect(boot).toMatchObject({ pageKey: '/posts/hello', pathname: null })
    expect(navigation).toMatchObject({ pageKey: '/posts/hello', pathname: '/posts/hello' })
  })

  test('the payload of a url with a shell of its own boots with the url', async () => {
    const store = new Map([
      ['docs.ppr.html', '<html><body>chrome'],
      ['docs.postponed.json', JSON.stringify({ resumableState: {} })],
    ])
    const engine = fakeEngine()

    await createRscHandler({
      engine: engine as never,
      manifest: manifestOf({ '/docs': ['app/layout'] }),
      prerendered: (name) => store.get(name) ?? null,
    })(new Request('http://x/docs', { headers: { 'X-RSC': '1' } }))

    expect((engine.calls.rsc[0] as { pathname: string | null }).pathname).toBe('/docs')
  })

  test('a shell stored for one url keeps its head: the build knew the url', async () => {
    const store = new Map([
      ['docs.ppr.html', '<html><head><title>Docs</title></head><body>chrome'],
      ['docs.postponed.json', JSON.stringify({ resumableState: {} })],
    ])

    const engine = fakeEngine()
    let asked = 0

    ;(engine as { resolveMetadata?: unknown }).resolveMetadata = async () => {
      asked++

      return { title: 'Other' }
    }

    const res = await createRscHandler({
      engine: engine as never,
      manifest: manifestOf({ '/docs': ['app/layout'] }),
      prerendered: (name) => store.get(name) ?? null,
    })(new Request('http://x/docs'))

    expect(await res!.text()).toContain('<title>Docs</title>')
    expect(asked).toBe(0)
  })

  test('a shell with nothing to resume is not served at all', async () => {
    // Such a shell was frozen with its fallbacks showing and no record of what
    // came next, so serving it would serve a page that never finishes loading.
    // Rendering the page now is the only honest answer.
    const store = new Map([['docs.ppr.html', '<html><body>chrome</body></html>']])

    const engine = fakeEngine()

    const res = await createRscHandler({
      engine: engine as never,
      manifest: manifestOf({ '/docs': ['app/layout'] }),
      prerendered: (name) => store.get(name) ?? null,
    })(new Request('http://x/docs'))

    expect(res?.status).toBe(200)
    expect(engine.calls.resume).toHaveLength(0)
    expect(engine.calls.html).toHaveLength(1)
  })

  test('and a reader that finds nothing falls through to rendering', async () => {
    const engine = fakeEngine()

    const res = await createRscHandler({
      engine: engine as never,
      manifest: manifestOf({ '/docs': ['app/layout'] }),
      prerendered: () => null,
    })(new Request('http://x/docs'))

    expect(res?.status).toBe(200)
    expect(engine.calls.html).toHaveLength(1)
  })
})

describe('reading prerendered files from disk', () => {
  test('a miss costs a lookup, not a thrown ENOENT', async () => {
    // The host asks for {url}.html, then {url}.ppr.html, then the route's
    // pattern — so a page served by a pattern shell missed twice per request,
    // and each miss was an exception thrown and caught. Roughly half the cost
    // of serving that page, measured.
    const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { tmpdir } = await import('node:os')
    const { prerenderedFrom } = await import('../../src/files')

    const dir = mkdtempSync(join(tmpdir(), 'rsc-read-'))

    writeFileSync(join(dir, 'index.html'), '<p>home</p>')

    const read = prerenderedFrom(dir)

    expect(await read('index.html')).toBe('<p>home</p>')
    expect(await read('nope.html')).toBeNull()

    // Contents are held for the life of the process: a build's output does
    // not change under a running server, and a deploy restarts it. A page
    // rewritten in place is not seen, and that is the contract.
    writeFileSync(join(dir, 'index.html'), '<p>changed</p>')

    expect(await read('index.html')).toBe('<p>home</p>')

    rmSync(dir, { recursive: true, force: true })
  })

  test('a page written after the first read is not seen', async () => {
    // The trade-off the listing buys, stated so it cannot change by accident:
    // existence is a snapshot taken on first use. That is safe because the
    // prerender output is a build artefact and the build has finished — but a
    // server that expects to notice new files at runtime will not.
    const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { tmpdir } = await import('node:os')
    const { prerenderedFrom } = await import('../../src/files')

    const dir = mkdtempSync(join(tmpdir(), 'rsc-read-'))

    writeFileSync(join(dir, 'index.html'), '<p>home</p>')

    const read = prerenderedFrom(dir)

    await read('index.html')

    writeFileSync(join(dir, 'late.html'), '<p>late</p>')

    expect(await read('late.html')).toBeNull()

    rmSync(dir, { recursive: true, force: true })
  })

  test('an absent directory reads as empty rather than throwing', async () => {
    const { prerenderedFrom } = await import('../../src/files')

    expect(await prerenderedFrom('/definitely/not/here')('index.html')).toBeNull()
  })
})

describe('marking a component as the request, not the build', () => {
  test('nothing after connection() runs during a build', async () => {
    // What a build is: no request open. connection() suspends, so the work
    // below it never happens — the database the build machine cannot see is
    // never asked for anything, and the boundary above becomes a hole.
    const { connection, withRequest } = await import('../../src/request')

    const ran: string[] = []

    const outcome = await withRequest(null, () =>
      Promise.race([
        (async () => {
          ran.push('before')

          await connection()

          ran.push('after')

          return 'finished'
        })(),
        new Promise((resolve) => setTimeout(() => resolve('suspended'), 20)),
      ]),
    )

    expect(outcome).toBe('suspended')
    expect(ran).toEqual(['before'])
  })

  test('and everything runs when there is a request', async () => {
    const { connection, withRequest } = await import('../../src/request')

    const ran: string[] = []

    await withRequest(new Request('https://x.test/orders'), async () => {
      ran.push('before')

      await connection()

      ran.push('after')
    })

    expect(ran).toEqual(['before', 'after'])
  })
})

test('a page that catches a backend 404 for an optional read still renders', async () => {
  const enc = new TextEncoder()
  const body = () =>
    new ReadableStream({
      start(c) {
        c.enqueue(enc.encode('<html>page with a fallback</html>'))
        c.close()
      },
    })
  const engine: any = {
    installHostFn() {},
    callHost() {},
    async handleRscStream() {
      return { stream: body(), segmentDepth: 0 }
    },
    async handleRscHtmlStream() {
      // const related = await rpc('Posts.related', id).catch(() => null)
      const related = await Promise.resolve()
        .then(() =>
          interpretReply('Posts.related', {
            status: 404,
            reply: { error: 'No related posts', refusalStatus: 404 } as never,
            text: '',
          }),
        )
        .catch(() => null)

      expect(related).toBeNull()

      return { htmlStream: body() }
    },
  }
  const manifest: any = {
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
  const response = await createRscHandler({ engine, manifest })(new Request('http://x/'))

  expect(response?.status).toBe(200)
})

describe('a refusal with status 429', () => {
  const manifest = manifestOf({ '/login': [] })
  const action = createActionClient({ onError: () => 'Something went wrong.' })
  const post = (engine: ReturnType<typeof fakeEngine>) =>
    createRscHandler({ engine: engine as never, manifest })(
      new Request('http://x/', { method: 'POST', headers: { 'X-RSC-Action': 'file#signIn' }, body: '[]' }),
    )
  const limitedBy = (limit: number | null | undefined) =>
    Object.assign(fakeEngine(), {
      handleAction: async () => ({ stream: new ReadableStream({ start: (c) => c.close() }), limit }),
    })

  test('is marked on the action result, off the payload', async () => {
    const signIn = action
      .public()
      .handler(async () => refuse('Too many login attempts.', undefined, { status: 429, retryAfter: 39.2 }))
    const busy = action.public().handler(async () => refuse('Still in use'))
    const vague = action.public().handler(async () => refuse('Slow down', undefined, { status: 429 }))

    const limited = await signIn()

    expect(limited).toEqual({ serverError: 'Too many login attempts.' })
    expect(JSON.stringify(limited)).toBe('{"serverError":"Too many login attempts."}')
    expect(limitOf(limited)).toBe(39.2)
    expect(limitOf(await vague())).toBeNull()
    expect(limitOf(await busy())).toBeUndefined()
  })

  test('answers an action 429, with Retry-After, varied on the action', async () => {
    // Every action posts to one url: a hold in front of the app keyed on the
    // path alone would stop signing out because signing in was refused.
    const response = (await post(limitedBy(39.2)))!

    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('40')
    expect(response.headers.get('Vary')).toBe('X-RSC-Action')
    expect(response.headers.get('Content-Type')).toStartWith('text/x-component')
  })

  test('gives no Retry-After it was not given, and leaves other refusals at 200', async () => {
    const vague = (await post(limitedBy(null)))!
    const other = (await post(limitedBy(undefined)))!

    expect(vague.status).toBe(429)
    expect(vague.headers.get('Retry-After')).toBeNull()
    expect(vague.headers.get('Vary')).toBe('X-RSC-Action')
    expect(other.status).toBe(200)
    expect(other.headers.get('Vary')).toBeNull()
  })

  test('answers a form posted without javascript 429, with Retry-After', async () => {
    const engine = Object.assign(fakeEngine(), {
      handleRscFormPost: async () => ({ htmlStream: new ReadableStream({ start: (c) => c.close() }), limit: 40 }),
    })
    const response = (await createRscHandler({ engine: engine as never, manifest })(
      new Request('http://x/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'http://x' },
        body: 'email=a%40b.c',
      }),
    ))!

    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('40')
    // One name: an edge that reads a few ignores a 429 listing the five a page varies on.
    expect(response.headers.get('Vary')).toBe('X-RSC-Action')
    expect(response.headers.get('Content-Type')).toStartWith('text/html')
  })

  test('refusing a page carries its Retry-After', async () => {
    const engine = Object.assign(fakeEngine(), {
      handleRscHtmlStream: async () => {
        throw new ActionRefusal('Slow down', undefined, 429, 30)
      },
    })
    const response = (await createRscHandler({ engine: engine as never, manifest })(new Request('http://x/login')))!

    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('30')
    expect(await response.text()).toBe('Slow down')
  })

  test('reaches the browser as the refusal it is, decoded whatever the status', async () => {
    const payload = new Response('0:{}', {
      status: 429,
      headers: { 'Content-Type': 'text/x-component; charset=utf-8' },
    })

    expect(await throwForFailedAction(payload)).toBeUndefined()
  })

  test('from something in front of the app is a refusal for the form, with its wait', () => {
    const edge = (retryAfter?: string) =>
      limitedResult(
        new Response('Too Many Requests', {
          status: 429,
          headers: retryAfter === undefined ? {} : { 'Retry-After': retryAfter },
        }),
      )

    expect(edge('40')).toEqual({ serverError: 'Too many attempts. Try again in 40 seconds.', retryAfter: 40 })
    expect(edge('1')).toEqual({ serverError: 'Too many attempts. Try again in 1 second.', retryAfter: 1 })
    expect(edge()).toEqual({ serverError: 'Too many attempts. Try again later.', retryAfter: null })
    expect(edge('Wed, 21 Oct 2026 07:28:00 GMT')).toEqual({
      serverError: 'Too many attempts. Try again later.',
      retryAfter: null,
    })
  })
})
