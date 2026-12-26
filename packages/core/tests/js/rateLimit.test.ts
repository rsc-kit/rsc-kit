/**
 * Rate limits, and what they are not: a limit counts, it checks nobody, so an
 * action with only a limit is still one nobody declared.
 */

import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { actionStanding, createActionClient, limitOf, probeAction, refuse } from '../../src/action'
import { limiter, type LimitStore, memoryStore, rateLimited, visitorKey } from '../../src/rateLimit'
import { beginCheck, withRequest } from '../../src/request'

const open = createActionClient().public()
const by = () => 'ada'

/** A store two processes share, noting the keys it was given. */
function shared(): LimitStore & { keys: Set<string> } {
  const store = memoryStore()
  const keys = new Set<string>()

  return { ...store, keys, increment: (key, windowMs) => (keys.add(key), store.increment(key, windowMs)) }
}

describe('limiter', () => {
  test('lets max through a window, says how long to wait, and starts again', async () => {
    const limit = limiter({ name: 'a', max: 2, windowMs: 60, store: memoryStore() })

    expect(await limit.attempt('ada')).toEqual({ allowed: true, retryAfter: 0 })
    expect((await limit.attempt('ada')).allowed).toBe(true)
    expect(await limit.attempt('ada')).toEqual({ allowed: false, retryAfter: 1 })
    expect((await limit.attempt('bob')).allowed).toBe(true)

    await Bun.sleep(80)
    expect((await limit.attempt('ada')).allowed).toBe(true)
  })

  test('reset forgets one key', async () => {
    const limit = limiter({ name: 'a', max: 1, windowMs: 60_000, store: memoryStore() })

    await Promise.all([limit.attempt('ada'), limit.attempt('bob')])
    await limit.reset('ada')

    expect((await limit.attempt('ada')).allowed).toBe(true)
    expect((await limit.attempt('bob')).allowed).toBe(false)
  })

  test('two sharing a store count together under one name, apart under two', async () => {
    const store = shared()
    const one = limiter({ name: 'mail', max: 1, windowMs: 60_000, store })
    const two = limiter({ name: 'mail', max: 1, windowMs: 60_000, store })
    const other = limiter({ name: 'export', max: 1, windowMs: 60_000, store })

    expect((await one.attempt('ada')).allowed).toBe(true)
    expect((await two.attempt('ada')).allowed).toBe(false)
    expect((await other.attempt('ada')).allowed).toBe(true)
    expect([...store.keys]).toEqual(['mail:ada', 'export:ada'])
  })

  test('a full memory forgets the oldest key, and never refuses a new one', async () => {
    const limit = limiter({ name: 'a', max: 1, windowMs: 60_000, store: memoryStore(2) })

    for (const key of ['one', 'two', 'three']) expect((await limit.attempt(key)).allowed).toBe(true)

    expect((await limit.attempt('three')).allowed).toBe(false)
    expect((await limit.attempt('one')).allowed).toBe(true)
  })

  test('needs a store: counting in memory by default would hide where it does not hold', () => {
    expect(() => limiter({ name: 'a', max: 1, windowMs: 1000 } as never)).toThrow('The limiter "a" needs a store')
  })

  test('memoryStore() says once, on a Worker, that it limits next to nothing', async () => {
    const said: unknown[] = []
    const { warn } = console
    const { userAgent } = navigator
    const store = memoryStore()

    console.warn = (text) => void said.push(text)

    try {
      await store.increment('a', 1000)
      expect(said).toEqual([])

      Object.defineProperty(navigator, 'userAgent', { value: 'Cloudflare-Workers', configurable: true })
      await store.increment('a', 1000)
      await store.increment('a', 1000)
    } finally {
      console.warn = warn
      Object.defineProperty(navigator, 'userAgent', { value: userAgent, configurable: true })
    }

    expect(said).toEqual([expect.stringContaining('many isolates')])
  })

  test.each([
    { max: 0, windowMs: 1000 },
    { max: Number.NaN, windowMs: 1000 },
    { max: 5, windowMs: 0 },
  ])('%p is refused, since it would limit nothing or everyone', (given) => {
    expect(() => limiter({ name: 'a', ...given, store: memoryStore() })).toThrow('The limiter "a" needs a max')
  })
})

test('an IPv6 visitor is their /64', () => {
  expect(visitorKey('2001:db8:1:2:aaaa::1')).toBe(visitorKey('2001:0db8:1:2:bbbb:cccc:dddd:eeee'))
  expect(visitorKey('2001:db8:1:3::1')).not.toBe(visitorKey('2001:db8:1:2::1'))
  expect(visitorKey('::ffff:203.0.113.1')).toBe('203.0.113.1')
  expect(visitorKey(null)).toBe('unknown')
})

describe('rateLimited', () => {
  test('refuses one over with a 429 and its wait, before the handler', async () => {
    let ran = 0
    const run = open
      .use(rateLimited(limiter({ name: 'a', max: 1, windowMs: 3_600_000, store: memoryStore() }), by))
      .handler(async () => void ran++)

    await run()
    const refused = await run()

    expect(refused).toEqual({ serverError: 'Too many attempts. Try again in 60 minutes.' })
    expect(limitOf(refused)).toBe(3600)
    expect(ran).toBe(1)
  })

  test('counts by the context, and says what it is told to', async () => {
    const limit = limiter({ name: 'a', max: 1, windowMs: 60_000, store: memoryStore() })
    const as = (orgId: string) =>
      createActionClient()
        .use(({ next }) => next({ ctx: { orgId } }))
        .use(rateLimited(limit, ({ ctx }) => ctx.orgId, { message: (seconds) => `Wait ${seconds}.` }))
        .handler(async () => 'sent')

    expect(await as('one')()).toEqual({ data: 'sent' })
    expect(await as('two')()).toEqual({ data: 'sent' })
    expect(await as('one')()).toEqual({ serverError: 'Wait 60.' })
  })

  test('counts by the visitor when given no key', async () => {
    const store = shared()
    const run = open.use(rateLimited(limiter({ name: 'a', max: 1, windowMs: 60_000, store }))).handler(async () => 1)

    await withRequest({ headers: {}, ip: '203.0.113.1' } as never, () => run())

    expect([...store.keys]).toHaveLength(1)
    expect([...store.keys][0]).toStartWith('a:')
  })

  test("takes a limiter of the app's own", async () => {
    const theirs = { attempt: async (key: string) => ({ allowed: key !== 'ada', retryAfter: 30 }) }
    const refused = await open.use(rateLimited(theirs, by)).handler(async () => 1)()

    expect(refused).toEqual({ serverError: 'Too many attempts. Try again in 30 seconds.' })
    expect(limitOf(refused)).toBe(30)
  })

  test('input the schema refuses is not counted', async () => {
    const store = shared()
    const run = open
      .use(rateLimited(limiter({ name: 'a', max: 1, windowMs: 60_000, store }), by))
      .input(z.object({ title: z.string() }))
      .handler(async () => 1)

    await run({ title: 1 } as never)
    expect(store.keys.size).toBe(0)
  })

  test('checking a field is not an attempt', async () => {
    const store = shared()
    const run = open
      .use(rateLimited(limiter({ name: 'a', max: 1, windowMs: 60_000, store }), by))
      .handler(async () => 1)

    await withRequest({ headers: {} } as never, async () => {
      beginCheck(['title'])
      await run()
    })
    expect(store.keys.size).toBe(0)
  })

  test('is not a check of who is calling', async () => {
    const store = shared()
    const step = rateLimited(limiter({ name: 'a', max: 1, windowMs: 60_000, store }), by)
    const guard = createActionClient().use(async () => refuse('Sign in.'))

    expect(
      actionStanding(
        createActionClient()
          .use(step)
          .handler(async () => 1),
      ),
    ).toBe('undeclared')
    expect(actionStanding(open.use(step).handler(async () => 1))).toBe('public')
    expect(actionStanding(guard.use(step).handler(async () => 1))).toBe('guarded')

    // Nor does probing spend an attempt.
    expect(await probeAction(open.use(step).handler(async () => 1))).toBe('passed')
    expect(store.keys.size).toBe(0)
  })
})
