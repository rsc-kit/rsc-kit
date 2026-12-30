/**
 * A refresh a change asked for - refreshOn catching up when the tab is shown,
 * or a live update - is applied whole or not at all.
 *
 * React takes a Flight tree at its first row. A connection that dropped after
 * that rejected the rows still owed *inside the page*: "TypeError: network
 * error" in the route's error boundary, over a page the visitor was reading
 * and never asked to change. It showed most over HTTP/3 and on mobile.
 */

import { registerDom } from './dom'

registerDom()

import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  refresh,
  setCallServer,
  setDeserializer,
  setHeldLayouts,
  setInterceptManifest,
  setNavigateHandler,
  setRestoreHandler,
} from '../../src/js/navigate'
import { clearSlots, getSlotState } from '../../src/js/slotStore'
import { reportReachable } from '../../src/js/onlineStore'

let navigated: unknown[] = []
let went: string[] = []
let errors: unknown[] = []
const realLocation = Object.getOwnPropertyDescriptor(window, 'location')
const onError = (e: Event) => errors.push((e as CustomEvent).detail)

/** A payload whose first row arrives and whose connection then drops. */
function dropsPartway(): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('0:["first row"]\n'))
      setTimeout(() => controller.error(new TypeError('network error')), 5)
    },
  })

  return new Response(body, {
    headers: { 'Content-Type': 'text/x-component', 'X-RSC-Segment-Depth': '0', 'X-RSC-Layouts': '' },
  })
}

function whole(text: string): Response {
  return new Response(text, {
    headers: { 'Content-Type': 'text/x-component', 'X-RSC-Segment-Depth': '0', 'X-RSC-Layouts': '' },
  })
}

beforeEach(() => {
  navigated = []
  went = []
  errors = []
  reportReachable(true)
  clearSlots()
  history.replaceState({}, '', '/orders')

  // As React's decoder does: the tree is handed over at the first row, and
  // the rest is read behind it.
  setDeserializer(async (stream: ReadableStream) => {
    const reader = stream.getReader()
    const { value } = await reader.read()

    void (async () => {
      while (!(await reader.read()).done);
    })().catch(() => {})

    return new TextDecoder().decode(value)
  })
  setCallServer(async () => null)
  setNavigateHandler((tree) => navigated.push(tree))
  setRestoreHandler(() => false)
  setInterceptManifest([])
  setHeldLayouts([])

  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      ...realLocation!.get!.call(window),
      pathname: '/orders',
      search: '',
      origin: 'https://example.test',
      get href() {
        return 'https://example.test/orders'
      },
      set href(v: string) {
        went.push(v)
      },
      replace: (v: string) => went.push(v),
    },
  })
  window.addEventListener('rsc-navigate-error', onError)
})

afterEach(() => {
  if (realLocation) Object.defineProperty(window, 'location', realLocation)
  window.removeEventListener('rsc-navigate-error', onError)
})

test('a section a change refreshed, whose answer drops partway, is left as it was', async () => {
  ;(globalThis as { fetch: unknown }).fetch = async () => dropsPartway()

  await expect(refresh('stock', 'stock@5')).rejects.toThrow()

  expect(getSlotState('stock').tree).toBeUndefined()
})

test('the page a change refreshed, whose answer drops partway, is left as it was, with no document load and no navigation error', async () => {
  ;(globalThis as { fetch: unknown }).fetch = async () => dropsPartway()

  await expect(refresh('page', 'team:1@2')).rejects.toThrow()

  expect(navigated).toEqual([])
  expect(went).toEqual([])
  expect(errors).toEqual([])
})

test('the page a change refreshed, with no answer at all, stays rather than loading the document', async () => {
  ;(globalThis as { fetch: unknown }).fetch = async () => {
    throw new TypeError('Failed to fetch')
  }

  await expect(refresh('page', 'team:1@2')).rejects.toThrow()

  expect(went).toEqual([])
  expect(errors).toEqual([])
})

test('an answer that arrives whole is applied', async () => {
  ;(globalThis as { fetch: unknown }).fetch = async () => whole('fresh stock')

  await refresh('stock', 'stock@5')
  expect(getSlotState('stock').tree).toBe('fresh stock')

  ;(globalThis as { fetch: unknown }).fetch = async () => whole('fresh page')

  await refresh('page', 'team:1@2')
  expect(navigated).toEqual(['fresh page'])
})

test('a refresh the visitor asked for still streams: it is handed over at the first row', async () => {
  ;(globalThis as { fetch: unknown }).fetch = async () => dropsPartway()

  await refresh('stock')

  expect(getSlotState('stock').tree).toBe('0:["first row"]\n')
})
