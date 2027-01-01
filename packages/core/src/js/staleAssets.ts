/**
 * A navigation that lands on a chunk that is no longer there.
 *
 * After a deploy the open tab still holds the old page, and its next
 * navigation asks for client components by the old hashed names, which the
 * new deploy does not serve. The dev server does the same when it
 * re-optimises dependencies and answers the old names with 504. Either way
 * the payload arrives and React fails to load the module it names, on a
 * page that was working a click ago.
 *
 * The fix is the one the browser would have applied: load the document again.
 * Once — a second failure on the same url within a few seconds means the
 * deploy is broken, not stale, and reloading forever would hide that.
 */

import { keptRecovered } from './keptError.js'

// A reference the payload names and this client's manifest lacks is the same
// news as a chunk that is gone: the payload is from a newer build than the
// page. Under a service worker that serves the last build's document first,
// it is every returning visitor's first navigation after a deploy.
const STALE_MODULE =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Outdated Optimize Dep|Loading (?:CSS )?chunk|Unable to preload CSS|(?:client|server) reference not found/i

const RELOADED = 'rsc-kit:reloaded'
const WINDOW_MS = 10_000

/**
 * Development only: the shape a page takes when Vite re-optimised the
 * browser's dependencies underneath it. Modules already loaded hold the old
 * React, freshly loaded ones the new; a hook then reads a null dispatcher.
 * The page is over either way; loading it again is what Vite would do next.
 */
const MIXED_REACT = /Invalid hook call|Cannot read properties of null \(reading 'use[A-Z]\w*'\)/

export function isStaleAssetError(error: unknown): boolean {
  const message = String((error as { message?: string } | null)?.message ?? error)

  return STALE_MODULE.test(message) || (!!import.meta.env?.DEV && MIXED_REACT.test(message))
}

/**
 * Load a document, once: this one again, or the one at `href`.
 *
 * False when the same url was loaded this way within the window - the deploy
 * is broken, not stale, or a worker still serving the last build's document
 * answered the reload with it - and loading forever would hide that. The
 * mark is keyed by where the page is, so the second attempt from the same
 * place is the one refused.
 */
export function loadDocumentOnce(href?: string): boolean {
  if (typeof window === 'undefined') return false

  const mark = `${RELOADED}:${window.location.href}`

  try {
    const last = Number(sessionStorage.getItem(mark) ?? 0)

    if (Date.now() - last < WINDOW_MS) return false

    sessionStorage.setItem(mark, String(Date.now()))
  } catch {
    // No storage: load anyway, once is the best that can be promised.
  }

  if (href === undefined) {
    announceDocumentLoad(window.location.href, 'reload')
    window.location.reload()
  } else {
    announceDocumentLoad(href, 'stale-or-newer-build')
    window.location.href = href
  }

  return true
}

/**
 * Say why the router is loading a document, before it does.
 *
 * `rsc-kit:document-load`, with the url and the reason: a document load is
 * the one thing the router does that looks like a bug when it was a
 * decision, and a page that reloaded under a tester with nothing in the
 * console had no way to say which decision. An app listens to record it; a
 * test listens to assert on it.
 */
export function announceDocumentLoad(url: string, reason: string): void {
  try {
    window.dispatchEvent(new CustomEvent('rsc-kit:document-load', { detail: { url, reason } }))
  } catch {
    // Nothing to tell.
  }
}

/** When this document began to be replaced for a stale asset. */
let left = -Infinity

/**
 * True when the page is being reloaded for it; false when the error is something else, or reloading already failed.
 *
 * Asked again while that load is on its way, the answer is the same: the
 * boundary asks before it draws an error, React's handlers ask after, and a
 * page that lost one file often lost two. Not for ever: a load can be
 * refused - a visitor who stays to save what they typed.
 */
export function recoverFromStaleAssets(error: unknown): boolean {
  if (!isStaleAssetError(error)) return false
  if (performance.now() - left < WINDOW_MS) return true
  if (!loadDocumentOnce()) return false

  left = performance.now()
  keptRecovered(error)

  return true
}

/** What each browser calls a request, or the rest of an answer, that did not arrive; and React's for the latter. */
const LOST = /load failed|failed to fetch|network ?error|network connection|input stream|connection closed/i

export const isLostConnection = (error: unknown): boolean =>
  LOST.test(String((error as { message?: string } | null)?.message ?? error)) && navigator.onLine !== false

/**
 * Whether an action's or a read's answer is one to load the page for, and
 * the page is now being loaded.
 *
 * The app marks every answer it means to be used (X-RSC-Answered). Unmarked
 * and short of 413 is one of two things, both of which a load handles:
 *
 * - Something in front of the app answered: an expired session sent to a
 *   proxy's, an access rule's or a host's sign-in. Its redirect, which the
 *   fetch is told not to follow - followed, a sign-in on another origin is a
 *   CORS failure and one on this origin an HTML page handed to the decoder -
 *   or its 401 or 403. The browser goes through it on a load.
 * - The app's 404 for an id this build does not have, left unmarked on
 *   purpose: a tab from before a deploy. The load is this build's page. The
 *   app's own 404 is marked, and the caller's to show.
 *
 * A 413, a 429 and a 5xx keep their own handling - a body too large, a wait
 * to show on the form, a server that is down - none of which a load helps.
 * Once per url, as every load here: a read a page makes as it mounts would
 * otherwise load it for ever. The second time, the call fails as before.
 */
export function leftFor(response: Response): boolean {
  return response.status < 413 && !response.headers.has('X-RSC-Answered') && loadDocumentOnce()
}
