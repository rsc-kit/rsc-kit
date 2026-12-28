// A page a shared cache may keep: `export const revalidate = N`.
//
// The page is rendered whole, judged, then sent. Public only when every check
// passed for that render; otherwise `private, no-store`, exactly as before,
// with `Cache-Status: rsc-kit; fwd=bypass; detail=<check>` saying which one
// failed and a line in the log saying where. Cache-Control is the contract a
// host caches by; Cache-Status is for counting and for the developer asking
// why a page was not kept.
//
// The checks, in the order they can be made:
//
//   1. payload-url - a GET or HEAD, and a payload asked for at its own `?_rsc=<key>` url, and a
//                    document never at one: a cache that ignores Vary keys on
//                    the url alone, so either the other way round hands one
//                    kind of answer to a request for the other
//   2. the render read nothing that belongs to one visitor: cookies(),
//      headers(), request(), connection() - in the page, a layout, a
//      Suspense'd child, metadata or middleware.ts
//   3. set-cookie  - nothing set a cookie
//   4. nonce       - no CSP nonce, which a shared copy would give everyone
//   5. status      - 200, 404, or a permanent redirect, 301 or 308; any other
//                    redirect, a 5xx or a render React reported as failed
//                    inside the payload (failed-render) never is
//
// A public answer carries `Cache-Tag`: the tags of every cache() answer the
// render used, so a CDN can purge the copy when one of them changes.

import { HEADER, PER_CLIENT } from './headers.js'
import { PAYLOAD_PARAM, payloadKey, withoutPayloadKey } from './js/payloadKey.js'
import { cacheTagsRead, cacheTagVersionsRead, renderFailed, visitorReads } from './request.js'
import type { CacheStore } from './cache.js'
import { versionSource } from './changed.js'
import { installedPurge } from './purge.js'

/** What a request for a `revalidate` page carries from the moment it arrives. */
export interface PageCaching {
  /** Seconds a shared cache may keep the page. */
  revalidate: number
  /** The url path, for the log line. */
  path: string
  /** A check that failed before anything rendered, or after the page said notFound(). */
  refused: string | null
}

/** A 404 is kept no longer than this, however long its page may be. */
const NOT_FOUND_LIMIT = 60

/** How long a cache may serve a stale page while one request refreshes it, or while the origin is failing. */
export const STALE_WINDOW = 86_400

/**
 * A redirect that says the url has moved, for everyone and for good. Any other
 * is about this request - a guard sending a visitor to sign in is a 307.
 */
export function movedForGood(status: number): boolean {
  return status === 301 || status === 308
}

const caching = new WeakMap<Request, PageCaching>()

/**
 * Decide, for a request as it arrived, whether its answer may be judged at all.
 *
 * Null for anything but a GET or HEAD of a page that exports revalidate - the
 * answer is then what it always was. Keyed by the request the app sees, so the
 * entry in front, which renders a 404, finds it again.
 */
export function cachingFor(arrived: Request, revalidate: number | undefined): PageCaching | null {
  // A post is never kept, and its answer already says so.
  if (!revalidate || revalidate <= 0 || (arrived.method !== 'GET' && arrived.method !== 'HEAD')) return null

  const url = new URL(arrived.url)
  const entry: PageCaching = { revalidate, path: url.pathname, refused: urlRefusal(arrived, url) }

  caching.set(withoutPayloadKey(arrived), entry)

  return entry
}

/** What cachingFor() decided for this request, if anything. */
export function cachingOf(request: Request): PageCaching | null {
  return caching.get(withoutPayloadKey(request)) ?? null
}

/**
 * Check 1. A payload answers at `?_rsc=<key>`, with the key its headers give;
 * a document never answers there. Either way round, a cache keying on the url
 * alone would hand a request one kind of answer for the other.
 */
function urlRefusal(arrived: Request, url: URL): string | null {
  const key = url.searchParams.get(PAYLOAD_PARAM)
  const payload = arrived.headers.get(HEADER.rsc) !== null

  // A prefetch is keyed as the navigation it stands in for - the client sends
  // the header beside the key, not in it - so the click finds what a cache
  // in front already holds.
  const keyed = new Headers(arrived.headers)

  keyed.delete(HEADER.prefetch)

  if (payload ? key !== payloadKey(keyed) : key !== null) return 'payload-url'

  // The key is a short hash, and a header nobody reads is free text to make
  // it come out as someone else's: a request for one region of the page, with
  // a made-up header beside it, hashed to the key of a plain navigation and
  // was kept as that navigation's answer. Only the shapes the router asks a
  // whole page in are kept.
  for (const name of keyed.keys()) {
    if (name.startsWith('x-rsc') && !KEPT_SHAPES.has(name)) return 'payload-url'
  }

  return null
}

/**
 * Check 1, the rest of it: whether a payload's headers are the ones that
 * name their answer, or free text beside it - "payload-shape" when they are
 * not. Asked once the page is matched, since what is canonical depends on it.
 *
 * The ?_rsc= key is a 32-bit hash of the X-RSC headers, small because the
 * router computes it in every visitor's browser. A cache in front keys on the
 * url, so a request whose headers hash to another request's key, and whose
 * answer differs, is kept where that other request will find it. Any header
 * with text of the sender's choosing - a made-up X-RSC value, a mounted chain
 * no page has, a referer - makes the search for such headers a few seconds'
 * work. So a payload is public only when each header is one of the few values
 * the router sends for this page:
 *
 * - X-RSC as the router sends it, X-RSC-Not-Found as "1", and X-RSC-Version
 *   as this build's;
 * - X-RSC-Segments a part of this page's own chain from the root, or the
 *   whole chain of a page in the route table - what a client navigating
 *   within a section, or from another page, holds. A chain with a value of
 *   its own, `[team]@team=...`, only as this page's.
 * - no X-RSC-Referer or X-RSC-Intercept: an intercepted answer depends on
 *   the page it opened over, which is any path at all.
 *
 * Anything else still renders - it is only not public.
 */
export function payloadRefusal(
  arrived: Request,
  version: string | undefined,
  chain: readonly string[],
  chains: ReadonlySet<string>,
): string | null {
  const headers = arrived.headers
  const rsc = headers.get(HEADER.rsc)

  if (rsc === null) return null
  if (rsc !== '1' && rsc !== 'true') return 'payload-shape'

  const claimed = headers.get(HEADER.version)

  if (claimed !== null && claimed !== '' && claimed !== (version ?? '')) return 'payload-shape'

  const notFound = headers.get(HEADER.notFound)

  if (notFound !== null && notFound !== '1') return 'payload-shape'
  if (headers.get(HEADER.referer) !== null || headers.get(HEADER.intercept) !== null) return 'payload-shape'

  const held = headers.get(HEADER.segments)

  if (held === null || chains.has(held)) return null

  const mounted = held.split(',')

  if (mounted.length > chain.length || mounted.some((layout, i) => layout !== chain[i])) return 'payload-shape'

  return null
}

/**
 * Query parameters that say how a visitor arrived, never what the page is:
 * the same set the edge worker ignores (examples/cloudflare-edge-worker).
 */
export const CAMPAIGN = /^(utm_.+|gclid|fbclid|msclkid|dclid|gbraid|wbraid|mc_cid|mc_eid)$/

/**
 * The url a kept page is found under: its query sorted, and without campaign
 * tags. Keyed on the url as it arrived, `?a=1&b=2` and `?b=2&a=1` were two
 * renders of one page, and a link shared with `?utm_source=` - or a script
 * adding one per request - kept a copy per value until the store pushed out
 * every real page. `campaign` says whether any were dropped: such a request
 * may be answered from the copy kept for the url without them, but what it
 * renders itself is not kept, since its render saw them.
 */
export function keptUrl(url: string): { url: string; campaign: boolean } {
  const parsed = new URL(url)
  const params = [...parsed.searchParams].filter(([name]) => !CAMPAIGN.test(name))
  const campaign = params.length !== [...parsed.searchParams].length

  params.sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
  parsed.search = new URLSearchParams(params).toString()

  return { url: parsed.toString(), campaign }
}

const KEPT_SHAPES = new Set(
  [HEADER.rsc, HEADER.version, HEADER.segments, HEADER.referer, HEADER.intercept, HEADER.notFound].map((name) =>
    name.toLowerCase(),
  ),
)

/**
 * What tells one payload at a url from another, spelled out: the `X-RSC*`
 * headers themselves, not their hash. The engine's own store keys on this, so
 * two requests whose keys collide are still two entries.
 */
export function payloadShape(arrived: Request): string {
  const shape: string[] = []

  arrived.headers.forEach((value, name) => {
    if (name.startsWith('x-rsc') && name !== HEADER.prefetch.toLowerCase()) shape.push(`${name}:${value}`)
  })

  return shape.join('\n')
}

/**
 * Note what the render has read so far, for an answer that will be finished
 * somewhere else: the page said notFound(), and the entry in front renders
 * not-found.tsx in a scope of its own, where these reads are gone.
 */
export function noteReadsSoFar(entry: PageCaching): void {
  entry.refused ??= readRefusal()
}

function readRefusal(): string | null {
  if (renderFailed()) return 'failed-render'

  const read = visitorReads()[0]

  return read ?? null
}

/** The detail token a read is reported under: `cookies() in Header` is `cookies`. */
function detailOf(refused: string): string {
  return refused.replace(/\(.*$/, '').replace(/[^a-z-]/gi, '-')
}

const logged = new Set<string>()

const REASONS: Record<string, string> = {
  'payload-url':
    'a payload was asked for without its ?_rsc= key, or a document with one. The router always adds it; this was another client.',
  'set-cookie': 'the answer set a cookie.',
  nonce: 'the answer carries a CSP nonce, which a shared copy would give every visitor.',
  status: 'only a 200, a 404, or a 301 or 308 redirect is kept.',
  'failed-render': 'React reported a failure inside the payload.',
  'payload-shape':
    "a payload's X-RSC headers were not ones the router sends for this page - a mounted chain no page has, a referer, a made-up value. Its ?_rsc= key is a short hash, so such a request could be made to share a key with another.",
}

/** Once per page and reason: a page refused on every request says so once. */
function logRefusal(entry: PageCaching, refused: string): void {
  const key = `${entry.path}\n${refused}`

  if (logged.has(key) || logged.size > 500) return

  logged.add(key)

  // A read names what read, and where: `cookies() in Header`.
  const why = REASONS[refused] ?? `${refused} reads this visitor.`

  console.warn(`[rsc-kit] ${entry.path} exports revalidate, and was sent private: ${why}`)
}

function bypass(response: Response, body: BodyInit | null, entry: PageCaching, refused: string): Response {
  const headers = new Headers(response.headers)

  headers.set('Cache-Control', PER_CLIENT)
  headers.set('Cache-Status', `rsc-kit; fwd=bypass; detail=${detailOf(refused)}`)
  headers.delete('ETag')
  // A CDN that reads it reads it over Cache-Control, so a private answer never has it.
  headers.delete('CDN-Cache-Control')
  logRefusal(entry, refused)

  return new Response(body, { status: response.status, statusText: response.statusText, headers })
}

/** How long a shared cache keeps a public answer, which both of its headers state. */
function sharedLifetime(revalidate: number, status: number): { fresh: number; windows: string } {
  const notFound = status === 404
  const stale = notFound ? NOT_FOUND_LIMIT : STALE_WINDOW

  return {
    fresh: notFound ? Math.min(revalidate, NOT_FOUND_LIMIT) : revalidate,
    windows: `stale-while-revalidate=${stale}, stale-if-error=${stale}`,
  }
}

/**
 * What a public answer says: kept by shared caches for N seconds, refreshed
 * in the background for a day after that, never by the browser. A 404 for at
 * most a minute, so a scanner walking random urls cannot hold pages out.
 *
 * stale-if-error says the same window outright for an origin that is down,
 * erroring or mid-deploy: a cache left to choose may serve the error instead,
 * or a copy older than the page would ever have been kept for.
 */
export function publicCacheControl(revalidate: number, status: number): string {
  const { fresh, windows } = sharedLifetime(revalidate, status)

  return `public, max-age=0, s-maxage=${fresh}, ${windows}`
}

/**
 * The same lifetime for a CDN that reads CDN-Cache-Control (RFC 9213), which
 * is meant for it alone: there max-age is the CDN's own, not a browser's. Some
 * edges keep a page only on this header, and Cache-Control stays beside it for
 * every cache that does not read it.
 */
export function cdnCacheControl(revalidate: number, status: number): string {
  const { fresh, windows } = sharedLifetime(revalidate, status)

  return `max-age=${fresh}, ${windows}`
}

/** A tag a Cache-Tag list can carry: visible ASCII, no comma, which separates them. */
const TAG = /^[\x21-\x2b\x2d-\x7e]+$/

let warnedTag = false

/**
 * The tags of every cache() answer a kept page used, as a CDN reads them:
 * `Cache-Tag: pages,post:1`. A purge by any of them drops the copy. A tag the
 * header cannot carry is left out, and said once: the copy then goes stale on
 * its own time, not on that change.
 */
export function cacheTagHeader(tags: readonly string[]): string | null {
  const kept = tags.filter((tag) => TAG.test(tag))

  if (kept.length < tags.length && !warnedTag) {
    warnedTag = true
    const bad = tags.find((tag) => !TAG.test(tag))
    console.warn(
      `[rsc-kit] cache() tag ${JSON.stringify(bad)} cannot go in a Cache-Tag header (a comma, a space or a non-ASCII letter), so a CDN cannot purge by it.`,
    )
  }

  return kept.length ? kept.join(',') : null
}

/**
 * The headers of an answer every shared cache may keep: a page rendered and
 * judged public, and a build's copy of one. One place, so the two can never
 * tell a CDN different things about the same page.
 */
export function setPublicHeaders(
  headers: Headers,
  revalidate: number,
  status: number,
  tags: readonly string[],
  etag: string,
): void {
  headers.set('Cache-Control', publicCacheControl(revalidate, status))
  // Only where a purge can reach the CDN. An edge that keeps a page on this
  // header alone keeps it until max-age, and changed() could not take it back
  // sooner; Cache-Control's s-maxage still says the same lifetime to a cache
  // that decides for itself.
  if (installedPurge()) headers.set('CDN-Cache-Control', cdnCacheControl(revalidate, status))
  else headers.delete('CDN-Cache-Control')
  headers.set('ETag', etag)

  const tagged = cacheTagHeader(tags)

  if (tagged) headers.set('Cache-Tag', tagged)
}

/**
 * How old a revalidate page's build copy is, and whether it is past its
 * revalidate - or null when it may not be served at all: older than its
 * revalidate and the stale window together, or a tag it read has changed
 * since the build. A tag's version is the time it last moved (nextVersion),
 * so one newer than the copy's builtAt is a change the copy never saw.
 * Asked only after the engine's own store missed: a copy kept from a visit
 * is always the newer of the two.
 */
/**
 * How much older than its builtAt a tag's version may be and still count as
 * a change the copy never saw. A tag's version is a time - see nextVersion() -
 * stamped by whichever machine called changed(), and one whose clock runs
 * ahead of the build's would otherwise land a change before the copy and still
 * look older than it. A minute is more skew than any clock a deployment keeps;
 * the cost of the margin is a render, never a stale page.
 */
export const BUILT_AT_SKEW_MS = 60_000

export async function keptAtBuildAge(
  meta: { revalidate: number; builtAt: number; tags: readonly string[] },
  now = Date.now(),
): Promise<{ age: number; stale: boolean } | null> {
  const age = Math.max(0, now - meta.builtAt)

  if (!(meta.revalidate > 0) || age >= (meta.revalidate + STALE_WINDOW) * 1000) return null

  if (meta.tags.length > 0) {
    try {
      const moved = await versionSource().changed(Object.fromEntries(meta.tags.map((tag) => [tag, 0])), 0)

      if (Object.values(moved).some((version) => version > meta.builtAt - BUILT_AT_SKEW_MS)) return null
    } catch {
      // Not knowing whether it changed is not knowing it did not.
      return null
    }
  }

  return { age, stale: age >= meta.revalidate * 1000 }
}

export async function etagOf(body: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', body))
  let hex = ''

  for (let i = 0; i < 12; i++) hex += digest[i].toString(16).padStart(2, '0')

  return `"${hex}"`
}

export function matches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false

  return ifNoneMatch
    .split(',')
    .map((tag) => tag.trim().replace(/^W\//, ''))
    .some((tag) => tag === etag || tag === '*')
}

/**
 * Finish the answer to a `revalidate` page: rendered whole, then judged.
 *
 * Called inside the request's scope, after every header the request will get
 * is on the answer - cookies included - so what it judges is what is sent.
 * Reading the body to its end is what waits for the render: a Suspense'd
 * child that reads cookies() is still running when the headers exist.
 */
export async function finishCacheable(
  request: Request,
  response: Response,
  entry: PageCaching,
  /**
   * Whether the answer turned out to be not-found.tsx, asked once the body is
   * read: a page can say notFound() in the middle of its stream, after a 200
   * went out. A payload is a 200 either way - the router reads the page from
   * it - but a not-found one is kept no longer than a 404.
   */
  saidNotFound: () => boolean = () => false,
): Promise<Response> {
  if (entry.refused) return bypass(response, response.body, entry, entry.refused)

  const moved = movedForGood(response.status)

  if (!moved) {
    const type = response.headers.get('Content-Type') ?? ''

    if (
      (response.status !== 200 && response.status !== 404) ||
      (!type.startsWith('text/html') && !type.startsWith('text/x-component'))
    ) {
      return bypass(response, response.body, entry, 'status')
    }
  }

  const body = await response.arrayBuffer()
  const refused =
    readRefusal() ??
    (response.headers.getSetCookie().length > 0 ? 'set-cookie' : null) ??
    (/'nonce-/.test(response.headers.get('Content-Security-Policy') ?? '') ? 'nonce' : null)

  if (refused) return bypass(response, body, entry, refused)

  const headers = new Headers(response.headers)
  // A redirect is its destination: it has no body to tell one from another.
  const etag = await etagOf(moved ? utf8Bytes.encode(headers.get('Location') ?? '').slice().buffer : body)

  const status = saidNotFound() ? 404 : response.status

  setPublicHeaders(headers, entry.revalidate, status, cacheTagsRead(), etag)

  const kept: Keepable = {
    status: response.status,
    body,
    versions: cacheTagVersionsRead(),
    revalidate: entry.revalidate,
    notFound: saidNotFound(),
  }

  if (response.status === 200 && matches(request.headers.get('If-None-Match'), etag)) {
    headers.delete('Content-Length')

    const answer = new Response(null, { status: 304, headers })

    keepable.set(answer, kept)

    return answer
  }

  const answer = new Response(request.method === 'HEAD' ? null : body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })

  keepable.set(answer, kept)

  return answer
}

// The engine's own copy of a public page: ISR on every host.
//
// A kept page is versioned, not purged. Its entry carries the version of
// every tag its cache() answers were read under, and a lookup asks the
// version source whether any moved since. changed(tag) bumps a version every
// instance reads, so every pod misses at its next request with nothing sent
// to it - and a render that was running when the change landed is stored
// under the older version, so it is never served. Correctness needs only a
// version source every instance shares; the store decides how often a page
// is rendered, never whether a stale one is served.

/** What finishCacheable() sent public, kept beside the answer for the page cache to store. */
interface Keepable {
  status: number
  body: ArrayBuffer
  versions: Record<string, number>
  revalidate: number
  /** A not-found page, kept no longer than a 404. */
  notFound: boolean
}

const keepable = new WeakMap<Response, Keepable>()

/**
 * The body finishCacheable read to its end, for a caller that needs the whole
 * document after it - a 304 carries none of its own.
 */
export function keptBodyOf(answer: Response): ArrayBuffer | undefined {
  return keepable.get(answer)?.body
}

/**
 * A kept page, as the store holds it: this as JSON, a newline, and the body
 * as text - HTML and Flight both are.
 *
 * The body beside the JSON rather than in it: a hit parsed the whole page
 * out of a JSON string to read a dozen headers, and on a 100 kB page that
 * parse was most of what the hit cost. JSON.stringify never writes a raw
 * newline, so the first one ends the head.
 */
interface KeptPage {
  /** Status. */
  s: number
  /** Headers, as name and value pairs. */
  h: [string, string][]
  /** Tag versions it was rendered under. */
  v: Record<string, number>
  /** When it was rendered, in ms. */
  at: number
  /** Seconds it is fresh for. */
  r: number
  /** Seconds past that it may still be served while one render replaces it. */
  w: number
}

/** Headers that belong to one answer, never to the kept page. */
const NOT_KEPT = new Set(['date', 'set-cookie', 'content-length', 'x-rsc-kit', 'x-powered-by', 'age'])

const utf8 = new TextDecoder('utf-8', { fatal: true })
const utf8Bytes = new TextEncoder()

/**
 * Pages kept in this process, by the size of what they hold: a page is tens
 * or hundreds of KB, so a count says nothing about memory. Least recently
 * used goes first.
 *
 * And by count, with each key's own length in the size: a key is the url
 * and the payload's headers, and a stream of small answers - a 404 per made
 * up url - was a map growing without limit while the bytes it counted stayed
 * under the line.
 */
export function pageMemoryStore(maxBytes = 64 * 1024 * 1024, maxEntries = 10_000): CacheStore {
  const entries = new Map<string, { value: string; until: number }>()
  let bytes = 0

  const drop = (key: string) => {
    const entry = entries.get(key)

    if (!entry) return

    entries.delete(key)
    bytes -= key.length + entry.value.length
  }

  return {
    get(key) {
      const entry = entries.get(key)

      if (!entry) return undefined

      if (entry.until <= Date.now()) {
        drop(key)

        return undefined
      }

      // Re-inserted, so the Map's order is least recently used first.
      entries.delete(key)
      entries.set(key, entry)

      return entry.value
    },
    set(key, value, ttl) {
      drop(key)

      if (key.length + value.length > maxBytes || maxEntries < 1) return

      entries.set(key, { value, until: Date.now() + ttl * 1000 })
      bytes += key.length + value.length

      while (bytes > maxBytes || entries.size > maxEntries) drop(entries.keys().next().value!)
    },
  }
}

/** A kept answer, and whether it is past its time: served, while one render replaces it. */
export interface KeptAnswer {
  response: Response
  stale: boolean
}

export interface PageCache {
  /** The kept answer for this request, or null to render it now. */
  lookup(key: string, request: Request): Promise<KeptAnswer | null>
  /** Whether a render for this key is running in this process. */
  busy(key: string): boolean
  /** Keep the answer, when finishCacheable() sent it public. */
  keep(key: string, answer: Response): Promise<void>
  /** Run one render per key at a time: a burst for a page nobody has kept waits for the first. */
  once<T>(key: string, render: () => Promise<T>): Promise<{ led: boolean; value?: T }>
}

let warnedPageStore = false

/** A store that fails is a render, not a broken page: said once. */
function pageStoreFailed(error: unknown): void {
  if (warnedPageStore) return
  warnedPageStore = true
  console.warn("[rsc-kit] the page cache's store failed, so pages are being rendered each time instead:", error)
}

/**
 * How long a page whose last render was not kept is believed to be one that
 * will not be: a burst for it renders side by side, rather than queueing
 * behind a render whose answer it cannot have.
 */
const UNKEPT_MS = 10_000

/** The pages remembered as not kept, at most. */
const UNKEPT_CAP = 1000

/** The engine's page cache, over a store: the app's, or one of its own in memory. */
export function createPageCache(store: CacheStore): PageCache {
  const inFlight = new Map<string, Promise<unknown>>()
  // A page that read cookies() is sent private every time, and the burst
  // behind its first render waited for that render, found nothing kept, and
  // only then rendered itself: each request took two renders' time.
  const unkept = new Map<string, number>()

  return {
    async lookup(key, request) {
      let raw: string | null | undefined

      try {
        raw = await store.get(`rsc-page|${key}`)
      } catch (error) {
        pageStoreFailed(error)

        return null
      }

      if (!raw) return null

      const head = raw.indexOf('\n')

      // Not a page this engine wrote, or one an older one wrote whole as JSON.
      if (head < 0) return null

      let kept: KeptPage

      try {
        kept = JSON.parse(raw.slice(0, head))
      } catch {
        return null
      }

      const body = raw.slice(head + 1)

      const now = Date.now()
      const age = now - kept.at

      // The store may keep it longer than asked; the age is checked here.
      // Past its time it is still served, for a while, as the stale copy a
      // render in the background replaces: no visitor waits on an expiry.
      if (age >= (kept.r + (kept.w ?? 0)) * 1000) return null

      // A tag that moved is never served stale: whoever changed it is
      // looking for the change, so this request renders.
      if (Object.keys(kept.v).length > 0) {
        try {
          const moved = await versionSource().changed(kept.v, 0)

          if (Object.keys(moved).some((tag) => moved[tag] !== kept.v[tag])) return null
        } catch {
          // Not knowing whether it changed is not knowing it did not.
          return null
        }
      }

      const headers = new Headers(kept.h)

      headers.set('Age', String(Math.floor((now - kept.at) / 1000)))

      const etag = headers.get('ETag')

      const stale = age >= kept.r * 1000

      if (kept.s === 200 && etag && matches(request.headers.get('If-None-Match'), etag)) {
        return { response: new Response(null, { status: 304, headers }), stale }
      }

      return { response: new Response(request.method === 'HEAD' ? null : body, { status: kept.s, headers }), stale }
    },

    busy(key) {
      return inFlight.has(key)
    },

    async keep(key, answer) {
      const kept = keepable.get(answer)

      if (!kept) {
        unkept.delete(key)
        unkept.set(key, Date.now() + UNKEPT_MS)

        if (unkept.size > UNKEPT_CAP) unkept.delete(unkept.keys().next().value!)

        return
      }

      unkept.delete(key)

      let body: string

      try {
        body = utf8.decode(kept.body)
      } catch {
        // Not text: sent, never kept.
        return
      }

      const headers: [string, string][] = []

      answer.headers.forEach((value, name) => {
        if (!NOT_KEPT.has(name.toLowerCase())) headers.push([name, value])
      })

      const notFound = kept.status === 404 || kept.notFound
      const revalidate = notFound ? Math.min(kept.revalidate, NOT_FOUND_LIMIT) : kept.revalidate
      // The same windows the answer's Cache-Control gives a CDN.
      const window = notFound ? NOT_FOUND_LIMIT : STALE_WINDOW
      const page: KeptPage = { s: kept.status, h: headers, v: kept.versions, at: Date.now(), r: revalidate, w: window }

      try {
        await store.set(`rsc-page|${key}`, `${JSON.stringify(page)}\n${body}`, Math.ceil(revalidate + window))
      } catch (error) {
        pageStoreFailed(error)
      }
    },

    async once(key, render) {
      const until = unkept.get(key)

      if (until !== undefined) {
        if (until > Date.now()) return { led: true, value: await render() }

        unkept.delete(key)
      }

      const pending = inFlight.get(key)

      if (pending) {
        await pending.catch(() => {})

        return { led: false }
      }

      const work = render()

      inFlight.set(key, work)

      try {
        return { led: true, value: await work }
      } finally {
        inFlight.delete(key)
      }
    },
  }
}
