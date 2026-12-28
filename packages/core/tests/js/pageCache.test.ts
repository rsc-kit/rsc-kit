import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import { createRscHandler } from '../../src/host'
import { payloadKey } from '../../src/js/payloadKey'
import {
  cacheTagHeader,
  cachingOf,
  cdnCacheControl,
  createPageCache,
  finishCacheable,
  pageMemoryStore,
  payloadRefusal,
  publicCacheControl,
} from '../../src/pageCache'
import { installVersionSource, memoryVersions, signFor, versionSource } from '../../src/changed'
import { cache } from '../../src/cache'
import {
  cacheTagsRead,
  deliveringToCrawler,
  prefetching,
  renderAsNobody,
  renderingAsNobody,
  requestClientIp,
  requestFromCrawler,
  withRequest,
} from '../../src/request'
import { prerenderOf, revalidateOf } from '../../src/vite'
import { installPurge } from '../../src/purge'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assertServerRuntime } from './serverRuntime'
import { gunzipSync } from 'node:zlib'
import { compressedHeld } from '../../src/compress'
import { installFixtureData } from './fixtureBuild'

assertServerRuntime('pageCache.test.ts')

/**
 * `export const revalidate = N`: a page a shared cache may keep, sent public
 * only when the render read nothing that belongs to one visitor - and private,
 * saying which check failed, otherwise.
 */
let engine: any
let manifest: any
/** Whether each data read was made as nobody: no cookie, none kept. */
let calledAs: boolean[] = []

beforeAll(async () => {
  const { buildFixtureOnce, bundlePath } = await import('./fixtureBuild')

  await buildFixtureOnce()
  engine = await import(bundlePath)
  manifest = engine.manifest()
  installFixtureData(async () => {
    calledAs.push(renderingAsNobody())

    return { display: 'Ada' }
  })
}, 300_000)

/** The fixture's handler, with these pages exporting revalidate. */
const handler = (revalidate: Record<string, number>) =>
  createRscHandler({
    engine: { ...engine, manifest: engine.manifest },
    manifest: {
      ...manifest,
      routes: manifest.routes.map((route: any) => ({
        ...route,
        revalidate: revalidate[route.component],
        // Redirects above every boundary, and the fixture's root loading.tsx is one.
        ...(route.component === 'app/moved/[from]/page' ? { loadings: [] } : {}),
      })),
    },
  } as never)

const navigation = (path: string, extra: Record<string, string> = {}) => {
  const headers = { 'X-RSC': '1', 'X-RSC-Segments': 'app/layout', ...extra }

  return new Request(`https://fixture.test${path}${path.includes('?') ? '&' : '?'}_rsc=${payloadKey(headers)}`, {
    headers,
  })
}

// What a CDN is told when a purge can reach it - see the test that has none.
beforeAll(() => installPurge(() => {}))
afterAll(() => installPurge(undefined as never))

describe('a page that exports revalidate', () => {
  test('is public for shared caches only, with an ETag, when it read nothing of the visitor', async () => {
    const response = (await handler({ 'app/page': 60 })(
      new Request('https://fixture.test/', { headers: { cookie: 'session=abc' } }),
    ))!

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe(
      'public, max-age=0, s-maxage=60, stale-while-revalidate=86400, stale-if-error=86400',
    )
    expect(response.headers.get('cdn-cache-control')).toBe(
      'max-age=60, stale-while-revalidate=86400, stale-if-error=86400',
    )
    expect(response.headers.get('etag')).toMatch(/^"[0-9a-f]{24}"$/)
    expect(response.headers.get('cache-status')).toBeNull()
    expect(response.headers.get('vary')).toContain('X-RSC')
    expect(await response.text()).toContain('Ada</h1>')
  })

  // An edge that keeps a page on CDN-Cache-Control alone keeps it to max-age,
  // and changed() could only take it back sooner through a purge. The rest of
  // this file runs with one installed.
  test('tells a CDN its own lifetime only when a purge can reach it', async () => {
    installPurge(undefined as never)

    try {
      const response = (await handler({ 'app/page': 60 })(new Request('https://fixture.test/')))!

      expect(response.headers.get('cache-control')).toContain('s-maxage=60')
      expect(response.headers.get('cdn-cache-control')).toBeNull()
    } finally {
      installPurge(() => {})
    }
  })

  test('reads its data as nobody, so a session cookie set on every call cannot make it private', async () => {
    calledAs = []
    await handler({ 'app/page': 60 })(new Request('https://fixture.test/'))
    await handler({})(new Request('https://fixture.test/'))

    expect(calledAs).toEqual([true, false])
  })

  test('and its navigation, asked for at its own url, is public too', async () => {
    const response = (await handler({ 'app/page': 60 })(navigation('/')))!

    expect(response.headers.get('content-type')).toContain('text/x-component')
    expect(response.headers.get('cache-control')).toBe(
      'public, max-age=0, s-maxage=60, stale-while-revalidate=86400, stale-if-error=86400',
    )
  })

  test('answers 304 to a cache revalidating a copy that has not changed', async () => {
    const h = handler({ 'app/page': 60 })
    const first = (await h(new Request('https://fixture.test/')))!
    const etag = first.headers.get('etag')!
    const again = (await h(new Request('https://fixture.test/', { headers: { 'If-None-Match': etag } })))!

    expect(again.status).toBe(304)
    expect(again.headers.get('etag')).toBe(etag)
    expect(await again.text()).toBe('')
  })

  test('is private when a payload is asked for without its key, or with the wrong one', async () => {
    const h = handler({ 'app/page': 60 })
    const unkeyed = (await h(new Request('https://fixture.test/', { headers: { 'X-RSC': '1' } })))!
    const wrong = (await h(new Request('https://fixture.test/?_rsc=nope', { headers: { 'X-RSC': '1' } })))!

    for (const response of [unkeyed, wrong]) {
      expect(response.headers.get('cache-control')).toBe('private, no-store')
      expect(response.headers.get('cache-status')).toBe('rsc-kit; fwd=bypass; detail=payload-url')
    }
  })

  // The client sends X-RSC-Prefetch beside the key, not in it, so a cache in
  // front holds one copy and the click finds what the prefetch fetched.
  test('keys a prefetch as the navigation it stands in for', async () => {
    const h = handler({ 'app/page': 60 })
    const keyedAsNavigation = navigation('/')
    const prefetch = new Request(keyedAsNavigation.url, {
      headers: { ...Object.fromEntries(keyedAsNavigation.headers), 'X-RSC-Prefetch': '1' },
    })

    expect((await h(prefetch))!.headers.get('cache-control')).toStartWith('public')
    expect((await h(navigation('/')))!.headers.get('x-rsc-kit')).toBe('cached')
  })

  test("is private when a document is asked for at a payload's url: a cache would hand it to the navigation", async () => {
    const response = (await handler({ 'app/page': 60 })(new Request('https://fixture.test/?_rsc=abc')))!

    expect(response.headers.get('content-type')).toContain('text/html')
    expect(response.headers.get('cache-status')).toBe('rsc-kit; fwd=bypass; detail=payload-url')
  })

  test('is private, and says why, when its middleware read cookies and set one', async () => {
    const response = (await handler({ 'app/writes/page': 60 })(new Request('https://fixture.test/writes')))!

    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('cache-status')).toBe('rsc-kit; fwd=bypass; detail=cookies')
    expect(response.headers.get('etag')).toBeNull()
    expect(response.headers.get('cdn-cache-control')).toBeNull()
    // Still the page, whole.
    expect(response.headers.getSetCookie().length).toBeGreaterThan(0)
  })

  // An editor previewing: rendered for them, kept for nobody - neither the
  // published copy served to them, nor theirs served to the next visitor.
  test('is rendered fresh and private in draft mode, and leaves the kept copy as it was', async () => {
    const h = handler({ 'app/page': 60 })
    const expires = Math.floor(Date.now() / 1000) + 600
    const cookie = `rsc-draft=${expires}.${await signFor('draft-mode', String(expires))}`

    calledAs = []
    expect((await h(new Request('https://fixture.test/')))!.headers.get('cache-control')).toStartWith('public')

    const draft = (await h(new Request('https://fixture.test/', { headers: { cookie } })))!

    expect(draft.headers.get('cache-control')).toBe('private, no-store')
    expect(draft.headers.get('x-rsc-kit')).toBe('rendered')
    expect(draft.headers.get('etag')).toBeNull()
    expect(draft.headers.get('cdn-cache-control')).toBeNull()
    // Rendered for the editor, with their session - not as nobody.
    expect(calledAs).toEqual([true, false])

    expect((await h(new Request('https://fixture.test/')))!.headers.get('x-rsc-kit')).toBe('cached')
  })

  test('that said notFound() leaves its judgement for the 404 the entry renders', async () => {
    const request = new Request('https://fixture.test/no-such-collection')
    const answer = await handler({ 'app/[collection]/page': 60 })(request)

    expect(answer).toBeNull()
    expect(cachingOf(request)).toMatchObject({ revalidate: 60, refused: null })
  })

  test('whose navigation turned out to be not-found.tsx is kept no longer than a 404', async () => {
    // The payload is a 200 carrying notFound() as a row, which the browser's
    // boundary turns into not-found.tsx: the status line cannot say so.
    const response = (await handler({ 'app/[collection]/page': 300 })(navigation('/no-such-collection')))!

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe(
      'public, max-age=0, s-maxage=60, stale-while-revalidate=60, stale-if-error=60',
    )
    expect(response.headers.get('cdn-cache-control')).toBe('max-age=60, stale-while-revalidate=60, stale-if-error=60')
  })

  test('a page without it is answered as it always was', async () => {
    const response = (await handler({})(new Request('https://fixture.test/')))!

    expect(response.headers.get('cache-control')).toBe('private, max-age=0, must-revalidate')
    expect(response.headers.get('cache-status')).toBeNull()
  })
})

describe("the answer's headers", () => {
  test('keep a 404 for a minute at most, and a page for its own time', () => {
    expect(publicCacheControl(300, 404)).toBe(
      'public, max-age=0, s-maxage=60, stale-while-revalidate=60, stale-if-error=60',
    )
    expect(publicCacheControl(30, 404)).toBe(
      'public, max-age=0, s-maxage=30, stale-while-revalidate=60, stale-if-error=60',
    )
    expect(publicCacheControl(300, 200)).toBe(
      'public, max-age=0, s-maxage=300, stale-while-revalidate=86400, stale-if-error=86400',
    )
    expect(cdnCacheControl(300, 404)).toBe('max-age=60, stale-while-revalidate=60, stale-if-error=60')
    expect(cdnCacheControl(30, 404)).toBe('max-age=30, stale-while-revalidate=60, stale-if-error=60')
    expect(cdnCacheControl(300, 200)).toBe('max-age=300, stale-while-revalidate=86400, stale-if-error=86400')
  })

  test('never leave a CDN-Cache-Control a private answer was given on the way', async () => {
    const entry = { revalidate: 60, path: '/', refused: 'cookies' }
    const page = new Response('<p>', { headers: { 'Content-Type': 'text/html', 'CDN-Cache-Control': 'max-age=600' } })
    const response = await finishCacheable(new Request('https://fixture.test/'), page, entry)

    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('cdn-cache-control')).toBeNull()
  })

  test("keep not-found.tsx's payload, answered 200 for the router, as briefly as its document", async () => {
    const entry = { revalidate: 300, path: '/gone', refused: null }
    const payload = new Response('0:null', { headers: { 'Content-Type': 'text/x-component' } })
    const kept = await finishCacheable(new Request('https://fixture.test/gone'), payload, entry, () => true)

    expect(kept.status).toBe(200)
    expect(kept.headers.get('cache-control')).toBe(
      'public, max-age=0, s-maxage=60, stale-while-revalidate=60, stale-if-error=60',
    )
  })

  test('never make a redirect, a 5xx or a page carrying a CSP nonce public', async () => {
    const entry = { revalidate: 60, path: '/', refused: null }
    const request = new Request('https://fixture.test/')
    const html = { 'Content-Type': 'text/html' }

    const redirect = await finishCacheable(request, new Response(null, { status: 307, headers: { Location: '/x' } }), {
      ...entry,
    })
    const failed = await finishCacheable(request, new Response('x', { status: 500, headers: html }), { ...entry })
    const nonce = await finishCacheable(
      request,
      new Response('x', { headers: { ...html, 'Content-Security-Policy': "script-src 'nonce-abc'" } }),
      { ...entry },
    )

    expect(redirect.headers.get('cache-status')).toContain('detail=status')
    expect(failed.headers.get('cache-status')).toContain('detail=status')
    expect(nonce.headers.get('cache-status')).toContain('detail=nonce')
  })
})

describe('the tags it read', () => {
  const entry = () => ({ revalidate: 60, path: '/posts/1', refused: null })
  const page = () => new Response('<h1>Post</h1>', { headers: { 'Content-Type': 'text/html' } })
  const post = cache(async (id: number) => ({ id }), {
    key: 'test.post',
    revalidate: 60,
    tags: (id) => ['posts', `post:${id}`],
  })

  test('go on the kept answer as Cache-Tag, once each, so a CDN can purge it when one changes', async () => {
    const request = new Request('https://fixture.test/posts/1')
    const kept = await withRequest(request, async () => {
      renderAsNobody()
      await post(1)
      await post(1)

      return finishCacheable(request, page(), entry())
    })

    expect(kept.headers.get('cache-control')).toContain('public')
    expect(kept.headers.get('cache-tag')).toBe('posts,post:1')
  })

  test('are not collected in a page rendered per request, which no CDN keeps', async () => {
    const request = new Request('https://fixture.test/posts/1')
    const tags = await withRequest(request, async () => {
      await post(1)

      return cacheTagsRead()
    })

    expect(tags).toEqual([])
  })

  test('are not sent on a page that was sent private', async () => {
    const request = new Request('https://fixture.test/posts/1')
    const sent = await withRequest(request, async () => {
      renderAsNobody()
      await post(1)

      return finishCacheable(
        request,
        new Response('x', { headers: { 'Content-Type': 'text/html', 'Set-Cookie': 'a=1' } }),
        entry(),
      )
    })

    expect(sent.headers.get('cache-control')).toBe('private, no-store')
    expect(sent.headers.get('cache-tag')).toBeNull()
  })

  // Each tells one visitor from another as surely as a cookie does, and a
  // prefetch shares its kept copy with the visit after it.
  test.each([
    ['requestClientIp()', () => void requestClientIp()],
    ['requestFromCrawler()', () => void requestFromCrawler()],
    ['prefetching()', () => void prefetching()],
  ])('a page that asked %s is not kept for everyone', async (_name, ask) => {
    const request = new Request('https://fixture.test/posts/1')
    const sent = await withRequest(request, async () => {
      renderAsNobody()
      ask()

      return finishCacheable(request, page(), entry())
    })

    expect(sent.headers.get('cache-control')).toBe('private, no-store')
  })

  test('the engine asking how to deliver to a crawler is not the page asking', async () => {
    const request = new Request('https://fixture.test/posts/1', { headers: { 'User-Agent': 'Googlebot/2.1' } })
    const sent = await withRequest(request, async () => {
      renderAsNobody()
      expect(deliveringToCrawler()).toBe(true)

      return finishCacheable(request, page(), entry())
    })

    expect(sent.headers.get('cache-control')).toContain('public')
  })

  test('leave out one the header cannot carry, rather than split it', () => {
    expect(cacheTagHeader(['posts', 'a,b', 'with space', 'post:1'])).toBe('posts,post:1')
    expect(cacheTagHeader([])).toBeNull()
  })
})

describe('the value', () => {
  const files = (sources: Record<string, string>) => {
    const root = join(import.meta.dir, '../../.tmp')

    mkdirSync(root, { recursive: true })

    const dir = mkdtempSync(join(root, 'revalidate-'))

    return Object.entries(sources).map(([name, src]) => {
      const file = join(dir, name)

      mkdirSync(join(file, '..'), { recursive: true })
      writeFileSync(file, src)

      return file
    })
  }

  test('is the smallest across the layouts and the page, and 0 anywhere means per request', () => {
    expect(
      revalidateOf(
        files({ 'layout.tsx': 'export const revalidate = 300', 'page.tsx': 'export const revalidate = 60' }),
      ),
    ).toEqual({ revalidate: 60 })
    expect(
      revalidateOf(files({ 'layout.tsx': 'export const revalidate = 0', 'page.tsx': 'export const revalidate = 60' })),
    ).toEqual({})
    expect(revalidateOf(files({ 'page.tsx': 'export default function Page() {}' }))).toEqual({})
  })

  test('must be a number the build can read', () => {
    expect(() => revalidateOf(files({ 'page.tsx': 'export const revalidate = MINUTE' }))).toThrow('number of seconds')
  })

  test('is read from the code, not from prose, comments or strings that quote it', () => {
    const prose = [
      '// export const revalidate = soon',
      'const quoted = "export const revalidate = never";',
      'export default function Page() {',
      '  return <p>A page with <code>export const revalidate = 60</code> is rendered again at most</p>',
      '}',
    ].join('\n')

    expect(revalidateOf(files({ 'page.tsx': prose }))).toEqual({})
    expect(revalidateOf(files({ 'page.tsx': `${prose}\nexport const revalidate: number = 1_800 as const` }))).toEqual({
      revalidate: 1800,
    })
    expect(() => revalidateOf(files({ 'page.tsx': `${prose}\nexport const revalidate = 60 * 5` }))).toThrow(
      'Found: 60 * 5',
    )
  })

  test('prerender = false anywhere above a revalidate page leaves it to its first visit', () => {
    expect(
      prerenderOf(
        files({ 'layout.tsx': 'export const prerender = false', 'page.tsx': 'export const revalidate = 60' }),
      ),
    ).toEqual({ prerender: false })
    expect(
      prerenderOf(
        files({
          'layout.tsx': 'export const prerender = true',
          'page.tsx': 'export const revalidate = 60\nexport const prerender = false',
        }),
      ),
    ).toEqual({ prerender: false })
    expect(prerenderOf(files({ 'page.tsx': 'export const revalidate = 60\nexport const prerender = true' }))).toEqual(
      {},
    )
    expect(prerenderOf(files({ 'page.tsx': 'export const revalidate = 60' }))).toEqual({})
  })

  test('prerender must be a literal, and only means something beside revalidate', () => {
    expect(() =>
      prerenderOf(files({ 'page.tsx': 'export const revalidate = 60\nexport const prerender = process.env.X' })),
    ).toThrow('true or false')
    expect(() => prerenderOf(files({ 'page.tsx': 'export const prerender = false' }))).toThrow('connection()')
  })
})

describe("the engine's own copy", () => {
  const calls = async (h: (request: Request) => Promise<Response | null>, request: () => Request) => {
    calledAs = []
    const response = (await h(request()))!

    return { response, calls: calledAs.length }
  }

  test('serves the second request without a render, and says how old it is', async () => {
    const h = handler({ 'app/page': 60 })
    const first = await calls(h, () => new Request('https://fixture.test/'))
    const second = await calls(h, () => new Request('https://fixture.test/'))

    expect(first.calls).toBeGreaterThan(0)
    expect(first.response.headers.get('x-rsc-kit')).toBe('rendered')
    expect(second.calls).toBe(0)
    expect(second.response.headers.get('x-rsc-kit')).toBe('cached')
    expect(second.response.headers.get('age')).toBe('0')
    expect(second.response.headers.get('cache-control')).toBe(first.response.headers.get('cache-control'))
    expect(second.response.headers.get('etag')).toBe(first.response.headers.get('etag'))
    expect(await second.response.text()).toContain('Ada</h1>')
  })

  test('compresses the kept copy once, to the bytes it would send uncompressed', async () => {
    const h = handler({ 'app/page': 60 })
    const gzip = () => new Request('https://fixture.test/', { headers: { 'Accept-Encoding': 'gzip' } })

    await h(gzip())

    const plain = await (await h(new Request('https://fixture.test/')))!.text()
    const first = (await h(gzip()))!
    const held = compressedHeld().entries
    const second = (await h(gzip()))!

    expect(first.headers.get('x-rsc-kit')).toBe('cached')
    expect(first.headers.get('content-encoding')).toBe('gzip')
    expect(second.headers.get('etag')).toBe(first.headers.get('etag'))
    expect(compressedHeld().entries).toBe(held)

    const a = new Uint8Array(await first.arrayBuffer())
    const b = new Uint8Array(await second.arrayBuffer())

    expect(Buffer.from(b).equals(Buffer.from(a))).toBe(true)
    expect(gunzipSync(a).toString()).toBe(plain)
  })

  test('answers 304 from the kept copy', async () => {
    const h = handler({ 'app/page': 60 })
    const etag = (await h(new Request('https://fixture.test/')))!.headers.get('etag')!
    const again = (await h(new Request('https://fixture.test/', { headers: { 'If-None-Match': etag } })))!

    expect(again.status).toBe(304)
    expect(again.headers.get('x-rsc-kit')).toBe('cached')
    expect(again.headers.get('cdn-cache-control')).toBe(
      'max-age=60, stale-while-revalidate=86400, stale-if-error=86400',
    )
  })

  test('keeps a document and each navigation payload apart', async () => {
    const h = handler({ 'app/page': 60 })

    await h(new Request('https://fixture.test/'))
    const payload = (await h(navigation('/')))!

    expect(payload.headers.get('content-type')).toContain('text/x-component')
    expect(payload.headers.get('x-rsc-kit')).toBe('rendered')
    expect((await h(navigation('/')))!.headers.get('x-rsc-kit')).toBe('cached')
  })

  test('never keeps a page it sent private', async () => {
    const h = handler({ 'app/writes/page': 60 })

    await h(new Request('https://fixture.test/writes'))
    const again = (await h(new Request('https://fixture.test/writes')))!

    expect(again.headers.get('x-rsc-kit')).toBe('rendered')
    expect(again.headers.get('cache-control')).toBe('private, no-store')
  })

  test('renders once for a burst of requests nobody has kept yet', async () => {
    const one = await calls(handler({ 'app/page': 60 }), () => new Request('https://fixture.test/'))
    const h = handler({ 'app/page': 60 })

    calledAs = []
    const answers = await Promise.all(Array.from({ length: 10 }, () => h(new Request('https://fixture.test/'))))

    expect(calledAs.length).toBe(one.calls)
    expect(answers.filter((a) => a!.headers.get('x-rsc-kit') === 'cached').length).toBe(9)
  })

  test('a burst for a page it did not keep renders side by side, not one behind another', async () => {
    const pages = createPageCache(pageMemoryStore())
    const request = new Request('https://fixture.test/')
    const privately = () =>
      new Response('<p>mine</p>', { headers: { 'Content-Type': 'text/html', 'Cache-Control': 'private, no-store' } })
    let running = 0
    let most = 0
    const render = async () => {
      running++
      most = Math.max(most, running)
      await new Promise((resolve) => setTimeout(resolve, 20))
      running--

      const answer = privately()

      await pages.keep('k', answer)

      return answer
    }

    // The first burst cannot know: one leads, the rest wait for it.
    const first = await Promise.all(Array.from({ length: 5 }, () => pages.once('k', render)))

    expect(first.filter((run) => run.led).length).toBe(1)
    expect(await pages.lookup('k', request)).toBeNull()

    // The next one does: its first render kept nothing.
    most = 0

    const second = await Promise.all(Array.from({ length: 5 }, () => pages.once('k', render)))

    expect(second.every((run) => run.led)).toBe(true)
    expect(most).toBe(5)
  })

  test('a page kept again after it was not is led by one render again', async () => {
    const pages = createPageCache(pageMemoryStore())
    const request = new Request('https://fixture.test/posts/1')
    const entry = { revalidate: 60, path: '/posts/1', refused: null }

    await pages.keep('k', new Response('<p>mine</p>', { headers: { 'Content-Type': 'text/html' } }))

    const kept = await withRequest(request, async () => {
      renderAsNobody()

      return finishCacheable(
        request,
        new Response('<h1>Post</h1>', { headers: { 'Content-Type': 'text/html' } }),
        entry,
      )
    })

    await pages.keep('k', kept)

    const runs = await Promise.all(
      Array.from({ length: 3 }, () => pages.once('k', () => new Promise((resolve) => setTimeout(resolve, 10)))),
    )

    expect(runs.filter((run) => run.led).length).toBe(1)
  })

  test('past revalidate, sends the stale copy at once and renders the next one behind it', async () => {
    const h = handler({ 'app/page': 60 })
    const start = Date.now()

    await h(new Request('https://fixture.test/'))

    try {
      setSystemTime(new Date(start + 61_000))
      calledAs = []

      const stale = (await h(new Request('https://fixture.test/')))!

      expect(stale.headers.get('x-rsc-kit')).toBe('cached')
      expect(Number(stale.headers.get('age'))).toBeGreaterThanOrEqual(60)

      // The render behind it: wait for the backend calls it makes, then the
      // next visitor gets the new copy.
      for (let i = 0; i < 100 && (await h(new Request('https://fixture.test/')))!.headers.get('age') !== '0'; i++) {
        await new Promise((resolve) => setTimeout(resolve, 10))
      }

      expect(calledAs.length).toBeGreaterThan(0)
      expect((await h(new Request('https://fixture.test/')))!.headers.get('age')).toBe('0')
    } finally {
      setSystemTime()
    }
  })

  test('is off when told, and where an edge in front keeps pages', async () => {
    const off = createRscHandler({
      engine: { ...engine, manifest: engine.manifest },
      manifest: {
        ...manifest,
        routes: manifest.routes.map((route: any) => ({
          ...route,
          revalidate: route.component === 'app/page' ? 60 : undefined,
        })),
      },
      pageCache: false,
    } as never)

    await off(new Request('https://fixture.test/'))
    expect((await off(new Request('https://fixture.test/')))!.headers.get('x-rsc-kit')).toBe('rendered')

    process.env.CDN_PURGE_URL = 'http://127.0.0.1:1/purge'

    try {
      const h = handler({ 'app/page': 60 })

      await h(new Request('https://fixture.test/'))
      expect((await h(new Request('https://fixture.test/')))!.headers.get('x-rsc-kit')).toBe('rendered')
    } finally {
      delete process.env.CDN_PURGE_URL
    }
  })
})

describe('a page that redirects', () => {
  const ask = (path: string) => new Request(`https://fixture.test${path}`)
  const moved = () => handler({ 'app/moved/[from]/page': 3600 })

  test('for good is public as the page would be, and answered from the kept copy', async () => {
    const h = moved()
    const first = (await h(ask('/moved/a')))!

    expect(first.status).toBe(308)
    expect(first.headers.get('location')).toBe('/now/a')
    expect(first.headers.get('cache-control')).toBe(
      'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400, stale-if-error=86400',
    )
    expect(first.headers.get('cache-tag')).toBe('redirects')

    const again = (await h(ask('/moved/a')))!

    expect(again.status).toBe(308)
    expect(again.headers.get('location')).toBe('/now/a')
    expect(again.headers.get('x-rsc-kit')).toBe('cached')
    expect(again.headers.get('etag')).not.toBe((await h(ask('/moved/b')))!.headers.get('etag'))
  })

  test('is asked again once the list it came from changed', async () => {
    const h = moved()

    await h(ask('/moved/a'))
    await versionSource().bump(['redirects'])

    expect((await h(ask('/moved/a')))!.headers.get('x-rsc-kit')).toBe('rendered')
  })

  test('for now, or after reading the visitor, is private', async () => {
    const h = moved()

    for (const [path, status, detail] of [
      ['/moved/for-now', 307, 'status'],
      ['/moved/mine', 308, 'cookies'],
    ] as const) {
      const answer = (await h(ask(path)))!

      expect(answer.status).toBe(status)
      expect(answer.headers.get('cache-control')).toBe('private, no-store')
      expect(answer.headers.get('cache-status')).toContain(`detail=${detail}`)
    }
  })

  test('keeps the campaign tags of a url that has them', async () => {
    const h = moved()

    await h(ask('/moved/a'))

    expect((await h(ask('/moved/a?utm_source=news')))!.headers.get('location')).toBe('/now/a?utm_source=news')
    expect((await h(ask('/moved/a')))!.headers.get('location')).toBe('/now/a')
  })

  test('without revalidate is not public', async () => {
    const answer = (await handler({})(ask('/moved/a')))!

    expect(answer.status).toBe(308)
    expect(answer.headers.get('cache-control') ?? '').not.toContain('public')
  })

  test("the host's own redirect off a trailing slash is not the page's answer", async () => {
    const answer = (await moved()(ask('/moved/a/?utm_source=news')))!

    expect(answer.status).toBe(308)
    expect(answer.headers.get('location')).toBe('/moved/a?utm_source=news')
    expect(answer.headers.get('cache-control') ?? '').not.toContain('public')
  })
})

describe('what a kept page is keyed on', () => {
  test('one copy for a query in any order', async () => {
    const h = handler({ 'app/page': 60 })

    await h(new Request('https://fixture.test/?b=2&a=1'))

    expect((await h(new Request('https://fixture.test/?a=1&b=2')))!.headers.get('x-rsc-kit')).toBe('cached')
  })

  test('a url with campaign tags is answered from the copy kept without them', async () => {
    const h = handler({ 'app/page': 60 })

    await h(new Request('https://fixture.test/'))

    expect((await h(new Request('https://fixture.test/?utm_source=news&gclid=1')))!.headers.get('x-rsc-kit')).toBe(
      'cached',
    )
  })

  // Its render saw the tags, and a copy per value is the store filling with
  // one page: what it renders is its own.
  test('but what a url with campaign tags renders is never kept', async () => {
    const h = handler({ 'app/page': 60 })

    await h(new Request('https://fixture.test/?utm_source=a'))

    expect((await h(new Request('https://fixture.test/?utm_source=a')))!.headers.get('x-rsc-kit')).toBe('rendered')
    expect((await h(new Request('https://fixture.test/')))!.headers.get('x-rsc-kit')).toBe('rendered')
  })
})

// The ?_rsc= key is a 32-bit hash, so headers of the sender's choosing can be
// searched for one that hashes to a real navigation's key - and a cache in
// front, keying on the url, keeps that answer as the navigation's. Only the
// values the router sends for the page are public.
describe("a payload whose headers are not the router's", () => {
  const keyed = (path: string, headers: Record<string, string>) =>
    new Request(`https://fixture.test${path}?_rsc=${payloadKey(headers)}`, { headers })

  test('is private: a made-up value, a chain no page has, a referer', async () => {
    const h = handler({ 'app/page': 60 })

    for (const headers of <Record<string, string>[]>[
      { 'X-RSC': 'anything at all' },
      { 'X-RSC': '1', 'X-RSC-Version': 'not this build' },
      { 'X-RSC': '1', 'X-RSC-Segments': 'app/layout,made/up/layout' },
      { 'X-RSC': '1', 'X-RSC-Segments': 'app/layout@x=1' },
      { 'X-RSC': '1', 'X-RSC-Segments': 'app/layout', 'X-RSC-Referer': '/whatever' },
    ]) {
      const response = (await h(keyed('/', headers)))!

      expect(response.headers.get('cache-control'), JSON.stringify(headers)).not.toStartWith('public')

      if (response.status === 200)
        expect(response.headers.get('cache-status'), JSON.stringify(headers)).toContain('detail=payload-shape')
    }
  })

  test('is judged on each header the router sends', () => {
    const ask = (headers: Record<string, string>) =>
      payloadRefusal(
        new Request('https://fixture.test/', { headers }),
        'v1',
        ['app/layout', 'app/[team]/layout@team=%22acme%22'],
        new Set(['app/layout,app/docs/layout']),
      )

    expect(ask({})).toBeNull()
    expect(ask({ 'X-RSC': '1', 'X-RSC-Version': 'v1', 'X-RSC-Not-Found': '1' })).toBeNull()
    expect(ask({ 'X-RSC': '1', 'X-RSC-Segments': 'app/layout,app/[team]/layout@team=%22acme%22' })).toBeNull()
    expect(ask({ 'X-RSC': '1', 'X-RSC-Segments': 'app/layout,app/docs/layout' })).toBeNull()

    expect(ask({ 'X-RSC': '1', 'X-RSC-Not-Found': 'please' })).toBe('payload-shape')
    expect(ask({ 'X-RSC': '1', 'X-RSC-Version': 'v2' })).toBe('payload-shape')
    expect(ask({ 'X-RSC': '1', 'X-RSC-Segments': 'app/layout,app/[team]/layout@team=%22globex%22' })).toBe(
      'payload-shape',
    )
    expect(ask({ 'X-RSC': '1', 'X-RSC-Segments': 'app/layout,app/[team]/layout@team=%22acme%22,app/x' })).toBe(
      'payload-shape',
    )
    expect(ask({ 'X-RSC': '1', 'X-RSC-Intercept': 'modal' })).toBe('payload-shape')
  })

  test("is public held as the router holds it: this page's chain, another page's whole chain, or none", async () => {
    const h = handler({ 'app/page': 60 })
    const other = manifest.routes.find((route: any) => route.layouts.length > 1).layouts.join(',')

    for (const headers of <Record<string, string>[]>[
      { 'X-RSC': '1' },
      { 'X-RSC': 'true', 'X-RSC-Segments': 'app/layout' },
      { 'X-RSC': '1', 'X-RSC-Segments': other },
    ]) {
      expect((await h(keyed('/', headers)))!.headers.get('cache-control'), JSON.stringify(headers)).toStartWith(
        'public',
      )
    }
  })
})

describe('a kept page and its tags', () => {
  // Versions this process keeps, so a test can say a tag changed; the
  // fixture's backend keeps its own, which only the backend can move.
  beforeAll(() => installVersionSource(memoryVersions()))
  afterAll(() => installVersionSource(null))

  const post = cache(async (id: number) => ({ id }), {
    key: 'test.kept-post',
    revalidate: 60,
    tags: (id) => ['kept-posts', `kept-post:${id}`],
  })
  const entry = () => ({ revalidate: 60, path: '/posts/1', refused: null })

  /** Render /posts/1 as a revalidate page would, reading post 1, and keep it. */
  const renderAndKeep = async (pages: ReturnType<typeof createPageCache>, between?: () => Promise<void>) => {
    const request = new Request('https://fixture.test/posts/1')
    const answer = await withRequest(request, async () => {
      renderAsNobody()
      await post(1)
      await between?.()

      return finishCacheable(
        request,
        new Response('<h1>Post</h1>', { headers: { 'Content-Type': 'text/html' } }),
        entry(),
      )
    })

    await pages.keep('k', answer)
  }

  test('is served until one of its tags changes, then rendered again', async () => {
    const pages = createPageCache(pageMemoryStore())

    await renderAndKeep(pages)
    expect(await pages.lookup('k', new Request('https://fixture.test/posts/1'))).not.toBeNull()

    await versionSource().bump(['kept-post:2'])
    expect(await pages.lookup('k', new Request('https://fixture.test/posts/1'))).not.toBeNull()

    await versionSource().bump(['kept-post:1'])
    expect(await pages.lookup('k', new Request('https://fixture.test/posts/1'))).toBeNull()
  })

  test('rendered while its tag changed, is kept but never served', async () => {
    const pages = createPageCache(pageMemoryStore())

    await renderAndKeep(pages, async () => {
      await versionSource().bump(['kept-posts'])
    })

    expect(await pages.lookup('k', new Request('https://fixture.test/posts/1'))).toBeNull()
  })

  test('past revalidate, is served stale for the same window a CDN is given, then rendered', async () => {
    const pages = createPageCache(pageMemoryStore())
    const request = () => new Request('https://fixture.test/posts/1')

    await renderAndKeep(pages)
    expect((await pages.lookup('k', request()))!.stale).toBe(false)

    const start = Date.now()

    try {
      setSystemTime(new Date(start + 61_000))
      expect((await pages.lookup('k', request()))!.stale).toBe(true)

      setSystemTime(new Date(start + (60 + 86_400) * 1000))
      expect(await pages.lookup('k', request())).toBeNull()
    } finally {
      setSystemTime()
    }
  })

  test('whose tag changed is never served stale', async () => {
    const pages = createPageCache(pageMemoryStore())
    const start = Date.now()

    await renderAndKeep(pages)
    await versionSource().bump(['kept-posts'])

    try {
      setSystemTime(new Date(start + 61_000))
      expect(await pages.lookup('k', new Request('https://fixture.test/posts/1'))).toBeNull()
    } finally {
      setSystemTime()
    }
  })

  test('is held as its headers and then its body, and an entry in any other shape is not served', async () => {
    const held = new Map<string, string>()
    const store = {
      get: (key: string) => held.get(key),
      set: (key: string, value: string) => void held.set(key, value),
    }
    const pages = createPageCache(store as never)
    const request = new Request('https://fixture.test/posts/1')
    // A body with newlines of its own, and one that looks like JSON.
    const body = '<h1>Post</h1>\n{"s":500}\n<p>end</p>'
    const answer = await withRequest(request, async () => {
      renderAsNobody()

      return finishCacheable(request, new Response(body, { headers: { 'Content-Type': 'text/html' } }), entry())
    })

    await pages.keep('k', answer)

    const raw = held.get('rsc-page|k')!

    expect(raw.slice(raw.indexOf('\n') + 1)).toBe(body)
    expect(await (await pages.lookup('k', request))!.response.text()).toBe(body)

    // As an older engine wrote it: the whole page as one JSON value.
    const head = JSON.parse(raw.slice(0, raw.indexOf('\n')))

    held.set('rsc-page|k', JSON.stringify({ ...head, b: body }))
    expect(await pages.lookup('k', request)).toBeNull()
  })

  test('in memory, holds no more than its byte budget, its keys counted in it', () => {
    const store = pageMemoryStore(12)

    store.set('a', '12345', 60)
    store.set('b', '12345', 60)
    store.set('c', '12345', 60)
    store.set('huge', 'x'.repeat(11), 60)

    expect(store.get('a')).toBeUndefined()
    expect(store.get('b')).toBe('12345')
    expect(store.get('c')).toBe('12345')
    expect(store.get('huge')).toBeUndefined()
  })

  // A 404 per made-up url is a few hundred bytes: under the byte budget, a
  // map that grew without end.
  test('in memory, holds no more than its count, least recently used first', () => {
    const store = pageMemoryStore(1_000_000, 2)

    store.set('a', '1', 60)
    store.set('b', '1', 60)
    store.get('a')
    store.set('c', '1', 60)

    expect(store.get('a')).toBe('1')
    expect(store.get('b')).toBeUndefined()
    expect(store.get('c')).toBe('1')
  })
})

describe("a revalidate page's build copy", () => {
  beforeAll(() => installVersionSource(memoryVersions()))
  afterAll(() => {
    installVersionSource(null)
    setSystemTime()
  })

  const built = Date.now()

  /** What `vite build` wrote for app/page, under its .isr names, as `read` serves it. */
  const copy = async (meta: Record<string, unknown> = {}) => {
    const files = new Map<string, string>([
      ['index.isr.html', '<html><body>built copy</body></html>'],
      ['index.isr.flight', 'whole payload'],
      ['index.isr.seg1.flight', 'payload below app/layout'],
      [
        'index.isr.json',
        JSON.stringify({
          revalidate: 60,
          builtAt: built,
          tags: [],
          version: await engine.buildId(),
          layouts: ['app/layout'],
          component: 'app/page',
          ...meta,
        }),
      ],
    ])

    return (name: string) => files.get(name) ?? null
  }

  const serving = async (meta: Record<string, unknown> = {}, options: Record<string, unknown> = {}) =>
    createRscHandler({
      engine: { ...engine, manifest: engine.manifest },
      manifest: {
        ...manifest,
        routes: manifest.routes.map((route: any) => ({
          ...route,
          revalidate: route.component === 'app/page' ? 60 : route.revalidate,
        })),
      },
      prerendered: await copy(meta),
      ...options,
    } as never)

  const at = (ms: number) => setSystemTime(new Date(built + ms))

  test("is the first visitor's answer, public, aged from the build", async () => {
    at(5_000)

    const response = (await (await serving())(new Request('https://fixture.test/')))!

    expect(await response.text()).toBe('<html><body>built copy</body></html>')
    expect(response.headers.get('x-rsc-kit')).toBe('cached')
    expect(response.headers.get('age')).toBe('5')
    expect(response.headers.get('cache-control')).toBe(
      'public, max-age=0, s-maxage=60, stale-while-revalidate=86400, stale-if-error=86400',
    )
    expect(response.headers.get('etag')).toMatch(/^"[0-9a-f]{24}"$/)
    expect(response.headers.get('content-type')).toContain('text/html')
  })

  test('answers a navigation with the payload for the layouts the client holds', async () => {
    at(5_000)

    const h = await serving()
    const below = (await h(navigation('/')))!

    expect(await below.text()).toBe('payload below app/layout')
    expect(below.headers.get('x-rsc-segment-depth')).toBe('1')
    expect(below.headers.get('content-type')).toContain('text/x-component')

    const fresh = { 'X-RSC': '1' }
    const whole = (await h(new Request(`https://fixture.test/?_rsc=${payloadKey(fresh)}`, { headers: fresh })))!

    expect(await whole.text()).toBe('whole payload')
  })

  test('answers 304 to a cache that holds it', async () => {
    at(5_000)

    const h = await serving()
    const etag = (await h(new Request('https://fixture.test/')))!.headers.get('etag')!
    const again = (await h(new Request('https://fixture.test/', { headers: { 'If-None-Match': etag } })))!

    expect(again.status).toBe(304)
  })

  test('past its revalidate, is sent once more and replaced behind the visitor', async () => {
    at(61_000)

    const h = await serving()
    const stale = (await h(new Request('https://fixture.test/')))!

    expect(await stale.text()).toContain('built copy')

    // The refresh runs behind it; the next visitor gets what it kept.
    for (let i = 0; i < 50; i++) {
      const next = (await h(new Request('https://fixture.test/')))!
      const body = await next.text()

      if (!body.includes('built copy')) {
        expect(body).toContain('Ada</h1>')

        return
      }

      await new Promise((resolve) => setTimeout(resolve, 20))
    }

    throw new Error('the build copy was never replaced')
  })

  test('past its revalidate and the stale window, is not sent at all', async () => {
    at((60 + 86_400) * 1000)

    expect(await (await (await serving())(new Request('https://fixture.test/')))!.text()).toContain('Ada</h1>')
  })

  test('is not sent once a tag it read changed after the build', async () => {
    at(5_000)
    await versionSource().bump(['isr-unrelated'])

    expect(
      await (await (await serving({ tags: ['isr-posts'] }))(new Request('https://fixture.test/')))!.text(),
    ).toContain('built copy')

    await versionSource().bump(['isr-posts'])

    expect(
      await (await (await serving({ tags: ['isr-posts'] }))(new Request('https://fixture.test/')))!.text(),
    ).toContain('Ada</h1>')
  })

  test("is another build's, and not sent", async () => {
    at(5_000)

    expect(
      await (await (await serving({ version: 'an-older-build' }))(new Request('https://fixture.test/')))!.text(),
    ).toContain('Ada</h1>')
  })

  test('is not an answer for a query the build never rendered', async () => {
    at(5_000)

    expect(await (await (await serving())(new Request('https://fixture.test/?page=2')))!.text()).not.toContain(
      'built copy',
    )
  })

  test('is not sent where the app turned the page cache off', async () => {
    at(5_000)

    expect(
      await (await (await serving({}, { pageCache: false }))(new Request('https://fixture.test/')))!.text(),
    ).toContain('Ada</h1>')
  })

  test('is never served at a url naming the file', async () => {
    at(5_000)

    const response = await (await serving())(new Request('https://fixture.test/index.isr'))

    expect(response === null || !(await response.text()).includes('built copy')).toBe(true)
  })
})
