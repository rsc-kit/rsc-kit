// Reading the request from inside a render.
//
//   import { headers, cookies } from '@rsc-kit/core/request'
//
//   export default async function middleware() {
//     const locale = cookies().get('locale')?.value ?? negotiate(headers().get('accept-language'))
//     if (!locale) redirect('/en')
//   }
//
// Server components have no arguments beyond their props, and middleware has
// none at all, so without this an app on a JavaScript host cannot see a header
// — no locale negotiation, no subdomain, no cookie. The Laravel host escaped
// that through rpc(), because PHP has the request; this is the same thing for
// everyone else.
//
// Read-only on purpose. Setting a cookie means writing a response header, and
// by the time a component renders the shell may already have been flushed — an
// API that appears to set one and silently does not is worse than not having
// it. Set them in the host, which owns the response.
//
// Asynchronous on purpose too, and not for ergonomics. A build has no request,
// so a read there suspends and never settles — which is the same thing the
// prerender probe does to a host call. Anything still waiting when the probe's
// budget expires becomes a fallback in the frozen shell, so a read inside a
// Suspense boundary leaves the shell frozen and makes only that boundary
// dynamic. Reading synchronously could only mark the whole route dynamic,
// because there would be nothing to suspend on.
//
// Scoped to the request, on the same store cache() uses. Two requests in
// flight cannot see each other's headers.

import { isCrawler } from './crawler.js'
import { wantsWhole } from './whole.js'
import { resolveScope } from './revalidate.js'
import { DRAFT_COOKIE } from './headers.js'

export type { ServedRequest } from './served.js'

/** What a host can supply: a real Request, or the parts of one. */
export type RequestLike = Request | { url: string; headers: Record<string, string>; ip?: string } | null

interface Slot {
  /** False during a build: there is nothing to answer with. */
  request: boolean
  url: string | null
  /** True for a request that is not a read - a post, an action. Unknown is a read. */
  writes?: boolean
  /**
   * Held as Headers rather than as a Request.
   *
   * `new Request(url, { headers })` drops Cookie: a spec-compliant Headers
   * built with the "request" guard refuses the forbidden header names, and
   * Cookie is one of them. `new Headers()` has no guard and keeps it. Bun
   * happens to allow both, which is why rebuilding a Request looked fine until
   * it ran anywhere stricter — and what it loses is every cookie, silently.
   */
  headers: Headers
  original: Request | null
  /** What the request arrived as: what the two below are worked out from. */
  from: RequestLike
  /**
   * The visitor's address, when the server knows it - see clientAddress().
   * `undefined` until something asks: a page that never reads it does not pay
   * for reading the peer and splitting X-Forwarded-For. See visitorIp().
   */
  ip: string | null | undefined
  /**
   * Whether the request's X-Forwarded-Host and -Proto are believed - see
   * forwardedTrusted(). `undefined` until something asks, as `ip`.
   */
  forwarded: boolean | undefined
  /** The backend guard checks this request has passed - see guardsPassed(). */
  guards: Set<string>
  /** This request's id on the backend's host calls - see requestRenderId(). */
  render?: string
  /**
   * Whether anything asked. Only for the build's report — the classification
   * comes from the suspension, not from this.
   */
  read: boolean
  /**
   * What read it, in the order they did.
   *
   * Only the name of the accessor — `cookies()`, `headers()` — which is enough
   * for the build to say why a page could not be frozen. Without it the answer
   * is "something in this page reached for the request", and finding which is
   * the part that takes an afternoon.
   */
  readBy: string[]
  /**
   * The same reads with the component that made each one - `cookies() in
   * RootLayout` - taken from the stack at the moment of the read, which is
   * still the component's own call: an accessor runs synchronously up to
   * the point it suspends. Only the build reads this. "Reads the request" is
   * a category; this is the line to open.
   */
  readWhere: string[]
  /**
   * Reads the server could not answer and React caught at a boundary - the
   * fallback is what got stored - with the component that made each:
   * `useSearchParams() in Query`. Noted by the SSR entry, read by the build,
   * which attaches them to the route so a page stored as its own loading
   * screen says why.
   */
  fallbacks: string[]
  /**
   * For a read made inside a cache()-wrapped helper: the components that
   * awaited that helper, first caller included. The helper runs once, so
   * the stack at the read names only whoever got there first; every later
   * awaiter is a cache hit that never reaches the accessor. The one above
   * every boundary is usually one of the later ones.
   */
  awaiters: Map<unknown, string[]>
  /** The cache()-wrapped helper whose body is running, while it runs. */
  inHelper: unknown
  /** readWhere entry -> the helper it was read inside. */
  readVia: Map<string, unknown>
  /** Work to run once the answer is on its way - see after(). */
  after: (() => unknown)[]
  /** Set once the host has taken that work: where anything queued later goes - see takeAfterWork(). */
  afterTaken?: (work: Promise<void>) => void
  /** The props the page was rendered with - its params and searchParams - for a region rendered inside it to read. */
  pageProps?: Record<string, unknown>
  /**
   * A render that may be kept by a shared cache (`export const revalidate`):
   * backend calls carry no session, and what reads the visitor is written
   * down so the answer can be judged once it is whole. Optional: a store
   * written by an older bundle has none of these.
   */
  asNobody?: boolean
  /** What read this visitor, with the component that did: `cookies() in Header`. */
  perVisitor?: string[]
  /** The tags of every cache() answer the render used, for the answer's Cache-Tag. */
  tags?: string[]
  /** A build rendering a revalidate page, which keeps the tags it read with the copy it writes - see keepTagsAtBuild(). */
  buildTags?: boolean
  /** The version each of those tags had when it was first read, for a kept page to be checked against. */
  tagVersions?: Record<string, number>
  /** React reported a failure inside the payload: the answer is not a page to keep. */
  failed?: boolean
  /** The render said notFound() inside its payload, where the browser's boundary shows not-found.tsx. */
  saidNotFound?: boolean
  /**
   * An action asked to check its input rather than run - see checkOnly().
   * `target` is the backend function a generated stub calls, sent `validate`
   * once; null for an action of the app's own, whose body is skipped instead.
   */
  checking?: { fields: string[]; target: string | null; sent: boolean }
  /** The page an action was posted from, while it runs - see actionPage(). */
  actionPage?: ActionPage
  /** An action is running - see inAction(). */
  action?: boolean
  /** The visitor arrived in draft mode, their cookie checked - see drafting(). */
  draft?: boolean
}

/** A page by its url and the params its route matched, for a backend to build its request from. */
export interface ActionPage {
  url: string
  params: Record<string, string>
}

const SCOPE = Symbol.for('@rsc-kit/core.request-scope')

/**
 * The accessors themselves and the plumbing under them: frames to walk past
 * on the way to the component that called.
 */
const NOT_A_CALLER = new Set([
  'never',
  // A thenable's own method: the read is named by what it was for.
  'then',
  'cache',
  'noteAwaiter',
  'withHelper',
  'noteRequestRead',
  'recordRead',
  'readVisitor',
  'requestClientIp',
  'requestFromCrawler',
  'prefetching',
  'caller',
  'slot',
  'cookies',
  'headers',
  'connection',
  'searchParams',
  'request',
  'url',
  'parseParams',
  'parseSearchParams',
  'parseBody',
  'get',
  'set',
  'has',
])

/** The accessors a component calls by name. One calling another is plumbing, not a second read. */
const ACCESSORS = new Set(['cookies', 'headers', 'connection', 'searchParams', 'request', 'url'])

/**
 * The nearest named function above the accessor on the stack, and whether
 * another accessor sits between: `cookies()` reads through `headers()`, and
 * that inner read is not a second thing the component did.
 *
 * Read from a thrown-away Error: the one thing a build cannot otherwise learn
 * is which component reached for the request, and the stack knows. Function
 * names survive a server bundle, which is not minified, so this is
 * `RootLayout` and not a line number in a chunk. Internal names are walked
 * past; an anonymous frame is skipped rather than reported as `<anonymous>`.
 */
function caller(own: string): { name: string | null; nested: boolean } {
  const stack = new Error().stack ?? ''
  let accessors = 0
  let helper: string | null = null

  for (const line of stack.split('\n')) {
    const match = /^\s*at (?:async )?([^\s(]+)/.exec(line)

    if (!match) continue

    const name = match[1]!.split('.').pop()!

    // A frame with no function name prints its location instead - `js:6054:8`
    // - which is not a name to report.
    if (!/^[\w$]+$/.test(name)) continue

    if (ACCESSORS.has(name)) accessors++
    if (NOT_A_CALLER.has(name) || name === '<anonymous>' || name === 'Object' || name === 'Promise') continue

    const nested = accessors > (ACCESSORS.has(own) ? 1 : 0)

    // A function that is not a component - getCurrentUser, wrapped in
    // cache() - is the shared helper the read lives in. Named, because with
    // cache() the read runs once, on whichever component called first, and
    // every other caller of the helper is invisible to the stack. The helper
    // is what they have in common.
    if (/^[a-z_$]/.test(name) && !/^use[A-Z]/.test(name)) {
      helper ??= name

      continue
    }

    return {
      name: helper && helper !== name ? `${helper} (from ${name})` : name,
      nested,
    }
  }

  return { name: helper, nested: accessors > (ACCESSORS.has(own) ? 1 : 0) }
}

function recordRead(store: Slot, by: string): void {
  if (!store.readBy.includes(by)) store.readBy.push(by)

  // Older stores, written by a bundle built before this field existed.
  store.readWhere ??= []

  const { name, nested } = caller(by.replace(/\(.*$/, ''))

  if (nested) return

  const entry = name ? `${by} in ${name}` : by

  if (!store.readWhere.includes(entry)) store.readWhere.push(entry)
  if (store.inHelper) (store.readVia ??= new Map()).set(entry, store.inHelper)
}

const globals = globalThis as Record<symbol | string, unknown>

let ready: Promise<void> | null = null

interface Scope {
  getStore(): Slot | undefined
  run<T>(store: Slot, fn: () => T): T
}

function scope(): Scope | null {
  return (globals[SCOPE] as Scope | undefined) ?? null
}

function slot(): Slot {
  const store = scope()?.getStore()

  if (!store) {
    throw new Error(
      'No request in scope. headers() and cookies() are for a render — middleware, a layout, ' +
        'a page — and there is nothing to read outside one.',
    )
  }

  store.read = true

  return store
}

/**
 * The request's headers.
 *
 * Empty during a build, where there is no request: the page is marked as
 * needing one instead, and rendered on demand rather than frozen.
 */
export async function headers(): Promise<Headers> {
  const store = slot()

  readVisitor(store, 'headers()')

  return store.request ? store.headers : never('headers()')
}

/** How a cookie should be written. The names browsers use. */
export interface CookieOptions {
  path?: string
  domain?: string
  maxAge?: number
  expires?: Date
  httpOnly?: boolean
  secure?: boolean
  sameSite?: 'strict' | 'lax' | 'none'
  partitioned?: boolean
}

/** One cookie as the request carried it: the shape Next's `cookies().get()` returns. */
export interface RequestCookie {
  name: string
  value: string
}

/**
 * The cookie jar, in the shape Next's `cookies()` has.
 *
 * `get()` returns `{ name, value }` rather than the string, because the guide
 * says "the same names from `@rsc-kit/core/request`" and a name that is the
 * same with a different return shape is the worst of both: ported code
 * reading `?.value` off a string got `undefined`, silently. `getAll()` is a
 * list for the same reason, and because a list composes where a record does
 * not.
 */
export interface Cookies {
  get(name: string): RequestCookie | undefined
  has(name: string): boolean
  getAll(): RequestCookie[]
  /**
   * Write one on the response.
   *
   * Only from a server action, which has a response of its own that has not
   * been sent. A render has already flushed its headers by the time a
   * component runs — that is what makes the first paint fast — so this throws
   * there rather than appearing to work.
   *
   * Either call shape Next takes: `set(name, value, options)` or
   * `set({ name, value, ...options })`.
   */
  set(name: string, value: string, options?: CookieOptions): void
  set(cookie: RequestCookie & CookieOptions): void
  /** Write one that expires immediately. Same rule about where. */
  delete(name: string, options?: CookieOptions): void
}

/** Kept for the name it had when it could only read. */
export type ReadonlyCookies = Cookies

/**
 * The response being built, while it can still be changed.
 *
 * Open from the moment a request is picked up until the host constructs its
 * Response, and sealed the instant it does. Middleware runs inside that window
 * — before any rendering starts — so a header set there is on the answer. A
 * component runs after it, during streaming, where the status line and headers
 * are already on the wire; setting one there is refused rather than dropped.
 */
interface Draft {
  headers: Headers
  sealed: boolean
  /**
   * What this request wrote to the jar, over what it arrived with: a value,
   * or null for a deletion. Read back by `cookies()` for the rest of the
   * request, so a render that follows the write - the sections an action
   * revalidates travel back with its answer, rendered in the same request -
   * sees what the browser is about to hold. Next has the same rule, which
   * is why `set` then `revalidate` is what every port writes; without it
   * the sidebar re-rendered with the cookie the request arrived with, and
   * showed the old choice until a reload.
   */
  cookies: Map<string, string | null>
}

const DRAFT = Symbol.for('@rsc-kit/core.response-draft')

let draftReady: Promise<void> | null = null

interface DraftScope {
  getStore(): Draft | undefined
  run<T>(store: Draft, fn: () => T): T
}

function draft(): DraftScope | null {
  return (globals[DRAFT] as DraftScope | undefined) ?? null
}

/** The open draft, or an explanation of why there is not one. */
function writable(what: string): Draft {
  const open = draft()?.getStore()

  if (!open) {
    throw new Error(
      `${what} needs a response that has not been sent. Middleware and server actions have one; ` +
        'a script outside a request does not.',
    )
  }

  if (open.sealed) {
    throw new Error(
      `${what} was called after the response had been sent. Headers go out before the render ` +
        'starts — that is what makes the first paint fast — so set them in middleware, which ' +
        'runs before it.',
    )
  }

  return open
}

/**
 * Headers to put on the answer.
 *
 * Mutate it as you would any Headers. `append` is the one to reach for when a
 * header may legitimately appear twice; `set` replaces.
 */
/**
 * The draft's headers, refusing writes once the response has gone.
 *
 * A proxy rather than the Headers itself: returning the live object means code
 * that captured it before the response was built can go on mutating a thing
 * nobody will read. Nothing in this package does that — the host copies the
 * headers onto the response the instant it seals — but "safe because of the
 * order two other functions happen to run in" is not a property, and an app
 * holding the object across an await would find writes silently doing nothing.
 */
function sealable(draft: Draft): Headers {
  const guard =
    (method: 'set' | 'append' | 'delete') =>
    (...args: [string, string]) => {
      writable('responseHeaders()')

      return (draft.headers[method] as (...a: string[]) => void)(...args)
    }

  const proxy: Headers = new Proxy(draft.headers, {
    get(target, property, receiver) {
      if (property === 'set' || property === 'append' || property === 'delete') {
        return guard(property)
      }

      // A maplike forEach passes the object it was called on as the third
      // callback argument, and binding to the target makes that the raw
      // Headers — a live, unguarded reference handed out by the very method
      // meant to be read-only. Substituted for the proxy so there is no way
      // through.
      if (property === 'forEach') {
        return (fn: (value: string, key: string, parent: Headers) => void, thisArg?: unknown) =>
          target.forEach((value, key) => fn.call(thisArg, value, key, proxy))
      }

      const value = Reflect.get(target, property, receiver)

      return typeof value === 'function' ? value.bind(target) : value
    },
  })

  return proxy
}

/**
 * Cookies a backend set while answering a host call - a login - put on the
 * page's response, as if the page had set them. Only while the response is
 * open: an action or middleware. A call made after the headers went out - a
 * read inside a Suspense boundary - has nothing to put them on, which is why
 * reads do not set cookies; said once, not dropped silently.
 */
export function passSetCookies(setCookies: string[]): void {
  if (setCookies.length === 0) return

  const open = draft()?.getStore()

  if (!open) return

  if (open.sealed) {
    if (!warnedLateCookie) {
      warnedLateCookie = true
      console.warn(
        '[rsc-kit] the backend set a cookie while answering a call made after the response was sent, ' +
          'so it cannot reach the browser. Set cookies from an action or middleware.',
      )
    }

    return
  }

  for (const cookie of setCookies) {
    open.headers.append('Set-Cookie', cookie)

    // The jar a later cookies() read sees: this request's own write.
    const pair = cookie.split(';', 1)[0] ?? ''
    const at = pair.indexOf('=')

    if (at > 0) open.cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim())
  }
}

let warnedLateCookie = false

export function responseHeaders(): Headers {
  return sealable(writable('responseHeaders()'))
}

/**
 * Run a request with a response that can still be changed, and take what was
 * put on it.
 *
 * `seal()` is called by the host the moment it builds the Response, so
 * anything set afterwards is refused instead of silently going nowhere.
 */
export async function withResponseDraft<T>(
  run: (draft: { taken: () => Headers; seal: () => void }) => Promise<T>,
): Promise<T> {
  if (!globals[DRAFT]) {
    draftReady ??= resolveScope().then((resolved) => {
      globals[DRAFT] ??= resolved as unknown as DraftScope
    })

    await draftReady
  }

  const open: Draft = { headers: new Headers(), sealed: false, cookies: new Map() }

  return await draft()!.run(open, () =>
    run({
      taken: () => open.headers,
      seal: () => {
        open.sealed = true
      },
    }),
  )
}

/**
 * A cookie name, as RFC 6265 defines one: a token, so no separators at all.
 *
 * Checked rather than escaped because there is no escaping — a name is not a
 * quoted string. An app that derives one from user input (`pref_${key}`) would
 * otherwise let that input close the pair and open another: a name of
 * `session=attacker; Path=/; HttpOnly; x` serializes to a header whose *first*
 * pair is a session cookie the caller chose, and the browser reads the first.
 */
const COOKIE_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/

/** No separator may appear in an attribute either, for the same reason. */
const COOKIE_ATTRIBUTE = /[;,\r\n]/

/** `name=value; Path=/; HttpOnly` — the header a browser expects. */
export function serializeCookie(cookie: { name: string; value: string; options: CookieOptions }): string {
  if (!COOKIE_NAME.test(cookie.name)) {
    throw new Error(
      `Not a usable cookie name: ${JSON.stringify(cookie.name)}. ` +
        "A name is a token — letters, digits and !#$%&'*+-.^_`|~ — with no spaces, " +
        'semicolons or equals signs. Nothing escapes them, so one cannot be encoded around.',
    )
  }

  if (cookie.options.sameSite !== undefined) {
    const value = String(cookie.options.sameSite).toLowerCase()

    if (value !== 'strict' && value !== 'lax' && value !== 'none') {
      throw new Error(
        `Not a SameSite value: ${JSON.stringify(cookie.options.sameSite)}. ` +
          'It is written into the header as given, so anything else becomes further attributes.',
      )
    }
  }

  for (const [attribute, value] of [
    ['path', cookie.options.path],
    ['domain', cookie.options.domain],
  ] as const) {
    if (typeof value === 'string' && COOKIE_ATTRIBUTE.test(value)) {
      throw new Error(
        `The cookie ${attribute} ${JSON.stringify(value)} contains a separator. ` +
          'It would be read as further attributes rather than as part of this one.',
      )
    }
  }

  // Typed as a Date, but a cast reaches this and the result lands in the
  // header verbatim. Checked apart from the others because a date has commas
  // in it by definition - "Sun, 20 Sep 2026 14:49:56 GMT" - and the general
  // check refused every Expires ever written.
  const expires = cookie.options.expires?.toUTCString()

  if (typeof expires === 'string' && /[;\r\n]/.test(expires)) {
    throw new Error(
      `The cookie expires ${JSON.stringify(expires)} contains a separator. ` +
        'It would be read as further attributes rather than as part of this one.',
    )
  }

  const parts = [`${cookie.name}=${encodeURIComponent(cookie.value)}`]
  const o = cookie.options

  if (o.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(o.maxAge)}`)
  if (o.expires) parts.push(`Expires=${o.expires.toUTCString()}`)
  // Defaulted, because a cookie without one is scoped to the path that set it
  // — a session written by an action posted to /login would not be sent for any other page.
  parts.push(`Path=${o.path ?? '/'}`)
  if (o.domain) parts.push(`Domain=${o.domain}`)
  if (o.sameSite) parts.push(`SameSite=${o.sameSite[0].toUpperCase()}${o.sameSite.slice(1)}`)
  if (o.secure) parts.push('Secure')
  if (o.httpOnly) parts.push('HttpOnly')
  if (o.partitioned) parts.push('Partitioned')

  return parts.join('; ')
}

export async function cookies(): Promise<Cookies> {
  // Named before the await, because `headers()` never settles during a build —
  // nothing after this line runs there, and the reason would be recorded as
  // headers() for a call nobody wrote.
  const store = slot()

  if (!store.request) recordRead(store, 'cookies()')

  readVisitor(store, 'cookies()')

  const parsed = parseCookies((await headers()).get('cookie') ?? '')

  // What arrived, then what this request wrote over it. Read at each call
  // rather than once: a write between two reads is the case that matters.
  const jar = (): Record<string, string> => {
    const written = draft()?.getStore()?.cookies

    if (!written?.size) return parsed

    const merged = { ...parsed }

    for (const [name, value] of written) {
      if (value === null) delete merged[name]
      else merged[name] = value
    }

    return merged
  }

  const write = (name: string, value: string, options: CookieOptions = {}): void => {
    const open = writable('cookies().set()')

    // Appended, never set: several cookies on one response are several
    // Set-Cookie headers, and replacing would leave only the last.
    open.headers.append('Set-Cookie', serializeCookie({ name, value, options }))

    // A cookie told to expire is one the browser will not send back.
    const gone =
      options.maxAge !== undefined
        ? options.maxAge <= 0
        : options.expires !== undefined && options.expires.getTime() <= Date.now()

    open.cookies.set(name, gone ? null : value)
  }

  return {
    get: (name) => {
      const current = jar()

      // Own keys only: `in` found "constructor" in any jar.
      return Object.hasOwn(current, name) ? { name, value: current[name] } : undefined
    },
    has: (name) => Object.hasOwn(jar(), name),
    getAll: () => Object.entries(jar()).map(([name, value]) => ({ name, value })),
    set: (nameOrCookie: string | (RequestCookie & CookieOptions), value?: string, options?: CookieOptions) => {
      if (typeof nameOrCookie === 'string') return write(nameOrCookie, value ?? '', options)

      const { name, value: v, ...rest } = nameOrCookie

      return write(name, v, rest)
    },
    // Expired rather than removed: a browser drops a cookie when it is told
    // one has already passed, and there is no other way to say it.
    delete: (name, options = {}) => write(name, '', { ...options, maxAge: 0 }),
  }
}

/**
 * The whole request, for a host-specific need the accessors do not cover.
 *
 * Null on a host that forwards only the parts — the worker behind Laravel has
 * a socket, not a request. Use headers() and cookies(), which work everywhere.
 */
export async function request(): Promise<Request | null> {
  const store = slot()

  readVisitor(store, 'request()')

  return store.request ? store.original : never('request()')
}

/**
 * Mark everything below as belonging to the request, not to the build.
 *
 *     export default async function Orders() {
 *       await connection()
 *
 *       const rows = await db.query('select * from orders')
 *
 *       return <ul>{rows.map(...)}</ul>
 *     }
 *
 * At build time this never resolves, so nothing after it runs: the query is not
 * made, the boundary above becomes a hole, and the rest of the page still
 * freezes. At request time it resolves immediately and the component runs
 * normally.
 *
 * **Once is enough.** It is a barrier, not a wrapper — everything after it in
 * this component belongs to the request, however many calls that is. Repeating
 * it before each query does nothing.
 *
 * It needs a boundary above it. With a <Suspense> or a loading.tsx there is a
 * fallback to store and the page becomes a shell; with neither, nothing can
 * paint and the build refuses the route rather than storing a blank.
 *
 * Reach for it when the build should not run something — a database the build
 * machine cannot see, or a value that must differ per visitor. A query the
 * build CAN run, whose answer is the same for everyone, wants none of this: it
 * should be frozen.
 *
 * The same name and behaviour as Next's `connection()`.
 */
export async function connection(): Promise<void> {
  const store = slot()

  readVisitor(store, 'connection()')

  // No request means a build. Suspend rather than continue, the same way
  // headers() and cookies() do.
  if (!store.request) return never('connection()')
}

/**
 * The query of the request being rendered - `?q=shoes`, or "" - and null when
 * there is no request: a build, whose render may be stored. For the server's
 * HTML render, which hands it to useSearchParams. Not a read of the request:
 * the render it serves is per request already.
 */
export function requestSearch(): string | null {
  const store = scope()?.getStore()

  if (!store?.request || !store.url) return null

  try {
    return new URL(store.url, 'http://rsc.invalid').search
  } catch {
    return null
  }
}

/**
 * The visitor's address, or null outside a request and when the server did not
 * say. It goes to the backend on every host call, where `$request->ip()` and a
 * throttle keyed on it are about the visitor rather than about this renderer,
 * which every visitor would otherwise share.
 *
 * A read of the visitor, like cookies(): a page that may be kept for everyone
 * and asked whose address this is is not kept. The engine's own host calls do
 * not ask in such a render.
 */
export function requestClientIp(): string | null {
  const store = scope()?.getStore()

  if (!store?.request) return null

  readVisitor(store, 'requestClientIp()')

  return visitorIp(store)
}

/** The store's visitor address, worked out the first time it is asked for. */
function visitorIp(store: Slot): string | null {
  if (store.ip === undefined) store.ip = store.from ? clientAddress(store.from) : null

  return store.ip
}

/** Whether the store's forwarded headers are believed, worked out the first time it is asked. */
function forwardedBelieved(store: Slot): boolean {
  if (store.forwarded === undefined) store.forwarded = store.from ? forwardedTrusted(store.from) : false

  return store.forwarded
}

/**
 * Whether this request is a prefetch: the client fetching a page the visitor
 * has not opened yet, as a link comes into view or is hovered. False outside a
 * request. It goes to the backend on every host call too, as `x-rsc-prefetch`.
 *
 * A read of the visitor, like cookies(): a prefetch and the visit after it
 * share one kept copy, so a page that may be kept for everyone and asked
 * which of the two this is is not kept.
 *
 * A guard that remembers something about the visitor asks it first:
 *
 *     if (!prefetching()) (await cookies()).set('intended', url)
 *
 * The answer is the same either way; what a prefetch must not do is change
 * anything. A sign-in guard run on a settings link the visitor scrolled past
 * remembered it as where they were going, and the next sign-in landed there.
 */
export function prefetching(): boolean {
  const store = scope()?.getStore()

  // Never an action. The header is the visitor's to send, and on a post it
  // told the backend to put their session back as it was - after the action
  // had run, so an attempt it counted there was an attempt that never happened.
  if (!store?.request) return false

  readVisitor(store, 'prefetching()')

  return !store.writes && !store.actionPage && store.headers.get('x-rsc-prefetch') === '1'
}

/**
 * One id for every host call this request makes, or null outside one.
 *
 * A render is several calls to the backend - the route's guards, then each
 * read - and a session's flash lasts one request there. Spent by the first, a
 * flash was gone by the read that showed it: Fortify's "We have emailed your
 * password reset link" never reached the page. The id is how the backend
 * keeps what it flashed for every call of the render, and for none after it.
 *
 * Made on the first call that asks, not with the request: a prerender watches
 * crypto.randomUUID() for values frozen into a stored page, and the engine's
 * own id is not one. A prerender has no request, so it never makes one.
 */
export function requestRenderId(): string | null {
  const store = scope()?.getStore()

  if (!store?.request) return null

  return (store.render ??= crypto.randomUUID())
}

/**
 * @internal Mark the request that is open as one in draft mode. The host
 * calls it once it has checked the visitor's signed cookie, before anything
 * renders; an app turns draft mode on with `@rsc-kit/core/draft`.
 */
export function markDraft(): void {
  const store = scope()?.getStore()

  if (store?.request) store.draft = true
}

/**
 * Whether the request that is open is in draft mode: it arrived with a valid
 * draft cookie, or this request has since turned it on or off - an action
 * that enables it renders what it revalidated as a draft already. False
 * outside a request, during a build and inside work kept for everyone
 * (`cache()` across requests, withoutRequest).
 *
 * Not a read of the visitor. A stored or kept page is the published one by
 * construction - a request in draft mode is never answered from one, nor
 * kept - so asking cannot make a page dynamic.
 */
export function drafting(): boolean {
  const written = draft()?.getStore()?.cookies.get(DRAFT_COOKIE)

  if (written !== undefined) return written !== null

  return scope()?.getStore()?.draft === true
}

/**
 * The backend guard checks already passed during this request, or null
 * outside one. A stored page is guarded before the store is looked in, and
 * when nothing is stored the render guards it again: two calls for one page,
 * and a `throttle:6,1` that let three visits through. One visitor, one page,
 * one answer - asked once.
 */
export function guardsPassed(): Set<string> | null {
  const store = scope()?.getStore()

  return store?.request ? store.guards : null
}

/**
 * The url the visitor asked for, as they typed it: the request's own, under the
 * host and scheme a proxy in front forwarded when one did. Null outside a
 * request. For the backend's route middleware, which judges the page rather
 * than the call asking about it - Laravel's `signed` checks a signature over
 * exactly this. Not a read of the request: a route with backend middleware is
 * never stored for everyone anyway.
 */
export function requestPageUrl(): string | null {
  const store = scope()?.getStore()

  if (!store?.request || !store.url) return null

  try {
    const url = new URL(store.url)
    const believed = forwardedBelieved(store)
    const host = believed ? (trustedHop(store.headers.get('x-forwarded-host')) ?? undefined) : undefined
    const forwarded = believed ? (trustedHop(store.headers.get('x-forwarded-proto')) ?? undefined) : undefined
    const proto = forwarded === 'http' || forwarded === 'https' ? forwarded : url.protocol.slice(0, -1)

    // Rebuilt rather than assigned to url.host, which keeps this server's
    // port when the forwarded name has none.
    return host ? new URL(url.pathname + url.search, `${proto}://${host}`).href : url.href
  } catch {
    return null
  }
}

/**
 * How many proxies of this deployment's own stand in front of the renderer,
 * from RSC_TRUST_FORWARDED: `1` or `true` for one (a load balancer, or
 * Cloudflare), a larger number for a chain of them (`2` for Cloudflare in
 * front of a balancer). 0 - the variable unset, or anything else - believes
 * no forwarded header from another machine.
 */
export function trustedHops(): number {
  const value = typeof process !== 'undefined' ? process.env.RSC_TRUST_FORWARDED?.trim().toLowerCase() : undefined

  if (!value) return 0
  if (value === 'true') return 1

  return /^[1-9][0-9]?$/.test(value) ? Number(value) : 0
}

/**
 * Who sent the request: the peer address the server put on it - srvx's
 * `request.ip`, which Nitro hands every route - or, when RSC_TRUST_FORWARDED
 * says proxies of this deployment's own stand in front, the X-Forwarded-For
 * hop the outermost of them appended.
 *
 * Counted from the right. A proxy appends the address it accepted the
 * connection from to whatever chain arrived with it - Cloudflare and every
 * load balancer do - so the leftmost hop is whatever the visitor wrote, and
 * the rightmost is the one the nearest proxy saw. With N proxies trusted the
 * visitor is the Nth from the right; a shorter chain means fewer proxies
 * appended than were trusted, and its leftmost is still one of theirs.
 * Never the chain otherwise: a browser can write that header, and would
 * choose its own address for every throttle on the backend.
 */
export function clientAddress(from: Exclude<RequestLike, null>): string | null {
  const read = (name: string): string | null =>
    from instanceof Request ? from.headers.get(name) : (from.headers[name] ?? null)
  const hops = trustedHops()

  if (hops > 0) {
    const chain = (read('x-forwarded-for') ?? '')
      .split(',')
      .map((hop) => hop.trim())
      .filter(Boolean)
    const visitor = chain.length > 0 ? chain[Math.max(0, chain.length - hops)] : read('x-real-ip')?.trim()

    if (visitor) return visitor
  }

  return peerAddress(from)
}

/** The address the connection came from, as the server put it on the request, or null. */
function peerAddress(from: Exclude<RequestLike, null>): string | null {
  let ip: unknown

  try {
    ip = (from as { ip?: unknown }).ip
  } catch {
    // A getter that throws for a request with no socket behind it.
    ip = undefined
  }

  return typeof ip === 'string' && ip !== '' ? ip : null
}

/**
 * Whether X-Forwarded-Host and X-Forwarded-Proto on this request are a
 * proxy's word or a stranger's.
 *
 * A proxy's when RSC_TRUST_FORWARDED says this deployment has one in
 * front, or when the connection came from this machine: Laravel's
 * RendererProxy, nginx beside the renderer, a dev server. From any other
 * address they are the visitor's own, and believed they chose the host a
 * redirect went to, the tenant a page was routed and kept for, and the scheme
 * an origin check compared against.
 *
 * A request with no peer address - a unix socket, a test, a runtime that
 * does not say - is believed as it always was: nothing here can tell it from
 * a proxy, and a socket is reachable only from this machine.
 */
export function forwardedTrusted(from: Exclude<RequestLike, null>): boolean {
  if (trustedHops() > 0) return true

  const peer = peerAddress(from)

  return peer === null || /^(127\.|::1$|::ffff:127\.)/.test(peer)
}

/** X-Forwarded-Host or -Proto, when it is to be believed - see forwardedTrusted() and trustedHop(). */
export function forwarded(request: Request, name: 'host' | 'proto'): string | null {
  if (!forwardedTrusted(request)) return null

  return trustedHop(request.headers.get('x-forwarded-' + name))
}

/**
 * The value a trusted proxy wrote into a forwarded header, counted from the
 * right as clientAddress() counts X-Forwarded-For: a proxy that appends
 * rather than replaces leaves whatever the visitor sent on the left, and
 * that would choose the host a redirect goes to and the tenant a page is kept
 * for. With N proxies trusted it is the Nth from the right - the nearest one
 * from this machine, where none is counted - and a shorter list is clamped to
 * its leftmost, still a proxy's. A proxy that replaces the header, as most
 * do, writes one value, and that is the answer either way.
 */
function trustedHop(value: string | null | undefined): string | null {
  const chain = (value ?? '')
    .split(',')
    .map((hop) => hop.trim())
    .filter(Boolean)

  if (chain.length === 0) return null

  return chain[Math.max(0, chain.length - Math.max(1, trustedHops()))] ?? null
}

/**
 * Whether the request being rendered is a crawler's, which is answered with
 * the finished document - see crawler.ts. False when there is no request.
 *
 * A read of the visitor, like headers(): a page that may be kept for everyone
 * and shows a crawler something else is not kept.
 */
export function requestFromCrawler(): boolean {
  const store = scope()?.getStore()

  if (!store?.request) return false

  readVisitor(store, 'requestFromCrawler()')

  return isCrawler(store.headers.get('user-agent'))
}

/**
 * The engine's question, which is only how to deliver the page - streamed or
 * finished - and not what is on it, so it is not a read. True for a crawler,
 * and for a browser that asked for the page whole because it runs no script.
 */
export function deliveringToCrawler(): boolean {
  const store = scope()?.getStore()

  return Boolean(store?.request && wantsWhole(store.headers))
}

/** The url this request was made to, whichever way the host supplied it. */
export async function url(): Promise<string | null> {
  const store = slot()

  return store.request ? store.url : never('url()')
}

function parseCookies(header: string): Record<string, string> {
  const out: Record<string, string> = {}

  for (const part of header.split(';')) {
    const eq = part.indexOf('=')

    if (eq === -1) continue

    const name = part.slice(0, eq).trim()

    if (!name) continue

    // Decoded because that is how they were written. A malformed escape is
    // left as it arrived rather than throwing the render away.
    const raw = part.slice(eq + 1).trim()

    try {
      out[name] = decodeURIComponent(raw)
    } catch {
      out[name] = raw
    }
  }

  return out
}

/**
 * Run one request with its headers readable.
 *
 * `null` is the build: a scope with nothing in it, so a page that reads is
 * caught rather than silently frozen holding whatever the machine that built
 * it happened to send.
 */
export async function withRequest<T>(from: RequestLike, run: () => Promise<T>): Promise<T> {
  if (!globals[SCOPE]) {
    ready ??= resolveScope().then((resolved) => {
      globals[SCOPE] ??= resolved as unknown as Scope
    })

    await ready
  }

  const isRequest = from instanceof Request
  const store: Slot = {
    request: from !== null,
    url: from ? (isRequest ? from.url : from.url) : null,
    writes: isRequest && from.method !== 'GET' && from.method !== 'HEAD',
    headers: from ? (isRequest ? from.headers : new Headers(from.headers)) : new Headers(),
    original: isRequest ? from : null,
    from,
    // Worked out when asked: most renders never read either, and every one
    // of them paid for the peer address and the forwarded chain.
    ip: undefined,
    forwarded: undefined,
    guards: new Set(),
    read: false,
    readBy: [],
    readWhere: [],
    fallbacks: [],
    awaiters: new Map(),
    inHelper: null,
    readVia: new Map(),
    after: [],
  }

  return await scope()!.run(store, run)
}

/**
 * Run with no visitor: no request to read, no response to set cookies on.
 *
 * For what is kept between visitors. Inside, `cookies()` and `headers()`
 * throw rather than answer, a backend call carries no session, and a cookie
 * the backend sets goes nowhere - so an answer one visitor caused cannot be
 * about them, and cannot be handed to the next as though it were theirs.
 */
export function withoutRequest<T>(run: () => T): T {
  const requests = scope()
  const drafts = draft()
  const bare = drafts ? () => drafts.run(undefined as never, run) : run

  return requests ? requests.run(undefined as never, bare) : bare()
}

/**
 * Run a render with a different url, the request otherwise unchanged.
 *
 * An action's response renders what it revalidated for the page it was called
 * from. The request is the action's POST, whose url is the endpoint's; the
 * page's query string lives in the page's url. A slot on /agent/test?c=25
 * re-rendered after a message was sent read the POST's empty query - through
 * searchParams() and through the page's own searchParams prop, which is built
 * on it - and came back as a new chat. Headers and cookies stay the request's:
 * it is the same visitor, asking about a different url.
 */
export async function withUrl<T>(href: string, run: () => Promise<T>): Promise<T> {
  const store = slot()

  if (!store.request) return await run()

  // The same request with one field answered differently, not a copy of it:
  // what the render inside notes - a failure, a tag, a read of the visitor -
  // is noted on the request, where whoever sends the answer looks for it. A
  // copy kept every field that was first written inside to itself.
  const view = new Proxy(store, {
    get: (target, key, receiver) => (key === 'url' ? href : Reflect.get(target, key, receiver)),
  })

  return await scope()!.run(view, run)
}

/**
 * A promise that never settles, so the caller suspends.
 *
 * What a read does during a build. React treats it exactly as it treats a host
 * call that never answers: the component suspends, its Suspense fallback goes
 * into the shell, and the probe's budget decides the rest.
 */
/**
 * The build's probe hands a route a Request that records what is read out of
 * it, and a read of `url` marks the route as depending on the caller — the
 * Next way to read a query is `new URL(request.url).searchParams`, which the
 * probe cannot otherwise see. The engine itself reads the url to resolve the
 * awaited `searchParams`, and that read is accounted for by `searchParams`,
 * not by `url`; this is the door it goes through. A probe answers the real
 * Request to this key; anything else answers nothing, and the request is its
 * own.
 */
export const UNPROBED = Symbol.for('rsc-kit.unprobed')

/** The request's url, read by the engine rather than the route. */
export function urlOf(request: Request): string {
  return ((request as unknown as Record<symbol, Request | undefined>)[UNPROBED] ?? request).url
}

/**
 * Record a read without suspending on it.
 *
 * For a reader that CAN answer during a build but whose answer would be wrong
 * to store — an api route's query string, which exists and is empty, and which
 * the build has no business freezing an answer to. `never()` is for a reader
 * with nothing to return; this is for one that has something and should still
 * be noticed.
 *
 * A no-op outside a render scope, so a handler called at request time pays a
 * property read and nothing else.
 */
export function noteRequestRead(by: string): void {
  const store = scope()?.getStore()

  if (!store) return

  recordRead(store, by)
}

/**
 * Note a read of the visitor, in a render that may be kept for everyone.
 *
 * Only there: naming the component takes a stack, which every other render
 * has no use for. The first read is the one a refusal names.
 */
function readVisitor(store: Slot, by: string): void {
  const observe = globals[OBSERVED_READS] as ((read: string) => void) | undefined

  if (!store.request || !(store.asNobody || observe)) return

  const { name, nested } = caller(by.replace(/\(.*$/, ''))
  const entry = name ? `${by} in ${name}` : by

  // `vite dev`'s badge, and only there: what this render read, for the page
  // to say why it would not be stored. A read through another accessor is
  // that accessor's - cookies() reads through headers().
  if (observe && !nested) observe(entry)

  if (!store.asNobody) return

  const list = (store.perVisitor ??= [])

  if (!list.includes(entry)) list.push(entry)
}

/**
 * Where `vite dev` listens for the reads above - see devRenders.ts. A global,
 * because the engine's modules are bundled more than once, and unset in every
 * other process, where a read costs this one property lookup.
 */
const OBSERVED_READS = Symbol.for('rsc-kit.observed-reads')

/**
 * The request that is open, as one that arrived without the visitor's
 * cookies - for a route.ts that answers other sites (`export const
 * crossOrigin = true`) when another site sent it. A browser attaches the
 * visitor's cookies to a post from any page; without them, nothing that page
 * caused can act as the visitor. `cookies()`, `headers()` and a backend call
 * all see the stripped copy, and it is returned for the handler.
 */
export function withoutVisitorCookies(request: Request): Request {
  const headers = new Headers(request.headers)

  headers.delete('cookie')

  const stripped = new Request(request, { headers })
  const store = scope()?.getStore()

  if (store?.request) {
    store.headers = headers
    store.original = stripped
    store.asNobody = true
  }

  return stripped
}

/**
 * Render the request that is open as nobody: a page that may be kept by a
 * shared cache (`export const revalidate`). Backend calls go without the
 * visitor's cookie and what they set is dropped - so `auth()->user()` is null
 * there, as `fetch` in a Next ISR page has no cookies - and every read of the
 * visitor is written down for pageCache to judge.
 */
export function renderAsNobody(): void {
  const store = scope()?.getStore()

  if (store?.request) store.asNobody = true
}

/**
 * Run a render as nobody, leaving the request it runs in as it was: a render
 * shared between visitors - a shared section - happens inside whichever
 * visitor's request asked first, and must neither carry their session nor
 * mark the rest of their request. Says what it read of the visitor and
 * whether React reported a failure, either of which makes it not one to share.
 */
export async function renderedAsNobody<T>(
  run: () => Promise<T>,
): Promise<{ value: T; read: string[]; failed: boolean }> {
  const store = slot()

  if (!store.request) return { value: await run(), read: [], failed: false }

  const own: Record<string | symbol, unknown> = { asNobody: true, perVisitor: [], failed: false }
  const view = new Proxy(store, {
    get: (target, key, receiver) => (key in own ? own[key] : Reflect.get(target, key, receiver)),
    set: (target, key, value, receiver) => {
      if (key in own) {
        own[key] = value

        return true
      }

      return Reflect.set(target, key, value, receiver)
    },
  })
  const value = await scope()!.run(view, run)

  return { value, read: own.perVisitor as string[], failed: own.failed === true }
}

/**
 * Collect cache() tags in the build's scope, which has no request: a
 * revalidate page rendered at build keeps the tags it read beside its copy,
 * so a changed(tag) since the build is a miss. A no-op in a request's scope.
 */
export function keepTagsAtBuild(): void {
  const store = scope()?.getStore()

  if (store && !store.request) store.buildTags = true
}

/** Whether the render that is open is one renderAsNobody() marked. */
export function renderingAsNobody(): boolean {
  return scope()?.getStore()?.asNobody === true
}

/**
 * Mark this request a check of `fields` rather than a run. False when there is
 * no request in scope to mark - and then nothing may be checked, because a
 * mark nobody can read is a call that runs.
 */
export function beginCheck(fields: string[], target: string | null): boolean {
  const store = scope()?.getStore()

  if (!store) return false

  store.checking = { fields, target, sent: false }

  return true
}

export function endCheck(): void {
  const store = scope()?.getStore()

  if (store) store.checking = undefined
}

/**
 * Mark the action running now as posted from `page`, or clear the mark.
 *
 * A backend runs an action's guards against a request of its own, and the
 * call is a POST from this renderer to the backend's endpoint: `signed` read
 * the endpoint's url and refused every link, and a guard on a route param had
 * none to read. The page the form was on is what the guard is about.
 */
export function postedFrom(page: ActionPage | null): void {
  const store = scope()?.getStore()

  if (!store) return

  store.actionPage = page ?? undefined

  // A page named is an action running. Clearing the page does not end the
  // action - markAction(false) does.
  if (page) store.action = true
}

/**
 * Mark the request as running an action, or as done with one.
 *
 * Apart from postedFrom(), because an action does not always know its page:
 * a post that named none, and a form posted with no JavaScript, run an
 * action all the same, and its host calls must go alone - see inAction().
 */
export function markAction(running: boolean): void {
  const store = scope()?.getStore()

  if (store) store.action = running || undefined
}

/**
 * Whether an action is running now. Its host calls are never batched: a
 * batch cannot set a cookie, so an action that signs someone in, sharing one,
 * signed nobody in.
 */
export function inAction(): boolean {
  return scope()?.getStore()?.action === true
}

/** The page the action running now was posted from, or null outside one. */
export function actionPage(): ActionPage | null {
  return scope()?.getStore()?.actionPage ?? null
}

/** The fields the check running now asks about; empty outside one. */
export function checkedFields(): string[] {
  return scope()?.getStore()?.checking?.fields ?? []
}

/** Whether the action running now is only being checked: its body must not run. */
export function checkingOnly(): boolean {
  return scope()?.getStore()?.checking !== undefined
}

/**
 * The fields a host call should check instead of running, when it is the one
 * the stub being checked makes. Null for every other call - a read a guard
 * makes runs as it always does.
 */
export function checkedCall(name: string): string[] | null {
  const checking = scope()?.getStore()?.checking

  if (!checking || checking.target !== name) return null

  // A stub makes one call. A second to the same function is not the stub's,
  // and sending it unmarked would run what was only to be checked.
  if (checking.sent)
    throw new Error(`Host call ${JSON.stringify(name)} was made twice while its input was being checked.`)

  checking.sent = true

  return checking.fields
}

/**
 * Note the tags of an answer the render used, in a render that may be kept for
 * everyone: the kept copy is stale when any of them changes, and its Cache-Tag
 * lets a CDN purge it then. A no-op anywhere else.
 */
export function noteCacheTags(tags: readonly string[], versions: Record<string, number> = {}): void {
  const store = scope()?.getStore()

  if (!store || !(store.request ? store.asNobody : store.buildTags) || tags.length === 0) return

  const list = (store.tags ??= [])
  const seen = (store.tagVersions ??= {})

  for (const tag of tags) {
    if (!list.includes(tag)) list.push(tag)
    // The first read wins: a tag that moved mid-render leaves the older
    // version on the kept page, so the next lookup sees the move and misses.
    if (!(tag in seen)) seen[tag] = versions[tag] ?? 0
  }
}

/** The version of each tag noteCacheTags() collected, as it was first read. */
export function cacheTagVersionsRead(): Record<string, number> {
  return { ...(scope()?.getStore()?.tagVersions ?? {}) }
}

/** The tags noteCacheTags() collected in the render that is open, in order. */
export function cacheTagsRead(): string[] {
  return scope()?.getStore()?.tags ?? []
}

/** What read the visitor in a render renderAsNobody() marked, in order. */
export function visitorReads(): string[] {
  return scope()?.getStore()?.perVisitor ?? []
}

/**
 * React reported a failure inside the payload. The render "succeeded" - the
 * row is in the stream - and the answer looks storable, but the browser
 * throws on that row. A no-op outside a request.
 */
export function noteRenderFailure(): void {
  const store = scope()?.getStore()

  if (store) store.failed = true
}

/**
 * The payload carries notFound() as a row, after its 200 went out: the
 * browser shows not-found.tsx, and a cache must keep it no longer than a 404.
 */
export function noteNotFoundRow(): void {
  const store = scope()?.getStore()

  if (store) store.saidNotFound = true
}

/** Whether noteNotFoundRow() was called in the scope that is open. */
export function notFoundRowSent(): boolean {
  return scope()?.getStore()?.saidNotFound === true
}

/** Whether noteRenderFailure() was called in the scope that is open. */
export function renderFailed(): boolean {
  return scope()?.getStore()?.failed === true
}

function never(by: string): Promise<never> {
  const store = slot()

  store.read = true
  recordRead(store, by)

  return new Promise(() => {})
}

/**
 * Whether anything read the request during the scope that is open.
 *
 * For the prerenderer, which opens one with no request and asks afterwards.
 */
export function requestWasRead(): boolean {
  return scope()?.getStore()?.read ?? false
}

/**
 * What reached for the request during the scope that is open.
 *
 * For the build, which asks afterwards so it can say why a page is rendered per
 * visitor rather than only that it is.
 */
export function requestReadBy(): string[] {
  return scope()?.getStore()?.readBy ?? []
}

/** A read React caught at a boundary during SSR: `useSearchParams() in Query`. */
export function noteFallback(text: string): void {
  const store = scope()?.getStore()

  if (!store) return

  store.fallbacks ??= []

  if (!store.fallbacks.includes(text)) store.fallbacks.push(text)
}

/**
 * Run something once the answer is on its way, without making it wait.
 *
 * Logging, an audit row, an email, a cache warm: work the visitor should not
 * pay for, and that must still finish. Next's `after()`, and needed for the
 * same reason on every host: on a long-lived process a detached promise
 * happens to run to completion, but a Worker tears the isolate down when the
 * response ends unless the work is registered with the platform's
 * `waitUntil` - so a fire-and-forget promise there dies silently, some of
 * the time. The host hands these to `waitUntil` where one exists and runs
 * them detached where a process will keep them.
 *
 * From a component, a middleware, a server action or an api route. A
 * rejection is reported and never reaches the response, which has already
 * gone. Outside a request - a build - the work runs at once.
 */
export function after(work: () => unknown): void {
  const store = scope()?.getStore()

  if (!store || !store.request) {
    void Promise.resolve().then(work).catch(reportAfter)

    return
  }

  // The answer already exists and the host has taken what was queued for
  // it: a component under a Suspense boundary, rendering as the body
  // streams. Queued, it waited for a second taking that never came, and the
  // audit row it was to write was dropped without a word.
  if (store.afterTaken) {
    store.afterTaken(
      Promise.resolve()
        .then(work)
        .then(() => {}, reportAfter),
    )

    return
  }

  store.after.push(work)
}

/**
 * @internal The request being answered, as an object to key per-request
 * state on - null outside one. For work that gathers itself into one after():
 * a purge of every name an action changed.
 */
export function requestKey(): object | null {
  const store = scope()?.getStore()

  return store?.request ? store : null
}

// For purge.ts, which @rsc-kit/core/changed brings into client code and so
// cannot import this file: the two calls it needs, on the global.
;(globalThis as Record<symbol, unknown>)[Symbol.for('rsc-kit.after')] = { after, requestKey }

function reportAfter(error: unknown): void {
  console.error('[rsc-kit] after() work failed:', error)
}

/**
 * @internal For the host: the work `after()` collected for this request, as
 * one promise that never rejects. Taken once; a second call has nothing.
 * Work queued after this - the body is still streaming - is started as it is
 * queued and given to `late`, which is where a Worker's waitUntil goes.
 */
export function takeAfterWork(late: (work: Promise<void>) => void = () => {}): Promise<void> | null {
  const store = scope()?.getStore()

  if (!store) return null

  // From here on after() runs its work at once and hands it to `late`.
  store.afterTaken = late

  if (store.after.length === 0) return null

  const work = store.after.splice(0)

  return Promise.allSettled(work.map((run) => Promise.resolve().then(run))).then((results) => {
    for (const result of results) {
      if (result.status === 'rejected') reportAfter(result.reason)
    }
  })
}

/** The reads caught at a boundary during this render, with their components. */
export function requestFallbacks(): string[] {
  return scope()?.getStore()?.fallbacks ?? []
}

/**
 * A component called a cache()-wrapped helper. Recorded on every call, hit
 * or miss, so a read the helper makes can name everyone who waited for it.
 */
export function noteAwaiter(helper: unknown): void {
  const store = scope()?.getStore()

  if (!store) return

  const { name } = caller('cache')

  if (!name) return

  store.awaiters ??= new Map()

  const list = store.awaiters.get(helper) ?? []

  if (!list.includes(name)) list.push(name)

  store.awaiters.set(helper, list)
}

/** Run a cache()-wrapped helper's body, so a read inside it is filed under the helper. */
export function withHelper<T>(helper: unknown, run: () => T): T {
  const store = scope()?.getStore()

  if (!store) return run()

  const before = store.inHelper

  store.inHelper = helper

  try {
    return run()
  } finally {
    store.inHelper = before
  }
}

/**
 * The same reads, each with the component that made it: `cookies() in
 * RootLayout`. A read inside a cached helper with more than one awaiter
 * names them all - `connection() awaited by AuthLinks, AuthDialogSlot` -
 * because the stack saw only the first, and the first is rarely the one
 * that blocks.
 */
export function requestReadWhere(): string[] {
  const store = scope()?.getStore()

  if (!store?.readWhere?.length) return store?.readBy ?? []

  return store.readWhere.map((entry) => {
    const helper = store.readVia?.get(entry)
    const awaiters = helper ? store.awaiters?.get(helper) : undefined

    if (!awaiters || awaiters.length < 2) return entry

    const names =
      awaiters.length === 2 ? awaiters.join(' and ') : awaiters.slice(0, -1).join(', ') + ' and ' + awaiters.at(-1)

    return `${entry.split(' in ')[0]} awaited by ${names}`
  })
}

/**
 * The query string, as a page receives it.
 *
 * Derived from the request rather than passed down the render, so no host has
 * to forward it separately — and so it suspends during a build for the same
 * reason every other read does. A frozen page cannot know the query it will be
 * asked for.
 */
export async function searchParams(): Promise<URLSearchParams> {
  // Named before the await, so the build reports the call someone wrote rather
  // than url(), which this happens to be built on.
  const store = slot()

  if (!store.request && !store.readBy.includes('searchParams()')) {
    store.readBy.push('searchParams()')
  }

  // Not a read of the visitor - a kept page may vary by its query - but one a
  // build cannot answer, which is what `vite dev`'s badge is asked about.
  // React's development build awaits every promise a component is handed, to
  // describe it to the devtools, and that is no read the page made.
  if (
    store.request &&
    globals[OBSERVED_READS] &&
    !/\b(serializeDebugThenable|renderDebugModel)\b/.test(new Error().stack ?? '')
  ) {
    // An awaited prop is read from the job queue, where no component is on
    // the stack, only the plumbing that started the read.
    const { name } = caller('searchParams')

    ;(globals[OBSERVED_READS] as (read: string) => void)(
      name && /^[A-Z]/.test(name) ? `searchParams in ${name}` : 'searchParams',
    )
  }

  const from = await url()

  return from ? new URL(from).searchParams : new URLSearchParams()
}

/**
 * The props the page is being rendered with, for whatever renders inside it.
 *
 * A section is rendered by its page with whatever the page passed, which is
 * usually nothing, and alone - on a refresh - with the page's own props. Its
 * refreshOn is a function of the page's params either way, so the engine notes
 * them here and the section reads them back, whichever way it was rendered.
 */
export function notePageProps(props: Record<string, unknown>): void {
  const store = scope()?.getStore()

  if (store) store.pageProps = props
}

/** The page's props as noted by the engine; empty outside a page render. */
export function currentPageProps(): Record<string, unknown> {
  return scope()?.getStore()?.pageProps ?? {}
}
