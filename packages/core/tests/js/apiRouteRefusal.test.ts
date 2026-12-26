// What an api route refuses with: its guard's refusal, its own, and its
// rateLimit's. One shape, json with a message, and the wait when there is one
// - a limit in a middleware.ts used to answer "Forbidden" with no Retry-After,
// and refuse() in a handler was a 500.

import { beforeEach, describe, expect, test } from 'bun:test'
import { refuse } from '../../src/action'
import { createRscHandler } from '../../src/host'
import type { RouteManifest } from '../../src/manifest'
import { checkRouteLimit, limiter, limitRoute, memoryStore, type RouteRateLimit } from '../../src/rateLimit'
import { assertServerRuntime } from './serverRuntime'

assertServerRuntime('apiRouteRefusal.test.ts')

const manifest = {
  version: 'b1',
  routes: [],
  intercepts: [],
  apis: ['open', 'guarded'].map((value) => ({
    name: `app/${value}/route`,
    segments: [{ type: 'static', value }],
    methods: ['GET', 'POST'],
    middleware: value === 'guarded' ? ['app/guarded/middleware'] : [],
  })),
} as unknown as RouteManifest

let guard = () => {}
let answer = () => Response.json('ok')
let rateLimit: RouteRateLimit | undefined
let ran = 0

const engine = {
  manifest: () => manifest,
  runRouteMiddleware: async () => guard(),
  // As the generated entry does it.
  async handleApiRoute(name: string, request: Request) {
    await limitRoute(name, { rateLimit, GET: answer, POST: answer }, request)
    ran++

    return answer()
  },
}

const handle = createRscHandler({ engine: engine as never })
const ask = async (path: string, method = 'POST', headers: Record<string, string> = {}, ip = '203.0.113.1') => {
  const request = new Request(`http://shop.test${path}`, { method, headers })

  Object.defineProperty(request, 'ip', { value: ip })

  const response = (await handle(request))!

  return [response.status, response.headers.get('Retry-After'), await response.json()]
}

beforeEach(() => {
  guard = () => {}
  answer = () => Response.json('ok')
  rateLimit = undefined
  ran = 0
})

const max = (n: number) => limiter({ name: 'x', max: n, windowMs: 60_000, store: memoryStore() })

describe('refuse()', () => {
  test('in a middleware.ts sends its message, status and wait', async () => {
    guard = () => refuse('Slow down.', undefined, { status: 429, retryAfter: 40 })

    expect(await ask('/guarded')).toEqual([429, '40', { message: 'Slow down.' }])
    expect(ran).toBe(0)
  })

  test('in a handler is the same answer, without the data only an action declares', async () => {
    answer = () => refuse('Sign in first.', { secret: 1 }, { status: 401 })

    expect(await ask('/open')).toEqual([401, null, { message: 'Sign in first.' }])
  })

  test('anything else thrown is still a failure', async () => {
    answer = () => {
      throw new Error('broken')
    }

    await expect(ask('/open')).rejects.toThrow('broken')
  })
})

describe('export const rateLimit', () => {
  test('counts its method by visitor, and refuses before the handler', async () => {
    rateLimit = { POST: max(2) }

    expect((await ask('/open'))[0]).toBe(200)
    expect((await ask('/open'))[0]).toBe(200)

    const [status, wait, body] = await ask('/open')

    expect(status).toBe(429)
    expect(Number(wait)).toBeGreaterThan(0)
    expect(body).toEqual({ message: `Too many attempts. Try again in ${wait} seconds.` })
    expect(ran).toBe(2)

    expect((await ask('/open', 'GET'))[0]).toBe(200)
    expect((await ask('/open', 'POST', {}, '203.0.113.2'))[0]).toBe(200)
  })

  test('counts by a key of its own, with a message of its own', async () => {
    rateLimit = {
      POST: { limit: max(1), key: (request) => request.headers.get('x-key') ?? 'none', message: () => 'Later.' },
    }

    expect((await ask('/open', 'POST', { 'x-key': 'a' }))[0]).toBe(200)
    expect((await ask('/open', 'POST', { 'x-key': 'b' }))[0]).toBe(200)
    expect((await ask('/open', 'POST', { 'x-key': 'a' }))[2]).toEqual({ message: 'Later.' })
  })

  test('a HEAD answered by GET counts as one', async () => {
    rateLimit = { GET: max(1) }

    await ask('/open', 'GET')

    const head = await handle(
      Object.defineProperty(new Request('http://shop.test/open', { method: 'HEAD' }), 'ip', { value: '203.0.113.1' }),
    )

    expect(head!.status).toBe(429)
  })

  test('one the guard turned away is not counted', async () => {
    rateLimit = { POST: max(1) }
    guard = () => refuse('No.', undefined, { status: 403 })
    await ask('/guarded')
    guard = () => {}

    expect((await ask('/guarded'))[0]).toBe(200)
  })

  test('one that would limit nothing is said', () => {
    const POST = () => {}

    expect(() => checkRouteLimit('app/a/route', { POST, rateLimit: { PUT: max(1) } })).toThrow('names PUT')
    expect(() => checkRouteLimit('app/a/route', { POST, rateLimit: max(1) })).toThrow('keyed by method')
    expect(() => checkRouteLimit('app/a/route', { POST, rateLimit: { POST: {} } })).toThrow('is not a limiter()')
  })
})
