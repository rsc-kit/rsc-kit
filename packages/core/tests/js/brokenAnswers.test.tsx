/**
 * A connection that breaks part way through an answer.
 *
 * React takes a tree at its first row, so what breaks after that used to
 * reject inside the page on screen: the error page, or a fallback for ever.
 * The page stays, and is asked for again until all of it comes.
 */

import { registerDom } from './dom'

registerDom()

import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  navigate,
  refreshUntil,
  setCallServer,
  setDeserializer,
  setHeldHandlers,
  setHeldLayouts,
  setInterceptManifest,
  setNavigateHandler,
  setRestoreHandler,
  unbroken,
  watchHistory,
} from '../../src/js/navigate'
import { inlinePayload } from '../../src/js/inlinePayload'
import { reportReachable } from '../../src/js/onlineStore'

const realFetch = globalThis.fetch
const realTimeout = globalThis.setTimeout
const headers = { 'Content-Type': 'text/x-component', 'X-RSC-Segment-Depth': '0', 'X-RSC-Layouts': '' }

// As at boot: before any page has been entered.
watchHistory()

let shown: unknown[] = []
let asked: string[] = []
let pauses: number[] = []
let dropped = 0
let lateErrors: unknown[] = []
let answer: (url: string, signal?: AbortSignal) => Response | Promise<Response>

const whole = (text: string) => new Response(text, { headers })

function dropsPartway(error: unknown = new TypeError('network error')): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('part'))
        realTimeout(() => controller.error(error), 5)
      },
    }),
    { headers },
  )
}

const tick = (ms = 30) => new Promise((resolve) => realTimeout(resolve, ms))

/** The tree at the first row, the rest read behind it, as React's decoder does. */
async function decode(stream: ReadableStream): Promise<string> {
  const reader = stream.getReader()
  const { value } = await reader.read()

  void (async () => {
    while (!(await reader.read()).done);
  })().catch((error) => lateErrors.push(error))

  return new TextDecoder().decode(value)
}

beforeEach(() => {
  shown = []
  asked = []
  pauses = []
  dropped = 0
  lateErrors = []
  ;(window as { __rsc_hydrated?: boolean }).__rsc_hydrated = true
  reportReachable(true)
  history.replaceState({}, '', '/orders')
  setDeserializer(decode as never)
  setCallServer(async () => null)
  setNavigateHandler((tree) => shown.push(tree))
  setRestoreHandler(() => false)
  setHeldHandlers(
    () => false,
    () => void dropped++,
  )
  setInterceptManifest([])
  setHeldLayouts([])
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    asked.push(new URL(url, 'http://x').pathname)

    return answer(url, init?.signal ?? undefined)
  }) as never
  // Long waits pass at once, and are written down.
  globalThis.setTimeout = ((fn: () => void, ms = 0, ...rest: unknown[]) => {
    if (ms >= 1000) pauses.push(ms)

    return realTimeout(fn, ms >= 1000 ? 1 : ms, ...rest)
  }) as never
})

afterEach(async () => {
  globalThis.setTimeout = realTimeout
  await tick()
  globalThis.fetch = realFetch
})

test('a navigation cut off part way keeps the page, and asks until all of it comes', async () => {
  let times = 0

  answer = () => {
    times++
    if (times === 1) return dropsPartway()
    if (times === 2) throw new TypeError('Failed to fetch')
    // A refresh that breaks too is not shown in part.
    if (times === 3) return dropsPartway()

    return whole('all of it')
  }

  await navigate('/orders/2' as never)
  expect(shown).toEqual(['part'])
  await tick(100)

  expect(shown).toEqual(['part', 'all of it'])
  expect(lateErrors).toEqual([])
  expect(pauses.slice(0, 3)).toEqual([1000, 2000, 4000])
})

test('a server that is down meanwhile does not take the page away', async () => {
  let times = 0

  answer = () => {
    times++
    if (times === 1) return dropsPartway()
    if (times === 2)
      return new Response('<h1>Bad gateway</h1>', { status: 502, headers: { 'Content-Type': 'text/html' } })

    return whole('all of it')
  }

  await navigate('/orders/3' as never)
  await tick(100)

  expect(shown).toEqual(['part', 'all of it'])
  expect(window.location.pathname).toBe('/orders/3')
})

test('a break before there is anything to show is still a failure', async () => {
  const broken = new ReadableStream<Uint8Array>({
    start: (controller) => controller.error(new TypeError('network error')),
  })

  await expect(unbroken(broken, '/orders', decode)).rejects.toThrow('network error')
  await tick()
  expect(asked).toEqual([])
})

test('a request of our own that was aborted is not asked for again', async () => {
  await unbroken(dropsPartway(new DOMException('Aborted', 'AbortError')).body!, '/orders', decode)
  await tick()

  expect(lateErrors).toHaveLength(1)
  expect(asked).toEqual([])
})

test('a page the visitor has left is not refreshed: the part of it is forgotten', async () => {
  answer = () => whole('other')
  refreshUntil('/somewhere/else')
  await tick()

  expect(asked).toEqual([])
  expect(dropped).toBe(1)
})

test('it waits for a navigation of the visitor rather than cutting it short', async () => {
  let arrive!: (response: Response) => void
  let aborted = false

  answer = (url, signal) => {
    if (!url.includes('/orders/4')) return whole('refreshed')
    signal?.addEventListener('abort', () => (aborted = true))

    return new Promise((resolve) => (arrive = resolve))
  }

  const going = navigate('/orders/4' as never)

  refreshUntil('/orders')
  await tick(50)
  expect(aborted).toBe(false)
  arrive(whole('four'))
  await going

  expect(shown).toEqual(['four'])
})

test('a second tap asks again only once the first has had no answer for a while', async () => {
  const realNow = Date.now
  const pending: AbortSignal[] = []

  answer = (_url, signal) => {
    pending.push(signal!)
    if (pending.length === 2) return whole('five')

    return new Promise((_resolve, reject) =>
      signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))),
    )
  }

  try {
    const first = navigate('/orders/5' as never)

    expect(navigate('/orders/5' as never)).toBe(first)
    await tick(5)
    expect(pending).toHaveLength(1)

    Date.now = () => realNow() + 5001
    await navigate('/orders/5' as never)
    await first
  } finally {
    Date.now = realNow
  }

  expect(pending[0].aborted).toBe(true)
  expect(shown).toEqual(['five'])
})

test('Back while offline brings the page once the connection is back', async () => {
  const online = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine')

  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
  try {
    window.dispatchEvent(new Event('rsc-navigate'))
    answer = () => {
      throw new TypeError('Failed to fetch')
    }
    history.replaceState({}, '', '/orders/before')
    window.dispatchEvent(new PopStateEvent('popstate'))
    await tick()
    expect(shown).toEqual([])

    answer = () => whole('before')
    window.dispatchEvent(new Event('online'))
    await tick()
    expect(shown).toEqual(['before'])
  } finally {
    delete (navigator as { onLine?: boolean }).onLine
    if (online) Object.defineProperty(Navigator.prototype, 'onLine', online)
  }
})

test('a page not yet alive is asked for once it is', async () => {
  const w = window as { __rsc_hydrated?: boolean }

  w.__rsc_hydrated = false
  answer = () => whole('all of it')
  refreshUntil('/orders')
  await tick()
  expect(asked).toEqual([])

  w.__rsc_hydrated = true
  await tick()
  expect(shown).toEqual(['all of it'])
})

test('a document that stops growing is taken for cut off, and one that still grows is not', async () => {
  const w = window as unknown as { __rsc_f?: unknown[] }
  const realInterval = globalThis.setInterval
  let check!: () => void

  Object.defineProperty(document, 'readyState', { configurable: true, value: 'loading' })
  globalThis.setInterval = ((fn: () => void) => ((check = fn), 0)) as never
  try {
    w.__rsc_f = ['part']
    expect(await decode(inlinePayload()!.body!)).toBe('part')

    check()
    document.body.append('still here')
    check()
    await tick()
    expect(lateErrors).toEqual([])

    check()
    await tick()
    expect(String(lateErrors[0])).toContain('the document broke off')
  } finally {
    globalThis.setInterval = realInterval
    delete (document as { readyState?: string }).readyState
    delete w.__rsc_f
  }
})
