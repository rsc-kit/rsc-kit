/**
 * `vite dev`'s render badge: what it says about a page, and where the facts
 * come from. The words are the feature - a badge that names a verdict the
 * build never reached is worse than none - so the cases pin them.
 */

import { describe, expect, test } from 'bun:test'
import { describeRender, readReason, type DevRenderFacts } from '../../src/devRenderReport'
import { cacheVerdict, observeRender, pathOf } from '../../src/devRenders'
import { cache, withCache } from '../../src/cache'
import { asGuard, connection, cookies, prefetching, searchParams, withRequest } from '../../src/request'
import type { RouteManifest } from '../../src/manifest'

const page = { component: 'app/dashboard/page', unlisted: false }

const facts = (over: Partial<DevRenderFacts>): DevRenderFacts => ({
  path: '/dashboard',
  route: page,
  reads: [],
  cache: null,
  status: 200,
  streaming: false,
  ...over,
})

describe('reasons', () => {
  test('a read names the accessor and the component', () => {
    expect(readReason('cookies() in Header')).toBe('reads cookies() in Header')
    expect(readReason('searchParams')).toBe('reads searchParams')
    expect(readReason('connection() in Clock')).toBe('calls connection() in Clock')
  })
})

describe('describeRender', () => {
  test('a page that read nothing is stored whole, as a rule and not as a verdict', () => {
    const report = describeRender(facts({}))

    expect(report).toMatchObject({ kind: 'stored', mark: '○', label: 'Stored whole', file: 'app/dashboard/page' })
    expect(report.reasons).toEqual(['reads nothing a build cannot answer'])
    expect(report.production).toContain("within the build's 2 s budget")
    expect(report.basis).toContain('Seen in this dev render')
  })

  test('a page that read the request is not stored whole, with each read and where', () => {
    const report = describeRender(facts({ reads: ['cookies() in Header', 'searchParams in Results'] }))

    expect(report).toMatchObject({ kind: 'shell', mark: '◐', label: 'Not stored whole' })
    expect(report.reasons).toEqual(['reads cookies() in Header', 'reads searchParams in Results'])
    expect(report.production).toContain('<Suspense>')
    expect(report.production).toContain('fails the build')
  })

  test('a stored page under middleware says the middleware still runs', () => {
    const report = describeRender(facts({ route: { ...page, guarded: true }, guardReads: ['headers() in middleware'] }))

    expect(report.kind).toBe('stored')
    expect(report.reasons).toEqual([
      'reads nothing a build cannot answer',
      'its middleware.ts still runs on every request, before the stored page is sent',
    ])
  })

  test('a read a build answers plainly is not a reason the page is not stored', () => {
    const report = describeRender(
      facts({ reads: ['prefetching() in Guard', 'requestClientIp()', 'requestFromCrawler() in Page'] }),
    )

    expect(report.kind).toBe('stored')
  })

  test('a [param] route that lists no urls says so beside the rest', () => {
    const report = describeRender(facts({ route: { ...page, unlisted: true }, reads: ['cookies() in Header'] }))

    expect(report.reasons.at(-1)).toBe(
      'a [param] route with no generateStaticParams: whatever reads its params streams too',
    )
  })

  test('a revalidate page kept by a shared cache is a judgement, not a rule', () => {
    const report = describeRender(facts({ route: { ...page, revalidate: 60 }, cache: { kept: true, detail: null } }))

    expect(report).toMatchObject({
      kind: 'kept',
      label: 'Kept 60 s',
      reasons: ['revalidate: 60'],
    })
    expect(report.basis).toContain('same check production makes')
  })

  test('a revalidate page says the build renders it, unless it opted out', () => {
    const kept = (route: Record<string, unknown>) =>
      describeRender(facts({ route: { ...page, revalidate: 60, ...route }, cache: { kept: true, detail: null } }))
        .production

    expect(kept({})).toContain('Rendered at build')
    expect(kept({ prerender: false })).toContain('first visit (export const prerender = false)')
    expect(kept({ unlisted: true })).toContain('generateStaticParams')
  })

  test('a revalidate page sent private for a read says the build will refuse it, and the way out', () => {
    const report = describeRender(
      facts({
        route: { ...page, revalidate: 60 },
        cache: { kept: false, detail: 'cookies' },
        reads: ['cookies() in Header'],
      }),
    )

    expect(report.production).toContain('`vite build`')
    expect(report.production).toContain('export const prerender = false')
  })

  test('a revalidate page sent private names the read the check refused it for', () => {
    const report = describeRender(
      facts({
        route: { ...page, revalidate: 60 },
        cache: { kept: false, detail: 'cookies' },
        reads: ['searchParams', 'cookies() in Header'],
      }),
    )

    expect(report).toMatchObject({
      kind: 'private',
      mark: 'ƒ',
      label: 'Private',
      reasons: ['revalidate: 60', 'reads cookies() in Header'],
    })
  })

  test('a revalidate page refused for something that is not a read says what', () => {
    const report = describeRender(
      facts({ route: { ...page, revalidate: 60 }, cache: { kept: false, detail: 'set-cookie' } }),
    )

    expect(report.reasons).toEqual(['revalidate: 60', 'the answer set a cookie'])
  })

  test('still streaming, and never seen, are said', () => {
    expect(describeRender(facts({ streaming: true })).basis).toContain('the reads so far')
    expect(describeRender(facts({ unseen: true }))).toMatchObject({ kind: 'none', label: 'Not seen yet' })
    expect(describeRender(facts({ route: null, status: 404 }))).toMatchObject({ kind: 'none', label: 'No page' })
  })
})

describe('devRenders', () => {
  test('a path is remembered without its trailing slash', () => {
    expect(pathOf('/')).toBe('/')
    expect(pathOf('/docs/')).toBe('/docs')
    expect(pathOf('/docs')).toBe('/docs')
  })

  test("a revalidate page's verdict is read off its headers", () => {
    expect(
      cacheVerdict(
        new Headers({ 'Cache-Status': 'rsc-kit; fwd=bypass; detail=cookies', 'Cache-Control': 'private, no-store' }),
      ),
    ).toEqual({
      kept: false,
      detail: 'cookies',
    })
    expect(cacheVerdict(new Headers({ 'Cache-Control': 'public, s-maxage=60' }))).toEqual({ kept: true, detail: null })
    expect(cacheVerdict(new Headers({ 'Cache-Control': 'private, no-store' }))).toBeNull()
  })

  const manifest = (): RouteManifest =>
    ({
      routes: [
        {
          component: 'app/dashboard/page',
          segments: [{ type: 'static', value: 'dashboard' }],
          layouts: [],
          loadings: [],
          middleware: [],
          slots: {},
          sections: [],
          staticParams: false,
        },
      ],
    }) as unknown as RouteManifest

  const ask = async (path: string) =>
    (await (
      await observeRender(
        new Request(`http://app.test/_rsc/dev/render?path=${path}`),
        async () => new Response(null),
        manifest,
      )
    ).json()) as {
      label: string
      reasons: string[]
    }

  // Named as components are, since the reads are named after their callers.
  async function Header() {
    await cookies()
  }

  async function Clock() {
    await connection()
  }

  test('a render is observed through to the end of its body, reads under a boundary included', async () => {
    const request = new Request('http://app.test/dashboard')
    const served = await observeRender(
      request,
      () =>
        withRequest(request, async () => {
          await Header()
          await Clock()
          prefetching()

          // What a component under a boundary reads, after the headers have gone.
          const body = new ReadableStream<Uint8Array>({
            async pull(controller) {
              await withRequest(request, async () => {
                await searchParams()
              })
              controller.enqueue(new TextEncoder().encode('<html></html>'))
              controller.close()
            },
          })

          return new Response(body, { headers: { 'Content-Type': 'text/html' } })
        }),
      manifest,
    )

    await served.text()

    const report = await ask('/dashboard/')

    expect(report.label).toBe('Not stored whole')
    expect(report.reasons).toEqual(['reads cookies() in Header', 'calls connection() in Clock', 'reads searchParams'])
  })

  const serve = async (render: () => Promise<void>) => {
    const request = new Request('http://app.test/dashboard')
    const served = await observeRender(
      request,
      () =>
        withRequest(request, () =>
          withCache(async () => {
            await render()

            return new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } })
          }),
        ),
      manifest,
    )

    await served.text()

    return await ask('/dashboard')
  }

  test("what middleware reads is not the page's", async () => {
    const report = await serve(async () => {
      await asGuard(() => Header())
    })

    expect(report.label).toBe('Stored whole')
  })

  test('a session the middleware looked up is still a read of the page that asks for it again', async () => {
    const session = cache(async () => {
      await cookies()
    })

    async function Greeting() {
      await session()
    }

    const report = await serve(async () => {
      await asGuard(() => session())
      await Greeting()
    })

    expect(report.label).toBe('Not stored whole')
    expect(report.reasons).toEqual(['reads cookies() in Greeting'])
  })

  test('an answer that is not a page is not remembered as one', async () => {
    const request = new Request('http://app.test/dashboard')

    await observeRender(
      request,
      async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } }),
      manifest,
    )

    expect((await ask('/dashboard')).label).toBe('Not stored whole')
  })

  test('a url with no page route says so', async () => {
    expect((await ask('/nowhere')).label).toBe('No page')
  })
})
