/**
 * The request the page hydrates from, and what happens when it fails.
 *
 * A PPR route's shell is real HTML with a 200, so a page whose payload never
 * arrives looks like it loaded and then sits on its Suspense fallbacks for
 * good. Nothing else is watching this request — which is why every branch here
 * has to say something.
 */

import { registerDom } from './dom'

registerDom()

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { bootPayload, fetchPagePayload } from '../../src/js/pagePayload'
import { isReachable, reportReachable } from '../../src/js/onlineStore'

let announced: Array<{ scope: string; error: unknown }> = []
let logged: unknown[] = []
let originalError: typeof console.error

function listen(e: Event) {
  announced.push((e as CustomEvent).detail)
}

beforeEach(() => {
  announced = []
  logged = []
  reportReachable(true)
  window.addEventListener('rsc-client-error', listen)
  originalError = console.error
  console.error = (...args: unknown[]) => logged.push(args)
})

afterEach(() => {
  window.removeEventListener('rsc-client-error', listen)
  console.error = originalError
})

const ok = () => Promise.resolve(new Response('flight', { status: 200, headers: { 'X-RSC-Layouts': 'app/layout' } }))

describe('fetching the page payload', () => {
  test('returns the response when the server answers', async () => {
    const res = await fetchPagePayload('/docs/rsc', ok as unknown as typeof fetch)

    expect(res.headers.get('X-RSC-Layouts')).toBe('app/layout')
    expect(announced).toEqual([])
  })

  test('asks for the url it was given', async () => {
    // Which is not always the page's own: an exported build points payloads at
    // a file of their own, since a static host cannot act on the header.
    const seen: string[] = []
    const spy = ((url: string) => {
      seen.push(url)

      return ok()
    }) as unknown as typeof fetch

    await fetchPagePayload('/docs/rsc/index.rsc', spy)

    expect(seen).toEqual(['/docs/rsc/index.rsc'])
  })

  test("a stored payload's asset is a plain GET, as its preload was, so the preloaded answer is used", async () => {
    let init: { headers?: Record<string, string> } | undefined
    const spy = ((_u: string, given: { headers?: Record<string, string> }) => {
      init = given

      return ok()
    }) as unknown as typeof fetch

    await fetchPagePayload('/assets/_rsc/0123456789abcdef.rsc', spy, false)

    expect(init?.headers).toBeUndefined()
  })

  test('sends the header that distinguishes a payload from a page', async () => {
    let headers: Record<string, string> = {}
    const spy = ((_u: string, init: { headers: Record<string, string> }) => {
      headers = init.headers

      return ok()
    }) as unknown as typeof fetch

    await fetchPagePayload('/docs/rsc', spy)

    expect(headers['X-RSC']).toBe('1')
  })

  test('a server that answers badly is reported, and reachable', async () => {
    // A 500 is a server that answered. Marking the app offline for it would
    // be wrong, and useOffline reads this.
    const failing = (() => Promise.resolve(new Response('', { status: 500 }))) as unknown as typeof fetch

    await expect(fetchPagePayload('/docs/rsc', failing)).rejects.toThrow('500')

    expect(isReachable()).toBe(true)
    expect(announced).toHaveLength(1)
    expect(announced[0].scope).toBe('the server could not render this page')
    expect(logged).toHaveLength(1)
  })

  test('a request nothing answers marks the app offline', async () => {
    const offline = (() => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch

    await expect(fetchPagePayload('/docs/rsc', offline)).rejects.toThrow('Failed to fetch')

    expect(isReachable()).toBe(false)
    expect(announced[0].scope).toBe('could not fetch the page payload')
  })

  test('a success after a failure marks it reachable again', async () => {
    const offline = (() => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch

    await fetchPagePayload('/docs/rsc', offline).catch(() => {})
    expect(isReachable()).toBe(false)

    await fetchPagePayload('/docs/rsc', ok as unknown as typeof fetch)

    expect(isReachable()).toBe(true)
  })

  test('the failure is rethrown, not swallowed', async () => {
    // Reporting without rethrowing would let hydration carry on and hand the
    // Flight decoder a body that is not Flight.
    const failing = (() => Promise.resolve(new Response('', { status: 503 }))) as unknown as typeof fetch
    let reached = false

    try {
      await fetchPagePayload('/docs/rsc', failing)
      reached = true
    } catch {
      // expected
    }

    expect(reached).toBe(false)
  })
})

describe('a boot payload whose connection breaks', () => {
  const TEXT = '0:"one"\n1:"two"\n2:"three"\n'
  const at = (n: number) => new TextEncoder().encode(TEXT).slice(0, n)
  /** The first `n` bytes, then the failure Safari reports for the rest. */
  const broken = (n: number) => {
    let sent = false

    return new Response(
      new ReadableStream({
        pull(controller) {
          if (sent) return controller.error(new TypeError('Load failed'))
          sent = true
          controller.enqueue(at(n))
        },
      }),
    )
  }
  const answering = (...answers: Array<Response | Error>) => {
    const asked: RequestInit[] = []
    const impl = (async (_url: string, init: RequestInit) => {
      asked.push(init)
      const answer = answers.shift()!

      if (answer instanceof Error) throw answer

      return answer
    }) as unknown as typeof fetch

    return { asked, impl }
  }
  const now = async () => {}

  test('a stored one goes on from where it broke, however often, past the cache', async () => {
    const { asked, impl } = answering(broken(5), broken(12), new Error('offline'), new Response(TEXT))
    const response = await bootPayload('/assets/_rsc/a.rsc', true, impl, now)

    expect(await response.text()).toBe(TEXT)
    expect(asked).toHaveLength(4)
    expect(asked[0].cache).toBeUndefined()
    expect(asked[1].cache).toBe('reload')
  })

  test('a stored one that breaks again before the point it had reached repeats nothing', async () => {
    const { impl } = answering(broken(12), broken(5), new Response(TEXT))

    expect(await (await bootPayload('/assets/_rsc/a.rsc', true, impl, now)).text()).toBe(TEXT)
  })

  test('a stored one nothing answered at first is asked for again', async () => {
    const { impl } = answering(new TypeError('Load failed'), new Response('', { status: 503 }), new Response(TEXT))

    expect(await (await bootPayload('/assets/_rsc/a.rsc', true, impl, now)).text()).toBe(TEXT)
    expect(isReachable()).toBe(true)
  })

  test("a page's own render is not continued by another: its body stays pending, never failed", async () => {
    sessionStorage.setItem(`rsc-kit:reloaded:${window.location.href}`, String(Date.now()))
    const { asked, impl } = answering(broken(5))
    const reader = (await bootPayload('/docs/rsc', false, impl, now)).body!.getReader()

    expect((await reader.read()).value).toEqual(at(5))
    const next = await Promise.race([
      reader.read().then(
        () => 'read',
        () => 'failed',
      ),
      new Promise((resolve) => setTimeout(() => resolve('pending'), 50)),
    ])

    expect(next).toBe('pending')
    expect(asked).toHaveLength(1)
    sessionStorage.clear()
  })
})
