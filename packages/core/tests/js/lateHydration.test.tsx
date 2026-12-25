/**
 * A navigation that lands before the page it leaves has hydrated.
 *
 * React hydrates what is inside an <Activity> after the tree around it has
 * committed, and the outermost effect - which plays a tap held since before
 * hydration - runs at that commit. A payload already here then reaches the
 * store while the inner boundary is still the server's HTML. Hydrating, the
 * boundary took the new page for its first state, a mismatch, and then handed
 * its own children to whatever was showing: the url said one page over the
 * other. Safari's timing found it, one tap in five.
 */

import { registerDom } from './dom'

registerDom()

import { act, Fragment, StrictMode, use } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { SegmentBoundary } from '../../src/js/SegmentBoundary'
import { clearSegments, restoreSegments, setSegment } from '../../src/js/segmentStore'

beforeEach(() => {
  clearSegments()
  window.history.replaceState(null, '', '/')
})
afterEach(() => {
  clearSegments()
  window.history.replaceState(null, '', '/')
})

for (const [what, pageKey, to, Mode] of [
  ['a page key', '/', '/paper', Fragment],
  ['a shell that has none', undefined, '/paper', Fragment],
  ['the same path and a new query', '/', '/?q=1', Fragment],
  // Which runs every effect twice, in development.
  ['Strict Mode', '/', '/paper', StrictMode],
] as const) {
  test(`shows the page navigated to, with ${what}`, async () => {
    let arrive = () => {}
    const file = new Promise<void>((resolve) => (arrive = resolve))
    let wait = false
    // The layout's own client component, whose file is still on its way.
    const Late = () => (wait && use(file), (<i>late</i>))
    const tree = (
      <Mode>
        <SegmentBoundary depth={0} pageKey={pageKey}>
          <Late />
          <SegmentBoundary depth={1} pageKey={pageKey}>
            <h1>Home</h1>
          </SegmentBoundary>
        </SegmentBoundary>
      </Mode>
    )
    const container = document.createElement('div')

    container.innerHTML = renderToString(tree)
    document.body.append(container)
    wait = true

    const errors: unknown[] = []
    const root = await act(async () => hydrateRoot(container, tree, { onRecoverableError: (e) => errors.push(e) }))
    const shown = () =>
      [...container.querySelectorAll('h1')].filter((h) => h.style.display !== 'none').map((h) => h.textContent)

    // The url first, as navigate() writes it.
    window.history.pushState(null, '', to)
    await act(async () => setSegment(1, to, <h1>Paper</h1>))
    await act(async () => arrive())

    expect(errors).toEqual([])
    expect(shown()).toEqual(['Paper'])

    // And the page left is there to go back to.
    if (to === '/paper' && pageKey) {
      await act(async () => void restoreSegments(pageKey))
      expect(shown()).toEqual(['Home'])
    }

    await act(async () => root.unmount())
    container.remove()
  })
}
