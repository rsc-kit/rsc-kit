'use client'

/**
 * The point in the tree a navigation can replace on its own.
 *
 * Sits between a layout and its children, so showing a different segment
 * re-renders from here down and leaves the layouts above it mounted. Server
 * components cannot be re-rendered on the client, which is why the seam has to
 * be a client component reading from a store rather than the layout itself.
 *
 * Pages it has already shown stay mounted behind <Activity mode="hidden">.
 * Hidden is not unmounted: effects are torn down but state survives, so
 * returning to a page brings back the form you were filling in. Rendering only
 * the current one would throw that away, which is what replacing the root did.
 */

import * as React from 'react'
import { Activity, startTransition, useEffect, useRef, useState } from 'react'

/**
 * The transition type a navigation carries.
 *
 * The engine does not animate a navigation itself; React's own
 * <ViewTransition> does, wherever an app puts one. What the app cannot do
 * from outside is tell a navigation from the seed after hydration - the
 * boundary taking over its own server-rendered children, which animated
 * would be the page fading into itself on every load. So a navigation's
 * update carries this type, and the seed's does not: a boundary keyed on it,
 * `default={{ "rsc-navigation": "page", default: "none" }}`, animates
 * navigations and nothing else.
 *
 * An earlier shape wrapped the segment in a boundary of the engine's own,
 * behind a flag. React names every top-level element under a boundary and
 * morphs each from where it was to where it is, so the stylesheet pulled
 * them back into one root fade - and fought React over the root, which it
 * cancels when nothing outside a boundary changed: a captured root with a
 * hidden group, a dark viewport on the first navigation. One wrapper element
 * under the app's own boundary is one snapshot pair, which is the dissolve
 * wanted, with nothing to fight.
 */
export const NAVIGATION_TRANSITION_TYPE = 'rsc-navigation'

// Exported by React 19.3; `unstable_` before it. Read at call time from the
// namespace rather than imported by name, so a React that lacks it still
// loads this module and simply does not mark the type.
const addTransitionType: ((type: string) => void) | undefined =
  (React as { addTransitionType?: (type: string) => void }).addTransitionType ??
  (React as { unstable_addTransitionType?: (type: string) => void }).unstable_addTransitionType
import type { ReactNode } from 'react'
import { SegmentDepthContext } from './segmentDepth.js'
import { RedirectBoundary } from './RedirectBoundary.js'
import { retentionKey } from '../routing.js'
import { navigationCommitted } from './perf.js'
import { getSegmentState, replaceActive, navigatedOnce, seedSegment, subscribeToSegment } from './segmentStore.js'

/**
 * The key the page this document arrived with is filed under: the url's,
 * query included, when the url is that page - which is always, in an app,
 * because the server keys a page by the document's own pathname. Anything
 * else keeps the server's key rather than guess.
 */
function seedKey(pageKey: string): string {
  if (typeof window === 'undefined') return pageKey

  return retentionKey(window.location.pathname, null) === retentionKey(pageKey, null)
    ? retentionKey(window.location.pathname + window.location.search, null)
    : pageKey
}

export function SegmentBoundary({
  depth,
  pageKey,
  children,
}: {
  depth: number
  /** The page these server-rendered children belong to. */
  pageKey?: string
  children: ReactNode
}) {
  // The store still addresses the boundary; the render reads React state, so
  // the update can be a transition. Null at first, on the client too, whatever
  // the store holds: what is inside an <Activity> hydrates after the tree
  // around it, and a navigation may have landed by then. Its page is not the
  // one in the server's HTML, and a mismatch at an Activity is not one React
  // recovers from. The effect below moves on to it.
  const [state, setState] = useState<ReturnType<typeof getSegmentState>>(null)
  // The children of a page left before this hydrated; undefined until the
  // effect below has run once.
  const left = useRef<unknown>(undefined)

  // A pattern shell is rendered for every url its route matches, so its tree
  // carries no key - and neither does the payload its resume streams in. The
  // page is still this url's: filed under it, read once, at the document's
  // own boot.
  const [fallback] = useState(() => (typeof window !== 'undefined' && !navigatedOnce() ? window.location.pathname : ''))
  const key = pageKey || fallback

  useEffect(
    () =>
      subscribeToSegment(depth, () => {
        startTransition(() => {
          // A navigation, not the seed: the seed is the page taking over
          // its own server-rendered children, and fading that is the page
          // fading into itself.
          if (navigatedOnce()) addTransitionType?.(NAVIGATION_TRANSITION_TYPE)

          setState(getSegmentState(depth))
        })
      }),
    [depth],
  )

  // The commit that put a navigated segment on screen: the end of the
  // navigation's measure, see perf.ts. Not on the first render, which is the
  // seed.
  useEffect(() => {
    if (state !== null) navigationCommitted()
  }, [state])

  // Record the page we arrived on, so a later navigation away and back can
  // return to it. Without this the first page is the one page you cannot keep.
  // New children while the store already holds this depth is the document
  // rendered again in place - revalidate("all") - and the page on screen
  // takes them under the key it has; see replaceActive.
  useEffect(() => {
    const held = getSegmentState(depth)
    const late = held && left.current === undefined

    if (left.current === undefined) left.current = held ? children : null

    // Hydrated after a navigation away: these children are the page left, to
    // go back to, and not a new tree for the one that is showing. Handed to
    // it, the url said one page over the other.
    if (late) {
      if (key) seedSegment(depth, seedKey(key), children, key)
      setState(getSegmentState(depth))
    }
    // Unless they are still those: Strict Mode runs an effect twice.
    else if (held) {
      if (children !== left.current) replaceActive(depth, children)
    }
    // Filed under the url's key, path and query, which is what every
    // navigation and refresh looks it up by; mounted under the server's, the
    // pathname the shell was frozen with. Seeded under the server's alone,
    // the first refresh of a page loaded at ?c=25 found nothing, mounted a
    // second copy, and showed every fallback in it.
    else if (key) seedSegment(depth, seedKey(key), children, key)
  }, [depth, key, children])

  // Wrapped here rather than around the whole app because this is the closest
  // client component above a page: a redirect thrown inside the page's own
  // Suspense boundary surfaces at the nearest error boundary, and catching it
  // here leaves the layouts above mounted while the navigation runs. One
  // boundary per page, inside its Activity, not one around them all: a
  // boundary that catches renders its fallback in place of everything it
  // wraps, and one around them all unmounted every page being kept alive
  // behind the one redirecting - the destination among them, when it was
  // held - and then kept showing the fallback over the destination once it
  // arrived. The port's report was a sidebar and a breadcrumb over an empty
  // main.
  // The same shape before and after the seed. The server's render and the
  // first client render already place the children inside the retention
  // wrapper, keyed by the page, so when the store takes over after hydration
  // the tree changes state but not shape - and React keeps the DOM instead of
  // remounting the page, which was blank, then content, on every load.
  //
  // The Activity is there whether or not there is a page key to hang it on.
  // A parameterised route's PPR shell is rendered for every url it matches
  // and so carries no key - and the boundary used to leave the Activity out
  // then, so the shell had no <!--&--> markers where the client, hydrating
  // from the payload for the real url, rendered one. React 19.2 does not
  // recover from a hydration mismatch at an Activity: the boundary retries
  // hydrating, mismatches again, and the main thread never returns. A port
  // found /agent/tools/3 freezing the tab on every document load. The
  // markup of an Activity does not depend on its key, so the shell and the
  // client agree whenever both render one.
  return (
    <SegmentDepthContext value={depth}>
      {!state ? (
        <Activity key={key} mode="visible">
          <RedirectBoundary>{children}</RedirectBoundary>
        </Activity>
      ) : (
        state.entries.map((entry) => (
          <Activity key={entry.identity ?? entry.key} mode={entry.key === state.activeKey ? 'visible' : 'hidden'}>
            <RedirectBoundary active={entry.key === state.activeKey}>{entry.tree as ReactNode}</RedirectBoundary>
          </Activity>
        ))
      )}
    </SegmentDepthContext>
  )
}
