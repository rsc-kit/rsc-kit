/**
 * An edge worker that serves pages from cache over the edge contract (v2):
 * a static page whole, and a partially prerendered shell with the origin finishing it into the
 * same response. The contract is the only way an rsc-kit origin hands out
 * either. Any framework that implements it works behind this; nothing here is
 * rsc-kit's.
 *
 * No KV, no build-time push, no CI step. The cache populates itself from the
 * origin's page endpoint. The one thing it shares with the origin is the
 * token: set the same EDGE_TOKEN on both, and the endpoints answer it alone.
 *
 * A static page is served only with the marker. It has no resume to say its
 * build has moved on, so the marker's `build` is the only thing that can -
 * without it, a page cached before a release would be served after it.
 *
 * The visitor's first byte is the shell, out of the edge cache. The holes
 * arrive behind it and are placed by a small inline script React emits beside
 * them — which runs as the HTML parses, so the content appears without waiting
 * for the app bundle to download or for React to hydrate. It is still
 * JavaScript. With scripting disabled the segments stay hidden, so an rsc-kit
 * origin ends the shell it hands out with a <noscript> refresh to the same
 * path marked `?_nojs=1`, which it answers whole. That is why entries are kept
 * per path: the shell names the path it was asked for. The marked url has a
 * query that is not a campaign tag, so it goes to the origin like any other.
 */

interface Env {
  /** An ordinary origin over HTTP. */
  ORIGIN?: string
  /**
   * Or a service binding, which is required when the origin is itself a Worker
   * on this account: Cloudflare refuses a plain fetch between two of them with
   * `error code: 1042`, and the body it returns is a 20 kB HTML error page that
   * looks enough like a real response to be mistaken for one.
   */
  ORIGIN_SERVICE?: { fetch: (request: Request) => Promise<Response> }
  /** The same secret the origin has. Without it the origin answers 404. */
  EDGE_TOKEN: string
  /**
   * Optional, and set it per release: the build's `.output/edge.json`, as it
   * is. With it, only the pages it lists are looked up, its `bypass` is
   * honoured, nothing from another build is ever served, and static pages are
   * served at all. Without it, every document request is looked up for a
   * shell, and a page with none costs one background request to find out.
   */
  EDGE_MARKER?: string
}

interface Marker {
  v: 2
  build: string
  shells: string[]
  static: string[]
  /**
   * Under a Content-Security-Policy: the shells whose holes need a nonce. This
   * worker mints one per response, so it serves these as it serves `shells`.
   */
  nonceShells?: string[]
  bypass?: { headers?: string[]; query?: string[]; cookies?: string[] }
}

interface Page {
  v: 2
  build: string
  html: string
  state: string
  /** The whole page: there is nothing to resume. */
  complete?: true
  /** What the page goes out with, beyond its type: fixed for the build. */
  headers?: Record<string, string>
  /**
   * The placeholder in `headers` this worker replaces with a nonce of its own,
   * new for every response, and sends to the resume as Edge-Nonce. Always
   * NONCE: v2 defines no other value.
   */
  nonce?: typeof NONCE
}

const PAGE = '/_edge/page'
const NONCE = '{edge-nonce}'
const RESUME = '/_edge/resume'

/** What a shell cannot depend on, so a url carrying only these may have one. */
const CAMPAIGN = /^(utm_.+|gclid|fbclid|msclkid|dclid|gbraid|wbraid|mc_cid|mc_eid)$/

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)

    // The contract's endpoints are the edge's to call, never a visitor's.
    if (url.pathname.startsWith('/_edge/')) return new Response('Not found', { status: 404 })

    const marker = markerOf(env)
    const path = decoded(url.pathname)

    if (
      // A marker this worker cannot read says nothing it may act on.
      marker === false ||
      path === null ||
      !servable(request, url, marker) ||
      (marker !== null &&
        !marker.static.includes(path) &&
        ![...marker.shells, ...(marker.nonceShells ?? [])].some((pattern) => matches(pattern, path)))
    ) {
      return call(env, `${url.pathname}${url.search}`, request)
    }

    const cache = caches.default
    // By release and path, under the origin's name so two deployments on one
    // zone keep apart. Per path, never per pattern: /docs/a and /docs/b may
    // have their own.
    const shellKey = new Request(
      `${base(env)}/_edge/cache?build=${marker?.build ?? ''}&path=${encodeURIComponent(path)}`,
    )
    const cached = await cache.match(shellKey)

    // Nothing cached yet. The visitor is not made to wait for the cache to
    // fill — they go to the origin, and the shell warms behind them. No
    // request is ever slower for this worker being here.
    if (!cached) {
      ctx.waitUntil(warm(env, cache, shellKey, path, marker))

      return call(env, `${url.pathname}${url.search}`, request)
    }

    const shell = (await cached.json()) as Page

    // From another build than the one deployed: never served. A whole page
    // is served only against the marker, since nothing else can say so.
    if ((marker && shell.build !== marker.build) || (shell.complete && !marker)) {
      ctx.waitUntil(cache.delete(shellKey))

      return call(env, `${url.pathname}${url.search}`, request)
    }

    // A static page is the response: it boots from immutable assets alone, so
    // the origin hears nothing of this visit.
    if (shell.complete) {
      return new Response(request.method === 'HEAD' ? null : shell.html, {
        headers: {
          ...shell.headers,
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'public, max-age=0, must-revalidate',
        },
      })
    }

    // The policy's nonce, for this response alone: the holes' scripts run by
    // it, so it is never in what was cached, and never sent twice.
    const nonce = shell.nonce ? newNonce() : undefined
    const headers = {
      ...withNonce(shell.headers, shell.nonce, nonce),
      'Content-Type': 'text/html; charset=utf-8',
      // The shell was cacheable; this response is not. It carries the holes,
      // which were rendered for this visitor.
      'Cache-Control': 'private, no-store',
    }

    // A HEAD has no body for the holes to follow, so the origin is not asked
    // for them.
    if (request.method === 'HEAD') return new Response(null, { headers })

    const encoder = new TextEncoder()
    let gone = false

    // The shell goes out BEFORE the origin is asked anything.
    //
    // The first version awaited the resume so it could turn a guard refusal
    // into a redirect. That cost the entire point of the worker: it added a
    // round trip to the origin instead of removing one, and measured slower
    // than talking to the origin directly — 63ms against 55ms.
    //
    // There is no verdict to wait for. A cached shell exists only for a page
    // the shell endpoint agreed to serve, and it refuses any page with a
    // guard — so a page reached here has no guard to fail.
    //
    // And the holes have a backstop either way: the client fetches this page's
    // payload as part of hydrating, so a resume that never arrives leaves the
    // boundaries to be filled the way they were before any of this existed.
    // Sending the shell early risks a slower hole, never a wrong page.
    const body = new ReadableStream({
      async start(controller) {
        controller.enqueue(encoder.encode(shell.html))

        try {
          const resumed = await resume(env, request, `${path}${url.search}`, shell, nonce)

          // A deploy happened since this shell was cached. A stale shell does
          // NOT make the resume fail — it replays against slots that have
          // since moved, React reports a tree mismatch and falls back to
          // client rendering. So the build is checked, not only the status.
          if (
            !resumed.ok ||
            !(resumed.headers.get('Content-Type') ?? '').startsWith('text/html') ||
            resumed.headers.get('Edge-Build') !== shell.build
          ) {
            await resumed.body?.cancel()

            throw new Error(`the resume answered ${resumed.status}, build ${resumed.headers.get('Edge-Build')}`)
          }

          const reader = resumed.body!.getReader()

          while (true) {
            const { done, value } = await reader.read()

            if (done) break

            controller.enqueue(value)
          }
        } catch (error) {
          // The visitor left: nothing failed, and nothing is left to end.
          if (gone) return

          // Any failure, an origin that could not be reached included: the
          // page ends at the shell, never as a broken response. Evict so the
          // next visitor gets a current one; this one still gets their holes
          // from the client.
          console.error(`[edge] ${path}:`, error)
          ctx.waitUntil(cache.delete(shellKey))
        }

        controller.close()
      },
      cancel() {
        gone = true
      },
    })

    return new Response(body, { headers })
  },
}

/**
 * Whether this is a visitor's document load a shell can answer: a GET for
 * html, not a range, not one of the framework's own requests on the page's
 * path (its `bypass`), and no query the shell could depend on.
 */
function servable(request: Request, url: URL, marker: Marker | null): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false
  if (!(request.headers.get('Accept') ?? '').includes('text/html')) return false
  if (request.headers.has('Range')) return false

  const dest = request.headers.get('Sec-Fetch-Dest')

  if (dest && dest !== 'document') return false

  // Without a marker, rsc-kit's own: every payload fetch carries X-RSC.
  const bypass = marker?.bypass ?? { headers: ['X-RSC'] }
  const cookies = (request.headers.get('Cookie') ?? '').split(/;\s*/)

  if (bypass.headers?.some((name) => request.headers.has(name))) return false
  if (bypass.query?.some((name) => url.searchParams.has(name))) return false
  if (bypass.cookies?.some((name) => cookies.some((cookie) => cookie.startsWith(`${name}=`)))) return false

  return [...url.searchParams.keys()].every((key) => CAMPAIGN.test(key))
}

/** A marker path against a request's: `[name]` is one segment, a final `[...name]` zero or more. */
function matches(pattern: string, path: string): boolean {
  const want = pattern.split('/')
  const have = path.split('/')

  for (const [i, part] of want.entries()) {
    if (i === want.length - 1 && /^\[\.\.\..+\]$/.test(part)) {
      // `/` is the one path with an empty part, and against `/[...rest]` it is that zero.
      return (path === '/' ? [] : have.slice(i)).every(Boolean)
    }

    if (have[i] === undefined) return false

    if (/^\[.+\]$/.test(part) ? have[i] === '' : part !== have[i]) return false
  }

  return want.length === have.length
}

/**
 * The release's marker, or null when none was set. False for one this worker
 * cannot read, a `v` it does not know or not JSON at all: an edge refuses
 * that, so every request goes to the origin, rather than being served as if
 * there were no marker.
 */
function markerOf(env: Env): Marker | null | false {
  if (!env.EDGE_MARKER) return null

  try {
    const marker = JSON.parse(env.EDGE_MARKER) as Marker

    return marker.v === 2 ? marker : false
  } catch {
    return false
  }
}

function decoded(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname)
  } catch {
    return null
  }
}

/** A stable base for cache keys. A service binding has no url of its own. */
function base(env: Env): string {
  return env.ORIGIN ?? 'https://origin.invalid'
}

/**
 * One call to the origin, over whichever route this deployment has.
 *
 * Host is deliberately dropped. `fetch(otherUrl, request)` looks like the
 * obvious way to forward and is wrong: the incoming Request carries
 * `Host: <this worker>`, Cloudflare routes on that rather than on the url, and
 * the answer is its own 404 page — 20 kB of plausible HTML, no error anywhere.
 *
 * And no Edge-* header a visitor sent goes with it: those are the edge's.
 */
function call(
  env: Env,
  path: string,
  request: Request,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Response> {
  const headers = new Headers(request.headers)

  headers.delete('host')

  for (const name of [...headers.keys()]) if (name.startsWith('edge-')) headers.delete(name)

  // Who the visitor is and which host they asked for is this worker's to
  // say, not theirs: the origin believes these headers, so one a visitor
  // sent would choose the host its guards, redirects and tenants see.
  const asked = new URL(request.url)
  const address = request.headers.get('cf-connecting-ip')

  for (const name of [
    'forwarded',
    'x-forwarded-for',
    'x-forwarded-host',
    'x-forwarded-proto',
    'x-forwarded-port',
    'x-forwarded-prefix',
    'x-real-ip',
  ])
    headers.delete(name)

  headers.set('x-forwarded-host', asked.host)
  headers.set('x-forwarded-proto', asked.protocol.slice(0, -1))
  if (address) headers.set('x-forwarded-for', address)
  for (const [name, value] of Object.entries(init.headers ?? {})) headers.set(name, value)

  const method = init.method ?? request.method

  const outbound = new Request(`${base(env)}${path}`, {
    method,
    headers,
    body: init.body ?? (method === 'GET' || method === 'HEAD' ? undefined : request.body),
  })

  return env.ORIGIN_SERVICE ? env.ORIGIN_SERVICE.fetch(outbound) : fetch(outbound)
}

/**
 * The holes, for this visitor: their cookies and headers, so the origin
 * renders for them and runs whatever it would for the document, and their
 * query, which a hole may read. Plain bytes, since they follow the shell's.
 */
function resume(env: Env, request: Request, href: string, shell: Page, nonce?: string): Promise<Response> {
  return call(env, `${RESUME}?url=${encodeURIComponent(href)}`, request, {
    method: 'POST',
    headers: {
      'Edge-Token': env.EDGE_TOKEN,
      ...(nonce ? { 'Edge-Nonce': nonce } : {}),
      'Edge-Build': shell.build,
      'Accept-Encoding': 'identity',
      'Content-Type': 'application/octet-stream',
    },
    body: shell.state,
  })
}

/**
 * Fill the cache from the origin's page endpoint.
 *
 * The endpoint answers 404 for a page with a guard, so a guarded page never
 * becomes a cache entry — it is refused at the source rather than guarded
 * here, which is one fewer place to get it wrong. Its answer says no-store,
 * because it was given for the token; this worker keeps it on purpose, in a
 * cache only it reads, under a lifetime of its own.
 */
async function warm(env: Env, cache: Cache, key: Request, path: string, marker: Marker | null): Promise<void> {
  const ask = new Request(`${base(env)}${PAGE}?path=${encodeURIComponent(path)}`, {
    // Edge-Accept: nonce - this worker mints one per response, so a shell
    // under a Content-Security-Policy may be handed to it.
    headers: { 'Edge-Token': env.EDGE_TOKEN, 'Edge-Accept': 'nonce', Accept: 'application/json' },
  })
  const response = env.ORIGIN_SERVICE ? await env.ORIGIN_SERVICE.fetch(ask) : await fetch(ask)

  if (!response.ok) return

  const { v, build, html, state, complete, headers, nonce } = (await response.json()) as Page

  // An answer in a version this worker does not speak, or with a nonce
  // placeholder v2 does not define, or on a whole page: refused.
  if (v !== 2 || (nonce !== undefined && (nonce !== NONCE || complete))) return

  // A whole page without the marker to check its build against: not kept.
  if (complete && !marker) return

  await cache.put(
    key,
    new Response(
      JSON.stringify({
        build,
        html,
        state,
        ...(complete ? { complete } : {}),
        ...(headers ? { headers } : {}),
        ...(nonce ? { nonce } : {}),
      }),
      {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
      },
    ),
  )
}

/** 128 random bits, base64: a CSP nonce. */
function newNonce(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
}

/** The page's headers with the placeholder replaced by this response's nonce. */
function withNonce(
  headers: Record<string, string> | undefined,
  placeholder: string | undefined,
  nonce: string | undefined,
): Record<string, string> {
  if (!headers || !placeholder || !nonce) return headers ?? {}

  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name, value.split(placeholder).join(nonce)]),
  )
}
