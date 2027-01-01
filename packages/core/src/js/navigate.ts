/**
 * Core SPA navigation engine for RSC.
 *
 * Uses module-level state (singleton in the browser bundle).
 * The Flight deserializer is injected by createViteRscApp to avoid
 * duplicate bundling of react-server-dom-webpack.
 */

import { announceDocumentLoad, isLostConnection, isStaleAssetError, loadDocumentOnce } from './staleAssets.js'
import { isUpdated, markStale } from './updateStore.js'
import { navigationAbandoned, navigationCommitted, navigationReached, navigationStarted } from './perf.js'
import { preloadChunks } from './chunkPreload.js'
import { keptRecovered } from './keptError.js'
import { isExternalUrl, isSafeRedirect } from '../safeUrl.js'
import { isPayload, redirectedBack, reportClientFailure } from './errors.js'
import { depthPayloadName, keyedPayloadUrl } from './payloadKey.js'
import type { Route } from '../routes.js'
import { isReachable, reportReachable } from './onlineStore.js'
import { clearSlots, setSlot } from './slotStore.js'
// Shared with the host: it stores a page under this key and the client looks
// under it, so the format cannot live in two places.
import { retentionKey as retentionKeyFor, sharedDepth } from '../routing.js'

type ReactNode = unknown
type Deserializer = (stream: ReadableStream, options: Record<string, unknown>) => Promise<ReactNode>
type CallServerFn = (id: string, args: unknown[]) => Promise<unknown>

interface CacheEntry {
  /**
   * The payload as it arrived, undecoded. Decoding a payload is what loads
   * the client chunks it names, and a prefetch decoded on arrival loaded
   * the sign-in page's thirty chunks onto a landing page for every phone
   * visitor, whether they tapped or not. The text is kept; \`tree\` decodes
   * it the first time a navigation asks, which is the moment those chunks
   * are wanted.
   */
  body: Promise<string | null>
  /** The decoded page, on first read. */
  readonly tree: Promise<ReactNode>
  /** Every byte has arrived, so `tree` has nothing left to wait for. */
  settled: boolean
  /**
   * The page from the bytes still arriving: what a navigation reads when it
   * takes the entry before it has settled. `tree` decodes the whole text,
   * which is every byte the server will send - and a tap on a slow tab lands
   * on an entry a few milliseconds old, whose shell is in the browser while
   * the slowest thing on the page is still being fetched. Waiting for the
   * text held the old page and the url until then; the same tap on a link
   * nobody had prefetched showed the tab's skeleton at once. This reads the
   * payload from its first byte and goes on reading as it comes, which is
   * what that request would have done. Null when there is no page to read:
   * a redirect, or a request that failed.
   */
  follow(): Promise<ReactNode>
  /** Stop the request, for a navigation that took the entry and was overtaken. */
  cancel(): void
  expiresAt: number
  /**
   * What the server said about the payload. A prefetch is a real request, so
   * it comes back partial like any other — losing that and treating it as a
   * whole document replaces the root with a page that has no layouts.
   */
  segmentDepth: number
  layouts: string[] | null
  /**
   * The slot this payload fills, when it is one region rather than a segment.
   *
   * A prefetch is a real request and comes back as whatever the host answers.
   * An interception answers with the interceptor alone, and an entry that
   * forgets that is applied as a whole document — so a hovered modal link
   * renders the modal *as* the page, with nothing around it. Only after a
   * hover, which is why a scripted click never finds it.
   */
  slot: string | null
  /** The chain held when this was prefetched - see isUsable. */
  heldWhenFetched: string
  /** An intercepted view: rendered for the page it was asked from, not only for its chain. */
  intercepted: boolean
  /**
   * Asked for because the pointer settled on the link, so leaving the link
   * drops it. One asked for as the link came into view is not the pointer's
   * to drop: a mouse crossing a menu in the first second of a page threw away
   * what sight had asked for, and the click on it later waited for all of it.
   */
  hovered: boolean
  /**
   * Where the prefetch was sent instead, when the host answered a redirect.
   * The entry leaves the cache - a hover must not navigate - but a click
   * that took the entry while the request was in flight awaits its tree, and
   * a tree of null committed as the page was the whole document gone: url
   * changed, root unmounted, nothing in the console. On a phone the tap's
   * touchstart prefetches with no delay and the click lands 100-300 ms
   * later, the length of a round trip, so a tapped link to a guarded page
   * blanked the page about half the time. The navigation reads this and
   * follows it, the way it follows a redirect on its own request.
   */
  redirectTo: string | null
  /** The request failed or was aborted; a navigation that took the entry asks again. */
  failed: boolean
}

interface InterceptEntry {
  /** A regular expression's source, written by the build. */
  pattern: string
  slot: string
}

let version = ''
/** Pages a navigation is fetching right now, so a prefetch does not ask again. */
const navigating = new Set<string>()
let onNavigate:
  | ((tree: ReactNode, key: string, segmentDepth: number, inPlaceOf?: string | null, keepsPrevious?: boolean) => void)
  | null = null
let onRestore: ((key: string, maxAge?: number, inPlaceOf?: string | null) => boolean) | null = null
/**
 * Re-render the whole document in place, for revalidate("all"): the page the
 * visitor is on, not a page they went to. Without one registered, the
 * navigation handler at depth 0 is used, which shows the tree as a page.
 */
let onReplaceRoot: ((tree: ReactNode) => void) | null = null

/** Whether a navigation to the key would reveal a held page, asked without revealing it. */
let isHeldPage: ((key: string, maxAge?: number) => boolean) | null = null
/** Drop the pages held behind the one on screen - after a mutation. */
let dropHeld: (() => void) | null = null
/**
 * Render a decoded page in the background, hidden, before the click - see
 * warm(). Given the same tree the navigation will hand to onNavigate, so
 * that the navigation is a reveal of work already done rather than a render.
 */
let onPrerender: ((tree: ReactNode, key: string, segmentDepth: number) => void) | null = null

/**
 * How stale a held page may be and still be revealed by a link.
 *
 * The back button ignores this: it names a moment, and the page from that
 * moment is the right answer however old. A link says "go here", so there is a
 * point past which answering with what you saw before is stale data presented
 * as fresh. Thirty seconds covers leaving a form to check something and coming
 * straight back, which is the case this exists for.
 */
const REVEAL_WITHIN_MS = 30_000

let flightDeserializer: Deserializer | null = null
let callServerFn: CallServerFn | null = null
let activeController: AbortController | null = null
const cache = new Map<string, CacheEntry>()
/** In-flight prefetches, so one the pointer moved away from can be dropped. */
const prefetchControllers = new Map<string, AbortController>()
let interceptManifest: InterceptEntry[] = []

// The layout chain currently mounted, outermost first. Sent so the server can
// skip re-rendering the layouts still on screen.
let heldLayouts: string[] = []

/**
 * The chain each page was shown under, by retention key.
 *
 * A held page revealed - the back button, or a link to the page just left -
 * puts its layouts back on screen, and the chain has to say so. It used to
 * keep the chain of the page being left: home, a category, back to home,
 * then another category claimed the first category's layout as mounted. The
 * server sent the page alone, and the client put it in the boundary that
 * layout owns - inside the hidden category. The url changed and the page did
 * not, and every tap after it did the same, until a reload. The demo froze
 * on a phone within a dozen taps.
 *
 * Bounded like the payload cache: a key that is no longer held is never
 * asked for, so the oldest can go.
 */
const chainOf = new Map<string, string[]>()
const MAX_CHAINS = 64

function rememberChain(key: string): void {
  chainOf.delete(key)
  chainOf.set(key, heldLayouts)

  while (chainOf.size > MAX_CHAINS) {
    const oldest = chainOf.keys().next().value as string | undefined

    if (oldest === undefined) break

    chainOf.delete(oldest)
  }
}

/**
 * The boundary depth an interception was rendered at, while one is showing.
 *
 * An interceptor replaces a slot on the layout that declares it, so leaving the
 * intercepted view has to re-render that layout for the slot to go back to its
 * default. Left to itself the next navigation shares the whole chain, replaces
 * only the page below it, and the modal stays open over the new one.
 */
let interceptedAtDepth: number | null = null

/**
 * The url showing underneath an open interception.
 *
 * An interception puts something in a slot on a page that stays where it is,
 * so closing it is not a navigation at all — the page beneath was never
 * replaced. Remembering which url that is means going back to it costs
 * nothing, rather than fetching and rebuilding a page that is already on
 * screen with everything the user typed into it.
 */
let interceptedOver: string | null = null

/**
 * The url an interception was opened from, whichever way it was rendered -
 * the page still on screen under the modal. Only stillShowing asks.
 */
let interceptedFrom: string | null = null

const DEFAULT_PREFETCH_TTL = 30_000
/**
 * How long a payload the host marked `public` is kept.
 *
 * The same build-time bytes for everyone, so the only way it changes is a
 * deploy, and the version handshake catches that on the tap. Thirty seconds
 * was Next's figure for a dynamic page; its static pages are held five
 * minutes, and a landing page read for a minute before the tap on Sign in
 * was, at thirty, an expired entry and a round trip on a phone.
 */
const STATIC_PREFETCH_TTL = 300_000

/**
 * How many prefetched payloads are kept. Entries carry a TTL but were only
 * dropped when read again, so a long session hovering its way through a big
 * nav held every payload it had ever fetched. On insert, anything expired
 * goes, and past the cap the oldest goes - insertion order is age.
 */
const MAX_CACHED = 50

function makeRoom(): void {
  const now = Date.now()

  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now && !prefetchControllers.has(key)) cache.delete(key)
  }

  while (cache.size >= MAX_CACHED) {
    const oldest = cache.keys().next().value as string | undefined

    if (oldest === undefined) break

    prefetchControllers.get(oldest)?.abort()
    prefetchControllers.delete(oldest)
    cache.delete(oldest)
  }
}

/**
 * Where a payload lives when there is no server to negotiate with.
 *
 * Normally the payload and the page share a url and are told apart by the
 * X-RSC header. A static host cannot vary by header — it serves one file per
 * url — so an exported build gives payloads their own addresses and the client
 * asks for those instead.
 */
let staticPayloadSuffix: string | null = null

/**
 * The route table, on a static host only - as the question asked of it.
 *
 * A server works out how much of the page to send by comparing the chain the
 * client sent with the route's own, and says so in a header. A file server
 * does neither — so on an exported site the client has to know the target's
 * layout chain before it asks, or every navigation takes the whole document
 * and replaces the root, which unmounts everything retained behind it.
 *
 * Installed, not imported: matching a url against a route table is the host's
 * routing (routing.ts), and imported here it shipped to every app with a
 * server to ask. staticRoutes.ts holds it, and only an export's browser entry
 * imports that - before it starts the app, so the matcher is here by the first
 * question. Null everywhere else, and every question answers null.
 */
export type StaticMatcher = (pathname: string, held: string[]) => { depth: number; chain: string[] } | null

let staticMatcher: StaticMatcher | null = null

export function setStaticMatcher(matcher: StaticMatcher | null): void {
  staticMatcher = matcher
}

/**
 * The layout chain of the page loaded from a file, since no header said.
 *
 * Without this the client believes it holds nothing, every navigation asks
 * for a whole document, and the depth variants sitting beside it are never
 * requested — the export looks correct and retention silently never happens.
 */
export function seedStaticChain(url: string): boolean {
  const segments = staticSegments(url)

  if (!segments) return false

  heldLayouts = segments.chain
  rememberChain(retentionKey(url, null))

  return true
}

/**
 * The depth an exported payload should be asked for, and the chain it leaves
 * mounted — the two things a header would otherwise have carried.
 *
 * Against the chain the request is made with, never against whatever is
 * mounted by the time the answer arrives. A prefetch is fetched against one
 * chain and applied later, and reading live state here labels its payload
 * with a depth it was not rendered for.
 */
function staticSegments(url: string, held: string[] = heldLayouts): { depth: number; chain: string[] } | null {
  return staticMatcher && staticMatcher(new URL(url, window.location.origin).pathname, held)
}

export function setStaticPayloads(suffix: string | null): void {
  staticPayloadSuffix = suffix
}

/**
 * Whether an answer is a payload, rather than a page a host sent in its place.
 *
 * A server labels its payloads. A file server labels one by extension -
 * commonly application/octet-stream - so an exported site cannot be held to
 * the type; what it does say is that it has no such file, with a 404 or with
 * a page of its own. Decoded as a payload that failed, and a link to a
 * missing page did nothing at all.
 */
function answeredPayload(response: Response): boolean {
  const type = response.headers.get('Content-Type') ?? ''

  return staticPayloadSuffix === null ? type.includes('text/x-component') : response.ok && !type.startsWith('text/html')
}

/**
 * A payload asked for from the app gets its own url, keyed on the headers that
 * shape it (payloadKey.ts), so a cache that ignores Vary cannot mix it up with
 * the document. A static payload is a file with its own name already.
 */
function keyed(url: string, headers: Record<string, string>): string {
  return staticPayloadSuffix === null ? keyedPayloadUrl(url, headers) : url
}

/** The url a page boots from: its payload, at its own url when the app answers it. */
export function bootPayloadUrl(url: string): string {
  return keyed(payloadUrl(url), { 'X-RSC': '1' })
}

/** The url to request a payload from, which is the page's own unless exported. */
export function payloadUrl(url: string, held: string[] = heldLayouts): string {
  if (staticPayloadSuffix === null) return url

  const parsed = new URL(url, window.location.origin)
  const path = parsed.pathname.replace(/\/+$/, '')
  const segments = staticSegments(url, held)

  // The variant for exactly the depth this client shares. Asking for the whole
  // document when a segment would do is not merely wasteful: it replaces the
  // root, and replacing the root throws away every page retained behind it.
  const name =
    segments && segments.depth > 0 ? depthPayloadName(staticPayloadSuffix, segments.depth) : staticPayloadSuffix

  return `${path}/${name}${parsed.search}`
}

/**
 * What a static payload was fetched as, recorded against its own response.
 *
 * The depth asked for and the depth applied have to be the same number. Worked
 * out separately at the two call sites they can disagree — and a payload
 * rendered whole but applied as a segment nests a boundary inside itself,
 * which does not error, it recurses until the renderer stops responding.
 */
const staticFetches = new WeakMap<Response, { depth: number; chain: string[] }>()

export function setVersion(v: string): void {
  version = v
}

/**
 * Tell the worker which build the server is on, and wait to be heard - a
 * document load follows, and the message has to land before the request
 * the load makes. Bounded: a worker that does not answer is not worth a
 * visitor's wait, and a page with no worker has nothing to tell.
 */
async function tellWorkerServerBuild(build: string | null): Promise<void> {
  if (!build || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return

  const worker = navigator.serviceWorker.controller

  if (!worker) return

  await new Promise<void>((resolve) => {
    const channel = new MessageChannel()
    const done = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(done, 300)

    channel.port1.onmessage = done
    worker.postMessage({ type: 'rsc-kit:server-build', version: build }, [channel.port2])
  })

  // And look for the successor now rather than on the next navigation.
  void navigator.serviceWorker
    .getRegistration()
    .then((registration) => registration?.update())
    .catch(() => {})
}

/**
 * The layout chain the client is holding.
 *
 * Seeded from the initial page's response and updated on every navigation, so
 * the next request can say what is already mounted.
 */
export function setHeldLayouts(chain: string[]): void {
  heldLayouts = chain
  rememberChain(retentionKey(window.location.href, null))
}

export function getHeldLayouts(): string[] {
  return heldLayouts
}

export function setNavigateHandler(
  fn: (tree: ReactNode, key: string, segmentDepth: number, inPlaceOf?: string | null, keepsPrevious?: boolean) => void,
): void {
  onNavigate = fn
}

export function setReplaceRootHandler(fn: ((tree: ReactNode) => void) | null): void {
  onReplaceRoot = fn
}

export function setHeldHandlers(
  held: ((key: string, maxAge?: number) => boolean) | null,
  drop: (() => void) | null,
): void {
  isHeldPage = held
  dropHeld = drop
}

/**
 * Everything the router holds about pages other than the one on screen,
 * dropped: prefetched payloads, and pages kept behind this one.
 *
 * After an action that revalidated. The list a link prefetched before the
 * mutation still shows the table without the new row - visit() landed on
 * it with no request made, and a reload showed the row. What was fetched
 * before a write is not a cache of what is true after it; the pages held
 * for the back button are from before it too.
 */
export function forgetOtherPages(): void {
  for (const [key, controller] of prefetchControllers) {
    controller.abort()
    prefetchControllers.delete(key)
  }

  cache.clear()
  dropHeld?.()
}

/**
 * Where an action that redirected sends the visitor: a navigation that
 * replaces the form's history entry.
 *
 * A navigation names the layouts it holds and the server leaves them out -
 * right for most redirects, which change nothing a layout reads, and cheap.
 * An action that did change one says so the way any action does, with
 * revalidate(), and the destination is then asked for whole, layouts
 * included, as refresh('all') asks. Anything but 'page': a named section can
 * live in a layout, and the destination's page is asked for fresh anyway.
 * Before, the revalidation was dropped with the redirect, and a team switch
 * that asked for 'all' still showed the old team's name in the sidebar.
 */
export async function followActionRedirect(location: string, revalidated: string[] = []): Promise<void> {
  forgetOtherPages()

  if (revalidated.some((target) => target !== 'page')) heldLayouts = []

  // back() to the page the form is on is that page again, not a new one: the
  // reader stays where they were, as refresh() keeps them. Regenerating
  // recovery codes halfway down a settings page jumped to its top.
  const back = redirectedBack(location, window.location.pathname + window.location.search)
  const positions = back && scrollPositions()

  await go(location as Route, { replace: true, preserveScroll: back })

  if (positions) restoreScroll(positions)
}

export function setPrerenderHandler(fn: ((tree: ReactNode, key: string, segmentDepth: number) => void) | null): void {
  onPrerender = fn
}

/**
 * How the router reveals a page that is still mounted behind the current one.
 *
 * Returning true means the page was restored with its client state intact and
 * no request was made.
 */
export function setRestoreHandler(fn: (key: string, maxAge?: number, inPlaceOf?: string | null) => boolean): void {
  onRestore = fn
}

export function setDeserializer(fn: Deserializer): void {
  flightDeserializer = fn
}

export function setCallServer(fn: CallServerFn): void {
  callServerFn = fn
}

/**
 * The urls a route.ts answers, so a link to one is treated as the anchor it
 * is: no prefetch - a hover must not run a route, or start an OAuth flow - and
 * a full navigation rather than a payload fetch, since the answer is a
 * Response, not a page. Baked into the generated browser entry from the route
 * tree.
 */
let apiRoutePatterns: RegExp[] = []

export function setApiRoutes(patterns: string[]): void {
  apiRoutePatterns = patterns.map(
    (pattern) =>
      new RegExp(
        '^' +
          pattern
            .split('/')
            .map((part) =>
              // A catch-all takes zero segments or more, as the server's
              // does: /api/[...rest] answers /api too. The `?` makes the
              // slash before it optional, and the group keeps /apix out.
              part.startsWith('[...')
                ? '?(/.*)?'
                : part.startsWith('[')
                  ? '[^/]+'
                  : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
            )
            .join('/') +
          '/?$',
      ),
  )
}

/**
 * Leave for a document load, and say why.
 *
 * In place of the entry being left when the navigation was asked to replace
 * it. A redirect from inside a boundary is performed after its page was
 * shown and pushed, and `href` would keep that url in history: Back from where
 * it went returns to a page that redirects again.
 */
function loadDocument(url: string, reason: string, replace?: boolean): void {
  announceDocumentLoad(url, reason)

  if (replace) window.location.replace(url)
  else window.location.href = url
}

/** Whether a url is one a route.ts answers. */
export function isApiRoute(url: string): boolean {
  if (apiRoutePatterns.length === 0) return false

  try {
    const { pathname } = new URL(url, window.location.origin)

    return apiRoutePatterns.some((pattern) => pattern.test(pathname))
  } catch {
    return false
  }
}

export function setInterceptManifest(entries: InterceptEntry[]): void {
  interceptManifest = entries
}

/**
 * Check if a URL matches any intercept pattern.
 * Returns the matching slot name, or null if no match.
 */
function matchIntercept(url: string): string | null {
  if (interceptManifest.length === 0) return null

  let pathname: string
  // Decoded, as the server compares a static segment: /café arrives as
  // /caf%C3%A9, and an interceptor under a directory spelled outside ASCII
  // matched only on the server. A path that decodes to nothing is no
  // interceptor's there either. The entries come most specific first, the
  // order the server ranks them in, so the first that matches is the one.
  try {
    pathname = decodeURI(new URL(url, window.location.origin).pathname)
  } catch {
    return null
  }

  for (const entry of interceptManifest) {
    if (new RegExp(entry.pattern).test(pathname)) return entry.slot
  }

  return null
}

export function renderTree(tree: ReactNode): void {
  onNavigate?.(tree, retentionKey(window.location.href, null), 0)
}

/**
 * Identity of a page for retention purposes.
 *
 * Path and query only: a hash is a position within the same page, and an
 * intercepted route is a different rendering of the same URL, so it retains
 * separately from the full page.
 */
export function retentionKey(url: string, interceptSlot: string | null): string {
  let path: string

  try {
    const parsed = new URL(url, window.location.origin)
    path = parsed.pathname + parsed.search
  } catch {
    path = url.split('#')[0]
  }

  return retentionKeyFor(path, interceptSlot)
}

function fetchRscPayload(
  url: string,
  signal?: AbortSignal,
  interceptSlot?: string,
  refererUrl?: string,
  chain: string[] = heldLayouts,
  // A prefetch is speculative and a navigation is not, but on the wire they
  // were identical — so a click could queue behind several prefetches the user
  // had already moved past. Over HTTP/1.1 a browser opens ~6 connections per
  // origin, which a sweep across a nav bar fills on its own.
  priority: 'high' | 'low' = 'high',
  /**
   * A prefetch is speculative: a 409 on one must not load a document the
   * visitor never asked for. A viewport prefetch of the sign-in link, sent
   * from an old page after a deploy, took the visitor reading the home page
   * to /login half a second after it appeared - and a hover over a sidebar
   * link did the same to a half-filled form. The session is marked stale
   * instead, so the next navigation the visitor makes is a document load.
   */
  speculative = false,
  /**
   * Ask for the not-found page in place of this url's page: its own render
   * said, after the shell had gone out, that nothing is here.
   */
  notFound = false,
): Promise<Response> {
  const headers: Record<string, string> = {
    'X-RSC': 'true',
    'X-RSC-Version': version,
  }

  if (notFound) {
    headers['X-RSC-Not-Found'] = '1'
  }

  if (chain.length) {
    headers['X-RSC-Segments'] = chain.join(',')
  }

  if (interceptSlot) {
    headers['X-RSC-Intercept'] = interceptSlot
  }

  if (refererUrl) {
    headers['X-RSC-Referer'] = refererUrl
  }

  // `priority` is not in every lib.dom yet; browsers without it ignore it.
  const asked = staticSegments(url, chain)
  const request = fetch(keyed(payloadUrl(url, chain), headers), {
    // Beside the key, not in it: a prefetch is answered as the click would
    // be. prefetching() is told, so a guard on a link the visitor only
    // scrolled past does not remember it as where they were going.
    headers: speculative ? { ...headers, 'X-RSC-Prefetch': '1' } : headers,
    signal,
    priority,
  } as RequestInit).catch((err: unknown) => {
    // Nothing answered at all. An abort is our own doing, not the network's —
    // leaving a link cancels its prefetch, and that must not read as offline.
    if (!(err instanceof DOMException && err.name === 'AbortError')) {
      reportReachable(false)
    }

    throw err
  })

  return request.then(async (response) => {
    // What this payload was asked for, so the apply side cannot work out a
    // different answer from state that has moved on since.
    if (asked) staticFetches.set(response, asked)

    // Something answered, whatever it said. A 500 is a reachable server.
    reportReachable(true)
    // Adopt the server's build version from the first response that carries
    // one. Until we know it we send an empty version, which the middleware
    // treats as "no opinion"; afterwards a redeploy mid-session answers 409.
    const served = response.headers.get('X-RSC-Version')

    if (served && version === '') {
      version = served
    }

    if (response.status === 409) {
      const location = response.headers.get('X-RSC-Location')
      // Server-chosen, so checked again here: the engine refuses these at the
      // source, but a host in front of it can put anything on the header.
      // Once per url: a worker still serving the last build's document would
      // answer the load with it, and the next click would be here again.
      const to = isSafeRedirect(location ?? url) ? (location ?? url) : url

      // The worker first. It serves a stored document from its cache, and
      // its cache is the build this page came from - the document it would
      // answer the load with is the one being left. Told which build the
      // server is on, it serves the network for a copy from any other, and
      // is asked to look for its successor. Then the load.
      //
      // Only in a build that wrote a worker: `false` here is a literal from
      // the build (vite.ts), and the call and the function go with it. See
      // updateStore.ts for why the test is written out.
      if (typeof __RSC_OFFLINE__ == 'undefined' || __RSC_OFFLINE__) await tellWorkerServerBuild(served)

      // The server's word is the confirmation, whoever asked: from here a
      // navigation is a document load, without asking again. A tap on
      // another link while this one's document loads goes there, rather
      // than being told 409 and refused by the once-per-url guard.
      markStale()

      if (speculative) throw new Error('Page from an earlier build; the next navigation reloads')

      if (loadDocumentOnce(to)) throw LEAVING

      throw new Error('Page from an earlier build, even after reloading')
    }

    return response
  })
}

/**
 * Deserialize a Flight response into a React tree.
 *
 * Client modules, CSS <link>s and <title>/<meta> all travel inside the Flight
 * payload — @vitejs/plugin-rsc emits stylesheet links as tree elements and
 * resolves client references through its own browser runtime, and React 19
 * hoists document metadata into <head>. Nothing needs injecting from headers.
 */
function deserializeResponse(response: Response, url: string, whole?: boolean): Promise<ReactNode> {
  // A refresh nobody asked for is applied whole or not at all. React takes the
  // tree at its first row, and a connection that drops after that rejects the
  // rows still owed inside the page - "network error" in the route's error
  // boundary, over a page that was fine. Read to the end first, and a drop is
  // a failed refresh the page never sees.
  return whole
    ? response.arrayBuffer().then((bytes) => deserializeStream(new Response(bytes).body!))
    : unbroken(response.body!, url, deserializeStream)
}

/**
 * Decode a payload whose connection may break.
 *
 * React takes a tree at its first row. A break after that rejects the rows
 * still owed inside the page on screen, and with no error.tsx over them React
 * unmounts it. So a break is passed on only while there is nothing to show.
 * Later, the rows are left waiting behind their fallbacks and the page at
 * `url` is asked for again.
 */
export function unbroken<T>(
  body: ReadableStream<Uint8Array>,
  url: string,
  decode: (stream: ReadableStream<Uint8Array>) => PromiseLike<T>,
): Promise<T> {
  const reader = body.getReader()
  let came = false
  let shown = false
  const tree = Promise.resolve(
    decode(
      new ReadableStream<Uint8Array>({
        pull: (controller) =>
          reader.read().then(
            ({ done, value }) => {
              if (done) return controller.close()
              came = true
              controller.enqueue(value)
            },
            async (error) => {
              // What came may be enough, and waiting for a component's code.
              if (came && !shown)
                await Promise.race([tree.catch(() => {}), new Promise((resolve) => setTimeout(resolve, 2000))])
              if (!shown || error?.name === 'AbortError') throw error
              refreshUntil(url)
            },
          ),
        cancel: (reason) => reader.cancel(reason),
      }),
    ),
  )

  tree.then(
    () => (shown = true),
    () => {},
  )

  return tree
}

/**
 * Ask for the page at `url`, which arrived in part, until all of it comes.
 * Behind whatever the visitor is doing: never over a navigation of theirs, and
 * applied whole or not at all. Once they have left it, it is only made sure
 * that Back asks for it, rather than revealing the part.
 */
export function refreshUntil(url: string, pause = 1000): void {
  setTimeout(() => {
    if (!stillShowing(url)) return forgetOtherPages()
    // Nor before the page has come alive, and can be given one.
    if (activeController || !(window as { __rsc_hydrated?: boolean }).__rsc_hydrated) return refreshUntil(url, pause)

    refresh('all', '').catch(() => refreshUntil(url, Math.min(pause * 2, 15_000)))
  }, pause)
}

function deserializeStream(stream: ReadableStream): Promise<ReactNode> {
  return flightDeserializer!(stream, {
    callServer:
      callServerFn ??
      (async () => {
        throw new Error('Server actions not initialized')
      }),
  })
}

declare const __RSC_OFFLINE__: boolean | undefined
declare const __RSC_SITE_HOST__: string | null | undefined
declare const __RSC_SUBDOMAINS__: readonly string[] | null | undefined

/**
 * subdomainHref (hostRouting.ts) for the browser, written small: it ships in
 * the runtime every interactive page loads. The two must agree, and
 * tests/js/subdomains.test.ts holds them to it.
 */
export function placed(url: string, host = location.hostname): string {
  const labels = typeof __RSC_SUBDOMAINS__ == 'object' && __RSC_SUBDOMAINS__

  // First and alone, so an app without subdomains, whose build defines this
  // as null, ships none of what follows.
  if (!labels) return url

  const site = typeof __RSC_SITE_HOST__ == 'string' && __RSC_SITE_HOST__

  if (!site || url[0] != '/' || url[1] == '/') return url

  const bare = site.split(':')[0]
  const onLabel = labels.some((label) => host == label + '.' + bare)

  // A preview, a platform's name, localhost: no subdomain to go to.
  if (!onLabel && host.replace(/^www\./, '') != bare) return url

  const [, first, rest] = /^\/([^/?#]+)(.*)/.exec(url) ?? []

  if (labels.includes(first)) return `//${first}.${site}${rest[0] == '/' ? rest : '/' + rest}`

  return onLabel ? '//' + site + url : url
}

/**
 * Whether a cached payload can be used for a navigation claiming this chain.
 *
 * A partial payload starts below the layouts its page shared with the one it
 * was asked from, so it fits any page sharing exactly as many - counted with
 * the function the server counted with. Only the very chain it was asked from
 * used to do: the menu a page had prefetched was worth nothing once the
 * visitor was inside a section with a layout of its own, and every click in it
 * fetched again what was already here. One layout more in common is no fit: it
 * would be rebuilt over the one on screen, and what was typed in it lost.
 *
 * The chain is the one the navigation is about to claim, not whatever happens
 * to be mounted.
 */
function isUsable(cached: CacheEntry | undefined, chain: string[]): boolean {
  if (!cached || cached.expiresAt <= Date.now()) return false

  const held = chain.join(',')

  return (
    cached.heldWhenFetched === held ||
    (!cached.intercepted && cached.layouts !== null && sharedDepth(held, cached.layouts) === cached.segmentDepth)
  )
}

/**
 * Whether a navigation to this url would be served from the prefetch cache.
 *
 * Lets a caller decide whether showing an already-fetched page is free. A form
 * uses it to put its target route's shell on screen while the real query runs:
 * worth doing when the shell is in hand, never worth an extra request.
 */
export function isPrefetched(url: string): boolean {
  if (isExternalUrl(url)) return false

  const interceptSlot = matchIntercept(url)
  const cacheKey = retentionKeyFor(url, interceptSlot)

  return isUsable(cache.get(cacheKey), claimedChain(interceptSlot))
}

/**
 * The layout chain a navigation to a url will claim.
 *
 * Leaving an interception claims fewer layouts than are held, which is what
 * forces the layout owning the slot to render again so the slot can empty.
 * Both sides have to agree on it: a prefetch recorded against a different
 * chain can never be used, so the close of every modal refetched a payload it
 * had already fetched.
 */
function claimedChain(interceptSlot: string | null): string[] {
  return !interceptSlot && interceptedAtDepth !== null ? heldLayouts.slice(0, interceptedAtDepth) : heldLayouts
}

/**
 * How many redirects a single navigation will follow before giving up.
 *
 * A page that redirects to itself is a mistake someone will make, and without
 * a ceiling it is an unbounded loop of requests rather than an error. The
 * browser's own limit for HTTP redirects is 20; this is smaller because these
 * are full renders, not header exchanges.
 */
const MAX_REDIRECTS = 8

/** The page this app last put under the address bar: path and query. */
let shown: string | null = null

/**
 * Follow the browser's own moves through history, from boot. Back and forward
 * reveal the page you were on, with its state.
 */
export function watchHistory(): void {
  if (shown !== null) return

  shown = retentionKey(window.location.href, null)
  window.addEventListener('popstate', popped)
  // A url written without this router - nuqs's shallow update - says so with
  // the same event, and is what is showing from then on.
  window.addEventListener('rsc-navigate', () => {
    shown = retentionKey(window.location.href, null)
  })
}

/**
 * Put a page come back to where it was left, if the browser could not.
 *
 * It places a page as the url changes. One no longer mounted is still on its
 * way then, and too short: after a reload - or a phone that dropped the tab
 * from memory - Back to a long list showed its top. So a link writes the place
 * on the entry it leaves, and this waits until the page is tall enough, for as
 * long as it could still be the page arriving, or until the visitor scrolls it
 * themselves.
 */
function returnTo(y: number): void {
  const page = shown
  const until = Date.now() + 3000

  for (const by of ['wheel', 'touchstart']) window.addEventListener(by, () => (y = 0), { once: true, passive: true })

  const place = () => {
    if (shown !== page || window.scrollY >= y - 1 || Date.now() > until) return
    if (document.documentElement.scrollHeight - window.innerHeight >= y - 1) window.scrollTo(0, y)

    requestAnimationFrame(place)
  }

  requestAnimationFrame(place)
}

/**
 * Write the history entry for a page that is now showing. A link to the url
 * already in the address bar replaces its entry, as a browser does, rather
 * than leaving two of them to go back through. Answers where the entry was
 * scrolled to when a link last left it, for returnTo().
 */
function entered(url: string, replace?: boolean): number {
  // Used once: what is written below takes it off. From then on the entry is
  // left by Back and Forward too, which write nothing, and an old place would
  // be the wrong one.
  const y = Number(history.state?.rscY ?? 0)
  const same = url === window.location.pathname + window.location.search + window.location.hash

  // For returnTo(), beside what an app keeps there itself.
  if (!replace && !same) history.replaceState({ ...history.state, rscY: window.scrollY }, '')

  history[replace || same ? 'replaceState' : 'pushState'](null, '', url)
  shown = retentionKey(url, null)

  return y
}

/** How many times Back or Forward was used: what settle() was asked before is not for the page they reached. */
let traversed = 0

/** Where a page arrived at by a link starts: its hash's element, or the top. Once React has committed. */
function settle(url: string): void {
  const before = traversed

  requestAnimationFrame(() => {
    // Gone back from before a busy page gave this frame: the browser has put
    // the reader where they were, and the top was the other page's.
    if (traversed !== before) return

    const at = url.indexOf('#')
    let target: Element | null = null

    try {
      if (at >= 0) target = document.getElementById(decodeURIComponent(url.slice(at + 1)))
    } catch {
      // A hash that is not an encoded id names nothing.
    }

    if (target) target.scrollIntoView()
    else window.scrollTo(0, 0)
  })
}

/**
 * Back or forward. Between two places on one page it is the browser's alone:
 * once the page was no longer held, a "#section" link fetched it again and
 * threw the reader to the top.
 */
function popped(): void {
  traversed++

  const to = retentionKey(window.location.href, null)

  if (to === shown && interceptedOver === null) return

  shown = to
  // Wherever the browser just went; not a literal this app wrote.
  go(window.location.href as Route, { replace: true, restore: true }).catch(() => {
    // Offline: the url has changed and the page could not. Asked again once
    // it can be, unless the visitor is somewhere else by then.
    shown = ''
    addEventListener('online', popped, { once: true })
  })
}

/** fetchRscPayload's word that it has sent the page to load the document. */
const LEAVING = new Error('Page from an earlier build; reloading')

/**
 * Until the document this page was sent to replaces it.
 *
 * A load the router started is the navigation, still going. Settled at
 * once, the tapped link stopped showing it was busy while the next page
 * was still on its way - and an installed app has no address bar and no
 * spinner, so the page looked like it had ignored the tap, and was tapped
 * again. Ten seconds, the once-per-url guard's window (staleAssets.ts),
 * or until this page shows again: a load can be stopped, or gone back from.
 */
function leaving(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 10_000)
    addEventListener('pageshow', () => resolve())
    addEventListener('popstate', () => resolve())
  })
}

/** The navigation in flight, and where to. */
let going: { url: string; done: Promise<void>; at: number } | null = null

/**
 * Go to a url, the way a Link does.
 *
 * `url` is typed to the routes the build found; cast with `as Route` when the
 * destination is computed rather than written.
 *
 * Asked again for where it is already going, it is the same navigation. A
 * second tap on a link that has not answered yet used to abort the first
 * request and send another, and a browser answers one url one request at a
 * time: the second waited out the first, abandoned, before starting its own.
 * On a phone, four taps after a deploy put the page three round trips further
 * away than one did. For five seconds: a request with no answer by then may
 * never have one, and a tap that does nothing is all the visitor can do.
 *
 * Only for a caller from outside - a Link, visit(). The router's own
 * navigations - back, a redirect followed, a refresh after a change - call
 * go(), and are never answered by one that started before them.
 */
export function navigate(url: Route, opts?: Parameters<typeof go>[1]): Promise<void> {
  if (going?.url === url && Date.now() - going.at < 5000) return going.done

  const done = go(url, opts)
  const now = (going = { url, done, at: Date.now() })
  const clear = () => {
    if (going === now) going = null
  }

  done.then(clear, clear)

  return done
}

async function go(
  url: Route,
  opts?: {
    replace?: boolean
    preserveScroll?: boolean
    restore?: boolean
    /**
     * This url is the page on screen asked again with another query - a
     * search, a filter, the next page of a list. The page keeps its place
     * while the new one loads, rather than a second page mounting beside it
     * with every fallback showing. Back still returns to the one it left.
     * Another path is an ordinary navigation.
     */
    inPlace?: boolean
    /** Internal: how many redirects led here. */
    redirectsFollowed?: number
    /**
     * This url's page decided it does not exist after the shell was sent:
     * ask for the not-found page and render it where the page was. The url
     * and the history entry stay; what a prefetch kept is not the answer.
     */
    notFound?: boolean
    /** Internal: a refresh a change asked for, not the visitor - see deserializeResponse. */
    background?: boolean
  },
): Promise<void> {
  const redirectsFollowed = opts?.redirectsFollowed ?? 0

  // rscKit({ subdomains }): visit('/merchant/orders'), a redirect to it, or a
  // root path on a subdomain goes to the host it belongs on - another origin
  // is a document load, below.
  url = placed(url) as Route

  // The worker has said a newer build is live. This page's client cannot
  // load what that build's payloads name, so the next navigation is the
  // document, from the new build - the router knows; the banner was only
  // advice. Not for a restore: going back to a page still held asks the
  // server for nothing.
  if (!opts?.restore && isUpdated()) {
    loadDocument(url, 'newer-build', opts?.replace)

    return leaving()
  }

  if (redirectsFollowed > MAX_REDIRECTS) {
    throw new Error(`Too many redirects following a navigation (${MAX_REDIRECTS}); last was ${url}`)
  }

  // External URLs can't be fetched (CORS) — go directly to full page navigation
  if (isExternalUrl(url)) {
    loadDocument(url, 'external', opts?.replace)
    return
  }

  // A route.ts answers with a Response, not a page: a download, a redirect
  // that decides where someone belongs, a sign-out, an OAuth start that
  // bounces to another site a fetch cannot follow. The browser goes there.
  if (isApiRoute(url)) {
    loadDocument(url, 'api-route', opts?.replace)
    return
  }

  // A place on the page already showing - "#x", or this url with a hash -
  // is the browser's: it scrolls, and asks the server for nothing.
  const at = url.indexOf('#')

  if (
    at >= 0 &&
    !opts?.restore &&
    interceptedOver === null &&
    (at === 0 || retentionKey(url, null) === retentionKey(window.location.href, null))
  ) {
    const hash = url.slice(at)

    if (opts?.replace) window.location.replace(hash)
    else window.location.hash = hash

    return
  }

  // Abort any in-flight navigation
  activeController?.abort()

  navigationStarted(url)

  // Not window.stop(). It used to be called here while the document was
  // still loading, to free a single-threaded server for the new request -
  // and it cancels every load the page has in flight: the client chunks a
  // just-decoded tree still needs, the stylesheet, the boundaries still
  // streaming. A navigation that left the page before the runtime had
  // finished arriving rendered a document with nothing in it. The server
  // has workers; the page keeps loading.

  const controller = new AbortController()
  activeController = controller

  // Check if this URL matches an intercept pattern.
  // If so, send the intercept slot + current URL as referer so the server
  // renders the full tree with the interceptor in the right slot.
  const interceptSlot = matchIntercept(url)
  const currentUrl = interceptSlot ? window.location.pathname + window.location.search : undefined

  const activityKey = retentionKey(url, interceptSlot)

  // A page still being held is revealed rather than refetched, whichever
  // gesture asked for it — the back button or a link. Both mean "the page I
  // was just on", and having the form you were filling in survive one and not
  // the other is a distinction nobody makes while using the app.
  //
  // The cost is honest: what comes back is the tree from when you left, so its
  // data is from then. Retention is four pages deep, so this reaches only
  // somewhere you were moments ago, and `revalidate()` is how a page says its
  // data has moved on.
  // Closing an interception. The page underneath was never replaced, so this
  // is a matter of emptying the slot — no request, and nothing rebuilt. The
  // form behind the modal is still the one the user was filling in.
  if (!interceptSlot && interceptedOver !== null && retentionKey(url, null) === retentionKey(interceptedOver, null)) {
    clearSlots()
    interceptedOver = null
    interceptedFrom = null
    interceptedAtDepth = null

    entered(url, opts?.replace)
    window.dispatchEvent(new CustomEvent('rsc-navigate', { detail: url }))
    navigationCommitted()

    return
  }

  // Not when the target is the page already showing: asking for this page
  // again means asking the server again, and revealing what is already there
  // would make refresh a no-op. Not while an interception is opening or
  // closing either — those rebuild the chain deliberately.
  const askingForThisPage = retentionKey(window.location.href, null) === retentionKey(url, null)
  //
  // And not while an interception is on screen. Leaving a modal has to
  // re-render the layout that owns the slot, because that is what empties it;
  // revealing the page underneath instead leaves the modal sitting over a page
  // whose url has already changed.
  const mayReveal =
    opts?.restore === true ||
    (!askingForThisPage && !interceptSlot && interceptedOver === null && interceptedAtDepth === null)

  // A replace to the same path with a new query is the page it replaces,
  // moved: the entry left behind can never be gone back to, and mounting a
  // new one showed every fallback in the page - a new chat's first message
  // redirects /chat to /chat?c=25 this way. A push keeps its own page, so
  // Back still restores the one it came from - except one asked for in place,
  // which keeps the old page behind it.
  const from = new URL(window.location.href)
  const inPlaceOf =
    (opts?.replace || opts?.inPlace) &&
    !opts?.restore &&
    !interceptSlot &&
    new URL(url, from).pathname === from.pathname
      ? retentionKey(window.location.href, null)
      : null

  // Unbounded for the back button, bounded for a link.
  if (mayReveal && onRestore?.(activityKey, opts?.restore ? undefined : REVEAL_WITHIN_MS, inPlaceOf)) {
    // A restored tree carries its own slot contents, so the flag only has to
    // reflect whether what is now showing is an intercepted view.
    if (!interceptSlot) {
      interceptedAtDepth = null
      interceptedFrom = null
    }

    // Its layouts are the ones on screen now - see chainOf.
    const chain = chainOf.get(activityKey)

    if (chain) heldLayouts = chain

    const y = entered(url, opts?.replace)

    // A link to a page still held arrives at its top, as a link does: the
    // window's scroll is the page being left's. Back and forward are the
    // browser's to place, and returnTo's where it could not.
    if (opts?.restore) returnTo(y)
    else if (!opts?.preserveScroll) settle(url)

    window.dispatchEvent(new CustomEvent('rsc-navigate', { detail: url }))
    navigationCommitted()

    return
  }

  // A prefetched payload was rendered against the chain held at prefetch time.
  let segmentDepth = 0
  let nextLayouts: string[] | null = null
  /** The slot this answer fills, when it is one region rather than a segment. */
  let slotPayload: string | null = null
  /** The cache entry this navigation is using, whose metadata settles with it. */
  let reused: CacheEntry | null = null
  const previousUrl = window.location.pathname + window.location.search

  try {
    const cacheKey = retentionKeyFor(url, interceptSlot)
    const cached = opts?.notFound ? undefined : cache.get(cacheKey)
    let treePromise: Promise<ReactNode>

    const chain = claimedChain(interceptSlot)

    // A partial payload only composes against the chain it was rendered for —
    // the one this navigation is about to claim, not whatever is mounted.
    // Hovering a link inside a modal prefetches it against the full chain, so
    // reusing that here would skip the layout holding the modal and leave it
    // open over the page behind it.
    const usable = isUsable(cached, chain)

    if (usable) {
      // Read after the tree resolves, not now. A prefetch fills these in when
      // its response lands, and a click can land first — hover a modal link
      // and click it quickly and the entry still says depth 0, so the
      // interceptor is applied as a whole document and the modal renders *as*
      // the page. The fields are set before the tree promise resolves, so
      // waiting for it is what makes them true.
      reused = cached!
      cache.delete(cacheKey)

      if (reused.settled) {
        treePromise = reused.tree
      } else {
        // Still arriving, so read it as it comes - see follow(). The request
        // is this navigation's from here: leaving the link, or an action
        // dropping the other prefetches, must not cut short a page the
        // visitor is waiting on, and being overtaken by another navigation
        // must stop it as it would a request of its own.
        const arriving = reused

        prefetchControllers.delete(cacheKey)
        controller.signal.addEventListener('abort', () => arriving.cancel(), { once: true })

        // A request that dies is asked again, as a prefetch that died before
        // the click is; the entry says which it was once it has settled.
        treePromise = arriving.follow().catch((error) =>
          arriving.body.then(() => {
            if (arriving.failed) return null

            throw error
          }),
        )
      }
    } else {
      cache.delete(cacheKey)

      // Marked while in flight, so a prefetch of the same page - a held
      // tap's replay landing beside the idle viewport prefetch of the link
      // it came from - does not ask for it a second time.
      navigating.add(cacheKey)

      let response: Response

      try {
        response = await fetchRscPayload(
          url,
          controller.signal,
          interceptSlot ?? undefined,
          currentUrl,
          chain,
          'high',
          false,
          opts?.notFound === true,
        )
      } finally {
        navigating.delete(cacheKey)
      }

      // The render asked to go somewhere else, and said so before writing
      // anything — so this is still a navigation, not a page load. A redirect
      // decided later than that cannot travel here; it arrives in the payload
      // as an error digest and RedirectBoundary performs it.
      const redirectTo = response.headers.get('X-RSC-Redirect')

      if (redirectTo) {
        // The url that redirected was never pushed - the history entry is
        // written after the tree arrives, below - so the destination takes
        // this navigation's own mode. `replace: true` here replaced the page
        // the visitor was ON, and Back from the login page skipped home.
        // Chosen by the server, not written here.
        await go(redirectTo as Route, {
          replace: opts?.replace,
          redirectsFollowed: redirectsFollowed + 1,
        })

        return
      }

      const contentType = response.headers.get('Content-Type') ?? ''

      if (!answeredPayload(response)) {
        // A server that is down, told to nobody: the page stays.
        if (opts?.background && response.status > 499) throw new Error(`The server answered ${response.status}`)

        loadDocument(url, `not-a-payload:${response.status}:${contentType.split(';')[0]}`, opts?.replace)
        return
      }

      // Headers on a server; worked out locally on a static host, where there
      // is nothing to send them.
      const served = staticFetches.get(response) ?? null

      segmentDepth = Number(response.headers.get('X-RSC-Segment-Depth') ?? served?.depth ?? 0) || 0

      // Named region rather than a segment — see the apply below.
      slotPayload = response.headers.get('X-RSC-Revalidate')

      const servedLayouts = response.headers.get('X-RSC-Layouts')

      if (servedLayouts !== null) {
        nextLayouts = servedLayouts === '' ? [] : servedLayouts.split(',')
      } else if (served) {
        nextLayouts = served.chain
      }

      treePromise = deserializeResponse(response, url, opts?.background)
    }

    let tree: ReactNode

    try {
      tree = await treePromise
      navigationReached('decoded')
    } catch (error) {
      // A navigation another one overtook: its request was aborted, and
      // the decoder reports that as a failure of the payload. It is not one
      // - nothing of it was going to be shown - so it ends here, quietly,
      // rather than as a rejection nobody is waiting on.
      if (controller.signal.aborted) return

      throw error
    }

    if (reused) {
      if (controller.signal.aborted) return

      // The prefetch this navigation took did not come back as a page. A
      // redirect is asked again, for real, and so is a failure: the cache no
      // longer holds the entry. A guard that redirects also writes - a sign-in
      // guard stores where to come back to - and a
      // prefetch's writes are put back as they were. Followed from here, the
      // visitor confirmed their password and landed on the dashboard. The
      // guard redirects before anything renders, and the destination the
      // prefetch warmed is still here, so this is one short round trip.
      if (reused.redirectTo || reused.failed) {
        await go(url, opts)

        return
      }

      segmentDepth = reused.segmentDepth
      nextLayouts = reused.layouts
      slotPayload = reused.slot
    }

    if (controller.signal.aborted) return

    const y = entered(url, opts?.replace)

    if (nextLayouts !== null) heldLayouts = nextLayouts
    rememberChain(activityKey)

    // The answer is one region, not a piece of the page: the host rendered
    // only the interceptor because the page underneath is already mounted and
    // still correct. Putting it in the slot leaves that page — and everything
    // typed into it — exactly as it was.
    if (slotPayload !== null) {
      setSlot(slotPayload, tree as ReactNode)
      interceptedOver = interceptedOver ?? previousUrl
      interceptedFrom = interceptedFrom ?? previousUrl
      interceptedAtDepth = null

      return
    }

    // A slot rendered for the page being left has no claim on the one being
    // arrived at - but only the slots the answer replaces: a section of a
    // layout that stays mounted keeps what an action last rendered into it.
    // Leaving an interception empties them all, as it always did: the
    // interceptor sits in a slot of a layout that stays.
    clearSlots(interceptedAtDepth !== null || interceptedOver !== null ? 0 : segmentDepth)

    interceptedOver = null
    interceptedAtDepth = interceptSlot ? segmentDepth : null
    interceptedFrom = interceptSlot ? (interceptedFrom ?? previousUrl) : null

    navigationReached('applied')
    onNavigate?.(tree, activityKey, segmentDepth, inPlaceOf, !opts?.replace)

    // Intercepted navigations preserve scroll (e.g. modal over current page),
    // and a page come back to is where it was left: back to one no longer
    // held was fetched, and then thrown to the top.
    if (!opts?.preserveScroll && !interceptSlot) {
      if (opts?.restore) returnTo(y)
      else settle(url)
    }

    window.dispatchEvent(new CustomEvent('rsc-navigate', { detail: url }))
  } catch (err) {
    navigationAbandoned()

    if (err instanceof DOMException && err.name === 'AbortError') return

    // Told 409, and the document load has begun: not a failure.
    if (err === LEAVING) return leaving()

    // A chunk the deploy no longer serves: the browser would have loaded the
    // document, and the new names with it. Do what it would have done.
    if (isStaleAssetError(err)) {
      keptRecovered(err)
      loadDocument(url, `stale-asset:${String((err as Error)?.message ?? err).slice(0, 120)}`, opts?.replace)

      return leaving()
    }

    // A refresh a change asked for is not the visitor's to hear about: the
    // page they are reading stays, and the watcher asks again.
    if (opts?.background) throw err

    // Nothing answered, and the browser says it is online: the server is
    // down, not the visitor's connection - a stopped dev server, a deploy
    // restarting. The browser would have loaded the document and shown its
    // own error, as a plain link does and as Next does, so do that: a click
    // that does nothing reads as a broken link. Offline, the page stays, so
    // a visitor on a train keeps what they had, with useOnline() false. An
    // answer that broke off before it held a page is the same click.
    if ((!isReachable() && navigator.onLine) || isLostConnection(err)) {
      loadDocument(url, 'unreachable', opts?.replace)

      return
    }

    // Without this a navigation that fails does nothing observable: the click
    // clears its own pending state and the page stays as it was, with no
    // error, no fallback and nothing for an app to react to. Dispatched before
    // rethrowing, so a programmatic caller still sees the failure.
    window.dispatchEvent(new CustomEvent('rsc-navigate-error', { detail: { url, error: err } }))

    throw err
  } finally {
    if (activeController === controller) {
      activeController = null
    }
  }
}

/**
 * Put something the server re-rendered on screen.
 *
 * The trees arrive with an action's answer rather than being fetched, so this
 * is the same apply path a navigation uses — without a request, a url change
 * or a history entry.
 */
/**
 * Whether the page an action was invoked from is the one on screen.
 *
 * The one underneath, when an interception is showing: a modal opened after
 * the submit sits over the same page.
 */
export function stillShowing(url: string): boolean {
  const key = retentionKey(url, null)
  const now = retentionKey(window.location.pathname + window.location.search, null)

  return key === now || (interceptedFrom !== null && key === retentionKey(interceptedFrom, null))
}

/**
 * Put what an action re-rendered on screen.
 *
 * `from` is the url the action was invoked on - what the host rendered the
 * trees for. A tap that left the page while the action was in flight has
 * changed what is showing, and a document rendered for the page before
 * cannot go under the url after: "Add to cart", then the brand link at
 * once, showed the home page and then, when the answer landed, the product
 * again under `/`. The write still happened, and the page on screen was
 * fetched before it - so that page is asked for again, whole, instead.
 */
export function applyRevalidations(from: string, revalidated: Record<string, ReactNode>): void {
  // What was fetched or held before the write is from before it.
  forgetOtherPages()

  if (!stillShowing(from)) {
    refresh('all').catch((error) => reportClientFailure('revalidate', error))

    return
  }

  for (const [target, tree] of Object.entries(revalidated)) {
    applyRevalidated(target, tree)
  }
}

export function applyRevalidated(target: string, tree: ReactNode): void {
  const url = window.location.pathname + window.location.search
  const key = retentionKey(url, null)

  if (target === 'all') {
    // The whole document again, in place. Not a navigation to this url:
    // the visible entry may be keyed by the url the document loaded with,
    // and showing the tree under the current one made a second entry and
    // remounted the app under it.
    if (onReplaceRoot) onReplaceRoot(tree)
    else onNavigate?.(tree, key, 0)

    return
  }

  if (target === 'page') {
    onNavigate?.(tree, key, heldLayouts.length)

    return
  }

  setSlot(target, tree)
}

/**
 * Ask the server for part of this page again.
 *
 *   refresh()          the page, leaving the layouts mounted
 *   refresh('all')     the whole document, layouts included
 *   refresh('orders')  one parallel slot, by the name its directory gave it
 *
 * The same words an action uses, so a thing can be invalidated from either
 * side. This is the path for a refresh nobody mutated anything to earn — a
 * button, a poll, a message saying that table has moved; what an action
 * invalidated travels back inside the action's own answer instead.
 *
 * A slot is the only region smaller than a page the server can name, so two
 * tables refresh apart from each other only if they are two slots. The page
 * form leaves the layouts alone, which is what makes it cheap and also why a
 * count living in a layout will not move until you ask for 'all'.
 */
export async function refresh(target = 'page', changedBy?: string): Promise<void> {
  const url = window.location.pathname + window.location.search

  if (target !== 'page' && target !== 'all') {
    // One section moved, not everything: the pages held behind this one and
    // what a hover prefetched stay. A polled or watched section refreshes on
    // every tick, and each tick dropped them - back() became a request and a
    // lost form on any page with a live table.
    const headers: Record<string, string> = {
      'X-RSC': 'true',
      'X-RSC-Version': version,
      'X-RSC-Revalidate': target,
      // Which change asked: tabs asking about the same one share a render
      // of a shared section. Only ever set by the watcher.
      ...(changedBy ? { 'X-RSC-Changed': changedBy } : {}),
    }
    const response = await fetch(keyed(payloadUrl(url), headers), { headers })

    // A followed redirect to the login page, or a proxy's error page, is a
    // 200 that is not a payload - and the decoder's confusion is not the news.
    if (!response.ok || !isPayload(response)) {
      throw new Error(
        `Could not revalidate ${target}: the server answered ${response.status}` +
          (response.ok ? ' with something that is not a payload' : ''),
      )
    }

    setSlot(target, await deserializeResponse(response, url, changedBy !== undefined))

    return
  }

  // Asked because the data moved on; what was fetched or held before is
  // from before.
  forgetOtherPages()

  const interceptSlot = matchIntercept(url)
  const cacheKey = retentionKeyFor(url, interceptSlot)

  // Never from the cache: refreshing asks what the server says now, not what
  // it said a moment ago.
  cache.delete(cacheKey)

  if (target === 'all') {
    heldLayouts = []
  }

  // A refresh is not a navigation: the same page stays under the reader, so
  // where they were reading has to survive the tree being replaced.
  //
  // `preserveScroll` is not enough on its own. It stops navigate() scrolling
  // to the top deliberately, and says nothing about the scroll positions
  // *inside* the page. Refreshing everything replaces the root, so every
  // element that scrolls is a new node and starts at zero — a sidebar,
  // a code block, any pane with its own overflow. The window survives because
  // the document element is not the thing being replaced, which is why this
  // looks fine until a page has a second scroller in it.
  const positions = scrollPositions()

  await go(url as Route, { replace: true, preserveScroll: true, background: changedBy !== undefined })

  restoreScroll(positions)
}

interface ScrollPosition {
  tag: string
  top: number
  left: number
}

/** Every element that can scroll, whether or not it currently is. */
function scrollables(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('*')].filter(
    (el) => el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth,
  )
}

/**
 * Where everything on the page is scrolled to, in document order.
 *
 * Identified by position in the list rather than by a selector: a refresh
 * re-renders the same page, so the nth scrollable element is the same one, and
 * a selector would have to survive whatever classes the markup happens to use.
 * The tag is carried only to notice when that assumption has broken.
 *
 * Everything that *can* scroll, not everything that *is* scrolled — the two
 * lists have to be built the same way or they do not line up. Recording only
 * the scrolled ones and restoring over the scrollable ones puts a sidebar's
 * position onto whatever element happens to come first, which on any page long
 * enough to scroll is <html>.
 */
function scrollPositions(): ScrollPosition[] {
  return [
    { tag: 'window', top: window.scrollY, left: window.scrollX },
    ...scrollables().map((el) => ({
      tag: el.tagName,
      top: el.scrollTop,
      left: el.scrollLeft,
    })),
  ]
}

/**
 * Put the page back where it was, once React has finished replacing it.
 *
 * Applied over several ticks rather than once, because `root.render()`
 * schedules the update instead of performing it: a single pass writes the
 * position onto the nodes that are about to be thrown away, and the ones that
 * replace them start at zero. There is nothing to await — the navigation
 * resolves when the tree is handed to React, not when React has committed it.
 *
 * `setTimeout`, not `requestAnimationFrame`. A hidden tab never runs an
 * animation frame, so a refresh in a background tab — an HMR update, a poll —
 * would leave the scroll state wrong the moment it came back into view. It
 * also makes this untestable in an automated browser, where the tab under test
 * is usually not the visible one.
 */
const RESTORE_ATTEMPTS = 5

function restoreScroll(positions: ScrollPosition[]): void {
  const [win, ...inner] = positions

  const apply = (attempt: number) => {
    if (window.scrollY !== win.top || window.scrollX !== win.left) {
      window.scrollTo(win.left, win.top)
    }

    const now = scrollables()

    for (let i = 0; i < inner.length && i < now.length; i++) {
      // A different element here means the page came back a different shape,
      // and guessing further would scroll something nobody touched.
      if (now[i].tagName !== inner[i].tag) break

      if (inner[i].top !== 0 && now[i].scrollTop !== inner[i].top) now[i].scrollTop = inner[i].top
      if (inner[i].left !== 0 && now[i].scrollLeft !== inner[i].left) now[i].scrollLeft = inner[i].left
    }

    if (attempt < RESTORE_ATTEMPTS) setTimeout(() => apply(attempt + 1), 16)
  }

  apply(1)
}

/**
 * Fetch a page's payload ahead of the navigation that may ask for it.
 *
 * `intent` is the difference between a link that came into view and one the
 * visitor is about to follow: a hover that settled, a touch. Only then is the
 * payload decoded on arrival - decoding is what loads the client chunks the
 * page names, and a viewport prefetch that decoded put the sign-in page's
 * thirty chunks onto a landing page for every phone visitor. A touch leads
 * its click by 100-300 ms, about a round trip, and a tap that found the
 * bytes here but not the chunks spent that round trip after the click
 * instead of before it: the tap-to-paint that was "not zero" beside Next,
 * whose prefetch decodes as it lands.
 */
export function prefetch(url: string, cacheForMs?: number, intent = false): void {
  // Never a route.ts: fetching one runs it, and a hover is not a click.
  if (isApiRoute(url)) return

  // Never the page the visitor is on. A logo link to / on the home page,
  // in view, was a 14 KB payload for the page already on screen.
  if (retentionKey(url, null) === retentionKey(window.location.href, null)) return

  // Nor a page still held behind this one, which a navigation would reveal
  // rather than fetch: the page just left, whose link is on every page,
  // was one wasted payload per navigation.
  if (!matchIntercept(url) && isHeldPage?.(retentionKey(url, null), REVEAL_WITHIN_MS)) return

  // Nor anything, once this page is known to be the previous build: the
  // next navigation is a document load, and a payload it would not use is
  // a 409 for nothing - one per tap, measured.
  if (isUpdated()) return

  if (isExternalUrl(url)) return

  const ttl = cacheForMs ?? DEFAULT_PREFETCH_TTL
  const interceptSlot = matchIntercept(url)

  const held = { intent, explicitTtl: cacheForMs !== undefined }

  if (interceptSlot) {
    // Intercepted route — only prefetch the intercepted variant
    const currentUrl = window.location.pathname + window.location.search
    const cacheKey = retentionKeyFor(url, interceptSlot)
    prefetchUrl(cacheKey, url, ttl, interceptSlot, currentUrl, held)
  } else {
    prefetchUrl(retentionKeyFor(url, null), url, ttl, undefined, undefined, held)
  }
}

/**
 * Do the click's work now: decode the held payload, which loads the chunks
 * it names, and render the page hidden so the click is a reveal.
 *
 * The numbers this came from, on an iPhone with everything prefetched: a
 * first visit to the landing page was 107 ms from tap to paint, 4 of them
 * decoding and 87 rendering; a page still held from a visit before was
 * 15 ms, a reveal. The render is the page's size on the phone's CPU, and
 * nothing in the payload's path shrinks it - but it can be paid before the
 * finger lifts. A touch leads its click by 100-300 ms; a settled hover, by
 * 200 or more. React renders a hidden Activity at idle priority, so the
 * work yields to scrolling, and the navigation then hands the boundary the
 * same tree it prerendered: React bails out of the whole subtree and flips
 * it visible.
 *
 * Only a segment at depth 1 or more, rendered against the chain held now: a
 * whole document replaces the root, and a slot is a region of a page not on
 * screen yet. A prefetch that landed on a redirect - a guarded link, on a
 * landing page all of them - warms the destination it prefetched instead:
 * the tap on Sign in decoded the login page and loaded its chunks after the
 * click, 154 ms of a 225 ms tap.
 */
function warm(entry: CacheEntry, cacheKey: string, followed: Set<string> = new Set()): void {
  // A redirect this touch has already followed. Two guards can point at each
  // other - a guard's answer kept from before a sign-in beside the live one
  // after it - and a destination can normalise to the key of the entry that
  // named it (/agent/ to /agent). Every entry in such a chain is settled, so
  // following it is a chain of resolved promises: no request, no yield, the
  // tab pegged at 100% until it is killed. A port found its landing page
  // freezing on the first tap after a hard reload, with nothing in the
  // console and the network idle. Navigation caps the same walk at
  // MAX_REDIRECTS; this is the warm's own cap.
  if (followed.has(cacheKey) || followed.size > MAX_REDIRECTS) return

  followed.add(cacheKey)

  // The tree is read by the navigation that takes the entry, and a decode
  // that fails - a chunk the deploy no longer serves - fails there, where it
  // is handled. Here the rejection has nobody to reach.
  entry.body
    .then((text) => {
      if (entry.redirectTo) {
        const destinationKey = retentionKeyFor(entry.redirectTo, matchIntercept(entry.redirectTo))
        const destination = cache.get(destinationKey)

        if (destination) warm(destination, destinationKey, followed)

        return
      }

      if (text === null) return

      // The page about to show: its pictures ahead of every other page's.
      preloadImages(text, 'high')

      // Taken by a click before it had all arrived, which read it as it came:
      // the page is on its way to the screen, and decoding it again here would
      // be the same chunks asked for twice.
      if (cache.get(cacheKey) !== entry) return

      return entry.tree.then((tree) => {
        if (
          entry.slot !== null ||
          entry.segmentDepth === 0 ||
          !isUsable(entry, claimedChain(null)) ||
          cache.get(cacheKey) !== entry
        )
          return

        onPrerender?.(tree, cacheKey, entry.segmentDepth)
      })
    })
    .catch(() => {})
}

/**
 * imagePreload.ts, as a file of its own: it reads a prefetched payload for
 * its pictures, and a page that prefetches nothing never asks for it.
 *
 * Asked for when a prefetch's request goes out, not when its answer lands, so
 * the file travels beside the payload it is for and is here by the time
 * there is text to read - the first prefetch's pictures start when they did
 * while this was in the runtime. One promise, so two prefetches in a tick are
 * one request, and they read in the order they landed. A file that does not
 * arrive is pictures not asked for early, which is all this ever was: the
 * page loads them itself, and a stale build is the next navigation's news.
 */
let imagePreload: Promise<typeof import('./imagePreload.js') | void> | undefined

function imagePreloader(): NonNullable<typeof imagePreload> {
  return (imagePreload ??= import('./imagePreload.js').catch(() => {}))
}

function preloadImages(payload: string, priority?: 'high'): void {
  void imagePreloader().then((loaded) => loaded?.preloadImages(payload, priority))
}

function prefetchUrl(
  cacheKey: string,
  url: string,
  ttl: number,
  interceptSlot?: string,
  refererUrl?: string,
  held: { intent: boolean; explicitTtl: boolean } = { intent: false, explicitTtl: false },
): void {
  const chain = claimedChain(interceptSlot ?? null)
  const existing = cache.get(cacheKey)

  // One that no longer fits is asked for again only on the way to a click,
  // which was going to ask: counted as held there too, the click waited for
  // all of it. Not on sight - measured, that was a fifth more requests.
  if (existing && (held.intent ? isUsable(existing, chain) : existing.expiresAt > Date.now())) {
    // Fetched as it came into view, undecoded; the touch says decode it.
    if (held.intent) warm(existing, cacheKey)

    return
  }

  // A navigation is already fetching it; the answer is on its way.
  if (navigating.has(cacheKey)) return

  prefetchControllers.get(cacheKey)?.abort()
  cache.delete(cacheKey)
  makeRoom()

  const controller = new AbortController()
  prefetchControllers.set(cacheKey, controller)
  // Beside the request - see imagePreloader.
  void imagePreloader()

  let decoded: Promise<ReactNode> | null = null
  // Settled once the response has said whether there is a page to follow: its
  // bytes as they arrive, or nothing for a redirect or a failure.
  let arriving!: (stream: ReadableStream | null) => void
  let followed = false
  const followable = new Promise<ReadableStream | null>((resolve) => {
    arriving = resolve
  })
  const entry: CacheEntry = {
    body: Promise.resolve(null),
    get tree() {
      return (decoded ??= this.body.then((text) =>
        text === null ? null : deserializeStream(new Response(text).body!),
      ))
    },
    settled: false,
    follow() {
      followed = true

      return followable.then((stream) => (stream ? unbroken(stream, url, deserializeStream) : null))
    },
    cancel: () => controller.abort(),
    expiresAt: Date.now() + ttl,
    segmentDepth: 0,
    layouts: null,
    slot: null,
    heldWhenFetched: chain.join(','),
    intercepted: interceptSlot !== undefined,
    hovered: held.intent,
    redirectTo: null,
    failed: false,
  }

  // Low priority: the browser then lets a real navigation overtake a queue of
  // speculative requests instead of serving them in the order they were made.
  entry.body = fetchRscPayload(url, controller.signal, interceptSlot, refererUrl, chain, 'low', true)
    .then((response) => {
      // On a static host there are no headers to read, and dropping the depth
      // is not a small loss: the entry then claims a segment is a whole
      // document, and rendering a layout-less page as the document root does
      // not warn — it hangs the renderer.
      // A prefetch that lands on a redirect is not followed: that would
      // navigate on hover. The click asks the guard again, for real - see
      // the reused entry in navigate().
      const redirectTo = response.headers.get('X-RSC-Redirect')

      if (redirectTo) {
        // The guard's answer is kept, for the entry's TTL, and the
        // destination is prefetched now. A tap on the link then asks only
        // the guard, which answers before rendering anything, and goes to a
        // payload already here. Before this, every tap on a guarded link
        // paid the guard's round trip and the destination's, in sequence -
        // on a phone, the two slowest things a navigation can do, and the
        // port's "Sign in is slow from home". Next's prefetch follows the
        // redirect the same way.
        entry.redirectTo = redirectTo

        if (!isExternalUrl(redirectTo) && isSafeRedirect(redirectTo)) prefetch(redirectTo, ttl)

        arriving(null)

        return null
      }

      // Not a payload: a 404 page, a proxy's error. A
      // navigation leaves for a document load on this; kept here, the click
      // was handed that text to decode as a tree, and the page stayed where
      // it was with the answer only in the network tab. Failed, so the click
      // asks for itself and makes the navigation's own decision.
      if (!answeredPayload(response)) {
        throw new Error('not a payload')
      }

      entry.slot = response.headers.get('X-RSC-Revalidate')

      const local = staticFetches.get(response) ?? null

      entry.segmentDepth = Number(response.headers.get('X-RSC-Segment-Depth') ?? local?.depth ?? 0) || 0

      const served = response.headers.get('X-RSC-Layouts')

      if (served !== null) {
        entry.layouts = served === '' ? [] : served.split(',')
      } else if (local) {
        entry.layouts = local.chain
      }

      // Marked public: the build's bytes, the same for everyone, and held
      // for as long as Next holds a static page - unless the link said how
      // long. A deploy is caught by the version handshake, not by the clock.
      if (!held.explicitTtl && /\bpublic\b/.test(response.headers.get('Cache-Control') ?? '')) {
        entry.expiresAt = Math.max(entry.expiresAt, Date.now() + STATIC_PREFETCH_TTL)
      }

      // The bytes, not the page: decoding is the navigation's, see CacheEntry
      // - unless the visitor is already on the way, see prefetch(). The
      // pictures the page shows are asked for now, though: on a phone they
      // take longer than the touch-to-click a hidden render has.
      //
      // Read twice: whole, for the cache, and from the first byte by a click
      // that lands before the last of them - see follow(). The second read is
      // let go as soon as the first is complete and nobody took it.
      const copy = response.clone().body

      arriving(copy)

      return response.text().then((text) => {
        entry.settled = true

        if (!followed) copy?.cancel()

        preloadImages(text)
        // And the code for its client components, so the first visit to a
        // page does not wait on a chunk after it has arrived.
        preloadChunks(text)

        return text
      })
    })
    .catch(() => {
      entry.failed = true
      // Only its own: a prefetch cancelled and asked again has a newer entry here.
      if (cache.get(cacheKey) === entry) cache.delete(cacheKey)
      arriving(null)
      return null
    })
    .finally(() => {
      // Settled, so there is nothing left to abort. A completed prefetch stays
      // in the cache — only an in-flight one is ever dropped.
      if (prefetchControllers.get(cacheKey) === controller) {
        prefetchControllers.delete(cacheKey)
      }
    })

  cache.set(cacheKey, entry)

  if (held.intent) warm(entry, cacheKey)
}

/**
 * Drop a prefetch the pointer asked for that is still in flight — it left the
 * link. One the link coming into view asked for stays, see `hovered`.
 *
 * The cache entry goes synchronously rather than in the abort's catch: the
 * rejection lands a tick later, and a click in between would find an entry
 * whose tree resolves to null and navigate to a blank page. A prefetch that
 * has already completed is kept; there is no request left to cancel and the
 * payload is still good.
 */
export function cancelPrefetch(url: string): void {
  if (isExternalUrl(url)) return

  const interceptSlot = matchIntercept(url)
  const cacheKey = retentionKeyFor(url, interceptSlot)
  const controller = prefetchControllers.get(cacheKey)

  if (!controller || !cache.get(cacheKey)?.hovered) return

  prefetchControllers.delete(cacheKey)
  cache.delete(cacheKey)
  controller.abort()
}
