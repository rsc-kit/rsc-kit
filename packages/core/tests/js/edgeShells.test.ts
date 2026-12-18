/**
 * Which pages `.output/edge.json` tells an edge it may serve from a cached
 * shell: patterns, never a guarded page, never one an edge cannot match.
 */

import { describe, expect, test } from 'bun:test'
import {
  edgeGuarded,
  edgeShells,
  edgeStatic,
  MAX_SHELLS,
  MAX_STATIC,
  edgeMarker,
  matchesPattern,
} from '../../src/edgeShells'
import type { RouteSegment } from '../../src/manifest'

const s = (value: string): RouteSegment => ({ type: 'static', value })
const p = (value: string): RouteSegment => ({ type: 'param', value })
const all = (value: string): RouteSegment => ({ type: 'catchAll', value })
const route = (
  component: string,
  segments: RouteSegment[],
  guards: { middleware?: string[]; hostMiddleware?: string[] } = {},
) => ({
  component,
  segments,
  ...guards,
})
const shell = (component: string) => ({ type: 'shell', component })

describe('edgeShells', () => {
  test('lists the pattern of each page with a shell, / for the index', () => {
    const routes = [
      route('app/page', []),
      route('app/dashboard/page', [s('dashboard')]),
      route('app/[team]/[app]/page', [p('team'), p('app')]),
      route('app/docs/[...slug]/page', [s('docs'), all('slug')]),
    ]
    const results = routes.map((r) => shell(r.component))

    expect(edgeShells(results, routes).shells).toEqual(['/', '/[team]/[app]', '/dashboard', '/docs/[...slug]'])
  })

  test('a page stored whole, or rendered per request, is not a shell', () => {
    const routes = [route('app/about/page', [s('about')]), route('app/live/page', [s('live')])]

    expect(
      edgeShells(
        [
          { type: 'frozen', component: 'app/about/page' },
          { type: 'dynamic', component: 'app/live/page' },
        ],
        routes,
      ).shells,
    ).toEqual([])
  })

  test('a guarded page is left out, by a middleware.ts or by the host', () => {
    const routes = [
      route('app/admin/page', [s('admin')], { middleware: ['app/admin/middleware'] }),
      route('app/billing/page', [s('billing')], { hostMiddleware: ['auth'] }),
      route('app/open/page', [s('open')]),
    ]

    expect(
      edgeShells(
        routes.map((r) => shell(r.component)),
        routes,
      ).shells,
    ).toEqual(['/open'])
  })

  test('route groups and slots are already out of the segments; one pattern is listed once', () => {
    const routes = [route('app/(shop)/cart/page', [s('cart')])]

    expect(edgeShells([shell('app/(shop)/cart/page'), shell('app/(shop)/cart/page')], routes).shells).toEqual(['/cart'])
  })

  test('a page bound from the host, and an optional catch-all, cannot be matched by path and are left out', () => {
    const routes = [
      route('app/[domain]/page', [{ type: 'host', value: 'domain' }]),
      route('app/shop/[[...rest]]/page', [s('shop'), p('[...rest]')]),
    ]

    expect(
      edgeShells(
        routes.map((r) => shell(r.component)),
        routes,
      ).shells,
    ).toEqual([])
  })

  test('a pattern of exactly 200 bytes is listed, and a longer one is left out and said', () => {
    const fits = 'x'.repeat(199)
    const long = 'y'.repeat(200)
    const routes = [route(`app/${fits}/page`, [s(fits)]), route(`app/${long}/page`, [s(long)])]
    const { shells, left } = edgeShells(
      routes.map((r) => shell(r.component)),
      routes,
    )

    expect(shells).toEqual([`/${fits}`])
    expect(left[0]).toContain('over 200 bytes')
  })

  test(`at most ${MAX_SHELLS}, the shallowest kept, and the rest are said`, () => {
    const deep = route('app/a/b/c/page', [s('a'), s('b'), s('c')])
    const routes = [deep, ...Array.from({ length: MAX_SHELLS }, (_, i) => route(`app/p${i}/page`, [s(`p${i}`)]))]
    const { shells, left } = edgeShells(
      routes.map((r) => shell(r.component)),
      routes,
    )

    expect(shells).toHaveLength(MAX_SHELLS)
    expect(shells).not.toContain('/a/b/c')
    expect(left).toEqual([`1 past the shallowest ${MAX_SHELLS}`])
  })
})

describe('edgeMarker', () => {
  test("the contract v1 marker, with this framework's own payload requests to bypass", () => {
    expect(edgeMarker('b7c1e0f4', [], [])).toEqual({
      v: 2,
      build: 'b7c1e0f4',
      shells: [],
      static: [],
      bypass: { headers: ['X-RSC'], cookies: ['rsc-draft'] },
    })
  })

  test('under a policy the shells are nonceShells, for an edge that mints a nonce, and shells is empty', () => {
    expect(edgeMarker('b7c1e0f4', [], ['/about'], ['/pricing'])).toMatchObject({
      shells: [],
      static: ['/about'],
      nonceShells: ['/pricing'],
    })
  })
})

const frozen = (component: string, url: string) => ({ type: 'frozen', component, url })

describe('edgeStatic', () => {
  test('lists each frozen page as the path it was rendered at, never a pattern', () => {
    const routes = [route('app/page', []), route('app/posts/[slug]/page', [s('posts'), p('slug')])]
    const results = [
      frozen('app/page', '/'),
      frozen('app/posts/[slug]/page', '/posts/a'),
      frozen('app/posts/[slug]/page', '/posts/b'),
    ]

    expect(edgeStatic(results, routes, []).static).toEqual(['/', '/posts/a', '/posts/b'])
  })

  test('leaves out a guarded page of either kind, a host-bound one, and anything not frozen', () => {
    const routes = [
      route('app/admin/page', [s('admin')], { middleware: ['app/admin/middleware'] }),
      route('app/billing/page', [s('billing')], { hostMiddleware: ['auth'] }),
      route('app/[domain]/page', [{ type: 'host', value: 'domain' } as RouteSegment]),
      route('app/feed/page', [s('feed')]),
    ]
    const results = [
      frozen('app/admin/page', '/admin'),
      frozen('app/billing/page', '/billing'),
      frozen('app/[domain]/page', '/'),
      { type: 'shell', component: 'app/feed/page', url: '/feed' },
    ]

    expect(edgeStatic(results, routes, []).static).toEqual([])
  })

  test('decodes once, and leaves out a path a listed shell pattern matches', () => {
    const routes = [route('app/[w]/page', [p('w')]), route('app/posts/[slug]/page', [s('posts'), p('slug')])]
    const results = [frozen('app/[w]/page', '/%C3%BCber'), frozen('app/posts/[slug]/page', '/posts/a')]

    expect(edgeStatic(results, routes, ['/posts/[slug]']).static).toEqual(['/über'])
  })

  test('a path with no contract form is left out: an encoded slash', () => {
    const routes = [route('app/[w]/page', [p('w')])]

    expect(edgeStatic([frozen('app/[w]/page', '/a%2Fb')], routes, []).static).toEqual([])
  })

  test('over the cap, the shallowest are kept and the rest named', () => {
    const routes = [route('app/[a]/page', [p('a')]), route('app/x/[a]/page', [s('x'), p('a')])]
    const results = [
      ...Array.from({ length: MAX_STATIC }, (_, i) => frozen('app/x/[a]/page', `/x/${i}`)),
      frozen('app/[a]/page', '/top'),
    ]
    const { static: listed, left } = edgeStatic(results, routes, [])

    expect(listed).toHaveLength(MAX_STATIC)
    expect(listed).toContain('/top')
    expect(left.join()).toContain('past the shallowest')
  })
})

describe('edgeGuarded', () => {
  test('names the outermost middleware above each page it kept out, with how many', () => {
    const routes = [
      route('app/a/page', [s('a')], { middleware: ['app/middleware', 'app/a/middleware'] }),
      route('app/b/page', [s('b')], { middleware: ['app/middleware'] }),
      route('app/c/page', [s('c')], { hostMiddleware: ['auth'] }),
      route('app/d/page', [s('d')]),
    ]
    const results = [
      frozen('app/a/page', '/a'),
      shell('app/b/page'),
      frozen('app/c/page', '/c'),
      frozen('app/d/page', '/d'),
    ]

    expect(edgeGuarded(results, routes)).toEqual(['app/middleware (2)', "the host's auth (1)"])
  })

  test('a page that would not have been listed anyway is not counted', () => {
    const routes = [route('app/a/page', [s('a')], { middleware: ['app/middleware'] })]

    expect(edgeGuarded([{ type: 'dynamic', component: 'app/a/page' }], routes)).toEqual([])
  })
})

describe('matchesPattern', () => {
  // The renderer's catch-all binds nothing as readily as something: /docs is
  // app/docs/[...slug]'s page with slug empty, and / is app/[...slug]'s. An
  // edge told "one or more" sent those to the origin while the build listed
  // the pattern for them.
  test('a final catch-all matches zero segments, as the renderer does', () => {
    expect(matchesPattern('/docs/[...slug]', '/docs')).toBe(true)
    expect(matchesPattern('/docs/[...slug]', '/docs/a')).toBe(true)
    expect(matchesPattern('/docs/[...slug]', '/docs/a/b')).toBe(true)
    expect(matchesPattern('/[...slug]', '/')).toBe(true)
    expect(matchesPattern('/[...slug]', '/a/b')).toBe(true)
  })

  test('and still nothing beside its prefix, or with an empty segment', () => {
    expect(matchesPattern('/docs/[...slug]', '/docsx')).toBe(false)
    expect(matchesPattern('/docs/[...slug]', '/')).toBe(false)
    expect(matchesPattern('/docs/[...slug]', '/docs/a//b')).toBe(false)
    expect(matchesPattern('/posts/[slug]', '/posts')).toBe(false)
  })

  test('the example worker and the conformance script match the same way', () => {
    const { readFileSync } = require('node:fs') as typeof import('node:fs')
    const root = new URL('../../../../', import.meta.url)

    for (const file of ['examples/cloudflare-edge-worker/worker.ts', 'scripts/edge-conformance.mjs']) {
      expect(readFileSync(new URL(file, root), 'utf8')).toContain("(path === '/' ? [] : have.slice(i)).every(Boolean)")
    }
  })
})
