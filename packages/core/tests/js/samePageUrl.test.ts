import { describe, expect, test } from 'bun:test'
import { interceptManifest, sameApiUrl, samePageUrl, unroutableSegment, urlSegments } from '../../src/vite'

const page = (component: string, segments: { type: 'static' | 'param' | 'catchAll' | 'host'; value: string }[]) => ({
  component,
  segments,
})

describe('two pages at one url', () => {
  test('a route group inside another is still the url its pages are at', () => {
    const said = samePageUrl([page('app/(home)/page', []), page('app/(preview)/(home)/page', [])])

    expect(said).toContain('app/(home)/page and app/(preview)/(home)/page are both the page at /')
  })

  test("a parameter's name does not make a different url", () => {
    const said = samePageUrl([
      page('app/posts/[id]/page', [
        { type: 'static', value: 'posts' },
        { type: 'param', value: 'id' },
      ]),
      page('app/(blog)/posts/[slug]/page', [
        { type: 'static', value: 'posts' },
        { type: 'param', value: 'slug' },
      ]),
    ])

    expect(said).toContain('both the page at /posts/[slug]')
  })

  test('different urls, a parameter beside a static segment, and a catch-all beside a parameter are fine', () => {
    expect(
      samePageUrl([
        page('app/(home)/page', []),
        page('app/(preview)/home/page', [{ type: 'static', value: 'home' }]),
        page('app/posts/new/page', [
          { type: 'static', value: 'posts' },
          { type: 'static', value: 'new' },
        ]),
        page('app/posts/[id]/page', [
          { type: 'static', value: 'posts' },
          { type: 'param', value: 'id' },
        ]),
        page('app/posts/[...rest]/page', [
          { type: 'static', value: 'posts' },
          { type: 'catchAll', value: 'rest' },
        ]),
      ]),
    ).toBeNull()
  })
})

describe('a url the router cannot give to one file', () => {
  test('a route.ts where a page is, and two route.ts in one place, are refused', () => {
    expect(
      sameApiUrl(
        [{ component: 'app/feed/page', segments: [{ type: 'static', value: 'feed' }] }],
        [{ name: 'app/(api)/feed/route', segments: [{ type: 'static', value: 'feed' }] }],
      ),
    ).toContain('app/feed/page and app/(api)/feed/route both answer /feed')
    expect(
      sameApiUrl(
        [],
        [
          {
            name: 'app/items/[id]/route',
            segments: [
              { type: 'static', value: 'items' },
              { type: 'param', value: 'id' },
            ],
          },
          {
            name: 'app/(v2)/items/[slug]/route',
            segments: [
              { type: 'static', value: 'items' },
              { type: 'param', value: 'slug' },
            ],
          },
        ],
      ),
    ).toContain('both answer /items/[slug]')
    expect(
      sameApiUrl(
        [{ component: 'app/page', segments: [] }],
        [{ name: 'app/api/route', segments: [{ type: 'static', value: 'api' }] }],
      ),
    ).toBeNull()
  })

  test('a directory after a catch-all, and an optional catch-all, are refused by name', () => {
    expect(
      unroutableSegment([
        {
          file: 'app/files/[...path]/edit/page',
          segments: [
            { type: 'static', value: 'files' },
            { type: 'catchAll', value: 'path' },
            { type: 'static', value: 'edit' },
          ],
        },
      ]),
    ).toContain('put the catch-all last')
    // What [[...rest]] was built as: a parameter for one segment, named [...rest].
    expect(
      unroutableSegment([{ file: 'app/docs/[[...rest]]/page', segments: [{ type: 'param', value: '[...rest]' }] }]),
    ).toContain('optional catch-all')
    expect(
      unroutableSegment([
        {
          file: 'app/files/[...path]/page',
          segments: [
            { type: 'static', value: 'files' },
            { type: 'catchAll', value: 'path' },
          ],
        },
      ]),
    ).toBeNull()
  })

  // [__proto__] set the params object's prototype instead of a value, and
  // [constructor] is on every object, so a layout asking for it was told yes.
  test('a parameter named for a key every object has is refused by name', () => {
    for (const name of ['__proto__', 'constructor', 'prototype']) {
      expect(
        unroutableSegment([
          {
            file: `app/x/[${name}]/page`,
            segments: [
              { type: 'static', value: 'x' },
              { type: 'param', value: name },
            ],
          },
        ]),
      ).toContain(`[${name}]`)
      expect(
        unroutableSegment([
          {
            file: `app/x/[...${name}]/page`,
            segments: [
              { type: 'static', value: 'x' },
              { type: 'catchAll', value: name },
            ],
          },
        ]),
      ).toContain('Rename it')
    }
  })

  test('a parameter named twice is refused, since the first value would be lost', () => {
    expect(
      unroutableSegment([
        {
          file: 'app/p/[id]/[id]/page',
          segments: [
            { type: 'static', value: 'p' },
            { type: 'param', value: 'id' },
            { type: 'param', value: 'id' },
          ],
        },
      ]),
    ).toContain('names the parameter id twice')
    expect(
      unroutableSegment([
        {
          file: 'app/p/[id]/[...id]/page',
          segments: [
            { type: 'static', value: 'p' },
            { type: 'param', value: 'id' },
            { type: 'catchAll', value: 'id' },
          ],
        },
      ]),
    ).toContain('twice')
    expect(
      unroutableSegment([
        {
          file: 'app/p/[id]/[slug]/page',
          segments: [
            { type: 'static', value: 'p' },
            { type: 'param', value: 'id' },
            { type: 'param', value: 'slug' },
          ],
        },
      ]),
    ).toBeNull()
  })
})

describe('the interceptors the client is told about', () => {
  const matches = (segments: { type: string; value: string }[], url: string) =>
    new RegExp(interceptManifest([{ segments: segments as never, slot: 'modal' }])[0].pattern).test(url)

  test('a catch-all takes every segment, and a name is matched as it is written', () => {
    const docs = [
      { type: 'static', value: 'docs' },
      { type: 'catchAll', value: 'path' },
    ]

    expect(matches(docs, '/docs/a/b')).toBe(true)
    expect(matches(docs, '/docs')).toBe(true)
    expect(matches(docs, '/docsx')).toBe(false)
    // [post-id] was a character class out of order: it threw on every navigation.
    expect(
      matches(
        [
          { type: 'static', value: 'u' },
          { type: 'param', value: 'post-id' },
        ],
        '/u/7',
      ),
    ).toBe(true)
    expect(matches([{ type: 'static', value: 'a.b' }], '/aXb')).toBe(false)
    expect(matches([{ type: 'static', value: 'a.b' }], '/a.b/')).toBe(true)
  })

  // The client takes the first that matches, the server the most specific.
  test('most specific first, as the server ranks them', () => {
    const listed = interceptManifest([
      {
        segments: [
          { type: 'static', value: 'posts' },
          { type: 'param', value: 'slug' },
        ] as never,
        slot: 'modal',
      },
      {
        segments: [
          { type: 'static', value: 'posts' },
          { type: 'catchAll', value: 'rest' },
        ] as never,
        slot: 'drawer',
      },
      {
        segments: [
          { type: 'static', value: 'posts' },
          { type: 'static', value: 'new' },
        ] as never,
        slot: 'sheet',
      },
    ])

    expect(listed.map((entry) => entry.slot)).toEqual(['sheet', 'modal', 'drawer'])
  })
})

describe('the url an interceptor replaces', () => {
  const url = (file: string) =>
    '/' +
    urlSegments(file)
      .map((s) => (s.type === 'static' ? s.value : `[${s.value}]`))
      .join('/')

  test('starts where its marker says: here, a segment up, or the root', () => {
    expect(url('app/feed/@modal/(.)photo/[id]/page')).toBe('/feed/photo/[id]')
    // Both were /feed/photo/[id] and /dashboard/settings/photo/[id]: urls the app does not have.
    expect(url('app/feed/@modal/(..)photo/[id]/page')).toBe('/photo/[id]')
    expect(url('app/dashboard/settings/@drawer/(...)photo/[id]/page')).toBe('/photo/[id]')
    expect(url('app/a/b/c/@modal/(..)(..)photo/page')).toBe('/a/photo')
    // A group is not a segment, so it is not a level either.
    expect(url('app/(shop)/feed/@modal/(..)photo/page')).toBe('/photo')
  })
})
