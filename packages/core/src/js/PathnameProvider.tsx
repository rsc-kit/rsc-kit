'use client'

/**
 * The url the server rendered, handed to the client hooks.
 *
 * usePathname used to answer "/" during a server render, because a hook has no
 * props and the module had nothing else to go on. Every prerendered page
 * therefore shipped with the wrong link marked active, corrected only once
 * hydration ran — a visible flash, and simply wrong on a route that ships no
 * client runtime at all.
 *
 * A context rather than a module-level variable: two requests render at once
 * in the same process, and a variable would hand one page the other's url.
 */

import { createContext, useContext, useEffect, useLayoutEffect } from 'react'
import type { ReactNode } from 'react'
import { NO_INFO, showPageInfo } from './pageInfoStore.js'
import type { PageInfoValue } from './pageInfoStore.js'

// "/" with no provider at all - a component rendered outside the tree, a test.
// null from a provider means the url is not known: see below.
const PathnameContext = createContext<string | null>('/')
const PageInfoContext = createContext<PageInfoValue>(NO_INFO)

/**
 * `value` is null where the url is not known: the shell of a route that
 * listed no urls, rendered once for every url it matches, the holes that
 * resume it, and the payload a document served from that shell boots from.
 * The hooks answer "" then - no link active, no breadcrumb - and
 * usePathname, a useSyncExternalStore, moves to the browser's url the
 * moment hydration is done. The three renders agree with each other, which
 * is what hydration needs; the browser knows the rest.
 *
 * `info` is the page's `pageInfo`, on every provider, for the server render
 * and hydration. `page` marks the innermost one, inside the page's own
 * segment, which says the page is the one on screen. Only that one: a page
 * kept behind this one is hidden, which tears its effects down, and Back runs
 * them again, inner before outer - and an outer segment can still hold the
 * info of the page it first arrived with.
 */
export function PathnameProvider({
  value,
  info = NO_INFO,
  page = false,
  children,
}: {
  value: string | null
  info?: PageInfoValue
  page?: boolean
  children: ReactNode
}) {
  // A layout effect: the header changes in the frame the page does.
  useLayoutEffect(() => {
    if (page) showPageInfo(info)
  }, [page, info])

  // The outermost client component on every page with a runtime, so its
  // first effect is the moment hydration has committed - the moment a
  // click on a <Link> is React's to handle. Until then the bootstrap
  // script's listener holds the taps; see earlyClicks. Announced through a
  // global rather than a module, because this component and the runtime
  // are bundled apart.
  useEffect(() => {
    const w = window as { __rsc_hydrated?: boolean; __rsc_on_hydrated?: () => void }

    if (w.__rsc_hydrated) return

    w.__rsc_hydrated = true
    w.__rsc_on_hydrated?.()
  }, [])

  return (
    <PathnameContext.Provider value={value}>
      <PageInfoContext.Provider value={info}>{children}</PageInfoContext.Provider>
    </PathnameContext.Provider>
  )
}

/**
 * What the server rendered, or "" where it could not know. On the client
 * this is what the payload said, so hydration matches the document; the
 * live url is usePathname's, from the browser.
 */
export function useRenderedPathname(): string {
  return useContext(PathnameContext) ?? ''
}

/** The rendered page's `pageInfo`, as the server and hydration both read it. */
export function useRenderedPageInfo(): PageInfoValue {
  return useContext(PageInfoContext)
}
