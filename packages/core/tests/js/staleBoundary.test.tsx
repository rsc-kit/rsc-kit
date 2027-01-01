import './productionBeforeImports'
import { registerDom } from './dom'

registerDom()

import { act, createElement, lazy, Suspense } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { RouteErrorBoundary } from '../../src/js/RouteErrorBoundary'
import { DefaultRouteError } from '../../src/js/DefaultRouteError'

/**
 * A part an app loads itself, after a deploy took its file away. The page is
 * loaded again, so its error is not one to show: it was, in red, until the
 * next document came.
 */
let container: HTMLElement
let root: Root
let loads: string[] = []
const heard = (event: Event) => loads.push((event as CustomEvent<{ reason: string }>).detail.reason)
const quiet = console.error

beforeEach(() => {
  console.error = () => {}
  loads = []
  sessionStorage.clear()
  localStorage.clear()
  window.addEventListener('rsc-kit:document-load', heard)
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
})

afterEach(async () => {
  window.removeEventListener('rsc-kit:document-load', heard)
  await act(async () => root.unmount())
  container.remove()
  console.error = quiet
})

const gone = () => {
  const Part = lazy(() =>
    Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/Chat-a.js')),
  )

  return createElement(Suspense, { fallback: null }, createElement(Part))
}

const page = (late: boolean, resetKey = '/') =>
  createElement(
    RouteErrorBoundary,
    { fallback: DefaultRouteError, resetKey },
    createElement('h1', null, 'Home'),
    late ? createElement('div', null, gone(), gone()) : null,
  )

const shown = () => container.querySelector('[data-rsc-kit-error]') !== null
const kept = () => JSON.parse(localStorage.getItem('rsc-kit:error') ?? 'null')

// In this order: a document that is being replaced says so until it is.
describe('an error the page is loaded again for', () => {
  test('is shown when that load was made already and did not help', async () => {
    sessionStorage.setItem(`rsc-kit:reloaded:${window.location.href}`, String(Date.now()))
    await act(async () => root.render(page(false)))
    await act(async () => root.render(page(true)))

    expect(shown()).toBe(true)
    expect(loads).toEqual([])
    expect(kept()).toBeNull()
  })

  test('is not shown: the page stays, one load is made, and the error is kept as recovered', async () => {
    await act(async () => root.render(page(false)))
    await act(async () => root.render(page(true)))

    expect(shown()).toBe(false)
    expect(container.querySelector('h1')?.textContent).toBe('Home')
    expect(loads).toEqual(['reload'])
    expect(kept()).toMatchObject({ recovered: true })
    expect(kept().error).toContain('Chat-a.js')
  })

  test('and a route that replaces it is drawn', async () => {
    await act(async () => root.render(page(false)))
    await act(async () => root.render(page(true)))
    await act(async () => root.render(page(false, '/about')))

    expect(container.querySelector('h1')?.textContent).toBe('Home')
    expect(shown()).toBe(false)
  })
})
