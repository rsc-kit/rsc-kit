/**
 * `@rsc-kit/core/web-vitals`: what is measured when, and what reaches the
 * endpoint. The library is a stand-in here - its own numbers are Google's to
 * test - and e2e's vitals.spec.ts is the same journey in Chromium, with the
 * real one.
 */

import { registerDom } from './dom'

registerDom()

import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Metric } from 'web-vitals'
import { sendVitals, setVitalsSource, subscribeVitals, vitalsBatch, type VitalsBatch } from '../../src/js/vitalsReport'
import { WebVitals } from '../../src/js/webVitals'

let visibility: DocumentVisibilityState = 'visible'
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })

function hide(): void {
  visibility = 'hidden'
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
}

beforeEach(() => {
  visibility = 'visible'
})

function metric(name: Metric['name'], value: number, id = `v6-${name}`): Metric {
  return { name, value, delta: value, id, rating: 'good', entries: [], navigationType: 'navigate', navigationId: 0 }
}

describe('a batch', () => {
  test('is sent once, when the tab is hidden, with every metric reported before it', () => {
    const sent: Array<[string, VitalsBatch]> = []
    const batch = vitalsBatch('/api/vitals', (endpoint, body) => sent.push([endpoint, JSON.parse(body)]))
    const page = { path: '/posts/hello', navigations: 0 }

    batch.report(metric('LCP', 1200), page)
    batch.report(metric('FCP', 800), page)
    expect(sent).toEqual([])

    hide()

    expect(sent).toHaveLength(1)
    expect(sent[0]![0]).toBe('/api/vitals')
    expect(sent[0]![1]).toEqual({
      path: '/posts/hello',
      navigations: 0,
      metrics: [
        { name: 'LCP', value: 1200, rating: 'good', delta: 1200, id: 'v6-LCP', navigationType: 'navigate' },
        { name: 'FCP', value: 800, rating: 'good', delta: 800, id: 'v6-FCP', navigationType: 'navigate' },
      ],
    })

    batch.stop()
  })

  test('carries what the library reports from its own hidden listener', () => {
    // web-vitals reports CLS and INP when the page is hidden, from a capture
    // listener on the window. The batch listens on the document, so it hears
    // the same event after them - or the last CLS would wait for a next time
    // that, on a closed tab, never comes.
    const sent: VitalsBatch[] = []
    const batch = vitalsBatch('/v', (_e, body) => sent.push(JSON.parse(body)))
    const page = { path: '/', navigations: 2 }
    const library = () => batch.report(metric('CLS', 0.05), page)

    addEventListener('visibilitychange', library, true)
    batch.report(metric('LCP', 900), page)
    hide()
    removeEventListener('visibilitychange', library, true)

    expect(sent.map((b) => b.metrics.map((m) => m.name))).toEqual([['LCP', 'CLS']])
    expect(sent[0]!.navigations).toBe(2)

    batch.stop()
  })

  test('sends nothing for nothing, and what came after the last send the next time', () => {
    const sent: VitalsBatch[] = []
    const batch = vitalsBatch('/v', (_e, body) => sent.push(JSON.parse(body)))
    const page = { path: '/', navigations: 0 }

    hide()
    expect(sent).toEqual([])

    batch.report(metric('LCP', 900), page)
    hide()
    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
    batch.report(metric('CLS', 0.2, 'v6-CLS'), page)
    hide()

    expect(sent.map((b) => b.metrics.map((m) => m.name))).toEqual([['LCP'], ['CLS']])

    batch.stop()
  })

  test('sends what it holds when it stops, and no more after', () => {
    const sent: VitalsBatch[] = []
    const batch = vitalsBatch('/v', (_e, body) => sent.push(JSON.parse(body)))

    batch.report(metric('TTFB', 120), { path: '/', navigations: 0 })
    batch.stop()
    hide()

    expect(sent).toHaveLength(1)
  })
})

describe('sending', () => {
  const realFetch = globalThis.fetch
  const realBeacon = navigator.sendBeacon
  let fetched: Array<[unknown, RequestInit | undefined]> = []

  beforeEach(() => {
    fetched = []
    ;(globalThis as { fetch: unknown }).fetch = (url: unknown, init?: RequestInit) => {
      fetched.push([url, init])
      return Promise.resolve(new Response(null, { status: 204 }))
    }
  })

  afterEach(() => {
    globalThis.fetch = realFetch
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: realBeacon })
  })

  function beacon(answer: boolean | 'throws') {
    const beacons: Array<[string, Blob]> = []
    Object.defineProperty(navigator, 'sendBeacon', {
      configurable: true,
      value: (url: string, data: Blob) => {
        if (answer === 'throws') throw new TypeError('refused')
        beacons.push([url, data])
        return answer
      },
    })
    return beacons
  }

  test('is a beacon of JSON where the browser takes one', async () => {
    const beacons = beacon(true)

    sendVitals('/api/vitals', '{"metrics":[]}')

    expect(beacons).toHaveLength(1)
    expect(beacons[0]![0]).toBe('/api/vitals')
    expect(beacons[0]![1].type).toBe('application/json')
    expect(await beacons[0]![1].text()).toBe('{"metrics":[]}')
    expect(fetched).toEqual([])
  })

  test('is a keepalive fetch when the beacon queue is full, or the beacon refused', () => {
    beacon(false)
    sendVitals('/a', '{}')
    beacon('throws')
    sendVitals('/b', '{}')

    expect(fetched.map(([url]) => url)).toEqual(['/a', '/b'])
    expect(fetched[0]![1]).toMatchObject({ method: 'POST', body: '{}', keepalive: true, credentials: 'same-origin' })
  })

  test('is a keepalive fetch where there is no beacon at all', () => {
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: undefined })

    sendVitals('/c', '{}')

    expect(fetched).toHaveLength(1)
  })
})

describe('measuring', () => {
  // One subscription per document, as in a browser: these run in order.
  const callbacks = new Map<string, (m: Metric) => void>()
  let loads = 0

  setVitalsSource(async () => {
    loads++
    const on = (name: string) => (cb: (m: Metric) => void) => void callbacks.set(name, cb)
    return { onCLS: on('CLS'), onFCP: on('FCP'), onINP: on('INP'), onLCP: on('LCP'), onTTFB: on('TTFB') } as never
  })

  const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

  test('loads the library after the page has settled, not when asked', async () => {
    const heard: string[] = []
    const stop = subscribeVitals((m, page) => heard.push(`${m.name}@${page.path}#${page.navigations}`))

    expect(loads).toBe(0)
    await settle()
    expect(loads).toBe(1)
    expect([...callbacks.keys()].sort()).toEqual(['CLS', 'FCP', 'INP', 'LCP', 'TTFB'])

    callbacks.get('LCP')!(metric('LCP', 1000))
    expect(heard).toEqual(['LCP@/#0'])

    stop()
  })

  test('names the page loaded, counting client navigations after it', async () => {
    const heard: string[] = []
    const stop = subscribeVitals((m, page) => heard.push(`${m.name}@${page.path}#${page.navigations}`))

    history.pushState(null, '', '/elsewhere')
    dispatchEvent(new CustomEvent('rsc-navigate', { detail: '/elsewhere' }))
    // The same url again - a refresh, a hash - is not another page.
    dispatchEvent(new CustomEvent('rsc-navigate', { detail: '/elsewhere' }))
    callbacks.get('CLS')!(metric('CLS', 0.01))

    // Told the LCP reported before it subscribed, then the CLS.
    expect(heard).toEqual(['LCP@/#0', 'CLS@/#1'])

    stop()
    history.replaceState(null, '', '/')
  })

  test('starts again from the page the back/forward cache restored', async () => {
    const heard: string[] = []
    const stop = subscribeVitals((m, page) => heard.push(`${m.name}@${page.path}#${page.navigations}`))
    heard.length = 0

    history.replaceState(null, '', '/restored')
    const restored = new Event('pageshow') as Event & { persisted: boolean }
    Object.defineProperty(restored, 'persisted', { value: true })
    dispatchEvent(restored)
    callbacks.get('LCP')!({ ...metric('LCP', 300, 'v6-again'), navigationType: 'back-forward-cache' })

    expect(heard).toEqual(['LCP@/restored#0'])
    expect(loads).toBe(1)

    stop()
    history.replaceState(null, '', '/')
  })

  test('<WebVitals> sends what was measured to its endpoint when the tab is hidden', async () => {
    const bodies: VitalsBatch[] = []
    Object.defineProperty(navigator, 'sendBeacon', {
      configurable: true,
      value: (_url: string, data: Blob) => {
        void data.text().then((text) => bodies.push(JSON.parse(text)))
        return true
      },
    })

    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => root.render(createElement(WebVitals, { endpoint: '/api/vitals' })))

    callbacks.get('INP')!(metric('INP', 64))
    hide()
    await settle()

    // Everything this document reported, the LCPs replayed to a late subscriber.
    expect(bodies).toHaveLength(1)
    expect(bodies[0]!.metrics.map((m) => `${m.name}:${m.value}`)).toEqual(['LCP:1000', 'CLS:0.01', 'LCP:300', 'INP:64'])
    expect(container.innerHTML).toBe('')

    await act(async () => root.unmount())
  })
})
