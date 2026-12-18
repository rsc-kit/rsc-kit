/**
 * The worker against a stand-in origin and cache: what it does where the edge
 * contract says what an edge does, and the origin being wrong or away is the
 * case under test. `bun test tests`.
 */

import { beforeEach, expect, spyOn, test } from 'bun:test'
import worker from '../worker'

const BUILD = 'b1'
const MARKER = { v: 2, build: BUILD, shells: ['/dashboard'], static: ['/about'], nonceShells: ['/secure'] }
const SHELL = '<!DOCTYPE html><html><body>SHELL'

let entries: Map<string, Response>
let calls: Request[]
let page: (path: string) => unknown
let resume: (request: Request) => Response | Promise<Response>

beforeEach(() => {
  // The worker reports a failed resume; the failures here are on purpose.
  spyOn(console, 'error').mockImplementation(() => {})

  entries = new Map()
  calls = []
  page = () => ({ v: 2, build: BUILD, html: SHELL, state: '' })
  resume = () => new Response('<p>HOLES</p>', { headers: { 'Content-Type': 'text/html', 'Edge-Build': BUILD } })

  Object.assign(globalThis, {
    caches: {
      default: {
        match: async (key: Request) => entries.get(key.url)?.clone(),
        put: async (key: Request, response: Response) => void entries.set(key.url, response),
        delete: async (key: Request) => entries.delete(key.url),
      },
    },
  })
})

/** One visit, with everything the worker left for afterwards finished. */
async function visit(path: string, init: { marker?: unknown; method?: string } = {}) {
  const pending: Promise<unknown>[] = []
  const env = {
    EDGE_TOKEN: 'token',
    EDGE_MARKER: init.marker === null ? undefined : JSON.stringify(init.marker ?? MARKER),
    ORIGIN_SERVICE: {
      fetch: async (request: Request) => {
        calls.push(request)

        const url = new URL(request.url)

        if (url.pathname === '/_edge/page') return Response.json(page(url.searchParams.get('path')!))
        if (url.pathname === '/_edge/resume') return resume(request)

        return new Response('ORIGIN', { headers: { 'Content-Type': 'text/html' } })
      },
    },
  }
  const request = new Request(`https://example.com${path}`, { method: init.method, headers: { Accept: 'text/html' } })
  const response = await worker.fetch(request, env, {
    waitUntil: (work: Promise<unknown>) => void pending.push(work),
  } as never)
  const text = await response.text()

  await Promise.all(pending)

  return {
    response,
    text,
    asked: calls
      .splice(0)
      .map((call) => `${call.method} ${new URL(call.url).pathname}`)
      .sort(),
  }
}

test('a miss goes to the origin and warms, and the hit is the shell with its holes', async () => {
  expect((await visit('/dashboard')).asked).toEqual(['GET /_edge/page', 'GET /dashboard'])

  const hit = await visit('/dashboard')

  expect(hit.text).toBe(`${SHELL}<p>HOLES</p>`)
  expect(hit.asked).toEqual(['POST /_edge/resume'])
})

test('a resume that fails ends the page at the shell and evicts it', async () => {
  for (const failure of [
    () => Promise.reject(new Error('the origin is away')),
    () => new Response('no', { status: 500, headers: { 'Content-Type': 'text/html', 'Edge-Build': BUILD } }),
    () => new Response('<p>OLD</p>', { headers: { 'Content-Type': 'text/html', 'Edge-Build': 'b0' } }),
    () =>
      new Response(new ReadableStream({ pull: (controller) => controller.error(new Error('cut off')) }), {
        headers: { 'Content-Type': 'text/html', 'Edge-Build': BUILD },
      }),
  ]) {
    await visit('/dashboard')
    expect(entries.size).toBe(1)

    resume = failure

    // Read to the end without throwing: the stream closed, it did not error.
    expect((await visit('/dashboard')).text).toBe(SHELL)
    expect(entries.size).toBe(0)

    resume = () => new Response('', { headers: { 'Content-Type': 'text/html', 'Edge-Build': BUILD } })
  }
})

test('a HEAD is answered from the shell without a resume', async () => {
  await visit('/dashboard')

  const head = await visit('/dashboard', { method: 'HEAD' })

  expect(head.response.headers.get('Cache-Control')).toBe('private, no-store')
  expect(head.text).toBe('')
  expect(head.asked).toEqual([])
})

test('a marker in a version it does not know sends every request to the origin', async () => {
  for (const marker of [{ ...MARKER, v: 3 }, 'not a marker']) {
    expect((await visit('/dashboard', { marker })).asked).toEqual(['GET /dashboard'])
    expect((await visit('/about', { marker })).asked).toEqual(['GET /about'])
  }

  expect(entries.size).toBe(0)
})

test('the cache is keyed by release, so a new marker never meets an old entry', async () => {
  await visit('/dashboard')

  page = () => ({ v: 2, build: 'b2', html: `${SHELL} 2`, state: '' })

  expect((await visit('/dashboard', { marker: { ...MARKER, build: 'b2' } })).asked).toEqual([
    'GET /_edge/page',
    'GET /dashboard',
  ])
  expect(entries.size).toBe(2)
})

test('a nonce shell gets a new nonce each response, in its policy and on the resume', async () => {
  const seen: string[] = []

  page = () => ({
    v: 2,
    build: BUILD,
    html: SHELL,
    state: '',
    nonce: '{edge-nonce}',
    headers: { 'Content-Security-Policy': "script-src 'nonce-{edge-nonce}'" },
  })
  resume = (request) => {
    seen.push(request.headers.get('Edge-Nonce')!)

    return new Response('', { headers: { 'Content-Type': 'text/html', 'Edge-Build': BUILD } })
  }

  await visit('/secure')

  const first = await visit('/secure')
  const second = await visit('/secure')

  expect(seen[0]).toMatch(/^[A-Za-z0-9+/]{22}==$/)
  expect(seen[1]).not.toBe(seen[0])
  expect(first.response.headers.get('Content-Security-Policy')).toBe(`script-src 'nonce-${seen[0]}'`)
  expect(second.response.headers.get('Content-Security-Policy')).toBe(`script-src 'nonce-${seen[1]}'`)
})

test('a page answer it cannot trust is not kept', async () => {
  for (const answer of [
    { v: 3, build: BUILD, html: SHELL, state: '' },
    { v: 2, build: BUILD, html: SHELL, state: '', nonce: '{other}' },
    { v: 2, build: BUILD, html: SHELL, state: '', nonce: '{edge-nonce}', complete: true },
  ]) {
    page = () => answer

    await visit('/secure')
    expect(entries.size).toBe(0)
  }
})

test("a pattern's shell is kept per path, so each carries the refresh the origin wrote for it, and the marked url is the origin's", async () => {
  const marker = { ...MARKER, shells: ['/docs/[slug]'] }
  const refresh = (path: string) => `<noscript><meta http-equiv="refresh" content="0;url='${path}?_nojs=1'"></noscript>`

  page = (path) => ({ v: 2, build: BUILD, html: `${SHELL}<!--$?-->${refresh(path)}`, state: '' })

  for (const path of ['/docs/a', '/docs/b']) await visit(path, { marker })

  expect((await visit('/docs/a', { marker })).text).toBe(`${SHELL}<!--$?-->${refresh('/docs/a')}<p>HOLES</p>`)
  expect((await visit('/docs/b', { marker })).text).toBe(`${SHELL}<!--$?-->${refresh('/docs/b')}<p>HOLES</p>`)

  const marked = await visit('/docs/a?_nojs=1', { marker })

  expect(marked.text).toBe('ORIGIN')
  expect(marked.asked).toEqual(['GET /docs/a'])
})
