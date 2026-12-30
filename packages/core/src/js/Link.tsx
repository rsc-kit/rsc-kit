'use client'

import { LinkStatusContext } from './useLinkStatus.js'
import { prefetchWhenVisible } from './viewportPrefetch.js'
import { isExternalUrl } from '../safeUrl.js'
import { placeHref, type Route, type SearchProp, withSearch } from '../routes.js'
import {
  type AnchorHTMLAttributes,
  type MouseEvent,
  type Ref,
  useCallback,
  useEffect,
  useRef,
  useTransition,
  useSyncExternalStore,
} from 'react'

const noSubscription = () => () => {}
const browserHost = () => window.location.host
const noHost = () => null

type PrefetchStrategy = 'hover' | 'mount' | 'click' | 'none' | boolean

interface LinkBaseProps<H extends Route> extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  /**
   * Where this goes. Typed to the routes the build found, so a link to a page
   * that does not exist stops compiling; `path as Route` when it is computed.
   */
  href: H
  /**
   * The underlying anchor.
   *
   * Spread onto it like any other prop — React 19 passes ref through a
   * function component without forwardRef — but declared here because it is
   * not part of AnchorHTMLAttributes. A link that cannot be focused is a link
   * a dialog cannot move focus to when it opens.
   */
  ref?: Ref<HTMLAnchorElement>
  prefetch?: PrefetchStrategy
  cacheFor?: number
  replace?: boolean
  preserveScroll?: boolean
  /** For a link to this page with another query: update the page on screen, keeping what it shows until the new data is in. */
  inPlace?: boolean
}

/**
 * `search` is typed to the page's own `searchParams` schema when it exports
 * one — the same schema the page parses with, so a key it never reads or a
 * number written as text does not compile, and a key it requires is required
 * here. With no schema, any scalars. See SearchFor in routes.ts.
 */
type LinkProps<H extends Route> = LinkBaseProps<H> & SearchProp<H>

function shouldInterceptClick(e: MouseEvent<HTMLAnchorElement>): boolean {
  return !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey
}

/**
 * How long a pointer has to settle on a link before it prefetches.
 *
 * A pointer crossing a nav bar enters every link on the way, and each one used
 * to fire a request immediately — enough to fill the browser's per-origin
 * connection limit with pages the user never meant to visit. Waiting is close
 * to free: the prefetch only has to beat the click, and a click that follows a
 * hover this short would not have had its payload back anyway.
 */
const HOVER_PREFETCH_DELAY_MS = 100

export default function Link<H extends Route>({
  href: path,
  search,
  prefetch: prefetchProp = 'hover',
  cacheFor,
  replace = false,
  preserveScroll = false,
  inPlace = false,
  children,
  onClick,
  onMouseEnter,
  onMouseLeave,
  onMouseDown,
  ref: callerRef,
  ...rest
}: LinkProps<H>) {
  // The string the anchor and the router both use: the path, with the typed
  // search params serialised onto it.
  // rscKit({ subdomains }): a path under one of those directories is its
  // subdomain's, and a root path written on one is the site's. The second
  // needs the browser's host, so it is placed after hydration - the server
  // has no host to render it with, and the anchor has to hydrate as sent.
  const host = useSyncExternalStore(noSubscription, browserHost, noHost)
  const href = placeHref(search ? withSearch(path, search as object) : path, host) as Route
  // A transition rather than a flag: the router's own transition, started
  // while this async action runs, joins it, so pending lasts until the page
  // is on screen - navigate() resolves when the tree is handed to React,
  // and a page that suspends commits after that.
  const [pending, startPending] = useTransition()
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const prefetchStrategy = prefetchProp === true ? 'hover' : prefetchProp === false ? 'none' : prefetchProp

  // `intent` is a hover that settled or a touch: the payload is decoded as
  // it lands, so the chunks the page names are loading before the click. A
  // link that only came into view fetches the bytes and stops there.
  const doPrefetch = useCallback(
    (intent = false) => {
      if (isExternalUrl(href)) return
      const fn = (window as any).__rsc_prefetch
      fn?.(href, cacheFor, intent)
    },
    [href, cacheFor],
  )

  // Only useEffect needed: prefetch on mount strategy
  useEffect(() => {
    if (prefetchStrategy === 'mount') {
      doPrefetch()
    }
  }, [prefetchStrategy, doPrefetch])

  // The link prefetches as it comes into view - the bytes, so a click finds
  // them however quick it is. See viewportPrefetch. The caller's ref still
  // fills - a dialog moving focus to its link needs the element as much as
  // the observer does - and a cleanup it returns is run, as React would
  // have: a wrapper that dropped it left the caller's listeners attached.
  const attach = useCallback(
    (node: HTMLAnchorElement) => {
      const watching = prefetchStrategy === 'hover' ? prefetchWhenVisible(node, () => doPrefetch()) : undefined
      let release: (() => void) | void

      if (typeof callerRef === 'function') release = callerRef(node) as (() => void) | void
      else if (callerRef) (callerRef as { current: HTMLAnchorElement | null }).current = node

      return () => {
        watching?.()

        if (typeof callerRef === 'function') {
          if (typeof release === 'function') release()
          else callerRef(null)
        } else if (callerRef) (callerRef as { current: HTMLAnchorElement | null }).current = null
      }
    },
    [prefetchStrategy, doPrefetch, callerRef],
  )

  const handleClick = useCallback(
    (e: MouseEvent<HTMLAnchorElement>) => {
      onClick?.(e)

      if (e.defaultPrevented) return

      const target = (e.currentTarget as HTMLAnchorElement).target
      if (target && target !== '_self') return
      if (!shouldInterceptClick(e) || isExternalUrl(href)) return

      // Hash-only links (#section) — let the browser scroll natively
      if (href.startsWith('#')) return

      e.preventDefault()

      // A hover that had not yet prefetched: the click is the navigation, and
      // a prefetch of the page being left for, firing after it, is a request
      // for nothing - seen as a stray 204 for a guarded link after landing
      // on the login page.
      if (hoverTimer.current !== null) {
        clearTimeout(hoverTimer.current)
        hoverTimer.current = null
      }

      const nav = (window as any).__rsc_navigate
      startPending(async () => {
        // A failed navigation is the router's to report; the link is only
        // no longer pending.
        await nav?.(href, { replace, preserveScroll, inPlace })?.catch(() => {})
      })
    },
    [href, replace, preserveScroll, inPlace, onClick],
  )

  const handleMouseEnter = useCallback(
    (e: MouseEvent<HTMLAnchorElement>) => {
      onMouseEnter?.(e)

      if (prefetchStrategy !== 'hover' && prefetchStrategy !== 'click') return

      if (hoverTimer.current !== null) clearTimeout(hoverTimer.current)

      hoverTimer.current = setTimeout(() => {
        hoverTimer.current = null
        doPrefetch(true)
      }, HOVER_PREFETCH_DELAY_MS)
    },
    [prefetchStrategy, doPrefetch, onMouseEnter],
  )

  const handleMouseLeave = useCallback(
    (e: MouseEvent<HTMLAnchorElement>) => {
      onMouseLeave?.(e)

      // Never fired: the pointer passed over on its way somewhere else.
      if (hoverTimer.current !== null) {
        clearTimeout(hoverTimer.current)
        hoverTimer.current = null
      }

      // Already in flight: give the connection back to whatever the pointer is
      // heading for. A prefetch that has landed is kept — see cancelPrefetch.
      if (isExternalUrl(href)) return
      ;(window as any).__rsc_cancel_prefetch?.(href)
    },
    [href, onMouseLeave],
  )

  // Touch gets no delay. There is no hovering to disambiguate — a touch is
  // already the start of a tap — and touchstart leads the click by little
  // enough that spending any of it waiting would waste the head start.
  //
  // And it decodes: the viewport prefetch that came before it, if one did,
  // fetched the bytes and left the chunks for the tap. This is the tap.
  const handleTouchStart = useCallback(() => {
    if (prefetchStrategy === 'hover' || prefetchStrategy === 'click') {
      doPrefetch(true)
    }
  }, [prefetchStrategy, doPrefetch])

  // A press is a click 60-100 ms from landing, and a quick one comes before
  // the hover has settled. Whatever the hover did not, this does; whatever
  // it did, this finds done.
  const handleMouseDown = useCallback(
    (e: MouseEvent<HTMLAnchorElement>) => {
      onMouseDown?.(e)

      if (e.button !== 0) return
      if (prefetchStrategy === 'hover' || prefetchStrategy === 'click') doPrefetch(true)
    },
    [prefetchStrategy, doPrefetch, onMouseDown],
  )

  // A link unmounted mid-hover (navigating away) must not prefetch afterwards.
  useEffect(
    () => () => {
      if (hoverTimer.current !== null) clearTimeout(hoverTimer.current)
    },
    [],
  )

  return (
    <LinkStatusContext.Provider value={{ pending }}>
      <a
        ref={attach}
        href={href}
        // The mark the bootstrap script's click listener looks for: a tap
        // on this before the router exists is held for it. See earlyClicks.
        data-rsc=""
        onClick={handleClick}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onTouchStart={handleTouchStart}
        onMouseDown={handleMouseDown}
        data-pending={pending ? '' : undefined}
        {...rest}
      >
        {children}
      </a>
    </LinkStatusContext.Provider>
  )
}
