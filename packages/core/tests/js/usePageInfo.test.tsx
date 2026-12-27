/**
 * A page's `pageInfo`, read by the layout above it.
 *
 * The layout stays mounted while the page changes, so nothing re-renders the
 * header with new props: the hook has to hear about it, in the frame the page
 * appears, and agree with the server's HTML before that.
 */

import { registerDom } from './dom'

registerDom()

import { Activity, act, useState } from 'react'
import type { ReactNode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PathnameProvider } from '../../src/js/PathnameProvider'
import { SegmentBoundary } from '../../src/js/SegmentBoundary'
import { clearSegments, restoreSegments, setSegment } from '../../src/js/segmentStore'
import { usePageInfo } from '../../src/js/usePageInfo'

type Info = Record<string, unknown>

/** Every value the header rendered, in order. */
let seen: unknown[] = []
let mounts = 0

function Header() {
  const info = usePageInfo() as Info
  useState(() => mounts++)
  seen.push(info.liveOnly)

  return <header>{info.liveOnly ? 'locked' : 'free'}</header>
}

const page = (name: string, info?: Info): ReactNode => (
  <PathnameProvider value={name} info={info} page>
    <p>{name}</p>
  </PathnameProvider>
)

/** A document as the engine renders one: the layout holding the header, the page beneath it. */
const doc = (name: string, info?: Info): ReactNode => (
  <PathnameProvider value={name} info={info}>
    <Header />
    <SegmentBoundary depth={1} pageKey={name}>
      {page(name, info)}
    </SegmentBoundary>
  </PathnameProvider>
)

let container: HTMLElement
let root: Root | undefined

beforeEach(() => {
  clearSegments()
  seen = []
  mounts = 0
  container = document.createElement('div')
  document.body.appendChild(container)
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  container.remove()
  clearSegments()
})

const header = () => container.querySelector('header')!.textContent

test('the server renders the layout with the value of the page it is rendering', () => {
  expect(renderToString(doc('/live', { liveOnly: true }))).toContain('<header>locked</header>')
  expect(renderToString(doc('/orders'))).toContain('<header>free</header>')
})

test('hydration agrees with the server, whatever page was on screen before', async () => {
  root = createRoot(container)
  await act(async () => root!.render(doc('/orders')))
  await act(async () => root!.unmount())
  clearSegments()

  const errors: unknown[] = []

  container.innerHTML = renderToString(doc('/live', { liveOnly: true }))
  seen = []
  await act(async () => {
    root = hydrateRoot(container, doc('/live', { liveOnly: true }), { onRecoverableError: (e) => errors.push(e) })
  })

  expect(errors).toEqual([])
  expect(header()).toBe('locked')
})

test('a navigation changes it and keeps the layout, and Back changes it back', async () => {
  root = createRoot(container)
  await act(async () => root!.render(doc('/live', { liveOnly: true })))
  expect(header()).toBe('locked')

  await act(async () => setSegment(1, '/orders', page('/orders')))
  expect(header()).toBe('free')

  await act(async () => {
    restoreSegments('/live')
  })
  expect(header()).toBe('locked')
  expect(mounts).toBe(1)
})

// A nested layout's segment keeps the info of the page it arrived with, while
// the page inside it is another by now. Revealed by Back, both run their
// effects again, the outer one last.
test('a segment revealed again answers with the page inside it, not the one it arrived with', async () => {
  const shown = (mode: 'visible' | 'hidden') => (
    <PathnameProvider value="/s/a" info={{ liveOnly: true }}>
      <Header />
      <Activity mode={mode}>
        <PathnameProvider value="/s/a" info={{ liveOnly: true }}>
          {page('/s/b')}
        </PathnameProvider>
      </Activity>
      {mode === 'hidden' && page('/elsewhere', { liveOnly: true })}
    </PathnameProvider>
  )

  root = createRoot(container)
  await act(async () => root!.render(shown('visible')))
  expect(header()).toBe('free')

  await act(async () => root!.render(shown('hidden')))
  expect(header()).toBe('locked')

  await act(async () => root!.render(shown('visible')))
  expect(header()).toBe('free')
})
