/**
 * Where a navigation leaves the reader: a hash is a place on the page, a
 * link arrives at the top, and back is the browser's to place.
 */

import { registerDom } from './dom'

registerDom()

import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  navigate,
  watchHistory,
  refresh,
  setCallServer,
  setDeserializer,
  setHeldLayouts,
  setInterceptManifest,
  setNavigateHandler,
  setRestoreHandler,
} from '../../src/js/navigate'

let sent: string[] = []
let scrolls: string[] = []
let held = new Set<string>()
const realScrollTo = window.scrollTo
const realFetch = globalThis.fetch

const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)))

beforeEach(() => {
  sent = []
  scrolls = []
  held = new Set()
  document.body.innerHTML = '<h2 id="sec">Section</h2>'
  document.getElementById('sec')!.scrollIntoView = () => scrolls.push('#sec')
  window.scrollTo = (() => scrolls.push('top')) as typeof window.scrollTo
  ;(globalThis as { fetch: unknown }).fetch = (input: unknown) => {
    sent.push(new URL(String(input), window.location.origin).pathname)

    return Promise.resolve(
      new Response('page', {
        headers: { 'Content-Type': 'text/x-component', 'X-RSC-Segment-Depth': '0', 'X-RSC-Layouts': '' },
      }),
    )
  }
  setDeserializer(async (stream: ReadableStream) => await new Response(stream).text())
  setCallServer(async () => null)
  setNavigateHandler(() => {})
  setRestoreHandler((key: string) => held.has(key))
  setInterceptManifest([])
  setHeldLayouts([])
  history.replaceState(null, '', '/a')
  watchHistory()
  window.dispatchEvent(new CustomEvent('rsc-navigate', { detail: '/a' }))
})

afterEach(() => {
  window.scrollTo = realScrollTo
  globalThis.fetch = realFetch
})

test('a link to another page with a hash scrolls to its element, not the top', async () => {
  await navigate('/b#sec' as never)
  await frame()

  expect(sent).toEqual(['/b'])
  expect(scrolls).toEqual(['#sec'])
  expect(window.location.pathname + window.location.hash).toBe('/b#sec')
})

test('a hash on the page already showing asks the server for nothing', async () => {
  await navigate('/a#sec' as never)

  expect(sent).toEqual([])
  expect(window.location.hash).toBe('#sec')
})

test('back between two places on one page is left to the browser', async () => {
  history.pushState(null, '', '/a#sec')
  window.dispatchEvent(new PopStateEvent('popstate'))
  await frame()

  expect(sent).toEqual([])
  expect(scrolls).toEqual([])
})

test('the page asked for with another query keeps its scroll and its place, where it is asked to', async () => {
  const places: unknown[] = []

  setNavigateHandler((_tree, key, _depth, inPlaceOf) => places.push([key, inPlaceOf ?? null]))

  await navigate('/a?page=2' as never, { inPlace: true, preserveScroll: true })
  await navigate('/a?page=3' as never)
  // Another path is another page, whatever was asked.
  await navigate('/b' as never, { inPlace: true })
  await frame()

  expect(places).toEqual([
    ['/a?page=2', '/a'],
    ['/a?page=3', null],
    ['/b', null],
  ])
  expect(scrolls).toEqual(['top', 'top'])
})

test('a held page is shown in the place of the one on screen only when asked for in place', async () => {
  const restored: unknown[] = []

  setRestoreHandler((key, _maxAge, inPlaceOf) => {
    restored.push([key, inPlaceOf ?? null])

    return true
  })

  await navigate('/a?page=2' as never, { inPlace: true })
  await navigate('/a?page=3' as never)
  await navigate('/a?page=2' as never, { restore: true, replace: true })

  expect(restored).toEqual([
    ['/a?page=2', '/a'],
    ['/a?page=3', null],
    ['/a?page=2', null],
  ])
})

test('back to a page no longer held fetches it and leaves the scroll alone', async () => {
  history.pushState(null, '', '/b')
  window.dispatchEvent(new PopStateEvent('popstate'))
  await new Promise((r) => setTimeout(r, 5))
  await frame()

  expect(sent).toEqual(['/b'])
  expect(scrolls).toEqual([])
})

test('a link to a page still held arrives at its top', async () => {
  held.add('/b')

  await navigate('/b' as never)
  await frame()

  expect(sent).toEqual([])
  expect(scrolls).toEqual(['top'])
})

test('a link to the url already showing replaces its history entry', async () => {
  const before = history.length

  await navigate('/a' as never)

  expect(history.length).toBe(before)
})

test('refreshing a section refuses a 200 that is not a payload', async () => {
  ;(globalThis as { fetch: unknown }).fetch = () =>
    Promise.resolve(new Response('<h1>Sign in</h1>', { headers: { 'Content-Type': 'text/html' } }))

  await expect(refresh('cart')).rejects.toThrow('not a payload')
})
