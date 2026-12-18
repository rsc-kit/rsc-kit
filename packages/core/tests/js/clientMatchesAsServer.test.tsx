/**
 * The browser decides two things about a url before it asks the server -
 * whether a route.ts answers it, and which slot intercepts it - and each has
 * to come out as the server's own matcher would.
 *
 * Three ways they parted: a catch-all took one segment or more in the
 * browser and zero or more on the server, so a link to /api for
 * app/api/[...rest]/route.ts was prefetched as a page; an interceptor under a
 * directory spelled outside ASCII never matched, because the browser compared
 * it with the url's percent-encoding; and the browser took the first
 * interceptor listed where the server takes the most specific.
 */

import { registerDom } from './dom'

registerDom()

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  isApiRoute,
  prefetch,
  setApiRoutes,
  setCallServer,
  setDeserializer,
  setHeldLayouts,
  setInterceptManifest,
  setNavigateHandler,
  setRestoreHandler,
} from '../../src/js/navigate'
import { interceptManifest } from '../../src/vite'
import { matchIntercept } from '../../src/routing'
import type { RouteManifest, RouteSegment } from '../../src/manifest'

let sent: { url: string; slot: string | null }[] = []
const realFetch = globalThis.fetch

beforeEach(() => {
  sent = []
  history.replaceState({}, '', '/start')
  setDeserializer(async (stream: ReadableStream) => await new Response(stream).text())
  setCallServer(async () => null)
  setNavigateHandler(() => {})
  setRestoreHandler(() => false)
  setInterceptManifest([])
  setHeldLayouts([])
  setApiRoutes([])
  ;(globalThis as { fetch: unknown }).fetch = (input: unknown, init?: RequestInit) => {
    const headers = new Headers(init?.headers)

    sent.push({ url: new URL(String(input), 'https://example.test').pathname, slot: headers.get('X-RSC-Intercept') })

    return Promise.resolve(
      new Response('page', {
        headers: { 'Content-Type': 'text/x-component', 'X-RSC-Segment-Depth': '1', 'X-RSC-Layouts': '' },
      }),
    )
  }
})

afterEach(() => {
  ;(globalThis as { fetch: unknown }).fetch = realFetch
})

describe('a route.ts catch-all, as the browser reads it', () => {
  test('takes the url with nothing after it, as the server does', () => {
    setApiRoutes(['/api/[...rest]'])

    expect(isApiRoute('/api')).toBe(true)
    expect(isApiRoute('/api/')).toBe(true)
    expect(isApiRoute('/api/a/b')).toBe(true)
    expect(isApiRoute('/apix')).toBe(false)
    expect(isApiRoute('/')).toBe(false)
  })

  test('at the root, takes the root', () => {
    setApiRoutes(['/[...rest]'])

    expect(isApiRoute('/')).toBe(true)
    expect(isApiRoute('/a/b')).toBe(true)
  })
})

describe('an interceptor, as the browser picks it', () => {
  const s = (value: string): RouteSegment => ({ type: 'static', value })
  const p = (value: string): RouteSegment => ({ type: 'param', value })
  const all = (value: string): RouteSegment => ({ type: 'catchAll', value })

  async function slotFor(url: string): Promise<string | null> {
    sent = []
    prefetch(url)
    await new Promise((resolve) => setTimeout(resolve, 0))

    return sent.find((request) => request.url === new URL(url, 'https://example.test').pathname)?.slot ?? null
  }

  test('matches a directory spelled outside ASCII, as the server does', async () => {
    const intercepts = [{ segments: [s('café'), p('id')], slot: 'modal', component: 'app/@modal/(.)café/[id]/page' }]

    // The server, for the url the browser sends.
    expect(matchIntercept({ intercepts } as unknown as RouteManifest, '/caf%C3%A9/1', 'modal')).not.toBeNull()

    setInterceptManifest(interceptManifest(intercepts))
    expect(await slotFor('/café/1')).toBe('modal')
  })

  test('takes the most specific, as the server does, whatever order they were found in', async () => {
    const intercepts = [
      { segments: [s('posts'), all('rest')], slot: 'drawer', component: 'app/@drawer/(.)posts/[...rest]/page' },
      { segments: [s('posts'), p('slug')], slot: 'modal', component: 'app/@modal/(.)posts/[slug]/page' },
      { segments: [s('posts'), s('new')], slot: 'sheet', component: 'app/@sheet/(.)posts/new/page' },
    ]

    setInterceptManifest(interceptManifest(intercepts))
    expect(await slotFor('/posts/new')).toBe('sheet')
    expect(await slotFor('/posts/hello')).toBe('modal')
    expect(await slotFor('/posts/a/b')).toBe('drawer')
  })

  test("a url that is no percent-encoding of anything is no interceptor's", async () => {
    setInterceptManifest(interceptManifest([{ segments: [s('posts'), p('slug')], slot: 'modal' }]))

    expect(await slotFor('/posts/%E0%A4%A')).toBeNull()
  })
})
