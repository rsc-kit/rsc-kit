// Host calls over HTTP, so a host in any language can answer them.
//
// A server component writing `await rpc('Orders.recent')` needs the host
// mid-render. The Laravel path answers on a second unix socket with its own
// framing (PROTOCOL.md, "The callback channel"), which every non-JS host has
// to reimplement before it can render a single page that fetches anything.
// This is the same conversation over an ordinary POST.
//
// The transport is the only thing that changes. The engine still sees one
// function, the deferred-release ordering in streaming.ts still applies, and a
// reply may still carry `revalidate` — a Go host that answers this endpoint
// gets the same semantics the socket has, without the framing.

import {
  actionPage,
  checkedCall,
  inAction,
  drafting,
  headers as incomingHeaders,
  passSetCookies,
  renderingAsNobody,
  requestClientIp,
  prefetching,
  requestRenderId,
} from './request.js'
import { revalidate } from './revalidate.js'
import type { RevalidateTarget } from './routes.js'
import { ActionRefusal, ActionValidationError } from './action.js'
import { redirect } from './redirect.js'
import { ServerAuthenticationError, ServerAuthorizationError } from './js/errors.js'
import { NotFoundSignal } from './notFound.js'
import { inSpan, SpanKind, traceHeaders } from './tracing.js'
import type { Span } from '@opentelemetry/api'

export interface HttpHostCallsOptions {
  /**
   * Where calls are POSTed. A loopback address or a unix socket url — see the
   * note on `secret` for why this must not be a public one.
   */
  endpoint: string
  /**
   * Sent as `X-RSC-Host-Secret`, and required rather than optional.
   *
   * This endpoint runs functions by name on behalf of a render. PROTOCOL.md
   * Part 3b draws the line at client-supplied input deciding what RUNS, and an
   * unauthenticated callback endpoint is on the wrong side of it: anyone who
   * can reach it can invoke any registered host function directly, with
   * whatever arguments they like and none of the app's routing in front. A
   * default of "off" would be the kind that ships.
   */
  secret: string
  /**
   * Request headers copied from the render's own request onto the call.
   *
   * This is what makes a host call run as the person browsing: the backend's
   * session middleware reads its cookie and finds the same user. Nothing else
   * is forwarded, because everything else is either meaningless to the backend
   * or actively wrong — `content-length` and `content-type` describe this POST,
   * not the page request.
   */
  forwardHeaders?: string[]
  /**
   * Fixed headers sent on every call, whatever the render: the same value for
   * every visitor. For a platform in front of the backend that wants one -
   * a preview's access token, say - read from RSC_BACKEND_HEADERS by
   * `backendHeaders()`. Never sent anywhere but `endpoint`.
   */
  headers?: Record<string, string>
  /** Defaults to 30s. A render blocked on a host that never answers is a hung request. */
  timeoutMs?: number
  /** Injectable for tests and for a runtime whose fetch is not global. */
  fetch?: typeof fetch
  /**
   * How long a refused connection is tried again, in ms. Defaults to 2s.
   *
   * A backend started beside the renderer - two processes in one container -
   * is often still coming up when the first page renders, and its port
   * refuses. A refused connection never delivered the request, so trying it
   * again cannot run anything twice, an action included. Nothing else is
   * retried: a timeout or an error after connecting may have run the call.
   * 0 turns it off.
   */
  refusedRetryMs?: number
  /**
   * What to do with whatever a reply reported as invalidated.
   *
   * Defaults to marking it on the engine, which is the only thing that makes
   * `Revalidate(ctx, "orders")` on the host side mean anything: an action's
   * answer carries the re-rendered region only if the target reached the
   * revalidation scope before the action returned. Without it a host reports
   * what it dirtied, nothing listens, and the browser is told nothing — the
   * page simply shows stale data with no error anywhere.
   */
  onRevalidate?: (targets: string[]) => void
}

const DEFAULT_FORWARDED = ['cookie', 'authorization']

/** The visitor's address, on every host call made for a request. */
export const CLIENT_IP_HEADER = 'x-rsc-client-ip'

/**
 * The visitor's browser, on every host call made for a request. The call's own
 * User-Agent is the renderer's runtime, the same for everyone.
 */
/**
 * The page an action was posted from, as JSON: `{ url, params }`. A backend
 * runs the action's guards against a request for it - see postedFrom().
 * Non-ASCII escaped, since a header carries bytes and a param is decoded text.
 */
export const PAGE_HEADER = 'x-rsc-page'

export const CLIENT_USER_AGENT_HEADER = 'x-rsc-client-user-agent'

/**
 * The render a call was made for: one id on every call a request makes, none
 * on an action's own. A backend whose session flashes for one request keeps
 * the flash for every call carrying the id, and drops it at the next id.
 */
export const RENDER_HEADER = 'x-rsc-render'

/**
 * The render a call was made for is a prefetch: a page the visitor has not
 * opened, fetched because its link came into view or was hovered. A backend
 * leaves the visitor's session as it found it - no url remembered for after
 * sign-in, no flash spent - and a cookie it sets anyway is dropped here.
 */
export const PREFETCH_HEADER = 'x-rsc-prefetch'

/**
 * On a host call made for a visitor in draft mode - see `@rsc-kit/core/draft`.
 * The backend may answer with what is not published yet; it is never a
 * request a cache keeps. Absent otherwise, and on a page that renders as
 * nobody, which is never a draft.
 */
export const DRAFT_HEADER = 'x-rsc-draft'

export interface HostCallReply {
  result?: unknown
  error?: string
  revalidate?: string[]
  /**
   * Field name to messages, when the host refused the input.
   *
   * The same shape everything else here already uses: Laravel's own
   * `$e->errors()`, the socket protocol's `validation_errors`, and what
   * `issuesToErrors` turns a Standard Schema result into. Dot-joined for a
   * nested field, the empty string for a message about the form rather than
   * any one field.
   */
  validationErrors?: Record<string, string[]>
  /** The caller has no session. Becomes the engine's own authentication error. */
  unauthenticated?: boolean
  /** The caller has a session and still may not. */
  unauthorized?: boolean
  /**
   * Where the host says this request should go instead.
   *
   * Answered with a 200 and this field, never as a 3xx: fetch follows a
   * redirect transparently, so a real one would send the host call itself to
   * the destination and hand whatever came back to the render as the
   * function's result.
   */
  redirect?: string
  /**
   * Where an unexpected failure happened in the backend, sent only in
   * development (Laravel's app.debug, Go's CallbackHandler.Debug): the
   * thrown type, its message, and frames newest first.
   */
  debug?: { type?: string; message?: string; trace?: string[] }
  /** The status to redirect with. Defaults to 307, which preserves the method. */
  redirectStatus?: number
  /**
   * The status a refusal should be answered with.
   *
   * A middleware that aborted meant what it aborted with — throttle answers
   * 429, a signed-url check 403 — and collapsing those to 500 makes a
   * rate-limited visitor indistinguishable from a broken server.
   */
  refusalStatus?: number
  /**
   * What a deliberate refusal carries beside its message (`error`): the
   * records blocking a delete, say. Raised as the action client's own
   * refusal, so an action passes it to the page as `result.refusal`, checked
   * against the schema the action declared - see `refuse()`.
   */
  refusalData?: unknown
  /**
   * Seconds until asking again may succeed, for a 429: what Laravel's
   * throttle puts in `Retry-After`. Answered as the action's own
   * `Retry-After`, so something in front of the app can read the limit.
   */
  refusalRetryAfter?: number
}

/**
 * A batch on the wire: several calls in one POST, answered in order.
 *
 * Calls issued in the same tick of a render - sibling components each
 * awaiting rpc() - travel together, so a page's parallel reads cost the host
 * one request rather than one each. A host that has never heard of the
 * envelope answers it as a malformed single call, and the calls are sent one
 * at a time from then on; nothing is lost but the saving.
 */
export interface HostCallBatch {
  calls: { function: string; args: unknown[] }[]
}

export interface HostCallBatchReply {
  /** One per call, in order. Each carries the status that call would have had. */
  replies: (HostCallReply & { status?: number })[]
}

/**
 * A batch answered as it goes: one line per call, each as the host finishes
 * it, in whatever order that is.
 *
 * `application/x-ndjson`, each line a reply with the call's `index` in the
 * batch. A host that answers this way lets a fast call resolve while a slow
 * sibling is still running - which is what keeps a page's boundaries
 * streaming independently when their reads travelled together. A host that
 * answers the whole batch at once, as one JSON object of `replies`, is read
 * as before; the saving of the batch stays, the independence does not.
 */
export type HostCallBatchLine = HostCallReply & { index: number; status?: number }

/** How many calls one POST carries at most. */
const BATCH_LIMIT = 50

type Settled = { status: number; reply: HostCallReply | null; text: string; setCookies?: string[] }

interface Pending {
  name: string
  args: unknown[]
  /** The call's own trace context - see hostCall(). The batch carries its first call's. */
  trace: Record<string, string>
  span: Span
  resolve: (settled: Settled) => void
  reject: (error: unknown) => void
}

interface Bucket {
  headers: Record<string, string>
  calls: Pending[]
}

// After the current I/O, before the next timer: what a render issued
// synchronously - and across the microtasks between one component's awaits -
// is in the bucket by then. setImmediate where the runtime has it, a zero
// timer where it does not (a Worker).
const nextTick: (fn: () => void) => void =
  typeof setImmediate === 'function' ? (fn) => setImmediate(fn) : (fn) => setTimeout(fn, 0)

/**
 * The function to hand to `installHostFn`, or to `hostCalls` on the JS host.
 */
/**
 * The backend's trace, on the error the render sees.
 *
 * As its cause - an Error named for the backend's type, whose stack is the
 * backend's frames - so Node, Bun and the dev overlay print it under the
 * renderer's own stack; and appended to that stack, for whatever prints only
 * the one. Before this a failed rpc() pointed at a line of JavaScript, and the
 * PHP or Go that failed was a separate search through another log.
 */
function withBackendTrace(failure: Error, debug: NonNullable<HostCallReply['debug']>): void {
  const frames = (debug.trace ?? []).map((frame) => '    at ' + frame).join('\n')
  const cause = new Error(debug.message ?? '')

  cause.name = 'Backend ' + (debug.type ?? 'Error')
  cause.stack = cause.name + ': ' + (debug.message ?? '') + (frames ? '\n' + frames : '')

  failure.cause = cause
  failure.stack = (failure.stack ?? String(failure)) + '\nCaused in the backend by ' + cause.stack
}

/**
 * Names a fixed header may not take: the protocol's own, and the visitor's,
 * which are forwarded per render and must not be one value for everyone.
 */
const RESERVED_HEADERS = new Set([
  'host',
  'content-type',
  'content-length',
  'cookie',
  'authorization',
  'forwarded',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
])

/**
 * Where a url nothing here owns is forwarded: the same path and query, on the
 * backend. Joined to the backend's origin, never resolved against it - a path
 * that begins `//other.host` is a whole address to `new URL(path, base)`, and
 * resolving it sent the visitor's cookies, the backend's own credentials and
 * the request's body to whichever host the path named, and served that host's
 * answer here. Null when the result is anywhere but the backend.
 */
export function backendTarget(backend: string, asked: URL): URL | null {
  const origin = new URL(backend).origin
  const target = new URL(origin + asked.pathname + asked.search)

  return target.origin === origin ? target : null
}

/** Where host calls go on the backend, unless `hostCall.path` or RSC_HOST_CALL_PATH says. */
export const DEFAULT_HOST_CALL_PATH = '/__rsc/host-call'

/**
 * The backend an environment names, or null when it names none: where it
 * is, the secret it checks, and the endpoint host calls go to.
 *
 * The one place this is decided. It was decided in four - the dev server,
 * the built server, the forwarding gate and the endpoint's own guard - and
 * they disagreed: an empty `RSC_BACKEND=` line forwarded urls to APP_URL
 * while host calls were never installed, and a `hostCall.path` in the config
 * was where the dev server posted and not where the built one did.
 *
 * What the config wrote down wins over the environment, and an empty
 * variable is an unset one. Both an address and a secret, or nothing: a
 * secret has nowhere to go without a backend, and a backend refuses a caller
 * without one.
 */
export function backendFromEnv(
  env: Record<string, string | undefined>,
  configured: { endpoint?: string; secret?: string; path?: string } = {},
): { origin: string; secret: string; path: string; endpoint: string } | null {
  const origin = (configured.endpoint || env.RSC_BACKEND || env.APP_URL || '').replace(/\/$/, '')
  const secret = configured.secret || env.RSC_HOST_CALL_SECRET || ''
  const path = hostCallPath(env, configured.path)

  return origin && secret ? { origin, secret, path, endpoint: origin + path } : null
}

/** The backend's host-call path: the config's, then RSC_HOST_CALL_PATH, then the default. */
export function hostCallPath(env: Record<string, string | undefined>, configured?: string): string {
  return configured || env.RSC_HOST_CALL_PATH || DEFAULT_HOST_CALL_PATH
}

/**
 * Whether a url asks for the host-call endpoint, however it is spelled.
 *
 * Compared as the path was written, `/index.php/__rsc/host-call`, `//__rsc/host-call`,
 * `/x/../__rsc/host-call`, `%2F__rsc%2Fhost-call` and a different case all
 * went past and were forwarded: the backend's router resolves each of those
 * to the endpoint, so the secret was all that stood in front of it. So the
 * path is decoded until it stops changing, its separators and dot segments
 * resolved as a router would, and refused if the endpoint's segments appear
 * in it anywhere - a backend mounted under a prefix or a front controller
 * routes the same tail.
 */
export function asksForHostCall(pathname: string, path: string): boolean {
  let endpoint = normalisedEndpoints.get(path)

  if (endpoint === undefined) {
    endpoint = normalisedPath(path)
    normalisedEndpoints.set(path, endpoint)
  }

  // Asked of every request. A path with nothing to decode, no backslash, no
  // ;parameter and no space is only lowercased and stripped of dot segments
  // below - and neither can make a segment appear that its text does not
  // already spell. So without the endpoint's first segment in it, it is not
  // the endpoint.
  const first = endpoint.split('/')[1]

  if (first && !/[%\\;\s]/.test(pathname) && !pathname.toLowerCase().includes(first)) return false

  return normalisedPath(pathname).includes(endpoint)
}

/** The endpoint's own path, normalised once: it is the same on every request. */
const normalisedEndpoints = new Map<string, string>()

function normalisedPath(value: string): string {
  const normalise = (value: string): string => {
    let decoded = value

    for (let i = 0; i < 4; i++) {
      let next: string

      try {
        next = decodeURIComponent(decoded)
      } catch {
        break
      }

      if (next === decoded) break
      decoded = next
    }

    const segments: string[] = []

    // A segment's ;parameters and trailing space are not part of its name to
    // some servers, so they are not to this one either.
    for (const raw of decoded.replace(/\\/g, '/').toLowerCase().split('/')) {
      const segment = raw.replace(/;.*$/, '').trim()

      if (segment === '' || segment === '.') continue
      if (segment === '..') segments.pop()
      else segments.push(segment)
    }

    return '/' + segments.join('/') + '/'
  }

  return normalise(value)
}

/**
 * A forwarded request leaves without any X-RSC- header the visitor sent.
 * Those names are this protocol's - the engine's to send - and a backend
 * believes them on a request that came from this server: a browser asking a
 * url the backend owns could otherwise say it was a prefetch, a draft, or the
 * renderer's own fallback.
 */
export function withoutProtocolHeaders(headers: Headers): void {
  for (const name of [...headers.keys()]) {
    if (name.toLowerCase().startsWith('x-rsc')) headers.delete(name)
  }
}

/**
 * The fixed headers sent on every request to the backend - host calls, and
 * the urls forwarded to it - from RSC_BACKEND_HEADERS, a JSON object:
 *
 *     RSC_BACKEND_HEADERS={"X-Preview-Token":"..."}
 *
 * Read once, when the server starts. Malformed is an error naming the
 * variable, never its value: what is in it is usually a credential. Names
 * come back lowercased; none when the variable is unset or empty.
 */
export function backendHeaders(value: string | Record<string, string> | undefined): Record<string, string> {
  if (value === undefined || value === '') return {}

  const refuse = (why: string): never => {
    throw new Error(
      `RSC_BACKEND_HEADERS must be a JSON object of header names to strings, e.g. {"X-Preview-Token":"..."}: ${why}`,
    )
  }

  let parsed: unknown = value

  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value)
    } catch {
      refuse('it is not JSON')
    }
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) refuse('it is not an object')

  const headers: Record<string, string> = {}

  for (const [name, header] of Object.entries(parsed as Record<string, unknown>)) {
    const lower = name.toLowerCase()

    if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/.test(lower)) refuse(`${JSON.stringify(name)} is not a header name`)
    if (typeof header !== 'string') refuse(`${name} is not a string`)
    if (/[\r\n\0]/.test(header as string)) refuse(`${name} holds a line break`)
    if (RESERVED_HEADERS.has(lower) || lower.startsWith('x-rsc-')) refuse(`${name} is set by rsc-kit itself`)

    headers[lower] = header as string
  }

  return headers
}

/**
 * Whether a caller with no session gets past a backend action's guards: a
 * host call with `probe: true`, which runs the guards and nothing else - no
 * validation, never the body. What `createTestApp().anonymous()` asks of a
 * backend's actions. Answered `{ probe: "passed" }`, or as the guards would
 * refuse: 401, 403, a redirect. Anything else - a 422 from a backend that
 * validated anyway, a 500, an answer that is neither - is `errored`, so a
 * backend that does not know the probe cannot pass for one whose guards ran.
 */
export async function probeHostAction(
  options: { endpoint: string; secret: string; fetch?: typeof fetch; headers?: Record<string, string> },
  name: string,
): Promise<'passed' | 'refused' | 'errored'> {
  let response: Response

  try {
    response = await (options.fetch ?? globalThis.fetch)(options.endpoint, {
      method: 'POST',
      headers: { ...options.headers, 'content-type': 'application/json', 'x-rsc-host-secret': options.secret },
      body: JSON.stringify({ function: name, args: [], probe: true }),
    })
  } catch {
    return 'errored'
  }

  let reply: (HostCallReply & { probe?: unknown }) | null = null

  try {
    reply = (await response.json()) as HostCallReply & { probe?: unknown }
  } catch {
    reply = null
  }

  if (response.status === 401 || response.status === 403) return 'refused'
  if (response.status === 200 && typeof reply?.redirect === 'string') return 'refused'
  if (response.status === 200 && reply?.probe === 'passed') return 'passed'
  // A guard that aborted with a status of its own - a 404 for what this
  // caller may not know exists. Not 422: a probe is never validated.
  if (
    response.status >= 400 &&
    response.status < 500 &&
    response.status !== 422 &&
    typeof reply?.refusalStatus === 'number'
  )
    return 'refused'

  return 'errored'
}

export function httpHostCalls(options: HttpHostCallsOptions): (name: string, ...args: unknown[]) => Promise<unknown> {
  const {
    endpoint,
    secret,
    forwardHeaders = DEFAULT_FORWARDED,
    timeoutMs = 30_000,
    fetch: fetchImpl,
    refusedRetryMs = 2_000,
    onRevalidate,
  } = options

  const fixed = backendHeaders(options.headers ?? {})

  if (!secret) {
    throw new Error(
      'httpHostCalls needs a secret: the value the backend holds as RSC_HOST_CALL_SECRET. Without one, anyone who can reach the endpoint can call it.',
    )
  }

  const forwarded = forwardHeaders.map((name) => name.toLowerCase())

  // One bucket per set of forwarded headers: two visitors' renders in flight
  // at once must not share a request, because the host reads the cookie off
  // the request to know whose session a call runs under.
  const buckets = new Map<string, Bucket>()

  async function forwardedHeaders(): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      ...fixed,
      'content-type': 'application/json',
      'x-rsc-host-secret': secret,
    }

    // A page a shared cache may keep renders as nobody: no cookie, no
    // authorization, so what the backend answers is the same for everyone.
    // Asked before reading the request, so the read is not counted as one.
    if (renderingAsNobody()) return headers

    // Who the visitor is, as the server saw them. The backend reads it in
    // place of the address this call came from - which is this renderer's,
    // and the same for everyone - once the secret has said the caller may be
    // believed. Laravel's `$request->ip()`, and every throttle keyed on it.
    const ip = requestClientIp()

    if (ip !== null) headers[CLIENT_IP_HEADER] = ip

    const page = actionPage()

    if (page !== null) {
      headers[PAGE_HEADER] = JSON.stringify(page).replace(
        /[\u007f-\uffff]/g,
        (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
      )
    } else {
      // An action is a request of its own to the backend, as a form's POST
      // is: what it flashes is for the render after it, so it carries no id.
      const render = requestRenderId()

      if (render !== null) headers[RENDER_HEADER] = render
    }

    // A link the visitor scrolled past is not a page they visited. Without
    // this, the auth guard on a prefetched settings link, run just after
    // logout, stored it as where to go after signing in - and the next
    // sign-in landed there instead of on the dashboard.
    if (prefetching()) headers[PREFETCH_HEADER] = '1'

    // An editor previewing: the backend's preview is for them, and its
    // answer may include what is not published. The engine checked their
    // signed cookie; the backend need not.
    if (drafting()) headers[DRAFT_HEADER] = '1'

    // Outside a render — a prerender pass, or a host calling one directly —
    // there is no request to forward from, and that is not an error. The call
    // simply carries no session, which is exactly what a build-time render
    // should be doing.
    //
    // Only that one condition is swallowed. A blanket catch here is the wrong
    // shape: anything else going wrong while reading the request would come
    // out as a call with no session, which is not a failure the caller sees —
    // it is the visitor silently becoming anonymous, and the page rendering as
    // though they were logged out.
    try {
      const from = await incomingHeaders()

      for (const key of forwarded) {
        const value = from.get(key)
        if (value !== null) headers[key] = value
      }

      // Who the visitor's browser says it is, for whatever the backend keeps
      // about a request: a log, a session list, an audit trail. Sent beside
      // the call's own, which stays this runtime's.
      const agent = from.get('user-agent')

      if (agent) headers[CLIENT_USER_AGENT_HEADER] = agent
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)

      if (!message.startsWith('No request in scope')) throw error
    }

    return headers
  }

  interface Sent {
    response: Response
    within<T>(read: () => Promise<T>): Promise<T>
  }

  /** One POST. `label` names what is being sent, for the error messages. */
  async function post(
    body: unknown,
    headers: Record<string, string>,
    label: string,
  ): Promise<{ status: number; text: string; setCookies: string[] }> {
    const { response, within } = await send(body, headers, label)

    // Read the body before branching on status: a host that reports the error
    // in JSON with a 500 is saying something more useful than "500", and
    // throwing on the status alone discards it.
    return {
      status: response.status,
      text: await within(() => response.text()),
      // A login's session cookie: kept to put on the page's response.
      setCookies: response.headers.getSetCookie?.() ?? [],
    }
  }

  /**
   * The POST itself, headers in hand, body still to read - through `within`,
   * which holds the read to what is left of the timeout. The clock stopped at
   * the headers, and a backend that streams a batch sends those before its
   * first call runs: one that then stalled held the render for good.
   */
  async function send(body: unknown, headers: Record<string, string>, label: string): Promise<Sent> {
    const doFetch = fetchImpl ?? globalThis.fetch

    // AbortSignal.timeout is not on every runtime this engine targets, so the
    // controller is written out rather than assumed.
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    let response: Response
    // From the first refusal, not from the send: the window is how long the
    // backend may take to start listening.
    let refusedAt: number | undefined

    try {
      for (let wait = 50; ; wait = Math.min(wait * 2, 400)) {
        try {
          response = await doFetch(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
            signal: controller.signal,
          })

          break
        } catch (error) {
          // Refused: the backend is not listening yet, and nothing was sent.
          if (!refused(error) || controller.signal.aborted) throw error

          refusedAt ??= Date.now()

          if (Date.now() - refusedAt + wait > refusedRetryMs) throw error

          await new Promise((resolve) => setTimeout(resolve, wait))
        }
      }
    } catch (error) {
      clearTimeout(timer)

      if (controller.signal.aborted) {
        throw new Error(`Host call ${label} timed out after ${timeoutMs}ms`)
      }

      throw new Error(
        `Host call ${label} could not reach the host at ${endpoint}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
    }

    const within = async <T>(read: () => Promise<T>): Promise<T> => {
      // Raced rather than left to the signal: a body is not obliged to notice it.
      let late: () => void = () => {}
      const timedOut = new Promise<never>((_, reject) => {
        late = () => reject(new Error(`Host call ${label} timed out after ${timeoutMs}ms`))

        if (controller.signal.aborted) late()
        else controller.signal.addEventListener('abort', late)
      })

      try {
        return await Promise.race([read(), timedOut])
      } catch (error) {
        if (controller.signal.aborted) throw new Error(`Host call ${label} timed out after ${timeoutMs}ms`)

        throw new Error(
          `Host call ${label} lost its answer part-way: ${error instanceof Error ? error.message : String(error)}`,
        )
      } finally {
        clearTimeout(timer)
        controller.signal.removeEventListener('abort', late)
      }
    }

    return { response: response!, within }
  }

  /** A connection the backend refused: Bun says so on the error, Node on its cause. */
  function refused(error: unknown): boolean {
    const code = (e: unknown) => (e as { code?: unknown } | null)?.code

    return code(error) === 'ECONNREFUSED' || code((error as { cause?: unknown } | null)?.cause) === 'ECONNREFUSED'
  }

  function parse(text: string): HostCallReply | null {
    try {
      return text ? (JSON.parse(text) as HostCallReply) : null
    } catch {
      return null
    }
  }

  async function single(
    name: string,
    args: unknown[],
    headers: Record<string, string>,
    validate?: string[],
  ): Promise<Settled> {
    const body = validate ? { function: name, args, validate } : { function: name, args }
    const { status, text, setCookies } = await post(body, headers, JSON.stringify(name))

    return { status, reply: parse(text), text, setCookies }
  }

  /** Read a streamed batch, one reply per line, resolving each call as its line lands. */
  async function resolveAsLinesArrive(body: ReadableStream<Uint8Array>, calls: Pending[]): Promise<void> {
    const answered = new Set<number>()
    const reader = body.getReader()
    const decoder = new TextDecoder()
    let buffered = ''

    const take = (line: string) => {
      const trimmed = line.trim()

      if (!trimmed) return

      let parsed: Partial<HostCallBatchLine> | null

      try {
        parsed = JSON.parse(trimmed) as Partial<HostCallBatchLine>
      } catch {
        return
      }

      const index = parsed?.index

      if (typeof index !== 'number' || !calls[index] || answered.has(index)) return

      const { index: _, status: own, ...reply } = parsed as HostCallBatchLine

      answered.add(index)
      calls[index]!.resolve({ status: own ?? 200, reply, text: JSON.stringify(reply) })
    }

    try {
      for (;;) {
        const { done, value } = await reader.read()

        if (done) break

        buffered += decoder.decode(value, { stream: true })

        let at: number

        while ((at = buffered.indexOf('\n')) !== -1) {
          take(buffered.slice(0, at))
          buffered = buffered.slice(at + 1)
        }
      }

      buffered += decoder.decode()
      take(buffered)
    } catch (error) {
      for (const [i, call] of calls.entries()) {
        if (!answered.has(i)) call.reject(error)
      }

      return
    }

    // The host closed the batch with a call unanswered: a fault on its side,
    // reported to the call rather than left pending forever.
    for (const [i, call] of calls.entries()) {
      if (!answered.has(i)) {
        call.reject(new Error(`Host call ${JSON.stringify(call.name)} was not answered in its batch`))
      }
    }
  }

  /**
   * Send a bucket. One call goes as itself, so a host that speaks only the
   * single shape - or a request that happened to be alone - sees nothing
   * new on the wire.
   */
  async function flush(bucket: Bucket): Promise<void> {
    const { headers, calls } = bucket

    if (calls.length === 1) {
      const [only] = calls

      try {
        only.resolve(await single(only.name, only.args, { ...headers, ...only.trace }))
      } catch (error) {
        only.reject(error)
      }

      return
    }

    const label = `batch of ${calls.length} (${calls.map((c) => c.name).join(', ')})`
    let sent: Sent

    for (const call of calls) call.span.setAttribute('rsc_kit.batch_size', calls.length)

    try {
      sent = await send(
        { calls: calls.map((c) => ({ function: c.name, args: c.args })) } satisfies HostCallBatch,
        // The first call's trace: a batch is one request, and its calls are
        // one render's, so the backend's span joins that render's trace.
        { ...headers, ...calls[0]!.trace },
        label,
      )
    } catch (error) {
      // The host could not be reached, or did not answer in time. Not
      // re-sent one by one: the calls may have run, and an action run twice
      // is worse than one reported as failed.
      for (const call of calls) call.reject(error)

      return
    }

    // Answered as it goes: each call resolves the moment its line arrives,
    // so a component waiting on a fast read paints while a slow sibling's
    // is still running. The batch saved the round trips; this keeps the
    // streaming the batch would otherwise have cost.
    const { response, within } = sent

    if (response.status < 400 && (response.headers.get('content-type') ?? '').includes('x-ndjson') && response.body) {
      const body = response.body

      try {
        await within(() => resolveAsLinesArrive(body, calls))
      } catch (error) {
        // Whatever has no answer yet: one that does is past rejecting.
        for (const call of calls) call.reject(error)
      }

      return
    }

    const status = response.status
    let text: string

    try {
      text = await within(() => response.text())
    } catch (error) {
      // Thrown from here it was nobody's to catch - flush() is not awaited -
      // and every call in the batch waited on an answer that had been lost.
      for (const call of calls) call.reject(error)

      return
    }
    const parsed = parse(text) as Partial<HostCallBatchReply> | null
    const replies = parsed?.replies

    if (status < 400 && Array.isArray(replies) && replies.length === calls.length) {
      calls.forEach((call, i) => {
        const { status: own, ...reply } = replies[i]!

        call.resolve({ status: own ?? 200, reply, text: JSON.stringify(reply) })
      })

      return
    }

    // Not a batch answer. Taking batches is part of the protocol - the
    // conformance suite checks it - so this is a backend that does not, or
    // one that failed before reading the calls: wrong secret, down, too many.
    // Every call fails with what the backend said, and none is sent again:
    // they may have run, and an action run twice is worse than one reported.
    const said =
      parsed && typeof (parsed as HostCallReply).error === 'string'
        ? (parsed as HostCallReply).error
        : text.slice(0, 200)
    const failure = new Error(
      `Host call ${label} was not answered as a batch (${status}${said ? `: ${said}` : ''}). ` +
        'A backend answers { "calls": [...] } line by line or as { "replies": [...] }: ' +
        'https://docs.rsc-kit.dev/hosts/your-own-backend/calls#batches',
    )

    for (const call of calls) call.reject(failure)
  }

  function enqueue(
    name: string,
    args: unknown[],
    headers: Record<string, string>,
    trace: Record<string, string>,
    span: Span,
  ): Promise<Settled> {
    return new Promise<Settled>((resolve, reject) => {
      const key = JSON.stringify(headers)
      let bucket = buckets.get(key)

      if (!bucket) {
        bucket = { headers, calls: [] }
        buckets.set(key, bucket)

        const mine = bucket

        nextTick(() => {
          if (buckets.get(key) === mine) buckets.delete(key)

          void flush(mine)
        })
      }

      bucket.calls.push({ name, args, trace, span, resolve, reject })

      if (bucket.calls.length >= BATCH_LIMIT) {
        buckets.delete(key)

        void flush(bucket)
      }
    })
  }

  return function hostCall(name: string, ...args: unknown[]): Promise<unknown> {
    // A span for each call, named for the function, wherever it is sent:
    // alone, or in a batch with the render's other reads.
    return inSpan(
      'rsc-kit.rpc',
      { 'rpc.system': 'rsc-kit', 'rpc.method': name },
      (span) => call(name, args, span),
      SpanKind.CLIENT,
    )
  }

  async function call(name: string, args: unknown[], span: Span): Promise<unknown> {
    const headers = await forwardedHeaders()
    // traceparent, so the backend's span is this call's child. Kept out of
    // `headers`, which is what calls are batched by: each call has a span
    // of its own, and keyed on it no two calls would ever share a batch.
    const trace = traceHeaders()
    // A check rather than a run: the backend validates the fields named and
    // stops - success is a null result, a refusal the 422 it always was.
    // Alone, never in a batch: the envelope has no room for it, and a check
    // is one call by definition.
    const validate = checkedCall(name)
    // An action alone too. A batch cannot set a cookie, and an action's
    // calls carry no render id to keep them apart: two guests signing up at
    // once sent the same headers, shared a batch, and neither was signed in.
    // Asked of the action, not of its page: one posted with no page named,
    // or from a form with no JavaScript, has none and is an action all the
    // same.
    const settled = validate
      ? await single(name, args, { ...headers, ...trace }, validate)
      : inAction()
        ? await single(name, args, { ...headers, ...trace })
        : await enqueue(name, args, headers, trace, span)

    span.setAttribute('rsc_kit.status', settled.status)

    return interpretReply(name, settled, onRevalidate)
  }
}

/**
 * What a reply means, in the caller's own async context.
 *
 * Deliberately not done where the response arrives: a batch is answered in
 * a timer, outside every caller's request scope, and `redirect()` and
 * `revalidate()` both write to that scope. Interpreting here, after the
 * caller's await resumed, puts each reply back inside the render it belongs
 * to.
 */
export function interpretReply(
  name: string,
  { status, reply, text, setCookies }: Settled,
  onRevalidate?: (targets: string[]) => void,
): unknown {
  // First, whatever the outcome: a login that then redirects still logged
  // the visitor in. In the caller's context, where the page's response is.
  // Dropped as nobody: a cookie on a page kept for everyone is handed to
  // everyone - and its Set-Cookie alone would make the page private.
  // Dropped on a prefetch too: nothing the visitor has not opened may sign
  // them in or out, and a backend that set one anyway is overruled here.
  if (setCookies?.length && !renderingAsNobody() && !prefetching()) passSetCookies(setCookies)

  // Refusing the input is not the call failing — it is the call answering.
  //
  // Thrown rather than returned, so a handler stops where it is instead of
  // carrying on with data the host rejected. createActionClient catches this
  // on the way out and returns { validationErrors }, which is the shape
  // useForm reads: React serialises a REJECTED server action opaquely, so a
  // validation error that stays thrown reaches the browser as "an error
  // occurred" with every field it named gone.
  //
  // Checked before `error`, so a host that sends both is read as a refusal
  // rather than as a failure with no fields.
  //
  // One error for both places a call is made. In an action, the mark is
  // what returns the fields to the form. In a page's render there is no
  // form: refusalStatus makes the page answer 422 rather than 500, and the
  // message says which call refused which fields, where "Validation failed"
  // read like an action had run.
  if (reply?.validationErrors) {
    const refused = new ActionValidationError(reply.validationErrors)
    const fields = Object.keys(reply.validationErrors).map((field) => field || '(the input as a whole)')

    refused.message = `Host call ${JSON.stringify(name)} refused its input: ${fields.join(', ')}`
    ;(refused as ActionValidationError & { refusalStatus?: number }).refusalStatus = 422

    throw refused
  }

  // Raised as the engine's own redirect, so it travels the path every other
  // redirect travels — a real 3xx above a Suspense boundary, the digest
  // below one — rather than becoming an error the page has to interpret.
  //
  // What it revalidated is marked first: a backend that switched the team
  // and redirected - Rsc::revalidate('all') then redirect() in PHP - goes
  // to a page whose layout reads the team, and the redirect carries the
  // revalidation to the client only if it was marked before the throw.
  if (reply?.redirect) {
    markRevalidated(reply.revalidate, onRevalidate)
    redirect(reply.redirect as never, reply.redirectStatus ?? 307)
  }

  if (reply?.unauthenticated) {
    throw new ServerAuthenticationError(reply.error ?? 'Unauthenticated.')
  }

  if (reply?.unauthorized) {
    throw new ServerAuthorizationError(reply.error ?? 'This action is unauthorized.')
  }

  // The backend says there is no such thing - Go's Refuse(404), Laravel's
  // abort(404), a record this caller cannot see. Raised as the engine's
  // own notFound(), so the page answers with not-found.tsx and a 404,
  // exactly as a component calling notFound() would; as an error it
  // reached the page as "something went wrong". The backend's message rides
  // on it for an action, which has no not-found page and shows the message.
  if (reply?.refusalStatus === 404) throw new NotFoundSignal(reply.error ?? 'Not found')

  // A status is what makes a reply a refusal rather than a failure: the
  // backend's refuse(), Go's Refuse, Laravel's abort(). Its message was
  // written for the person asking - Laravel shows an HttpException's in its
  // own production JSON - so it is raised as one, with or without data, and
  // onError never replaces it. Only refusals carried data at first, and
  // Refuse(503, "busy") reached the form as "Something went wrong.".
  if (reply?.error !== undefined && (reply.refusalStatus !== undefined || reply.refusalData !== undefined)) {
    const wait = reply.refusalRetryAfter

    throw new ActionRefusal(
      reply.error,
      reply.refusalData,
      reply.refusalStatus ?? 409,
      typeof wait === 'number' && Number.isFinite(wait) && wait >= 0 ? wait : undefined,
    )
  }

  if (reply?.error !== undefined) {
    const failure = new Error(`Host call ${JSON.stringify(name)} failed: ${reply.error}`)

    if (reply.debug) withBackendTrace(failure, reply.debug)

    throw failure
  }

  if (status >= 400) {
    throw new Error(
      `Host call ${JSON.stringify(name)} failed: ${status}`.trim() + (text ? ` — ${text.slice(0, 200)}` : ''),
    )
  }

  if (reply === null) {
    throw new Error(`Host call ${JSON.stringify(name)} returned a body that is not JSON: ${text.slice(0, 200)}`)
  }

  markRevalidated(reply.revalidate, onRevalidate)

  return reply.result ?? null
}

function markRevalidated(targets: string[] | undefined, onRevalidate?: (targets: string[]) => void): void {
  if (!targets?.length) return
  if (onRevalidate) onRevalidate(targets)
  // Named by the host over the wire - Rsc::revalidate('orders') in PHP -
  // so nothing here can check it; the renderer refuses an unknown name.
  else for (const target of targets) revalidate(target as RevalidateTarget)
}
