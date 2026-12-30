/**
 * Programmatic navigation API for use from client components.
 *
 * Reads from window globals set by createViteRscApp, since client components
 * are built in a separate build graph and cannot directly import navigate.ts.
 */

import type { Route, RevalidateTarget } from '../routes.js'

export interface VisitOptions {
  /** Replace the history entry instead of adding one. */
  replace?: boolean
  /** Stay where the page is scrolled to instead of going to the top. */
  preserveScroll?: boolean
  /**
   * For this page with another query: update the page on screen rather than
   * load a new one beside it. What it shows, and what is typed and open in
   * it, stays until the new data is in, and Back returns to the query before.
   */
  inPlace?: boolean
  notFound?: boolean
}

export function visit(url: Route, opts?: VisitOptions): Promise<void> {
  const nav = (window as any).__rsc_navigate

  if (!nav) {
    throw new Error('This runs in the browser, after the page has hydrated.')
  }

  return nav(url, opts)
}

/**
 * Fetch a page's payload before a navigation asks for it.
 *
 * `intent: true` also decodes it as it lands, which loads the client chunks
 * the page names - for a link the visitor is about to follow, not for one
 * that may never be.
 */
export function prefetch(url: Route, cacheForMs?: number, opts?: { intent?: boolean }): void {
  const fn = (window as any).__rsc_prefetch

  if (!fn) {
    throw new Error('This runs in the browser, after the page has hydrated.')
  }

  fn(url, cacheForMs, opts?.intent ?? false)
}

/**
 * Ask the server for part of the current page again.
 *
 *   refresh()          the page, leaving the layouts mounted
 *   refresh('all')     the whole document
 *   refresh('orders')  one parallel slot
 *
 * The page form leaves the layouts alone, so anything living in one — a count
 * in a sidebar, say — will not move until you ask for 'all'.
 */
export function refresh(target?: RevalidateTarget): Promise<void> {
  const fn = (window as any).__rsc_refresh

  if (!fn) {
    throw new Error('This runs in the browser, after the page has hydrated.')
  }

  return fn(target)
}

/** A refresh because a name changed, saying which: the watcher's, not for apps. */
export function refreshOnChange(target: string, changedBy: string): Promise<void> {
  const fn = (window as any).__rsc_refresh

  if (!fn) return Promise.resolve()

  return fn(target, changedBy)
}

const router = { visit, prefetch, refresh }
export default router
