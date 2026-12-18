// Everything a JavaScript host has to do to serve the RSC engine.
//
// PHP needs ~2,400 lines for this because it cannot run JavaScript: a socket
// bridge, a worker pool, a frame protocol. A JS host imports the engine and
// calls it, and what remains is the part every host would otherwise rewrite —
// matching a url to a route, negotiating how much of the page to send, and
// speaking the header protocol the client expects.
//
// Deliberately not Hono, or Express, or anything: this takes a Request and
// returns a Response, so it runs under Bun.serve, Deno, Workers, Node's
// fetch adapters and any framework built on them. `./hono` is the three-line
// binding for one of them.
//
//   const rsc = createRscHandler({ engine, manifest, assets })
//   Bun.serve({ fetch: (req) => rsc(req).then((r) => r ?? new Response('', { status: 404 })) })

import {
  allowFor,
  matchApiRoute,
  matchIntercept,
  layoutChain,
  matchRoute,
  retentionKey,
  sharedDepth,
} from "./routing.js";
import { PARAM_PLACEHOLDER, keptAtBuildName, pathKey, patternKey, storedPayloadName, type KeptAtBuildMeta } from "./prerender.js";
import { apiKey } from "./apiPrerender.js";
import { setPurgeSubdomains } from "./purge.js";
import { bareHost, hostPath, hostSegment, routableHost, siteFromRequest, subdomainHref, subdomainRedirect } from "./hostRouting.js";
import type { FrozenApiResponse } from "./apiPrerender.js";
import { withRevalidation } from "./revalidate.js";
import { withoutPayloadKey } from "./js/payloadKey.js";
import { cachingFor, createPageCache, etagOf, finishCacheable, keptAtBuildAge, keptBodyOf, keptUrl, matches, noteReadsSoFar, pageMemoryStore, payloadRefusal, payloadShape, setPublicHeaders, type KeptAnswer, type PageCache } from "./pageCache.js";
import { inlineHashes, newNonce, policyHeaderName, policyValue, type InlineHashes } from "./csp.js";
/**
 * @internal For a host adapter that embeds the engine. An app imports this
 * from `@rsc-kit/core/revalidate`.
 */

/**
 * A guard's notFound(), from refuseUnlessAllowed. Not a Response: a page's
 * answer is null, which the caller in front serves as not-found.tsx, and the
 * internal endpoints answer a plain 404.
 */
const RENDER_NOT_FOUND = Symbol("render-not-found");

/**
 * Requests a matched page or its guard answered with notFound().
 *
 * The handler answers both those and urls with no route at all with null,
 * and the server in front used to tell them apart by nothing: with a
 * backend configured, a page that called notFound() was forwarded to the
 * backend as though it were not this app's, and its not-found.tsx never
 * showed. Asked with pageSaidNotFound().
 */
const notFoundRequests = new WeakSet<Request>();

/**
 * The route that said it, so not-found.tsx can be the nearest one above it.
 *
 * A url no route owns has none, and is answered by the root one.
 */
const notFoundFrom = new WeakMap<Request, string>();

function saidNotFound(request: Request, route?: string): null {
  notFoundRequests.add(request);

  if (route !== undefined) notFoundFrom.set(request, route);

  return null;
}

/**
 * The component of the route whose page or guard answered with notFound(), or
 * undefined for a url no route owns. The entry in front asks, to find the
 * nearest not-found.tsx above it.
 */
export function notFoundRouteOf(request: Request): string | undefined {
  return notFoundFrom.get(withoutPayloadKey(request));
}

/** Whether a page or guard of this app answered the request with notFound(). */
export function pageSaidNotFound(request: Request): boolean {
  return notFoundRequests.has(withoutPayloadKey(request));
}

export { revalidate } from "./revalidate.js";
import { PENDING_BOUNDARY, askedWithoutScript, noscriptRefresh, wantsWhole, withNoscriptRefresh } from "./whole.js";
import { inlineFlight, inlineFlightStart } from "./inlineFlight.js";
import { currentNotFound, withRedirect } from "./redirect.js";
import { compressed } from "./compress.js";
import { installedCacheStore, setCacheBuild, withCache } from "./cache.js";
import { drafting, forwarded, markDraft, notFoundRowSent, renderAsNobody, takeAfterWork, withoutVisitorCookies, withRequest, withResponseDraft, withUrl } from "./request.js";
import { requestInDraft } from "./draft.js";
import { criticalAssetsOf, linkHeader, mergeAssets, type CriticalAssets } from "./earlyHints.js";
import type { Redirection } from "./redirect.js";
/**
 * @internal For a host adapter that embeds the engine. An app imports this
 * from `@rsc-kit/core/redirect` - the one the guides teach, and the one an
 * editor should offer first.
 */
export { redirect } from "./redirect.js";
// Re-exported, not redefined: routing.ts is the one implementation, shared with
// the prerenderer and the generated bundle, and this stays the adapter's
// public surface so a host imports from one place.
/** @internal For a host adapter. An app never matches its own routes. */
export { matchIntercept, matchRoute, sharedDepth } from "./routing.js";
export type { MatchedRoute } from "./routing.js";
import {
  FLIGHT_TYPE,
  HEADER,
  HTML_TYPE,
  PER_CLIENT,
  PER_REQUEST,
  REVALIDATE,
  EDGE,
  VARY_ON_RSC,
} from "./headers.js";
import type { MatchedApiRoute, MatchedRoute } from "./routing.js";
import {
  ServerAuthenticationError,
  ServerAuthorizationError,
} from "./js/errors.js";
import type { RouteManifest } from "./manifest.js";
import { assertSigningSecret, serveChanges } from "./changed.js";
import { sharedChange } from "./sharedRenders.js";
import { purgeUrl } from "./purge.js";
import { routeSpan, tracedEngine } from "./tracing.js";

/** The built server bundle. Only the parts a host calls. */
export interface RscEngine {
  /** The route table this bundle was built from. */
  manifest?(): RouteManifest;
  /** A short id of this build's client, for the version the host answers with when given none. */
  buildId?(): Promise<string>;
  /** The stylesheet and client entry every document links, for the Link header a CDN sends ahead. */
  criticalAssets?(): CriticalAssets;
  installHostFn(fn: (name: string, ...args: unknown[]) => unknown): void;
  /** For /_rsc/health: null with no backend, "ok" when it answers, else why not. */
  checkBackend?(timeoutMs?: number): Promise<string | null>;
  handleRscStream(
    component: string,
    props?: Record<string, unknown>,
    layouts?: { component: string; props: Record<string, unknown> }[],
    loadings?: string[],
    parallelSlots?: Record<string, string>,
    slotOverrides?: Record<string, unknown>,
    from?: number,
    pageKey?: string,
    pathname?: string | null,
  ): Promise<{ stream: ReadableStream; segmentDepth: number }>;
  handleRscHtmlStream(
    component: string,
    props?: Record<string, unknown>,
    layouts?: { component: string; props: Record<string, unknown> }[],
    loadings?: string[],
    parallelSlots?: Record<string, string>,
    slotOverrides?: Record<string, unknown>,
    nonce?: string,
    pageKey?: string,
    bootstrap?: boolean,
  ): Promise<{
    htmlStream: ReadableStream;
    /** The same render as the payload the browser hydrates from, streamed into the document. */
    rscPayload?: ReadableStream;
    /** Never set: only a post's action can refuse with 429. */
    limit?: undefined;
  }>;
  /**
   * A form posted to the page's own url before the page had a runtime to
   * catch it: React wrote the action's id into the form, and this runs that
   * action from the posted fields, then renders the page with the result.
   * Optional: an engine built by an older plugin answers such a post 404.
   */
  handleRscFormPost?(
    component: string,
    props: Record<string, unknown>,
    layouts: { component: string; props: Record<string, unknown> }[],
    loadings: string[],
    parallelSlots: Record<string, string>,
    slotOverrides: Record<string, unknown>,
    nonce: string | undefined,
    pageKey: string,
    bootstrap: boolean,
    formData: FormData,
  ): Promise<{ htmlStream: ReadableStream; rscPayload?: ReadableStream; limit?: number | null }>;
  /**
   * Finish a shell frozen at build time, against data that exists now.
   *
   * Emits only the boundaries the shell left unfinished, meant to be written
   * straight after it. Optional so a host can be pointed at an engine built
   * before resuming existed; without it a shell has no way to be completed and
   * the page is rendered whole instead.
   */
  handleRscResume?(
    component: string,
    props?: Record<string, unknown>,
    layouts?: { component: string; props: Record<string, unknown> }[],
    loadings?: string[],
    parallelSlots?: Record<string, string>,
    slotOverrides?: Record<string, unknown>,
    postponed?: unknown,
    nonce?: string,
    pageKey?: string,
    pathname?: string | null,
    /**
     * The real params, for the holes.
     *
     * Separate from `props`, which is the shape the shell was frozen with.
     * A pattern shell is rendered with a placeholder per param, and the
     * resume has to render the same tree above the holes or React cannot
     * line them up; the values the holes need travel here.
     */
    params?: Record<string, string>,
  ): Promise<{
    htmlStream: ReadableStream;
    /**
     * Whether React could replay the recorded tree, known once the stream
     * has ended. False means every hole was client-rendered instead of
     * filled here - see `unresumable` below.
     */
    replayed?: () => boolean;
    /** The payload the browser hydrates from, streamed into the document. */
    rscPayload?: ReadableStream;
  }>;
  handleRscRevalidate?(
    target: string,
    page: unknown,
    /** Set on a refresh a change triggered: a shared section renders once per key. */
    share?: string,
  ): Promise<{ rscPayload: string }>;
  /**
   * Run a route's middleware without rendering anything.
   *
   * For a frozen page: the host reads it from disk and the engine never sees
   * the request, so the check has to be asked for separately.
   */
  runRouteMiddleware?(
    component: string,
    props: Record<string, unknown>,
  ): Promise<void>;
  handleAction(
    actionId: string,
    body: Uint8Array | string | FormData,
    contentType?: string,
    page?: unknown,
    takeRevalidated?: () => string[],
  ): Promise<{ stream: ReadableStream; limit?: number | null }>;
  /**
   * Answer one read declared with `query()`, or null if that id is not one.
   *
   * Optional so a host can be pointed at a bundle built before queries existed;
   * without it the endpoint 404s rather than throwing, which is what a client
   * built against the same old bundle expects anyway.
   */
  handleQuery?(
    id: string,
    args: string,
    /** The page it was read from, by its component - "" for a url no route owns. Only that page's queries are answered. */
    page: string,
    report?: (error: unknown) => string,
  ): Promise<
    | { stream: ReadableStream; cacheControl: string }
    | { status: number; message: string; errors?: Record<string, string[]>; refusal?: unknown }
    | null
  >;
  /**
   * Answer a `route.ts` — an api endpoint rather than a page.
   *
   * Optional so a host can be pointed at a bundle built before these existed;
   * without it the url falls through to page routing, which is what that
   * bundle would have done anyway.
   */
  handleApiRoute?(
    name: string,
    request: Request,
    params: Record<string, string>,
    allow: string,
  ): Promise<Response>;
}

export interface RscHostOptions {
  /** The built server bundle — `import * as engine from './build/rsc/index.js'`. */
  engine: RscEngine;
  /**
   * The route table. Defaults to the one the bundle was built with, which is
   * almost always what you want — a manifest passed separately can go stale
   * against the bundle it is describing.
   */
  manifest?: RouteManifest;
  /**
   * Functions the app's server components call as `await rpc('name', ...args)`.
   *
   * In the Laravel host this crosses a socket into PHP. Here they are just
   * functions, which is the whole reason a JS host is smaller.
   */
  rpc?: Record<string, (...args: unknown[]) => unknown>;
  /**
   * Where a host call goes when this process cannot answer it.
   *
   * `rpc` is checked first, so a host can answer some calls in JS and leave
   * the rest to a backend. `httpHostCalls` in `@rsc-kit/core/adapter/host-calls`
   * builds one of these over an ordinary POST, which is how a host written in
   * another language answers without implementing the socket framing.
   */
  hostCalls?: (name: string, ...args: unknown[]) => Promise<unknown>;
  /**
   * Called when a request's host is a subdomain of the site that no route
   * begins with, so it is served by path. The dev server passes one that
   * says so; production passes none.
   */
  onUnroutedHost?: (host: string, segment: string) => void;
  /**
   * Props for a page, given whatever its url bound.
   *
   * Defaults to the url params alone. A host that loads a user, reads a
   * session or resolves a tenant does it here — this is the one place the
   * engine cannot supply anything for.
   */
  props?: (
    match: MatchedRoute,
    request: Request,
  ) => Record<string, unknown> | Promise<Record<string, unknown>>;
  /**
   * Reads what the prerenderer wrote, if this build has any.
   *
   * A function rather than a directory, because not every host has a
   * filesystem: on an edge runtime these live in a KV store or a static-asset
   * binding. `prerenderedFrom` in `@rsc-kit/core/files` is the one for a disk.
   *
   * Checked before rendering, and anything it cannot find falls through to
   * being rendered now — so a partial prerender is a valid state, not a
   * broken one.
   */
  prerendered?: (name: string) => Promise<string | null> | string | null;
  /** Serve a built browser asset. Return null for anything not found. */
  assets?: (
    pathname: string,
    request: Request,
  ) => Promise<Response | null> | Response | null;
  /**
   * Identifies this build to the client, which says it back on every
   * navigation and is sent to load the document when it differs. For an
   * engine with no `buildId` of its own; the generated one has, and every
   * document it renders says that id, so a version named here would
   * disagree with what the client was told and refuse every navigation.
   */
  version?: string;
  /**
   * The most an action body may be, in bytes. 8 MB unless said otherwise.
   *
   * Everything an action receives arrives in one body - arguments, and the
   * files a form uploads - and it is read whole before the action runs. With
   * no ceiling a single request could ask this process to hold as much as a
   * caller cares to send. Above the ceiling the answer is 413, before a byte
   * of the body is kept. Raise it for an app that uploads larger files
   * through actions; a proxy in front usually has its own limit too.
   */
  maxActionBody?: number;
  /**
   * Other sites allowed to post here: an action, a query, a form, or a POST,
   * PUT, PATCH or DELETE to a route.ts. Origins as a browser sends them -
   * `https://app.example.com`, no path.
   *
   * Everything else that changes something is refused 403 when a browser says
   * it came from elsewhere. A caller that is not a browser - a webhook, a
   * server - sends neither Sec-Fetch-Site nor Origin, and is never refused.
   */
  trustedOrigins?: readonly string[];
  /**
   * gzip what this host answers, for a request that accepts it.
   *
   * On by default where the runtime has a compressor - Node and Bun - and
   * never on a Worker, where the platform compresses. Behind a CDN or a
   * proxy that compresses, the proxy sees an already-encoded answer and
   * leaves it; a bun or node server answering the internet by itself sent
   * every byte raw, which was a port's whole mobile performance story. Off
   * for a deployment that would rather its proxy did it.
   */
  compress?: boolean;
  /**
   * Keep a `revalidate` page in the engine, so it is served without a render
   * until it is `revalidate` seconds old or a tag it used changes: ISR on
   * every host, with a CDN in front or not.
   *
   * On by default. Kept in the store `installCacheStore()` installed, shared
   * by every instance, else in this process's memory - 64 MB unless
   * `maxBytes` says otherwise. Off where `CDN_PURGE_URL` is set: there
   * the edge keeps the page, and a copy here would sit in the memory
   * of an app that sleeps. Off in development, where a kept page hides edits.
   */
  pageCache?: boolean | { maxBytes?: number };
}

/**
 * Whether instances live for a request or a few: a Worker's isolates, a
 * Vercel function. Memory there is a store few requests ever find.
 */
function shortLivedInstances(): boolean {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;

  return (globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent === "Cloudflare-Workers" || Boolean(env?.VERCEL);
}

/** Whether an edge in front keeps pages itself, and is told what changed. */
function edgeKeepsPages(): boolean {
  return purgeUrl() !== undefined;
}

/**
 * The answer to a redirect that was decided before anything was written.
 *
 * A document gets a real status code. A payload request must NOT: `fetch`
 * follows a 3xx transparently, so the client would receive the destination's
 * HTML and hand it to the Flight decoder, which reports its own confusion
 * rather than the redirect. It gets 204 and a header instead, and navigates
 * itself — which is also what makes the redirect an SPA one.
 */
/**
 * A string safe to write inside a <script> element.
 *
 * `JSON.stringify` escapes for JavaScript, and this is not a JavaScript
 * context — it is HTML that happens to contain JavaScript. The parser ends the
 * element at the first `</script`, wherever it appears, so a destination
 * carrying one closes the tag and whatever follows is markup the browser runs.
 *
 * That destination is routinely computed rather than written — redirect()
 * documents "remembering where someone was going and sending them back to it"
 * as the usual case, which is a query string or a cookie arriving verbatim
 * here. U+2028 and U+2029 are escaped too: legal in JSON, line terminators in
 * JavaScript.
 */
function inScript(value: string): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * Whether the browser itself asked, for a document.
 *
 * Sec-Fetch-Mode is what every current browser sends and nothing else does;
 * the Accept fallback is for the ones that do not, and for a test's Request.
 * A payload request never counts, whatever it accepts.
 */
function isNavigation(request: Request): boolean {
  if (request.headers.has(HEADER.rsc)) return false;

  const mode = request.headers.get("sec-fetch-mode");

  if (mode) return mode === "navigate";

  return (request.headers.get("accept") ?? "").includes("text/html");
}

/**
 * A redirect out of a form a browser posted to a page, as See Other.
 *
 * Whatever status redirect() was given. A 307 or 308 tells the browser to
 * repeat the request - the same POST, the same body - at the destination, and
 * that body still names the action, which the destination may show too. So a
 * save that redirected to its list ran again there, redirected again, and
 * looped until the browser gave up, writing a record on every pass. 303 is
 * the answer a form post is meant to get: go there, with a GET.
 */
function afterFormPost(to: Redirection): Redirection {
  return { ...to, status: 303 };
}

function redirectResponse(
  to: Redirection,
  isPayloadRequest: boolean,
  revalidated: string[] = [],
): Response {
  if (isPayloadRequest) {
    return new Response(null, {
      status: 204,
      headers: {
        [HEADER.redirect]: to.location,
        Vary: VARY_ON_RSC,
        // What an action that redirected also revalidated - see
        // followActionRedirect. Without it the client cannot tell a redirect
        // that changed what a layout reads from one that did not.
        ...(revalidated.length ? { [HEADER.revalidate]: revalidated.join(",") } : {}),
      },
    });
  }

  return new Response(null, {
    status: to.status,
    headers: { Location: to.location, Vary: VARY_ON_RSC },
  });
}

/**
 * What a page that said notFound() after its status line had gone out ends
 * with: 200 is spent, so the document asks not to be indexed instead - a
 * not-found page that a search engine keeps as a real one is a soft 404.
 * The tag, then a script that moves it into <head>, where a crawler that
 * runs the page reads it; a crawler that does not run it is answered with
 * the whole document and a real 404 - see `forCrawler`.
 */
function lateNoindex(nonce?: string): string {
  return (
    '<meta name="robots" content="noindex">' +
    `<script${nonceAttribute(nonce)}>document.head.appendChild(document.currentScript.previousSibling)</script>`
  );
}

/**
 * The nonce a script the host writes into a streamed document carries, so a
 * Content-Security-Policy that allows React's own allows it too. Base64 only,
 * so nothing to escape.
 */
function nonceAttribute(nonce?: string): string {
  return nonce ? ` nonce="${nonce}"` : "";
}

/**
 * What a browser fetches as part of a page, by the request's own
 * Sec-Fetch-Dest. A page can never be the answer to one. Not `empty` (a
 * fetch(), which may want a page's HTML), not `document` or a frame, and not
 * a request that does not say: those are answered as they always were.
 */
const SUBRESOURCE = new Set([
  "image", "script", "style", "font", "audio", "video", "track", "manifest",
  "object", "embed", "worker", "sharedworker", "serviceworker",
  "audioworklet", "paintworklet", "xslt",
]);

function forSubresource(request: Request): boolean {
  const dest = request.headers.get("sec-fetch-dest");

  return dest !== null && SUBRESOURCE.has(dest);
}

/**
 * Append the redirect a render asked for after its shell had already gone out.
 *
 * The status line is spent by then, so the instruction travels in the body. A
 * script rather than waiting for hydration to notice the error digest: it runs
 * as the browser parses it, which is sooner, and it is the only path that
 * works at all for a route shipping no client runtime.
 *
 * Read on flush, because that is when the render has finished and a redirect
 * from inside a Suspense boundary is finally known.
 */
function appendLateRedirect(
  stream: ReadableStream,
  taken: () => Redirection | null,
  missing: () => boolean = () => false,
  nonce?: string,
): ReadableStream {
  // An engine that answered with a finished body rather than a stream has no
  // late window at all: the render was over before this was called, so the
  // caller's own check already saw everything there was to see.
  if (typeof stream?.getReader !== "function") return stream;

  const encoder = new TextEncoder();
  const reader = stream.getReader();

  // Read-and-re-emit rather than pipeThrough(new TransformStream(...)): a
  // TransformStream from a different realm than the stream it is piped into
  // is rejected outright, and a host embedded in a runtime that supplies its
  // own web streams is exactly that case.
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await reader.read();

      if (!done) {
        controller.enqueue(value);

        return;
      }

      const to = taken();

      // replace, so Back does not return to a url that redirected.
      if (to) {
        controller.enqueue(
          encoder.encode(
            `<script${nonceAttribute(nonce)}>location.replace(${inScript(to.location)})</script>`,
          ),
        );
      } else if (missing()) {
        controller.enqueue(encoder.encode(lateNoindex(nonce)));
      }

      controller.close();
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

/**
 * The status a refusal deserves, or null when this was not one.
 *
 * A host answers an unauthenticated call 401 and an unauthorized one 403, and
 * the transport raises each as its own error. Without this they arrive at the
 * render as ordinary failures and leave as 500s — which reads, to anyone
 * looking at a log or a browser, as the application being broken rather than
 * the visitor being turned away.
 */
function refusalStatus(error: unknown): number | null {
  if (error instanceof ServerAuthenticationError) return 401;
  if (error instanceof ServerAuthorizationError) return 403;

  // Named rather than matched by identity, because the error may have been
  // raised by another copy of the module: an app's actions are bundled apart
  // from the engine, and instanceof is false across that seam.
  const name = (error as { name?: string } | null)?.name;

  if (name === "ServerAuthenticationError") return 401;
  if (name === "ServerAuthorizationError") return 403;

  // A status the host chose — a throttle's 429, a policy's 403, a 503 while
  // a dependency is down or the app is in maintenance — carried on the error
  // by the transport. Only a deliberate refusal carries one (Go's Refuse,
  // Laravel's abort); a crash never does, so a 5xx here was meant, and
  // collapsing a 503 to a 500 tells a client to give up rather than come
  // back. Bounded to errors: a host answering 200 or 3xx should not turn a
  // failed render into a success or a redirect with no Location.
  const carried = (error as { refusalStatus?: unknown } | null)?.refusalStatus;

  if (typeof carried === "number" && carried >= 400 && carried <= 599)
    return carried;

  return null;
}

/** A refusal's own answer: its message, its status, and its Retry-After when it gave one. */
/**
 * An answer to an action or a read, as one.
 *
 * Marked, so the browser can tell it from an answer something in front of
 * the app gave instead - a sign-in, an access rule - which it loads the page
 * for (staleAssets.ts, leftFor). An id this build does not answer is left
 * unmarked, for the same load: it is a tab from before a deploy. And never kept by a shared cache unless it
 * said so itself: a read is a GET of a page's url, and an edge that keeps
 * anything carrying CDN-Cache-Control would otherwise hand one visitor's
 * answer to the next. A read that opted into caching keeps its own
 * Cache-Control; everything else - a refusal, a 404, an action's stream -
 * is private, no-store.
 */
const UNKNOWN = new WeakSet<Response>();

/**
 * The 404 for an action or a read this build does not have. Only this one is
 * left unmarked: a backend's own 404, a refusal a read reports, is the app's
 * answer, for the caller to show.
 */
function unknownId(): Response {
  const response = new Response("Not found", { status: 404 });

  UNKNOWN.add(response);

  return response;
}

function answered(response: Response | null): Response | null {
  if (!response) return response;

  const headers = new Headers(response.headers);

  if (!UNKNOWN.has(response)) headers.set(HEADER.answered, "1");
  headers.delete("CDN-Cache-Control");
  if (!headers.has("Cache-Control")) headers.set("Cache-Control", PER_CLIENT);

  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function refusedWith(error: unknown, status: number): Response {
  return new Response(refusalMessage(error), {
    status,
    headers: retryAfter((error as { retryAfter?: number } | null)?.retryAfter),
  });
}

/** `Retry-After`, in whole seconds, or nothing: a wait the refusal did not give is not invented. */
function retryAfter(seconds: number | null | undefined): Record<string, string> {
  return typeof seconds === "number" && seconds >= 0 ? { "Retry-After": String(Math.ceil(seconds)) } : {};
}

function refusalMessage(error: unknown): string {
  const message = (error as { message?: string } | null)?.message;

  return typeof message === "string" && message !== "" ? message : "Refused.";
}

/**
 * Whether a request that changes something came from this site.
 *
 * Asked of an action, a query, a form posted to a page, and every POST, PUT,
 * PATCH or DELETE a route.ts answers - the last having had no check at all, so
 * a handler reading cookies() could be posted to from any site with the
 * visitor's. The rule is Go's http.CrossOriginProtection, and what Laravel 13
 * asks before it looks at a CSRF token:
 *
 *   1. Sec-Fetch-Site: same-origin (or none - typed in the address bar) passes.
 *      The browser sets it and a page cannot, and every browser has since 2023.
 *   2. An Origin listed in trustedOrigins passes.
 *   3. Any other Sec-Fetch-Site - same-site, cross-site - is refused.
 *   4. Without one, Origin is compared with the host, X-Forwarded-Host first.
 *   5. With neither, the caller is not a browser - a webhook, a server - and
 *      passes: there is no visitor's cookie to have been tricked into sending.
 *
 * Compared against X-Forwarded-Host before Host, because a proxied deployment
 * is the normal one: the backend forwards the name the visitor typed, while
 * Host is this process on loopback. Comparing against Host alone would refuse
 * every legitimate post that arrived through a proxy.
 */
export function originAllowed(request: Request, url: URL, trusted: readonly string[] = []): boolean {
  const site = request.headers.get("sec-fetch-site");

  if (site === "same-origin" || site === "none") return true;

  const origin = request.headers.get("origin");

  if (origin && trusted.includes(origin.toLowerCase())) return true;
  if (site) return false;
  if (!origin) return true;

  const expected =
    forwarded(request, "host") ??
    request.headers.get("host") ??
    url.host;

  try {
    const from = new URL(origin);

    // The same name over http is not the same origin as it over https: a
    // page anyone on the network could have rewritten, posting with the
    // cookies of the one they could not. Only that direction - a proxy that
    // ends TLS and does not say so leaves this side believing it is http.
    const secure = (forwarded(request, "proto") ?? url.protocol.slice(0, -1)) === "https";

    return from.host === expected && !(secure && from.protocol === "http:");
  } catch {
    // "null" - a sandboxed iframe, a redirected cross-site post - and anything
    // else that is not a url is not one this can vouch for.
    return false;
  }
}

/** trustedOrigins as Origin headers spell them, or a thrown error naming the bad one. */
function trustedOriginsOf(origins: readonly string[] | undefined): string[] {
  return (origins ?? []).map((origin) => {
    let parsed: URL | null = null;

    try {
      parsed = new URL(origin);
    } catch {}

    if (!parsed || parsed.origin === "null" || parsed.origin !== origin.replace(/\/$/, "").toLowerCase()) {
      throw new Error(
        `[rsc-kit] trustedOrigins: ${JSON.stringify(origin)} is not an origin. ` +
          "Write the scheme and host as a browser sends them, with no path: 'https://app.example.com'.",
      );
    }

    return parsed.origin;
  });
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const DEFAULT_MAX_ACTION_BODY = 8 * 1024 * 1024;

/** A form post whose body passed the ceiling: answered 413, never rendered. */
const TOO_LARGE = Symbol("too large");

/**
 * The body, read whole, or null once it has passed the ceiling.
 *
 * Content-Length is checked first because it is free, and the stream is
 * counted anyway because a body need not announce its size and a stated size
 * need not be true. Reading stops at the first byte over: what was held is
 * dropped, and the caller answers 413 rather than holding the rest.
 */
async function readBodyUpTo(
  request: Request,
  limit: number,
): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get("content-length"));

  if (Number.isFinite(declared) && declared > limit) return null;
  if (!request.body) return new Uint8Array(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let held = 0;

  for (;;) {
    const { done, value } = await reader.read();

    if (done) break;

    held += value.byteLength;

    if (held > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }

    chunks.push(value);
  }

  const body = new Uint8Array(held);
  let at = 0;

  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.byteLength;
  }

  return body;
}

/**
 * The url of the page an action was posted to, query string included, as the
 * visitor asked for it: before a [host] directory was put in front of its
 * path. It only ever decides what a render reads from searchParams(), never
 * where anything goes.
 */
function pageHref(request: Request, url: URL): string {
  const asked = new URL(request.url);

  return new URL(asked.pathname + asked.search, url.origin).href;
}

/**
 * How large a query url may be before it is refused.
 *
 * Matched to the client's own limit, and enforced here too because the limit is
 * what keeps an attacker from making this endpoint decode megabytes of
 * attacker-chosen payload per request.
 *
 * Module scope, not inside the handler: everything declared after the handler
 * is returned never initialises, and a `const` read from the closure then
 * throws on every request instead of being undefined.
 */
const MAX_QUERY = 8_000;

/**
 * The host segment a routed url begins with, by url. Kept beside the url
 * rather than in it, so the pathname stays what a page and a stored file
 * are keyed by, and the matcher alone is told the leading part is the host's.
 */
const hostOf = new WeakMap<URL, string>();

/** The stored file a response was read from, which is what its compressed bytes are kept under. */
const storedAs = new WeakMap<Response, string>();

function matchPage(routes: RouteManifest, url: URL): MatchedRoute | null {
  return matchRoute(routes, url.pathname, hostOf.get(url) ?? null);
}

/**
 * Whether anything decides who may see a route: a `middleware.ts` of the
 * engine's, or middleware the host runs (`export const middleware = ['auth']`).
 *
 * One answer for every place that asks. Several asked only about the engine's,
 * so a route guarded in the host's vocabulary - the one a Laravel app uses -
 * had its shell handed out by the edge endpoint, was marked public, and was
 * kept by the service worker.
 */
function isGuarded(match: { route: { middleware?: string[]; hostMiddleware?: string[] } } | null | undefined): boolean {
  return (match?.route.middleware?.length ?? 0) > 0 || (match?.route.hostMiddleware?.length ?? 0) > 0;
}

/** What a stored file's name may end in beyond its url, which a url must not name itself. */
const STORED_SUFFIX = /\.(?:ppr|seg\d+|redirect|postponed|ppr-meta|meta|isr)$/;

/**
 * The name a url's stored files are under, or null when it may not read any.
 *
 * A stored page is found by name, and its guard by matching the url - so any
 * url that NAMES another page's file without matching that page's route read
 * it past its guard. `/admin.ppr` named the shell of the guarded `/admin`, and
 * `/index` named the root page, skipping the root's middleware. So: only a url
 * that matched a route reads anything, never one that spells the root's name,
 * and never one ending in a suffix the build adds to a name.
 */
function storedKeyFor(pathname: string, match: MatchedRoute | null): string | null {
  if (!match) return null;

  const key = pathKey(pathname);

  if (key === "index" && pathname.replace(/\//g, "") !== "") return null;
  if (STORED_SUFFIX.test(key.slice(key.lastIndexOf("/") + 1))) return null;

  return key;
}

/**
 * A page's props from its url: the query, then the route's params over it.
 *
 * Params last, because a query string may add props and must never replace a
 * param. It did: `?domain=acme` was [domain] - which binds only from the host
 * the request arrived on - set by whoever wrote the link, and a page or guard
 * that trusted it acted for a tenant the visitor was not on.
 */
export function queryAndParams(match: MatchedRoute, request: Request): Record<string, unknown> {
  return { ...Object.fromEntries(new URL(request.url).searchParams), ...match.params };
}

export function createRscHandler(
  options: RscHostOptions,
): (request: Request) => Promise<Response | null> {
  const { assets } = options;
  // A span around each render, middleware, action, query and api route, when
  // the app registered an OpenTelemetry SDK; the engine as it was otherwise.
  const engine = tracedEngine(options.engine);
  // The build's own id, which is also what every document says it is - the
  // two must agree, or a client's honest claim is a 409 on every request.
  // A version named by the app applies only to an engine with no id of its
  // own. Resolved on the first request: the engine reads it from a build
  // product it only has at runtime.
  let version = engine.buildId ? undefined : options.version;
  // Told to the cache once, so answers kept across requests are this build's.
  let cacheBuildSet = false;
  // The edge contract's marker, as the build left it beside the pages - see edgeMarker.
  let edgeMarkerRead: { build: string; static: Set<string> } | null = null;
  const maxActionBody = options.maxActionBody ?? DEFAULT_MAX_ACTION_BODY;
  const trustedOrigins = trustedOriginsOf(options.trustedOrigins);
  const compress = options.compress ?? true;
  // The page cache, made on the first request: the app installs its store in
  // register(), which runs after the handler is made.
  let pages: PageCache | null | undefined;
  const pageCacheOption = edgeKeepsPages() ? false : (options.pageCache ?? true);
  // A revalidate page's build copy is served wherever pages are kept: by the
  // engine, or by an edge in front. Not where the app said pageCache: false.
  const keepsBuildCopies = options.pageCache !== false;
  // Annotated rather than inferred: the narrowing below is lost inside the
  // closures that use it, and every one of them runs after the throw.
  const manifest: RouteManifest | undefined =
    options.manifest ?? engine.manifest?.();

  if (!manifest) {
    throw new Error(
      "No route table. Pass `manifest`, or build with a plugin version that embeds one in the bundle.",
    );
  }

  const routes: RouteManifest = manifest;
  // Each page's layouts as a client holds them, for payloadRefusal().
  let routeChains: Set<string> | undefined;

  // An app that signs names refuses to serve, in production, without a key
  // every instance shares - once, on the first request, so a host that only
  // has its environment at request time (a Worker) is asked when it has it.
  let signingChecked = !routes.build?.refreshOn;

  // Only when this host has functions of its own. Installing unconditionally
  // overwrites whatever was already registered — a prerenderer sharing the
  // same engine instance, or a host that set its own up first — and the
  // symptom is every call failing as unregistered.
  if (options.rpc || options.hostCalls)
    installHostFunctions(options.rpc ?? {}, options.hostCalls);

  function installHostFunctions(
    fns: NonNullable<RscHostOptions["rpc"]>,
    remote: RscHostOptions["hostCalls"],
  ): void {
    engine.installHostFn(async (name: string, ...args: unknown[]) => {
      const fn = fns[name];

      if (fn) return await fn(...args);

      // A remote transport cannot enumerate what the backend registered, so
      // an unknown name is the backend's to reject — with a message naming the
      // function, which is more than this side could say.
      if (remote) return await remote(name, ...args);

      // Louder than returning null: a typo in a server component otherwise
      // renders as missing data with nothing anywhere saying why.
      throw new Error(
        `No host function named ${JSON.stringify(name)}. Registered: ${Object.keys(fns).join(", ") || "(none)"}`,
      );
    });
  }

  async function propsFor(
    match: MatchedRoute,
    request: Request,
  ): Promise<Record<string, unknown>> {
    return options.props ? await options.props(match, request) : match.params;
  }

  /** The page a server action was invoked from, so it can re-render regions of it. */
  /** Whether a document at this url is served from the route's pattern shell: no page or shell of its own, and one for the pattern. */
  async function servedFromPatternShell(url: URL, match: MatchedRoute): Promise<boolean> {
    const source = options.prerendered;

    if (!source) return false;

    const key = storedKeyFor(url.pathname, match);

    if (key === null) return false;
    if ((await source(`${key}.html`)) !== null) return false;
    if ((await source(`${key}.ppr.html`)) !== null) return false;

    return (await source(`${patternKey(match.route)}.ppr.html`)) !== null;
  }

  function pageContext(match: MatchedRoute, props: Record<string, unknown>, url?: string, href?: string) {
    return {
      component: match.route.component,
      props,
      url,
      // The page's whole url, query string included, for what an action
      // re-renders of it - see withUrl in request.ts. `url` is the path the
      // route matched and the key a navigation to it renders under.
      href,
      layouts: match.route.layouts.map((component) => ({
        component,
        props: {},
      })),
      loadings: match.route.loadings,
      parallelSlots: match.route.slots,
      // What may be named in X-RSC-Revalidate — see renderRevalidated.
      sections: match.route.sections,
    };
  }

  function withVersion(
    headers: Record<string, string>,
  ): Record<string, string> {
    return version ? { ...headers, [HEADER.version]: version } : headers;
  }

  // A build made for export ships a client that asks for payloads by url,
  // because a static host cannot read a header. Serving that build from a
  // server is a reasonable thing to do — previewing an export, or one build
  // used both ways — and without this every navigation 404s in the console
  // while the page itself looks fine.
  const payloadName = manifest.build?.payloadName || "";
  /** The site's own hosts; any other host is routed with its segment in front of the path. */
  const siteHosts = manifest.build?.hosts ?? [];
  /** rscKit({ subdomains }): the directories served on their own host, and only there. */
  const subdomains = manifest.build?.subdomains ?? [];

  setPurgeSubdomains(subdomains);
  /** Whether responses say what built them. How they were served is always said. */
  const identify = Boolean(manifest.build?.identify);
  // rscKit({ headers }): every response, and every page an edge serves.
  const pageHeaders = manifest.build?.headers ?? {};
  // rscKit({ contentSecurityPolicy }): the author's policy, plus what each
  // document's own inline code needs - see csp.ts.
  const policy = manifest.build?.contentSecurityPolicy;
  const policyName = policy ? policyHeaderName(policy) : "";
  /** The nonce a request's render puts on its scripts: only one rendered for it, never one a cache keeps. */
  const nonces = new WeakMap<Request, string>();
  /** Answers that are a page's document, the only ones the policy is written for. */
  const documents = new WeakSet<Response>();
  /** What a stored document or shell's inline code hashes to, known before it is sent. */
  const hashedAs = new WeakMap<Response, InlineHashes>();
  const hashesByFile = new Map<string, InlineHashes>();

  /** A stored file's hashes, worked out once: the file is the same until the next build. */
  async function hashesOfFile(name: string, html: string): Promise<InlineHashes> {
    let found = hashesByFile.get(name);

    if (!found) {
      found = await inlineHashes(html);
      hashesByFile.set(name, found);
    }

    return found;
  }
  /** How a response was answered, for X-RSC-Kit: a file the build wrote, or a shell of one. */
  const servedFrom = new WeakMap<Response, "stored" | "shell">();
  /** What a stored document's head names, read once per file, for the Link header. */
  const hinted = new WeakMap<Response, CriticalAssets>();
  /**
   * Shells this server cannot finish, by key.
   *
   * A replay matches slots by component name, so anything that renames
   * components between the build and the server - a second bundler, most
   * of all `bun build --compile`, which merges module scopes - makes every
   * slot disagree. React then client-renders every hole, and the page
   * arrives looking finished with nothing wired up. The first request for
   * such a shell still pays that; every one after it renders the page
   * whole, which is correct and only costs what the shell saved.
   */
  const unresumable = new Set<string>();
  const hintsByKey = new Map<string, CriticalAssets>();

  /**
   * The page a payload url belongs to, if this is one.
   *
   * Both the whole-document name and the depth variants beside it: a client
   * built for export asks for index.seg1.rsc when it already holds a layout,
   * and matching only the plain name leaves that as a 404 no page reports.
   */
  const payloadNames = new RegExp(
    "/" +
      payloadName
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/^index\\\./, "index(\\.seg\\d+)?\\.") +
      "$",
  );

  function pageForPayload(pathname: string): string | null {
    if (payloadName === "") return null;

    const match = payloadNames.exec(pathname);

    if (!match) return null;

    return pathname.slice(0, match.index) || "/";
  }

  // One memo table per request, opened at the outermost point so that
  // everything below shares it: middleware, layouts, the page, and an action. A
  // guard that reads the session and a layout that reads it again are one
  // query, not two.
  /**
   * The fields of a form posted to a page, or null for anything else.
   *
   * A POST with a form body, from this origin, to a url that is a page and
   * not the action endpoint, with an engine that can run what the form
   * names. Read here so the decision is made once; the action reads the
   * same fields from what is returned.
   */
  async function formPostOf(request: Request, url: URL): Promise<FormData | typeof TOO_LARGE | null> {
    if (request.method !== "POST" || !engine.handleRscFormPost) return null;
    if (request.headers.has(HEADER.rsc)) return null;

    const type = request.headers.get("content-type") ?? "";

    if (!/^(?:application\/x-www-form-urlencoded|multipart\/form-data)/i.test(type)) return null;
    if (!matchPage(routes, url)) return null;
    if (!originAllowed(request, url, trustedOrigins)) return null;

    // Through the same ceiling as an action. This path is reached with no
    // guard and no session - any page url - and formData() reads whatever
    // arrives: 50 MB posted to / was held whole while the action endpoint
    // refused the same body with 413.
    const body = await readBodyUpTo(request, maxActionBody);

    if (body === null) return TOO_LARGE;

    try {
      return await new Response(body as unknown as BodyInit, { headers: { "content-type": type } }).formData();
    } catch {
      return null;
    }
  }

  /** Build copies' meta by key, misses included, at most KEPT_METAS_CAP: a url per key, and urls are made up freely. */
  const keptMetas = new Map<string, KeptAtBuildMeta | null>();
  const KEPT_METAS_CAP = 10_000;

  /** The ETag of each stored answer this process has served: a digest, worked out once per file. */
  const storedTags = new Map<string, string>();
  const STORED_TAGS_CAP = 10_000;

  /**
   * What a stored answer's compressed bytes are kept under.
   *
   * The build, the url, and the value of every request header the answer
   * says it varies on - which is what tells the document for /login apart
   * from the payload for /login. Keyed by the path alone, the payload
   * request found the document's bytes waiting and hydration decoded HTML
   * as Flight, silently, on every stored page in production.
   */
  function storedKey(response: Response): string | undefined {
    // The file that was served, not the url that asked for it. Keyed by url,
    // two hosts routed to different pages - admin.example.com/ and
    // example.com/ - shared one entry, and whichever was compressed first was
    // what both got: the admin page, to anyone. And every distinct query was
    // a new entry, so a thousand ?x= requests emptied the cache on demand.
    //
    // The file alone, and not the values of the headers the answer varies
    // on: the file is what tells the document from its payload and one
    // segment depth from another, and its bytes are the whole body. With the
    // values in the key, every X-RSC-Segments or X-RSC-Referer a client
    // chose was an entry of its own, compressed again.
    const file = storedAs.get(response);

    if (file === undefined) return undefined;

    return `stored\n${version ?? ""}\n${file}`;
  }

  return async function handle(request: Request): Promise<Response | null> {
    if (version === undefined && engine.buildId) version = await engine.buildId();

    if (!cacheBuildSet) {
      setCacheBuild(version);
      cacheBuildSet = true;
    }

    if (!signingChecked) {
      assertSigningSecret();
      signingChecked = true;
    }

    // A page that exports revalidate is judged as it arrived - its ?_rsc=
    // key is part of check 1 - and answered for as the app sees it.
    const arrived = request;

    request = withoutPayloadKey(request);

    // Matched as the router will match it, host and all: read off the path
    // alone, a tenant's page was judged by the page the site's own host has
    // there - kept when it never asked to be, and by its settings.
    const asked = new URL(request.url);
    const askedHost = siteHosts.length > 0 && !asked.pathname.startsWith(HEADER.endpoints) ? requestHost(request, asked) : null;
    const routedAs = askedHost === null ? asked : onHost(asked, askedHost);
    const page = matchPage(routes, routedAs);

    if (page) routeSpan(request.method, page.route);

    // Draft mode: an editor seeing the page as it is now. Never answered from
    // a kept copy, and never kept - so it is not a request a cache judges at
    // all. A request without the cookie pays a string search for this.
    const draft = await requestInDraft(arrived);
    const caching = draft ? null : cachingFor(arrived, page?.route.revalidate);

    if (caching && (page?.route.hostMiddleware?.length ?? 0) > 0) caching.refused ??= "host-middleware";

    // A payload whose headers are not the router's for this page renders,
    // but is not public - see payloadRefusal().
    if (caching) {
      caching.refused ??= payloadRefusal(arrived, version, page ? layoutChain(page.route.layouts, page.params) : [], (routeChains ??= new Set(routes.routes.map((route) => route.layouts.join(",")))));
    }

    if (pages === undefined) {
      const store = pageCacheOption === false ? null : installedCacheStore();

      if (pageCacheOption !== false && !store && shortLivedInstances()) {
        console.warn(
          "[rsc-kit] revalidate pages are kept in this instance's memory, which this platform starts and stops per request: few requests will find one. Install a shared store with installCacheStore() - Workers KV, Redis - or set pageCache: false.",
        );
      }

      pages =
        pageCacheOption === false
          ? null
          : createPageCache(store ?? pageMemoryStore(typeof pageCacheOption === "object" ? pageCacheOption.maxBytes : undefined));
    }

    // The url as it arrived names the answer whole - the query, and the
    // ?_rsc= key that tells a document from each payload - except for the
    // host behind a proxy, where the url names this process and the visitor's
    // host is a header: two tenants at one url, and the second was served the
    // first's page. So the host the route was matched on is in the key, and
    // so is what the ?_rsc= key stands for: the key is a hash, and two
    // payloads can be made to share one.
    //
    // The query sorted and without campaign tags - see keptUrl().
    const kept = keptUrl(arrived.url);
    const pageKey = pages && caching && !caching.refused ? `${version ?? ""}|${hostOf.get(routedAs) ?? ""}|${kept.url}|${payloadShape(arrived)}` : null;

    if (pages && pageKey) {
      const hit = await pages.lookup(pageKey, arrived);

      if (hit) {
        // Refreshed as the url it was kept for, never with this visitor's tags.
        if (hit.stale && !kept.campaign) refreshKept(pages, pageKey, arrived, page!.route);

        return await finishKept(request, hit.response, pageKey);
      }

      // Nothing kept from a visit yet: the copy the build rendered, while it
      // is young enough. Stale, it is sent and replaced behind the visitor
      // the same way - and what replaces it is kept in the store, never the
      // copy itself, so no instance can put an older page over a newer one.
      const built = await keptAtBuild(arrived, routedAs, page!, keptUrl(request.url).url);

      if (built) {
        if (built.stale && !kept.campaign) refreshKept(pages, pageKey, arrived, page!.route);

        return await finishKept(request, built.response, `built|${pageKey}`);
      }

      // Rendered for the tags it carries, so not the copy every url without
      // them is answered from.
      if (kept.campaign) return await answer(request, caching, null, draft);

      const run = await pages.once(pageKey, () => answer(request, caching, pageKey, false));

      if (run.led) return run.value ?? null;

      // Another request rendered it while this one waited.
      const after = await pages.lookup(pageKey, arrived);

      if (after) return await finishKept(request, after.response, pageKey);
    }

    // An edge in front keeps the page, so there is no store here to refresh
    // into: the build's copy while it is fresh, and a render after that,
    // which the edge keeps. Never when the app turned the page cache off.
    if (!pages && keepsBuildCopies && caching && !caching.refused && page) {
      const built = await keptAtBuild(arrived, routedAs, page, keptUrl(request.url).url);

      if (built && !built.stale) {
        return await finishKept(request, built.response, `built|${version ?? ""}|${hostOf.get(routedAs) ?? ""}|${kept.url}|${payloadShape(arrived)}`);
      }
    }

    return await answer(request, caching, pageKey, draft);
  };

  /**
   * A revalidate page's build copy, as the answer a visit would have kept:
   * the same headers, its Age counted from the build. Null when there is
   * none to serve - another build's, too old, a tag changed since, a query
   * the build never rendered, or no copy at all.
   *
   * Only for a url with no query left once campaign tags and the payload key
   * are off: the build
   * rendered each page at its bare url, and a page reading its query renders
   * something else for one.
   */
  async function keptAtBuild(arrived: Request, url: URL, match: MatchedRoute, keptHref: string): Promise<KeptAnswer | null> {
    const read = options.prerendered;

    if (!read || new URL(keptHref).search !== "") return null;
    // The router asking for not-found.tsx's payload: the build kept no such thing.
    if (arrived.headers.get(HEADER.notFound) !== null) return null;

    const key = storedKeyFor(url.pathname, match);

    if (key === null) return null;

    const meta = await keptMetaOf(key, read);

    // Another build's copy names components this bundle may call otherwise.
    if (!meta || meta.version !== (version ?? null)) return null;

    const age = await keptAtBuildAge(meta);

    if (!age) return null;

    const payload = arrived.headers.get(HEADER.rsc) !== null;
    let name = keptAtBuildName(key, "html");
    let body: string | null;
    let headers: Headers;

    if (payload) {
      // The variant for the depth this client holds, as for a frozen page.
      const chain = layoutChain(meta.layouts, match.params);
      const shared = sharedDepth(arrived.headers.get(HEADER.segments), chain);
      const variant = shared > 0 ? await read(keptAtBuildName(key, shared)) : null;

      name = keptAtBuildName(key, variant !== null ? shared : 0);
      body = variant ?? (await read(name));
      headers = new Headers(
        withVersion({
          "Content-Type": FLIGHT_TYPE,
          [HEADER.segmentDepth]: String(variant !== null ? shared : 0),
          [HEADER.layouts]: chain.join(","),
          Vary: VARY_ON_RSC,
        }),
      );
    } else {
      body = await read(name);
      headers = new Headers(withVersion({ "Content-Type": HTML_TYPE, Vary: VARY_ON_RSC }));
    }

    if (body === null) return null;

    for (const [header, value] of Object.entries(pageHeaders)) {
      if (!headers.has(header)) headers.set(header, value);
    }

    // A digest of the bytes, worked out once per file: the file is the same
    // until the next deploy.
    const tagKey = `built\n${version ?? ""}\n${name}`;
    let etag = storedTags.get(tagKey);

    if (etag === undefined) {
      etag = await etagOf(new TextEncoder().encode(body).buffer as ArrayBuffer);

      if (storedTags.size >= STORED_TAGS_CAP) storedTags.delete(storedTags.keys().next().value!);

      storedTags.set(tagKey, etag);
    }

    setPublicHeaders(headers, meta.revalidate, 200, meta.tags, etag);
    headers.set("Age", String(Math.floor(age.age / 1000)));

    if (!payload) {
      // Hashes, never a nonce: the copy is the same for everyone.
      if (policy) headers.set(policyName, policyValue(policy, { hashes: await hashesOfFile(name, body) }));

      let found = hintsByKey.get(name);

      if (!found) {
        found = criticalAssetsOf(body);
        hintsByKey.set(name, found);
      }

      const link = linkHeader(mergeAssets(found, engine.criticalAssets?.() ?? null));

      if (link) headers.set("Link", link);
    }

    if (matches(arrived.headers.get("If-None-Match"), etag)) {
      return { response: new Response(null, { status: 304, headers }), stale: age.stale };
    }

    return { response: new Response(arrived.method === "HEAD" ? null : body, { status: 200, headers }), stale: age.stale };
  }

  /** A build copy's meta, parsed once per key - a miss too, which is most urls. */
  async function keptMetaOf(key: string, read: NonNullable<RscHostOptions["prerendered"]>): Promise<KeptAtBuildMeta | null> {
    if (keptMetas.has(key)) return keptMetas.get(key)!;

    let meta: KeptAtBuildMeta | null = null;

    try {
      const raw = await read(keptAtBuildName(key, "meta"));

      meta = raw === null ? null : (JSON.parse(raw) as KeptAtBuildMeta);
    } catch {
      // A copy this build wrote and cannot read back is no copy.
    }

    if (keptMetas.size >= KEPT_METAS_CAP) keptMetas.delete(keptMetas.keys().next().value!);

    keptMetas.set(key, meta);

    return meta;
  }

  /**
   * Render a kept page again behind a visitor who was just sent the stale
   * copy - once per page at a time, in a request of its own: the visitor's
   * may be cancelled the moment their answer is sent, and a HEAD or a
   * conditional request is not the render to keep. A render that fails, or
   * turns out private, keeps nothing, so the stale copy stays until its
   * window ends.
   */
  function refreshKept(pages: PageCache, pageKey: string, arrived: Request, route: { revalidate?: number; hostMiddleware?: readonly string[] }): void {
    if (pages.busy(pageKey)) return;

    const headers = new Headers(arrived.headers);

    headers.delete("If-None-Match");
    headers.delete("If-Modified-Since");

    const fresh = new Request(arrived.url, { method: "GET", headers });
    const caching = cachingFor(fresh, route.revalidate);

    if (!caching) return;

    const work = pages
      .once(pageKey, () => answer(withoutPayloadKey(fresh), caching, pageKey, false))
      .then(async (run) => {
        await run.value?.body?.cancel();
      })
      .catch((error) => {
        console.warn(`[rsc-kit] refreshing the kept copy of ${caching.path} failed; the stale copy is served until it is rendered:`, error);
      });

    // A Worker keeps the isolate alive only for what is handed to waitUntil.
    const context = (arrived as Request & { context?: { waitUntil?: (p: Promise<unknown>) => void } }).context;

    if (typeof context?.waitUntil === "function") context.waitUntil(work);
  }

  /** A page the engine kept, sent the way a rendered one would be. */
  async function finishKept(request: Request, response: Response, pageKey: string): Promise<Response> {
    response.headers.set("X-RSC-Kit", "cached");

    if (identify) response.headers.set("X-Powered-By", "rsc-kit");

    if (compress) {
      // Compressed once per copy, like a stored page: the ETag is a digest of
      // the body, so the page and its ETag name these bytes and no others.
      // Gzipped again on every hit, a 100 kB page cost three times what
      // serving it uncompressed did.
      const etag = response.headers.get("ETag");

      return await compressed(request, response, etag ? `kept\n${pageKey}\n${etag}` : undefined);
    }

    return response;
  }

  async function answer(request: Request, caching: ReturnType<typeof cachingFor>, pageKey: string | null, draft: boolean): Promise<Response | null> {
    return await withRequest(request, () =>
      withCache(() =>
        // Open for the whole request and sealed the moment an answer exists,
        // so middleware — which runs before any rendering — can put headers on
        // it, and a component, which runs after, is told why it cannot.
        withResponseDraft(async ({ taken, seal }) => {
          if (caching) renderAsNobody();
          if (draft) markDraft();

          // A render a cache may keep goes out the same for everyone, so it
          // gets no nonce: its scripts are hashed once its body is whole.
          if (policy && !(caching && !caching.refused)) nonces.set(request, newNonce());

          // Work after() queued, once there is an answer - and when there is
          // none: a page that said notFound() or threw had queued its audit
          // row all the same, and it was dropped. A Worker keeps the isolate
          // alive only for what is handed to waitUntil - Nitro's Cloudflare
          // preset puts the execution context on the request - so it goes
          // there where it can; a process keeps a detached promise. What a
          // component queues later, as the body streams, goes the same way.
          const runAfterWork = () => {
            const context = (request as Request & { context?: { waitUntil?: (p: Promise<unknown>) => void } }).context;
            const keep = (work: Promise<void>) => {
              if (typeof context?.waitUntil === "function") context.waitUntil(work);
            };
            const pending = takeAfterWork(keep);

            if (pending) keep(pending);
          };

          let rendered: Response | null;

          try {
            rendered = await route(request);
          } catch (error) {
            runAfterWork();

            throw error;
          }

          seal();

          if (!rendered) {
            // The page said notFound(): the entry in front renders the 404
            // in a scope of its own, and needs what this one read.
            if (caching) noteReadsSoFar(caching);

            runAfterWork();

            return null;
          }

          let response = rendered;
          const collected = taken();
          const isDocument = documents.has(rendered);

          // Under whatever the answer already has, and before the middleware's,
          // so a page or a middleware that asked for its own value keeps it.
          for (const [name, value] of Object.entries(pageHeaders)) {
            if (!response.headers.has(name)) response.headers.set(name, value);
          }

          collected.forEach((value, name) => {
            // Set-Cookie is applied below, once per cookie: iterating a Headers
            // gives it joined in some runtimes and per-cookie in others, and a
            // joined one is a single malformed cookie the browser discards.
            if (name.toLowerCase() === "set-cookie") return;

            // set, not append: a middleware asking for a header means that
            // value, not that value added to whatever the host already chose.
            response.headers.set(name, value);
          });

          // Appended, because several cookies are several headers.
          for (const cookie of collected.getSetCookie()) {
            response.headers.append("Set-Cookie", cookie);
          }

          // A draft is for the one visitor who asked, so nothing between them
          // and this server keeps it - nor the answer that turned draft mode
          // on or off. Over whatever a middleware or the page said.
          if (draft || drafting() !== draft) response.headers.set("Cache-Control", PER_CLIENT);

          // A page a shared cache may keep, rendered whole and judged. Not a
          // stored answer: that one was frozen for nobody, and says so.
          if (caching && !servedFrom.has(response)) {
            const hints = hinted.get(response);

            response = await finishCacheable(request, response, caching, () => pageSaidNotFound(request) || notFoundRowSent());

            if (hints) hinted.set(response, hints);
          }

          // The policy, with this document's own inline code allowed: by hash
          // when its body was whole before it left - a stored page, a shell, a
          // page a cache keeps, read in full by finishCacheable - and by the
          // nonce its render used when it streams. Before pages.keep, which
          // keeps the headers with the page. A middleware's own policy is left
          // as it is.
          if (policy && isDocument && !response.headers.has(policyName)) {
            const from = servedFrom.get(response);
            const nonce = from === "stored" ? undefined : nonces.get(request);
            let hashes = hashedAs.get(response) ?? null;

            if (!hashes && !nonce) {
              const kept = keptBodyOf(response);

              hashes = await inlineHashes(kept ? new TextDecoder().decode(kept) : await response.clone().text());
            }

            response.headers.set(policyName, policyValue(policy, { hashes, nonce }));
          }

          // How this answer was served - the header a developer reads in the
          // Network tab, the way X-Nextjs-Cache is. Always: it names no
          // product, and a CDN rule or a check can key on it.
          response.headers.set("X-RSC-Kit", servedFrom.get(response) ?? "rendered");

          // What the document needs first, as a Link header: a CDN sends it
          // ahead as 103 Early Hints, and the stylesheet, the entry and the
          // fonts download while the HTML is still being written. Every
          // document, stored ones included - a stored document's own head
          // names its fonts; a rendered one's is not known until too late.
          if (response.status === 200 && (response.headers.get("Content-Type") ?? "").startsWith("text/html")) {
            const link = linkHeader(mergeAssets(hinted.get(response) ?? null, engine.criticalAssets?.() ?? null));

            if (link) response.headers.set("Link", link);
          }

          // A stored answer's ETag, and a 304 for a browser or a cache that
          // already holds it. Sent `max-age=0, must-revalidate`, a stored page
          // is asked for again on every visit, and every one was the whole
          // body. The tag is a digest of the bytes, not the build's id: a
          // change to server code alone keeps the id and changes the page.
          // Not one sent no-store - nothing holds it to ask - and not one
          // that carries an ETag of its own.
          const stored = servedFrom.get(response) === "stored" && response.status === 200 ? storedKey(response) : undefined;

          if (stored !== undefined && !response.headers.has("ETag") && !/\bno-store\b/i.test(response.headers.get("Cache-Control") ?? "")) {
            let etag = storedTags.get(stored);

            if (etag === undefined && response.body !== null) {
              etag = await etagOf(await response.clone().arrayBuffer());

              if (storedTags.size >= STORED_TAGS_CAP) storedTags.delete(storedTags.keys().next().value!);

              storedTags.set(stored, etag);
            }

            if (etag !== undefined) {
              response.headers.set("ETag", etag);

              if (matches(request.headers.get("If-None-Match"), etag)) {
                const headers = new Headers(response.headers);

                headers.delete("Content-Length");

                if (identify) headers.set("X-Powered-By", "rsc-kit");

                runAfterWork();

                return new Response(null, { status: 304, headers });
              }
            }
          }

          // Kept by the engine, when finishCacheable sent it public.
          if (pages && pageKey) await pages.keep(pageKey, response);

          // What built it. The name only, never the version - a version in
          // every response is what a vulnerability scanner filters on - and
          // off for a team whose policy strips every framework identifier.
          if (identify) response.headers.set("X-Powered-By", "rsc-kit");

          runAfterWork();

          // Last, over the finished answer, headers and all. A stored answer
          // is the same bytes for everyone and is compressed once, keyed by
          // the build and the url it was stored for.
          //
          // Never the contract's resume: the edge appends it to the shell's
          // plain bytes and compresses the page once, so gzip here would be
          // garbage in the middle of a document. The edge drops
          // Accept-Encoding, but this does not rely on it.
          if (compress && !new URL(request.url).pathname.startsWith(EDGE.prefix)) {
            const answer = await compressed(
              request,
              response,
              servedFrom.get(response) === "stored" ? storedKey(response) : undefined,
            );

            const from = servedFrom.get(response);

            if (answer !== response && from) servedFrom.set(answer, from);

            return answer;
          }

          return response;
        }),
      ),
    );
  };

  /**
   * route(), with what rscKit({ subdomains }) asks of every answer: a redirect
   * to a path under one of those directories, or to the site from one of
   * them, names the host it belongs on. redirect('/merchant/onboarding')
   * thrown on merchant.example.com would otherwise send the browser to
   * merchant.example.com/merchant/onboarding - the subdomain's
   * /merchant/merchant/onboarding. A payload's redirect header is left to
   * the client, which places it the same way.
   */
  async function route(request: Request): Promise<Response | null> {
    const response = await routeOnHost(request);
    const location = response?.headers.get("location");

    if (!response || subdomains.length === 0 || !location?.startsWith("/") || location.startsWith("//")) return response;

    const host = forwarded(request, "host") ?? request.headers.get("host") ?? new URL(request.url).host;
    const placed = subdomainHref(location, subdomains, siteFromRequest(host, siteHosts, subdomains), host);

    if (placed === location) return response;

    const headers = new Headers(response.headers);

    headers.set("location", placed);

    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }

  /** The host the visitor asked for. Behind a proxy the url names this process instead. */
  function requestHost(request: Request, url: URL): string {
    const named = forwarded(request, "host") ?? request.headers.get("host") ?? url.host;
    // A fully qualified name ends in a dot - acme.example.com. - and is the
    // same host: left on, the site's own name was routed as a tenant's.
    const host = named.replace(/\.(?=$|:)/, "");

    // A header is a string anyone can send. One that is not a host - a slash
    // in it became a tenant segment with a slash in it - is not believed.
    return /^[\w.-]+(:\d+)?$|^\[[\da-f:.]+\](:\d+)?$/i.test(host) ? host : url.host;
  }

  /** The url the router matches for this path on this host: the host's segment in front, when a route begins with it. */
  function onHost(url: URL, host: string): URL {
    const segment = hostSegment(host, siteHosts);

    if (segment === null || !routableHost(segment, routes.routes)) return url;

    const routed = new URL(hostPath(host, url.pathname, siteHosts) + url.search, url.origin);

    hostOf.set(routed, segment);

    return routed;
  }

  /**
   * The page a client says it was on, as a url this router can match - or
   * null. A header is a string anyone can send, and `new URL` throws on one
   * that is not a url; that must not become a 500 on the action endpoint.
   *
   * The client sends a path, so its host is the request's: behind a proxy the
   * url names this process, and /login from merchant.example.com was looked
   * up as the site's own /login.
   */
  function refererUrl(request: Request, url: URL): URL | null {
    const referer = request.headers.get(HEADER.referer);

    if (!referer) return null;

    try {
      const parsed = new URL(referer, url.origin);
      const host = parsed.origin === url.origin ? requestHost(request, url) : parsed.host;

      return onHost(new URL(parsed.pathname, url.origin), host);
    } catch {
      return null;
    }
  }

  async function routeOnHost(request: Request): Promise<Response | null> {
    let url = new URL(request.url);

    // rscKit({ subdomains }): a page under one of those directories has one
    // url, on its subdomain, so the path form on the site's own host is sent
    // there - a document load only; the client never asks for a payload by
    // that path, since it places the link first. Behind any backend, since
    // it is this process that answers the page.
    if (
      subdomains.length > 0 &&
      (request.method === "GET" || request.method === "HEAD") &&
      !request.headers.has(HEADER.rsc) &&
      pageForPayload(url.pathname) === null
    ) {
      const host = forwarded(request, "host") ?? request.headers.get("host") ?? url.host;
      const to = subdomainRedirect(host, url.pathname, siteHosts, subdomains);

      if (to !== null) {
        const proto = forwarded(request, "proto") || url.protocol.replace(/:$/, "");

        return new Response(null, {
          status: 301,
          headers: { Location: `${proto}://${to}${url.search}`, "Cache-Control": "no-store" },
        });
      }
    }

    // A host other than the site's own is matched with its segment in front
    // of the path, once, here: everything below - the api match, the page
    // match, the stored answer, the payload - sees that path and nothing
    // else knows a host was involved. The visitor's url is untouched.
    // Compared against X-Forwarded-Host first, for the same reason the
    // action's origin check is: a proxied deployment is the common one.
    // Only when a route can begin with that segment - a [domain] directory or
    // one named for the host - so an app with a metadataBase and no tenant
    // tree routes every host by path, and a proxy forwarding by an internal
    // name is not read as a tenant.
    //
    // Never this package's own endpoints. The browser asks for /_rsc/changes
    // whatever host its page is on, and with the segment in front it is
    // /merchant/_rsc/changes: no route, and a 404 for every one.
    if (siteHosts.length > 0 && !url.pathname.startsWith(HEADER.endpoints)) {
      const host = requestHost(request, url);
      const segment = hostSegment(host, siteHosts);

      if (segment !== null && routableHost(segment, routes.routes)) {
        url = onHost(url, host);
      } else if (segment !== null && host && siteHosts.some((site) => bareHost(host).endsWith("." + site))) {
        // A label under the site's own host, not a foreign one: a foreign
        // host is a proxy's internal name as often as a mistake.
        options.onUnroutedHost?.(host, segment);
      }
    }

    // An action, posted to the url of the page that shows it: run behind that
    // page's middleware, so what guards a page - here or in front of the app -
    // guards what it can do. Before anything that answers a url from disk.
    if (request.method === "POST" && request.headers.has(HEADER.action)) {
      if (!originAllowed(request, url, trustedOrigins)) {
        return new Response("Cross-origin action", { status: 403 });
      }

      return answered(await handleAction(request, url));
    }

    // A read, asked of the url of the page that reads it, behind the same
    // middleware for the same reason. Told apart by its header, which a page
    // load never carries. The origin check is depth here: a cross-origin page
    // cannot read this answer - CORS sees to that - but it could still cause
    // the read to run with the visitor's cookies.
    if (request.method === "GET" && request.headers.has(HEADER.query)) {
      if (!originAllowed(request, url, trustedOrigins)) {
        return new Response("Cross-origin query", { status: 403 });
      }

      return answered(await handleQuery(request, url));
    }

    const asPayload = pageForPayload(url.pathname);

    if (asPayload !== null) {
      // Rewritten to the page it is asking about, with the header the rest of
      // this handler reads — one path through, however the client asked.
      const host = hostOf.get(url);

      url = new URL(asPayload + url.search, url.origin);
      if (host !== undefined) hostOf.set(url, host);
      const headers = new Headers(request.headers);

      headers.set(HEADER.rsc, "1");
      request = new Request(url, { method: request.method, headers });
    }

    if (assets) {
      const asset = await assets(url.pathname, request);

      if (asset) return asset;
    }

    // Api routes first. A url is one or the other, and a page that shares a
    // path with a route.ts would otherwise win by accident of ordering.
    const api = matchApiRoute(routes, url.pathname);

    // The sitemap the build writes itself when the app has none: stored, with
    // no route.ts behind it, so nothing above looks for it. Every server
    // build answered it 404 while the report said it was written.
    if (!api && url.pathname === "/sitemap.xml") {
      const stored = await storedAnswer(request, url);

      if (stored) return stored;
    }

    if (api && engine.handleApiRoute) {
      // A route.ts that changes something is a form any site could post to
      // with the visitor's cookies, and nothing else here stands in the way:
      // no custom header, so no preflight. Refused before its guards run -
      // unless the route answers other sites (`export const crossOrigin =
      // true`, an embedded widget's api), where it runs without the cookies
      // instead: the forgery needs them, and a bearer key does not.
      if (!SAFE_METHODS.has(request.method) && !originAllowed(request, url, trustedOrigins)) {
        if (!api.route.crossOrigin) return new Response("Cross-origin request", { status: 403 });

        request = withoutVisitorCookies(request);
      }

      // The guards above it run first, exactly as they would for a page in the
      // same directory. A route.ts is colocated with the pages it belongs
      // with, so adding one under a guarded path must not open a way around
      // the guard.
      const refused = await refuseApiUnlessAllowed(request, api);

      if (refused) return refused;

      const stored = await frozenApi(request, url, api);

      if (stored) return stored;

      // A redirect() thrown from the handler is the route's answer, not a
      // fault: a real Location, because whoever asked is meant to go there
      // - a browser that followed a link to this route, or a fetch of an
      // export that lives on a signed url. notFound() is its 404.
      return await withRedirect(async (taken) => {
        try {
          return await engine.handleApiRoute!(
            api.route.name,
            request,
            api.params,
            allowFor(api.route),
          );
        } catch (error) {
          const redirected = taken();

          if (redirected) return redirectResponse(redirected, false);
          if (currentNotFound(error)) return new Response("Not found", { status: 404 });

          throw error;
        }
      });
    }

    // A tab waiting to hear that a name its page refreshes on has changed.
    // Signed names are its own authorization: the render that handed them
    // out ran under the page's guards.
    // Whether this renderer can serve: up, and - when it has a backend - that
    // backend answering with the right secret. For a platform deciding when to
    // route to it, which an open port alone does not say.
    if (url.pathname === HEADER.healthPath) {
      return await health(request);
    }

    // On Workers with RSC_CHANGES_HUB, held by the hub rather than here; a
    // hub's own poke is the one POST.
    if (url.pathname === HEADER.changesPath) {
      return await serveChanges(request);
    }

    // The edge contract, for a platform's edge. The whole prefix is reserved,
    // and is a 404 to anyone without the token.
    if (url.pathname.startsWith(EDGE.prefix)) {
      return await serveEdgeContract(request, url);
    }

    // A form submitted before the page had a runtime: the browser posts it
    // to the page's own url, as React wrote it, with the action's id among
    // the fields. The action runs and the page renders with the result -
    // what the guide promises for a form that had to work without
    // javascript. Same-origin, as an action is; anything else that is not
    // a read is not this host's.
    const posted = await formPostOf(request, url);

    if (posted === TOO_LARGE) {
      return new Response(`Form body over ${maxActionBody} bytes`, { status: 413 });
    }

    const formPost = posted;

    if (!formPost && request.method !== "GET" && request.method !== "HEAD") return null;

    // An image, a script, a stylesheet - a browser's /favicon.ico - is never
    // answered by a page. A dynamic route claims nearly every path, so a
    // missing asset under /[team] ran the team's middleware, its backend
    // calls and every layout, to stream a not-found page into an <img>.
    // Decided by what the request says it is for, never by the url's
    // extension: a page may live at /docs/v1.2. A route.ts, above, still
    // answers such a request - an image endpoint is a route, not a page.
    if (forSubresource(request) && matchPage(routes, url)) {
      return new Response("Not found", {
        status: 404,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      });
    }

    // A client saying which build it runs, and it is not this one: its
    // manifest cannot load what this build's payload names - a client
    // component added since is "client reference not found" and the route's
    // error boundary, on a page that worked a click ago. Under a service
    // worker that serves the last build's document first, that is every
    // returning visitor's first navigation after a deploy, not an open tab.
    // A 409 sends the client to load the document instead, from this build.
    const claimed = request.headers.get(HEADER.version);

    if (claimed !== null && claimed !== "" && version && claimed !== version && request.headers.get(HEADER.rsc) !== null) {
      return new Response(null, {
        status: 409,
        headers: withVersion({ "X-RSC-Location": url.pathname + url.search, "Cache-Control": "no-store" }),
      });
    }

    // The page said, after its shell was sent, that this url names nothing.
    // The browser's boundary caught the mark and asks for the not-found page
    // to show where the page was - the same answer a url no route owns gets.
    // After the version check, so a client of another build is sent to load
    // the document instead of being handed a tree its manifest cannot read.
    // Anyone may ask for it: not-found.tsx is public by construction.
    if (request.headers.get(HEADER.notFound) !== null && request.headers.get(HEADER.rsc) !== null) {
      return saidNotFound(request, matchPage(routes, url)?.route.component);
    }

    // One named region of this page, asked for without mutating anything to
    // earn it. What an action invalidated does not come through here — that
    // travels back inside the action's own answer, which is the whole point of
    // marking rather than telling the client to go and ask.
    const revalidating = request.headers.get(HEADER.revalidate);

    if (revalidating !== null && request.headers.get(HEADER.rsc) !== null) {
      return await handleRevalidate(request, url, revalidating);
    }

    // An intercepted navigation renders the page you are already on, with the
    // interceptor dropped into one of its slots — so the modal opens over it
    // and the url changes. Only ever on a client navigation: a hard load has
    // no referer to open over and gets the real page.
    const interceptSlot = request.headers.get(HEADER.intercept);

    if (interceptSlot !== null && request.headers.get(HEADER.rsc) !== null) {
      return await handleIntercept(request, url, interceptSlot);
    }

    // Only now. A frozen page is a whole page, and both requests above ask for
    // something smaller than one: answering a named region with the whole
    // document puts the entire page inside that region, and answering an
    // interception with it replaces the page the modal was opening over.
    const match = matchPage(routes, url);

    // Never in draft mode: what was stored is the published page, and the
    // visitor asked for the one as it is now. Rendered below instead, whole.
    if (options.prerendered && !formPost && !drafting()) {
      // A guarded route can still be frozen: whether the content is the same
      // for everyone, and whether this caller may see it, are different
      // questions. The build answers the first; this answers the second, and
      // only then is the frozen page handed over.
      const refusal = await refuseUnlessAllowed(request, match);

      // Null, as a render that calls notFound() answers: the caller in front
      // serves not-found.tsx with a 404, the same for a guard as for a page.
      if (refusal === RENDER_NOT_FOUND) return saidNotFound(request, match?.route.component);
      if (refusal) return refusal;

      const frozen = await servePrerendered(request, url, match, options.prerendered);

      // A whole page from a file, or a shell of one with the holes rendered
      // now: the header says which. servePrerendered marks the shell.
      if (frozen && !servedFrom.has(frozen)) servedFrom.set(frozen, "stored");

      if (frozen) return frozen;
    }

    if (!match) return null;

    const props = await propsFor(match, request);
    const layouts = match.route.layouts.map((component) => ({
      component,
      props: {},
    }));
    const chain = layoutChain(match.route.layouts, match.params);

    // A payload request says so with a header on the page's own url, so one
    // route serves both the document and the navigation that follows it.
    if (request.headers.get(HEADER.rsc) === null) {
      // Scoped to this render, so two requests redirecting at once cannot read
      // each other's destination.
      return await withRedirect(async (taken, missing) => {
        // Awaited, and that await is the whole design: React resolves this
        // when the SHELL is ready, so a redirect thrown above every Suspense
        // boundary rejects here — before a byte is written, with a status line
        // still available. Nothing is buffered to make that true.
        let htmlStream: ReadableStream;
        // The payload the browser hydrates from: streamed into the document
        // when it goes out as a 200, let go on every other exit.
        let rscPayload: ReadableStream | undefined;
        // A form posted without javascript whose action refused with 429.
        let limit: number | null | undefined;
        const letGo = () => void rscPayload?.cancel().catch(() => {});

        try {
          ({ htmlStream, rscPayload, limit } = formPost
            ? await engine.handleRscFormPost!(
                match.route.component,
                props,
                layouts,
                match.route.loadings,
                match.route.slots,
                {},
                nonces.get(request),
                url.pathname,
                true,
                formPost,
              )
            : await engine.handleRscHtmlStream(
                match.route.component,
                props,
                layouts,
                match.route.loadings,
                match.route.slots,
                {},
                nonces.get(request),
                url.pathname,
                // A route that ships no runtime gets no bootstrap and no segment
                // boundary — the boundary is itself a client component, so leaving
                // it in means no page could ever be JS-free.
                true,
              ));
        } catch (error) {
          // A rejected shell is how a redirect above every boundary arrives:
          // React could not finish the shell, because the component that would
          // have produced it left instead.
          //
          // The scope decides, not the error. React catches what a component
          // threw and re-raises its own — whose message is stripped in
          // production — so testing the caught value for a redirect signal
          // fails exactly where it matters, and the answer is a 500 with the
          // destination sitting in a scope nobody read.
          const refused = taken();

          if (refused) return redirectResponse(formPost ? afterFormPost(refused) : refused, false);

          // The page said this url names nothing. Null rather than a rendered
          // 404: null is already how this host says "not mine", and the caller
          // in front answers it with not-found.tsx and the right status. One
          // path, so a page that calls notFound() and a url that matched no
          // route are indistinguishable to whoever is asking — which is the
          // point of a 404.
          if (currentNotFound(error)) return saidNotFound(request, match.route.component);

          // A guard refusing is not a failed render. Without this a visitor
          // who may not see the page gets a 500, which reads as the
          // application being broken rather than them being turned away —
          // and a host middleware refusal arrives exactly here, because the
          // engine asks before it renders anything.
          const status = refusalStatus(error);

          if (status) return refusedWith(error, status);

          // A form that named an action the build never registered: nothing
          // of this app's, answered as the action endpoint answers it.
          if (formPost && (error as { unknownAction?: boolean } | null)?.unknownAction) return new Response("Not found", { status: 404 });

          throw error;
        }

        const early = taken();

        if (early) {
          letGo();

          return redirectResponse(formPost ? afterFormPost(early) : early, false);
        }

        // Above every boundary, so the shell resolving means the page did not
        // refuse itself. Deeper than that and the shell is already on the wire
        // — the digest carries it to the boundary instead, and the status
        // stays 200 because the status line has gone.
        if (currentNotFound()) {
          letGo();

          return saidNotFound(request, match.route.component);
        }

        // The payload beside the HTML: the browser hydrates from it rather
        // than asking for a second render.
        // A boundary still pending when the shell leaves is swapped in by
        // script. A browser that runs none is sent to ask for the page whole
        // - see whole.ts. Never after a post: asking again would be a GET,
        // and the engine renders a post's answer whole to begin with.
        if (!formPost && !wantsWhole(request.headers)) {
          htmlStream = withNoscriptRefresh(htmlStream, noscriptRefresh(url.pathname + url.search));
        }

        const body = rscPayload
          ? inlineFlight(htmlStream, rscPayload, inlineFlightStart(chain.join(",")))
          : htmlStream;

        const answered = new Response(appendLateRedirect(body, taken, missing, nonces.get(request)), {
          ...(limit !== undefined ? { status: 429 } : {}),
          headers: withVersion({
            ...retryAfter(limit),
            "Content-Type": HTML_TYPE,
            [HEADER.layouts]: chain.join(","),
            // A refused form post is never a payload, and what holds a client
            // after a 429 may read only a few names here. The one that counts
            // is the one a browser's action carries and this post does not:
            // with it, a hold on this form is not a hold on those.
            Vary: limit !== undefined ? HEADER.action : VARY_ON_RSC,
            // The page's second url, for one kind of browser: not one to index.
            ...(askedWithoutScript(request.headers) ? { "X-Robots-Tag": "noindex" } : {}),
            // The answer to a post is the result of something that happened
            // once; nothing may keep it.
            // Rendered for this request, so it may be this visitor's: never
            // public. A guarded one is not kept at all.
            "Cache-Control": formPost
              ? "no-store"
              : isGuarded(match)
                ? PER_CLIENT
                : PER_REQUEST,
          }),
        });

        documents.add(answered);

        return answered;
      });
    }

    const from = sharedDepth(request.headers.get(HEADER.segments), chain);

    // A boot - X-RSC and no segments - of a document served from a pattern
    // shell: the shell was rendered for no url, and the client hydrates
    // this payload against it, so the hooks are told nothing here either
    // and read the browser's url once hydration is done. A navigation to
    // the same url renders for it, as it is client-rendered, not hydrated.
    const boot = request.headers.get(HEADER.segments) === null;
    const pathname =
      boot && (await servedFromPatternShell(url, match)) ? null : url.pathname;

    // Proposed by the host, decided by the engine: an interceptor can force a
    // wider render than the client asked for, so what goes back is the depth
    // that came out, never the one that went in.
    return await withRedirect(async (taken) => {
      let stream: ReadableStream;
      let segmentDepth: number;

      try {
        ({ stream, segmentDepth } = await engine.handleRscStream(
          match.route.component,
          props,
          layouts,
          match.route.loadings,
          match.route.slots,
          {},
          from,
          url.pathname,
          pathname,
        ));
      } catch (error) {
        // Same reasoning as the document path: what the render recorded is
        // reliable, what React re-raised is not.
        const refused = taken();

        if (refused) return redirectResponse(refused, true);

        // Same answer the document path gives, so a client navigating to a
        // url and a browser loading it fresh agree about whether it exists.
        if (currentNotFound(error)) return saidNotFound(request, match.route.component);

        // A payload request is guarded exactly as the document is. Narrowing
        // a request must never narrow what is checked.
        const status = refusalStatus(error);

        if (status) return refusedWith(error, status);
        throw error;
      }

      const early = taken();

      // 204 and a header. A payload request that redirected later than this
      // carries the destination in the error digest instead, and the client's
      // RedirectBoundary performs it.
      if (early) return redirectResponse(early, true);

      return new Response(stream, {
        headers: withVersion({
          "Content-Type": FLIGHT_TYPE,
          [HEADER.segmentDepth]: String(segmentDepth),
          [HEADER.layouts]: chain.join(","),
          Vary: VARY_ON_RSC,
          "Cache-Control": PER_CLIENT,
        }),
      });
    });
  }

  /**
   * A page rendered at build time, if there is one for this url.
   *
   * The payload has to match the depth the client shares, not simply exist.
   * Serving the whole document to a client that already holds the layouts
   * replaces the root — and replacing the root unmounts everything retained
   * behind it, so going back stops restoring what you had.
   */
  /**
   * The shell an edge cache may hold, for a route named by `?url=`.
   *
   * Only ever a build artifact, so there is nothing here that belongs to
   * whoever asked. What it deliberately does NOT return is the postponed
   * state. Next's protocol hands that to the CDN and takes it back on the
   * resume, which makes the resume endpoint parse a blob an attacker can write
   * — the shape of a known denial-of-service against it. Our origin has the
   * file already, so the state never needs to leave.
   *
   * A guarded route is refused outright rather than guarded here. Its shell is
   * not cacheable by a shared cache at all, so handing one to an edge that
   * exists to cache things is an invitation to a mistake nobody would see.
   */
  /**
   * The answer the build stored for this route, if it stored one.
   *
   * Three conditions, each closing a way the stored answer could be wrong:
   *
   * GET or HEAD, because a stored answer to a POST is a stored answer to
   * something that was meant to happen once.
   *
   * No query string. The build answered the bare url, and a route that reads
   * the query would answer differently for every one — so rather than trying
   * to detect that during the probe, anything carrying a query goes to the
   * route itself. A stored answer is for the url it was stored for.
   *
   * No middleware. A guarded route answers differently depending on who is
   * asking, which is the point of the guard; one stored answer served to
   * everyone is how a guard is quietly removed. The build refuses to store one
   * for the same reason, so this is the second of two locks on the same door.
   */
  /**
   * GET /_rsc/health: 200 when this renderer can serve, 503 when its backend
   * does not answer, with the reason. No guards, no cache - a probe asks often
   * and must see now. `backend` is "none" for an app without one.
   */
  async function health(request: Request): Promise<Response> {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed.", { status: 405 });
    }

    const backend = engine.checkBackend ? await engine.checkBackend() : null;
    const ok = backend === null || backend === "ok";

    // Why it is not ready names the app's insides - the backend is down, it
    // refuses the secret - so the reason goes only to a probe holding the
    // host-call secret: the platform that generated it. Not to localhost,
    // which behind a reverse proxy on the same machine is every visitor.
    // Everyone else gets the status, which is all a router needs.
    const told = probeHoldsSecret(request);
    const body = told
      ? { ok, version: version ?? null, backend: backend ?? "none" }
      : { ok };

    return new Response(
      request.method === "HEAD" ? null : JSON.stringify(body),
      {
        status: ok ? 200 : 503,
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      },
    );
  }

  /**
   * Whether a health probe sent this deployment's host-call secret, compared in
   * constant time - or the one it replaced, while RSC_HOST_CALL_SECRET_PREVIOUS
   * still names it, so a rotation fails no probe.
   */
  function probeHoldsSecret(request: Request): boolean {
    return holdsSecret(request, "x-rsc-host-secret", "RSC_HOST_CALL_SECRET", "RSC_HOST_CALL_SECRET_PREVIOUS");
  }

  /** Whether the request's header holds the secret in one of the environment's variables, compared in constant time. */
  function holdsSecret(request: Request, header: string, ...variables: string[]): boolean {
    const given = request.headers.get(header) ?? "";
    let held = false;

    // Every variable is compared, not the first match returned: how long the
    // check takes says nothing about which one held.
    for (const variable of variables) {
      const expected = (typeof process === "undefined" ? undefined : process.env[variable]) ?? "";

      // An unset secret matches nothing, the empty string included.
      if (expected === "" || given.length !== expected.length) continue;

      let differ = 0;

      for (let i = 0; i < expected.length; i++) differ |= expected.charCodeAt(i) ^ given.charCodeAt(i);

      held = held || differ === 0;
    }

    return held;
  }

  async function frozenApi(
    request: Request,
    url: URL,
    api: MatchedApiRoute,
  ): Promise<Response | null> {
    if (isGuarded(api) || drafting()) return null;

    return await storedAnswer(request, url);
  }

  /**
   * A stored answer for this url, if the build wrote one: a route.ts's, or a
   * file the build wrote with no route behind it - the sitemap it writes
   * when the app has no sitemap.ts.
   */
  async function storedAnswer(request: Request, url: URL): Promise<Response | null> {
    if (!options.prerendered) return null;
    if (request.method !== "GET" && request.method !== "HEAD") return null;

    const storedName = apiKey(url.pathname);
    const stored = await options.prerendered(storedName);

    if (stored === null) return null;

    let frozen: FrozenApiResponse;

    try {
      frozen = JSON.parse(stored) as FrozenApiResponse;
    } catch {
      // A file this host wrote and cannot read back is a bug, not a request
      // to answer badly. Falling through runs the route, which is correct.
      return null;
    }

    // The build said whether this route's answer depends on the query. A route
    // that never awaited searchParams gives the same answer whatever is on the
    // end of the url — which matters more than it sounds, because every
    // ?utm_source= and ?fbclid= would otherwise miss the stored answer.
    //
    // Defaulting to varying when the field is absent: a file written by an
    // older build did not record this, and serving it for every query would be
    // guessing on the unsafe side.
    if (url.search && frozen.varies !== false) return null;

    const answer = new Response(request.method === "HEAD" ? null : frozen.body, {
      status: frozen.status,
      headers: withVersion(Object.fromEntries(frozen.headers)),
    });

    servedFrom.set(answer, "stored");
    storedAs.set(answer, storedName);

    return answer;
  }

  /**
   * A page's shell, by the rule the page endpoint applies: a PPR page, on a
   * route with no guard, whose shell the build wrote for this url or for its
   * pattern. Anything else is a 404 - the same pages edgeShells leaves out of
   * the marker, so the list and the origin cannot disagree.
   */
  async function shellAt(
    pathname: string,
    read: NonNullable<RscHostOptions["prerendered"]>,
  ): Promise<string | Response> {
    // Matched from the url asked for, never from anything else the caller sent.
    const route = matchRoute(routes, pathname);

    if (!route) return new Response("No such page", { status: 404 });

    if (isGuarded(route)) {
      return new Response("This route is not edge-cacheable", { status: 404 });
    }

    const key = storedKeyFor(pathname, route);

    if (key === null) return new Response("No such page", { status: 404 });

    const shell =
      (await read(`${key}.ppr.html`)) ??
      (await read(`${patternKey(route.route)}.ppr.html`));

    return shell ?? new Response("No shell for this page", { status: 404 });
  }

  /**
   * Finish a shell for the visitor this request belongs to.
   *
   * The whole security question lives here, because the holes are the part a
   * guard exists to protect — the shell is chrome, and everything private is
   * behind the boundaries this fills in. So it runs exactly the guard chain the
   * page itself would, derived from the url and nothing else, against the
   * cookies and headers the caller actually sent.
   *
   * Which means an edge worker must forward the visitor's request, not make one
   * of its own. A resume asked for with no cookies is an anonymous visitor and
   * gets an anonymous answer.
   */
  async function resumeAt(
    request: Request,
    target: URL,
    read: NonNullable<RscHostOptions["prerendered"]>,
  ): Promise<Response> {
    const pathname = target.pathname;
    const route = matchRoute(routes, pathname);

    if (!route) return new Response("No such page", { status: 404 });

    // The holes render for the visitor's url, not for this endpoint's: a
    // component reading the search params would otherwise find `?url=…`.
    // Absolute, as the request's own url is: searchParams() parses it whole.
    return await withUrl(target.href, async () => {
      const key = storedKeyFor(pathname, route);

      if (key === null) return new Response("No such page", { status: 404 });

      const pattern = patternKey(route.route);

      let shellKey: string | null = null;

      if ((await read(`${key}.ppr.html`)) !== null) shellKey = key;
      else if ((await read(`${pattern}.ppr.html`)) !== null) shellKey = pattern;

      // Read from our own artifacts. Never from the request body — that is
      // the difference between this and the protocol it is modelled on.
      const state =
        shellKey === null ? null : await read(`${shellKey}.postponed.json`);

      if (state === null)
        return new Response("Nothing to resume", { status: 404 });

      // Under a policy the holes' scripts run only by the nonce the edge put
      // in the page's policy. Without one they would be refused in the
      // browser, so they are refused here, where the edge can see it.
      const nonce = policy ? edgeNonceOf(request) : undefined;

      // Checked before the route's middleware runs, and only once the path is
      // a shell: a resume for any other path is a 404 with or without a
      // nonce, so a 400 always means an edge that failed to send one.
      if (policy && !nonce) {
        return new Response(`A resume under a Content-Security-Policy needs the ${EDGE.nonce} the page's policy names`, {
          status: 400,
        });
      }

      // The same refusal the document would get, before a byte of the holes
      // is rendered. Nothing below runs for a caller this turns away.
      const refusal = await refuseUnlessAllowed(request, route);

      if (refusal === RENDER_NOT_FOUND) return new Response("Not found", { status: 404 });
      if (refusal) return refusal;

      if (!engine.handleRscResume) {
        return new Response("This engine cannot resume", { status: 500 });
      }

      const { htmlStream } = await engine.handleRscResume(
        route.route.component,
        route.params,
        route.route.layouts.map((component) => ({ component, props: {} })),
        route.route.loadings,
        route.route.slots,
        {},
        JSON.parse(state),
        nonce,
        shellKey === key ? pathname : "",
        pathname,
      );

      // Carries the build version so a caller holding a cached shell can tell
      // that it no longer belongs to this origin. A shell from an older build
      // does not make the resume fail — it replays against slots that have
      // moved and React falls back to client rendering, silently and for
      // good. Nothing else would ever report it.
      return new Response(htmlStream, {
        headers: withVersion({
          "Content-Type": HTML_TYPE,
          // Rendered for whoever asked. Never cacheable.
          "Cache-Control": PER_CLIENT,
          ...(edgeMarkerRead ? { [EDGE.build]: edgeMarkerRead.build } : {}),
        }),
      });
    });
  }

  /**
   * The edge contract's two endpoints, for a platform's edge. They exist only
   * for a caller holding the EDGE_TOKEN the platform set: unset, missing or
   * wrong, everything under /_edge/ is a 404, as if there were nothing here -
   * so an app is safe wherever it runs, and only the platform can ask.
   *
   * A page the marker lists as static goes whole, `complete`; a shell goes
   * with an empty `state`, since the resume reads its own from the build and
   * ignores the body. Both answers name the build in Edge-Build.
   */
  async function serveEdgeContract(request: Request, url: URL): Promise<Response> {
    const answer = await edgeContractAnswer(request, url);

    // Every answer here depends on the token, a 404 included: stored by a
    // cache in between, one would be served to callers with the wrong token
    // or none - and a stored 404 would hide a real page from the edge.
    try {
      answer.headers.set("Cache-Control", "private, no-store");
      return answer;
    } catch {
      return new Response(answer.body, {
        status: answer.status,
        headers: { ...Object.fromEntries(answer.headers), "Cache-Control": "private, no-store" },
      });
    }
  }

  /** Whether the edge mints a nonce per response: `Edge-Accept: nonce`. */
  function acceptsNonce(request: Request): boolean {
    return (request.headers.get(EDGE.accept) ?? "")
      .split(",")
      .some((token) => token.trim().toLowerCase() === "nonce");
  }

  /**
   * The nonce the edge minted, when it is one: base64 or base64url of at
   * least 128 bits, bounded at 128 characters, as the shared contract pins it
   * (an edge sends 16 bytes, padded: 24). Anything else is no nonce, never a
   * guess.
   */
  function edgeNonceOf(request: Request): string | undefined {
    const nonce = request.headers.get(EDGE.nonce)?.trim() ?? "";

    return /^[A-Za-z0-9+/_-]{22,128}={0,2}$/.test(nonce) ? nonce : undefined;
  }

  async function edgeContractAnswer(request: Request, url: URL): Promise<Response> {
    const missing = new Response("Not found", { status: 404 });
    const read = options.prerendered;

    if (!read || !holdsSecret(request, EDGE.token, EDGE.tokenEnv)) return missing;

    const marker = await edgeMarker(read);

    if (!marker) return missing;

    const { build } = marker;

    if (url.pathname === EDGE.pagePath && (request.method === "GET" || request.method === "HEAD")) {
      const asked = url.searchParams.get("path");
      const pathname = contractPathname(asked, url);

      if (pathname === null) return missing;

      // Whole only for a path the marker names, and only from the document
      // the build stored for it; anything else is a shell or nothing.
      const complete = marker.static.has(asked!);

      // A shell under a policy needs a nonce for its holes, which only an
      // edge that mints one per response can give it. Any other edge would
      // send the placeholder as it is, and the holes would be refused.
      const edgeNonce = !complete && policy !== undefined;

      if (edgeNonce && !acceptsNonce(request)) return missing;

      const found = complete ? await pageAt(pathname, read) : await shellAt(pathname, read);

      if (found instanceof Response) return found;

      // A shell's holes are moved into place by script, so it carries the
      // tag that sends a browser running none to this path's whole answer,
      // as the renderer's own copy does - see whole.ts. Written here, not by
      // the build, because a pattern's shell is stored for no url and this
      // is the first place that knows one: the edge keeps the answer per
      // path. Not per query, which is not known yet: an edge serves a shell
      // only to a url whose query is empty or campaign tags, and the second
      // load goes without those. The marked url has a query of its own, so
      // no edge answers it from its cache.
      const html = !complete && found.includes(PENDING_BOUNDARY) ? found + noscriptRefresh(pathname) : found;

      // The page's policy with its own hashes, as the app sends it - and for
      // a shell, the placeholder where the edge puts the nonce it mints.
      const headers: Record<string, string> = policy
        ? {
            ...pageHeaders,
            [policyName]: policyValue(policy, {
              hashes: await hashesOfFile(`edge|${asked}`, html),
              nonce: edgeNonce ? EDGE.noncePlaceholder : null,
            }),
          }
        : { ...pageHeaders };

      // A static page's Cache-Control, as its document goes out from here:
      // the host's, which wins over the app's on the document too. Without it the
      // edge's copy went out with none, and a browser or a cache behind the
      // edge kept it by heuristic. Always REVALIDATE: a guarded page, the one
      // whose document is PER_CLIENT, never goes whole (pageAt answers 404). A
      // shell's document is the resumed one, rendered per request, so a shell
      // names none.
      if (complete) {
        for (const name of Object.keys(headers)) {
          if (name.toLowerCase() === "cache-control") delete headers[name];
        }

        headers["Cache-Control"] = REVALIDATE;
      }

      return new Response(
        request.method === "HEAD"
          ? null
          : JSON.stringify({
              v: 2,
              build,
              html,
              state: "",
              ...(complete ? { complete: true } : {}),
              ...(edgeNonce ? { nonce: EDGE.noncePlaceholder } : {}),
              // What the page itself goes out with, so the edge's copy does too.
              ...(Object.keys(headers).length ? { headers } : {}),
            }),
        {
          headers: {
            "Content-Type": "application/json",
            // Fixed for the build, so no ETag. And never stored on the way:
            // it was answered only for the token, and a cache between the
            // edge and here would hand it to callers without one.
            "Cache-Control": "private, no-store",
            [EDGE.build]: build,
          },
        },
      );
    }

    if (url.pathname === EDGE.resumePath && request.method === "POST") {
      const raw = url.searchParams.get("url");
      const at = raw === null ? -1 : raw.indexOf("?");
      const pathname = contractPathname(at === -1 ? raw : raw!.slice(0, at), url);

      if (pathname === null) return missing;

      return await resumeAt(request, new URL(pathname + (at === -1 ? "" : raw!.slice(at)), url.origin), read);
    }

    return missing;
  }

  /**
   * A static page's whole document, as the build stored it. The marker lists
   * no guarded page, and this checks again rather than trusting the list:
   * a document handed to an edge is served to everyone.
   */
  async function pageAt(
    pathname: string,
    read: NonNullable<RscHostOptions["prerendered"]>,
  ): Promise<string | Response> {
    const route = matchRoute(routes, pathname);
    const key = route && !isGuarded(route) ? storedKeyFor(pathname, route) : null;
    const html = key === null ? null : await read(`${key}.html`);

    return html ?? new Response("No such page", { status: 404 });
  }

  /**
   * The marker, which the build wrote beside the pages as well as into
   * .output - its build is not the client's id this host sends a browser,
   * which a server-only change keeps (see edgeBuildId), and its static list
   * is what may go whole.
   */
  async function edgeMarker(
    read: NonNullable<RscHostOptions["prerendered"]>,
  ): Promise<{ build: string; static: Set<string> } | null> {
    if (edgeMarkerRead) return edgeMarkerRead;

    try {
      const marker = JSON.parse((await read(EDGE.storedMarker)) ?? "null") as { build?: string; static?: string[] } | null;

      if (marker?.build) edgeMarkerRead = { build: marker.build, static: new Set(marker.static ?? []) };
    } catch {
      // A marker this build wrote and cannot read back: no edge, not a guess.
    }

    return edgeMarkerRead;
  }

  /**
   * A contract path - absolute and decoded once - as the pathname this host
   * matches, or null for one that would not survive the trip unchanged: a
   * dot segment, a query or fragment inside it, an encoded slash.
   */
  function contractPathname(path: string | null, base: URL): string | null {
    if (!path || !path.startsWith("/")) return null;

    const pathname = new URL(path, base.origin).pathname;

    try {
      return decodeURIComponent(pathname) === path ? pathname : null;
    } catch {
      return null;
    }
  }

  async function servePrerendered(
    request: Request,
    url: URL,
    route: MatchedRoute | null,
    source: NonNullable<RscHostOptions["prerendered"]>,
  ): Promise<Response | null> {
    const key = storedKeyFor(url.pathname, route);

    if (key === null) return null;

    const read = async (name: string) => await source(name);

    // Before anything else: a route that only redirects was frozen as the
    // redirect itself, so there is no page under this url and never will be.
    const frozenRedirect = await read(`${key}.redirect.json`);

    if (frozenRedirect !== null) {
      const to = JSON.parse(frozenRedirect) as {
        status: number;
        location: string;
      };

      return redirectResponse(to, request.headers.get(HEADER.rsc) !== null);
    }

    if (request.headers.get(HEADER.rsc) === null) {
      // A frozen page first; then a shell, under this url or under the route's
      // pattern. Nothing in a shell varies by param, so one shell serves every
      // url its route matches — which is the only way a route whose urls were
      // never listed gets anything frozen at all.
      const whole = await read(`${key}.html`);

      // A whole page is finished. Nothing to resume, nothing to render.
      if (whole !== null) {
        const response = new Response(whole, {
          headers: withVersion({
            "Content-Type": HTML_TYPE,
            Vary: VARY_ON_RSC,
            // A guarded page is still stored - the content is the same for
            // everyone allowed to see it - but it is never public: the guard
            // ran for this visitor, and no cache between may answer the next.
            "Cache-Control": isGuarded(route) ? PER_CLIENT : REVALIDATE,
          }),
        });

        // Its head is in hand, so its fonts are too. Read once per file.
        let found = hintsByKey.get(key);

        if (!found) {
          found = criticalAssetsOf(whole);
          hintsByKey.set(key, found);
        }

        hinted.set(response, found);
        storedAs.set(response, `${key}.html`);
        documents.add(response);

        if (policy) hashedAs.set(response, await hashesOfFile(`${key}.html`, whole));

        return response;
      }

      // Then a shell, under this url or under the route's pattern. Which of the
      // two answered is tracked, because the state that resumes it sits beside
      // the file that was found rather than beside the url that was asked for.
      let shellKey: string | null = null;
      let shell = await read(`${key}.ppr.html`);

      if (shell !== null) {
        shellKey = key;
      } else if (route) {
        const pattern = patternKey(route.route);

        shell = await read(`${pattern}.ppr.html`);

        if (shell !== null) shellKey = pattern;
      }

      if (shell === null || shellKey === null) return null;

      const state = await read(`${shellKey}.postponed.json`);

      // Written by the build that froze the shell, and read here for the
      // one question that matters: was it this build?
      //
      // A postponed state names the components React must find when it
      // replays - and a name is whatever that build's minifier assigned.
      // Resumed against another build's bundle, the same component answers
      // to something else: "Expected the resume to render <J> in this slot
      // but instead it rendered <J2>", and every hole falls to the client,
      // which arrives as a page that looks finished and does nothing. The
      // two names in that message are the fingerprint - one component,
      // two builds.
      //
      // How the two drift apart in practice: a Docker layer, a CI cache or
      // a volume that keeps a previous .output while the server bundle is
      // rebuilt. The shell is still correct html, so it is still served -
      // only the resume is refused, and the page is rendered whole instead.
      // Proven unfinishable by an earlier request in this process.
      if (unresumable.has(shellKey)) return null;

      const meta = await read(`${shellKey}.ppr-meta.json`);
      const frozenBy = meta === null ? null : (JSON.parse(meta) as { version?: string | null }).version ?? null;

      if (state !== null && version && frozenBy && frozenBy !== version) {
        console.warn(
          `[rsc-kit] The stored shell for ${url.pathname} was built by ${frozenBy}, and this server is ${version}. ` +
            "Resuming it would replay one build's tree against another's components, so the page is being rendered " +
            "whole instead. Rebuild the prerendered output with the server bundle - a cached .output is the usual cause.",
        );

        return null;
      }

      // A crawler is answered with the finished page, rendered now: a shell
      // has gone out with its 200 before its holes know whether the page
      // exists. See crawler.ts.
      // And so is a browser that runs no script, which the shell sent back
      // to ask - see whole.ts.
      if (wantsWhole(request.headers)) return null;

      // A shell with no state cannot be finished by anyone. It was frozen with
      // its fallbacks showing and there is no record of what came next, so
      // serving it would be serving a page that stays on its loading state for
      // good. Fall through and render the page now instead.
      if (state === null || !engine.handleRscResume || !route) return null;

      // A shell stored for the pattern was frozen with a placeholder for
      // every param - the build had no url to render for - and the tree
      // above its holes was shaped by those. Handing the real ones back
      // here renders a different tree wherever anything branches on a
      // param above a boundary, and React refuses to line the slots up:
      // "Expected the resume to render <X> in this slot but instead it
      // rendered <Y>", every hole client-rendered, a production page that
      // arrives inert. So the resume gets the shape the shell had, and the
      // values go to the holes through `params`.
      const forShape =
        shellKey === key
          ? route.params
          : Object.fromEntries(Object.keys(route.params).map((name) => [name, PARAM_PLACEHOLDER]));

      // In a render scope, so a notFound() in a hole is recorded for the
      // stream's end - see lateNoindex.
      let missing = () => false;
      const resume = engine.handleRscResume;
      const { htmlStream, replayed, rscPayload } = await withRedirect((_, said) => {
        missing = said;

        return resume(
          route.route.component,
          forShape,
          // Empty props, because that is what the build passed. Resuming replays
          // the tree against the slots the shell left, and React matches those by
          // key — so an argument that differs from the frozen render at all is a
          // tree that "doesn't match", and every boundary falls back to the
          // client instead of being filled here.
          route.route.layouts.map((component) => ({ component, props: {} })),
          route.route.loadings,
          route.route.slots,
          {},
          JSON.parse(state),
          // React's scripts that move each hole into place are written now,
          // for this request, so they carry its nonce.
          nonces.get(request),
          // A shell found under the route's pattern was frozen for no particular
          // url, so it was rendered with no page key. Handing one over now would
          // key the tree differently from the one being resumed.
          shellKey === key ? url.pathname : "",
          // But the url itself, for the hooks: the holes are rendered for it.
          url.pathname,
          route.params,
        );
      });

      // A shell stored for the pattern has no title of the page's: its
      // generateMetadata streamed under its own boundary, the probe left that
      // a hole, and the resume fills it with the real one. Nothing is looked
      // up before the shell leaves.
      //
      // The shell first, then whatever the resume writes. React's own script
      // travels with the resumed segments and moves them into place, so this is
      // a plain concatenation and the holes land without hydration.
      // The payload, streamed with the holes; declared straight after the
      // shell, which is whole, because the runtime it imports may load
      // before the holes' first flush. Only a shell with a runtime to read it.
      const inline = rscPayload && shell.includes("<script") ? inlineFlight(htmlStream, rscPayload) : null;

      if (!inline) void rscPayload?.cancel().catch(() => {});

      const resumed = inline ?? htmlStream;
      const body = new ReadableStream({
        async start(controller) {
          // One chunk, not three: a compressor flushes on every chunk, and
          // each flush is paid on every request.
          controller.enqueue(
            new TextEncoder().encode(
              shell +
                // A stored shell has holes by definition, filled by script.
                (shell.includes(PENDING_BOUNDARY) ? noscriptRefresh(url.pathname + url.search) : "") +
                (inline ? inlineFlightStart(layoutChain(route.route.layouts, route.params).join(",")) : ""),
            ),
          );

          const reader = resumed.getReader();

          try {
            while (true) {
              const { done, value } = await reader.read();

              if (done) break;

              controller.enqueue(value);
            }

            if (missing()) controller.enqueue(new TextEncoder().encode(lateNoindex(nonces.get(request))));
          } finally {
            controller.close();

            // React reports a refused replay as the stream ends. The page
            // that just went out has holes the browser will fill; the next
            // request for this shell does not have to repeat that.
            if (replayed && !replayed() && !unresumable.has(shellKey)) {
              unresumable.add(shellKey);
              console.warn(
                `[rsc-kit] The stored shell for ${shellKey} cannot be finished by this server: React found different ` +
                  "components in the slots it recorded, so its holes were left to the browser. Pages under it will be " +
                  "rendered whole from now on. A replay matches a slot by component name, so something renamed a " +
                  "component between the build and this server - a bundler run over the build's output, or code that " +
                  "renders a different component above a <Suspense> than it did at build.",
              );
            }
          }
        },
      });

      const withHoles = new Response(body, {
        headers: withVersion({
          "Content-Type": HTML_TYPE,
          Vary: VARY_ON_RSC,
          // The shell is cacheable; this response is not. It carries the holes,
          // which were rendered for whoever asked.
          "Cache-Control": PER_CLIENT,
        }),
      });

      servedFrom.set(withHoles, "shell");
      documents.add(withHoles);

      // The shell's own scripts by hash, the holes' by the nonce.
      if (policy) hashedAs.set(withHoles, await hashesOfFile(`${shellKey}.ppr.html`, shell));

      // The shell's head is the document's head; its fonts are known too.
      let found = hintsByKey.get(shellKey);

      if (!found) {
        found = criticalAssetsOf(shell);
        hintsByKey.set(shellKey, found);
      }

      hinted.set(withHoles, found);

      return withHoles;
    }

    // Only the document is ever served frozen for a shell. The payload is what
    // fills it in, and it has to be rendered now — answering with a frozen one
    // would hand back the same fallbacks the shell already shows, and the page
    // would never finish loading.

    const meta = await read(`${key}.meta.json`);

    // Both or neither: without the chain there is no way to know which depth a
    // payload is for, and guessing means handing the client a segment for a
    // boundary it does not have.
    if (meta === null) return null;

    // By identity, as the client holds it: the stored file names the layouts,
    // and the url says which values they were rendered for.
    const chain = layoutChain((JSON.parse(meta).layouts ?? []) as string[], route?.params ?? {});
    const shared = sharedDepth(request.headers.get(HEADER.segments), chain);

    // The variant for exactly this depth, or the whole document. Anything else
    // would be a payload for a boundary the client is not holding.
    const variant =
      shared > 0 ? await read(storedPayloadName(key, shared)) : null;
    const payload = variant ?? (await read(storedPayloadName(key)));

    if (payload === null) return null;

    // As cacheable as the document it boots: the same build-time bytes for
    // everyone, unless a guard above the route decides who may have them.
    // Marked no-store, the service worker refused to keep it, and a
    // precached page rendered offline and never hydrated - the markup was
    // there and the payload it boots from was not.
    const guarded = isGuarded(route);

    const answer = new Response(payload, {
      headers: withVersion({
        "Content-Type": FLIGHT_TYPE,
        [HEADER.segmentDepth]: String(variant ? shared : 0),
        [HEADER.layouts]: chain.join(","),
        Vary: VARY_ON_RSC,
        "Cache-Control": guarded ? PER_CLIENT : REVALIDATE,
      }),
    });

    storedAs.set(answer, storedPayloadName(key, variant ? shared : 0));

    return answer;
  }

  /**
   * The middleware of a route, or null to go ahead.
   *
   * Used wherever a render can be reached without the engine running the chain
   * itself: a page served from disk, and an interception, which renders a
   * component the route table did not choose.
   *
   * Asked before anything is read or rendered — the answer to a refusal must
   * not be a page that has already been fetched.
   */
  async function refuseUnlessAllowed(
    request: Request,
    match: MatchedRoute | null,
    // An action's redirect is answered as a payload's is, whatever it asked for.
    action = false,
  ): Promise<Response | typeof RENDER_NOT_FOUND | null> {
    // hostMiddleware as well as the engine's own. A page served from disk
    // never touches the engine, so a route guarded only by the host would be
    // handed over without anyone being asked — the guard would hold right up
    // until the build froze the page, then silently stop.
    if (!match) return null;

    if (!isGuarded(match)) return null;

    // A route that declares middleware and an engine that cannot run it is not
    // "no middleware" — it is a check that silently does not happen. Refusing
    // is the only safe reading, and it names the cause rather than serving the
    // guarded page. Reachable when a host runs a bundle built by an older
    // plugin, where the export did not exist.
    if (!engine.runRouteMiddleware) {
      return new Response(
        "This route declares middleware, and the engine cannot run it. " +
          "Rebuild the app against the current @rsc-kit/core.",
        { status: 500 },
      );
    }

    const asPayload = action || request.headers.get(HEADER.rsc) !== null;

    return await withRedirect(async (taken) => {
      try {
        await engine.runRouteMiddleware!(
          match.route.component,
          await propsFor(match, request),
        );
      } catch (error) {
        const refused = taken();

        if (refused) return redirectResponse(refused, asPayload);

        // notFound() from a guard: this caller is to be told there is no such
        // page, as a render that called it would tell them. It escaped as an
        // error here, while the same guard answered 404 on a page rendered
        // per request - the check held until the build stored the page.
        if (currentNotFound(error)) return RENDER_NOT_FOUND;

        // A visitor who may not see this page has not caused a server
        // error. Answering 500 makes a guarded route indistinguishable from
        // a broken one, in the logs and to the person looking at it.
        const status = refusalStatus(error);

        if (status) return refusedWith(error, status);

        throw error;
      }

      const refused = taken();

      return refused ? redirectResponse(refused, asPayload) : null;
    });
  }

  async function handleRevalidate(
    request: Request,
    url: URL,
    target: string,
  ): Promise<Response> {
    if (!engine.handleRscRevalidate) {
      return new Response("This build cannot revalidate", { status: 501 });
    }

    const match = matchPage(routes, url);

    if (!match) return new Response("No such page", { status: 404 });

    // Scoped like the render paths: a guard above the target may refuse, and
    // that refusal is an answer rather than a failure.
    return await withRedirect(async (taken) => {
      let rscPayload: string;

      try {
        // A refresh a change triggered names the change. Tabs asking about
        // the same change, on the same url, ask for the same thing - which a
        // shared section answers with one render. Keyed on the versions as
        // the engine reads them, never on the header's text - see
        // sharedChange() - and on the host the page was routed for.
        const changedBy = request.headers.get(HEADER.changedBy);
        // Never a draft: that render is this visitor's alone.
        const change = changedBy && !drafting() ? await sharedChange(changedBy) : null;
        const share = change ? url.host + url.pathname + url.search + " " + change : undefined;

        ({ rscPayload } = await engine.handleRscRevalidate!(
          target,
          pageContext(match, await propsFor(match, request)),
          share,
        ));
      } catch (error) {
        const refused = taken();

        if (refused) return redirectResponse(refused, true);

        throw error;
      }

      const refused = taken();

      if (refused) return redirectResponse(refused, true);

      return new Response(rscPayload, {
        headers: withVersion({
          "Content-Type": FLIGHT_TYPE,
          // Echoed so the client can tell which region it is holding.
          [HEADER.revalidate]: target,
          Vary: VARY_ON_RSC,
          "Cache-Control": "private, no-store",
        }),
      });
    });
  }

  async function handleIntercept(
    request: Request,
    url: URL,
    slot: string,
  ): Promise<Response> {
    const intercept = matchIntercept(routes, url.pathname, slot);

    if (!intercept)
      return new Response("No interceptor for this url", { status: 404 });

    // The guards of the route being intercepted, before anything is rendered.
    //
    // An interceptor exists to show the same resource as the route it stands in
    // for — a modal over /orders/[id] shows that order. So it has to be behind
    // the same checks, and nothing else in this path runs them: the engine is
    // handed the interceptor component, which the route table did not choose
    // and whose middleware chain is keyed off manifest().routes, where an
    // interceptor does not appear.
    //
    // Derived from the url, never from X-RSC-Referer. The referer is a header
    // the caller writes, and guarding by it means the caller picks the guard.
    const intercepted = matchPage(routes, url);

    // Nothing to guard means nothing to serve. A url that matches an
    // interceptor but no route has no middleware chain to consult, so there is
    // no way to know whether this caller may see it — and an interceptor
    // stands in for a route, so a url with no route behind it is not a page
    // anyone was entitled to open a modal over.
    if (!intercepted) return new Response("No such page", { status: 404 });

    const refusal = await refuseUnlessAllowed(request, intercepted);

    if (refusal === RENDER_NOT_FOUND) return new Response("Not found", { status: 404 });
    if (refusal) return refusal;

    const from = refererUrl(request, url);
    const under = from ? matchPage(routes, from) : null;

    // Without a page to open over there is nothing to intercept: render the
    // interceptor on its own rather than answering with the wrong page.
    const component = under ? under.route.component : intercept.component;
    const props = under ? await propsFor(under, request) : intercept.params;
    const chain = under ? under.route.layouts : [];
    // Compared and sent by identity; see layoutChain.
    const held = under ? layoutChain(under.route.layouts, under.params) : [];
    const slots = under ? under.route.slots : {};
    const loadings = under ? under.route.loadings : [];

    // The interceptor alone, when there is a page to open it over and this
    // build can render a region on its own.
    //
    // Re-rendering the page underneath would put the modal on screen at the
    // cost of rebuilding everything below the layout that declares the slot —
    // so opening a modal from a half-filled form throws the form away. The
    // page beneath is already mounted and correct; only the slot is new.
    if (under && engine.handleRscRevalidate) {
      const { rscPayload } = await engine.handleRscRevalidate(slot, {
        component: under.route.component,
        // The target's params, not the page's: a modal for /posts/hello opened
        // from /feed is about hello.
        props: intercept.params,
        layouts: [],
        loadings: [],
        // Named as the slot so the renderer finds it there, but pointing at
        // the interceptor rather than the default this route would otherwise
        // fill it with.
        parallelSlots: { [slot]: intercept.component },
      });

      return new Response(rscPayload, {
        headers: withVersion({
          "Content-Type": FLIGHT_TYPE,
          // Says what this payload is, so the client puts it in the slot
          // instead of treating it as a segment of the page.
          [HEADER.revalidate]: slot,
          Vary: VARY_ON_RSC,
          // Per-client by construction: which region this is was chosen by a
          // request header, so a shared cache has nothing useful to key on.
          "Cache-Control": "private, no-store",
        }),
      });
    }

    const { stream, segmentDepth } = await engine.handleRscStream(
      component,
      props,
      chain.map((layout) => ({ component: layout, props: {} })),
      loadings,
      slots,
      {},
      sharedDepth(request.headers.get(HEADER.segments), held),
      retentionKey(url.pathname, slot),
    );

    return new Response(stream, {
      headers: withVersion({
        "Content-Type": FLIGHT_TYPE,
        [HEADER.segmentDepth]: String(segmentDepth),
        [HEADER.layouts]: held.join(","),
        Vary: VARY_ON_RSC,
        "Cache-Control": PER_CLIENT,
      }),
    });
  }

  /**
   * Run an api route's middleware, and answer instead of it if one refuses.
   *
   * Separate from the page version because the answer is different. A caller
   * that is not a browser gets a status rather than a redirect to a login page
   * it cannot render — a fetch would follow the 302 and hand back the login
   * HTML as though it were the api's answer.
   */
  async function refuseApiUnlessAllowed(
    request: Request,
    api: {
      route: { name: string; middleware?: string[]; hostMiddleware?: string[] };
      params: Record<string, string>;
    },
  ): Promise<Response | null> {
    if (!isGuarded(api)) return null;

    // A route that declares middleware and an engine that cannot run it is not
    // "no middleware" — it is a check that silently does not happen.
    if (!engine.runRouteMiddleware) {
      return new Response(
        "This route declares middleware, and the engine cannot run it. " +
          "Rebuild the app against the current @rsc-kit/core.",
        { status: 500 },
      );
    }

    return await withRedirect(async (taken) => {
      try {
        await engine.runRouteMiddleware!(api.route.name, api.params);
      } catch (error) {
        // A redirect is a refusal here. Where it was going is told rather than
        // followed, so a client can decide for itself.
        const redirected = taken();

        if (redirected) return apiRedirect(request, redirected);

        // notFound() from a guard: no such endpoint, for this caller.
        if (currentNotFound(error)) return new Response("Not found", { status: 404 });

        // A visitor who may not use this endpoint has not caused a server
        // error, and answering 500 makes a guarded route indistinguishable
        // from a broken one. Null means the middleware threw something that is
        // not a refusal, which is a real fault and says so.
        const status = refusalStatus(error);

        if (status === null) throw error;

        return new Response(status === 401 ? "Unauthorized" : "Forbidden", {
          status,
        });
      }

      const redirected = taken();

      if (redirected) return apiRedirect(request, redirected);

      return null;
    });
  }

  /**
   * A guard's redirect on a route.ts, answered for whoever asked.
   *
   * A browser that navigated here - followed a link to the route, typed the
   * url - is sent on with a real Location; a 401 would show it "Unauthorized"
   * over a page it cannot see. Code that fetched the route is told instead:
   * fetch follows a Location on its own and would hand back the login page's
   * html as the endpoint's answer, so it gets the 401 with the destination in
   * a header, and decides for itself.
   */
  function apiRedirect(request: Request, to: Redirection): Response {
    if (isNavigation(request)) return redirectResponse(to, false);

    return new Response("Unauthorized", {
      status: 401,
      headers: { "X-RSC-Redirect": to.location },
    });
  }

  async function handleQuery(
    request: Request,
    url: URL,
  ): Promise<Response | null> {
    if (!engine.handleQuery) return unknownId();

    // The header is the only way here, and the reason is CSRF as much as
    // routing. A GET carrying no unusual header is a SIMPLE request: any page
    // anywhere can trigger one with <img src="/orders?_rsc_query=…"> and it
    // goes out with the visitor's cookies - and is a page load, not a read.
    // This header is not CORS-safelisted, so a browser preflights it and
    // nothing here answers a preflight: the protection a POST carrying
    // X-RSC-Action has.
    const id = url.searchParams.get(HEADER.queryId);
    const args = url.searchParams.get(HEADER.queryArgs);

    if (!id || args === null)
      return new Response("Missing id or args", { status: 400 });

    // Enforced here as well as in the client, because the limit is what keeps
    // an attacker from making this endpoint decode megabytes of their payload
    // per request.
    if (url.search.length > MAX_QUERY)
      return new Response("Query too large", { status: 414 });

    // The page it was read from decides first whether this visitor may read
    // here at all, and the engine answers only the queries that page reads
    // (actionRoutes.ts), so another page's url is no way around its guard.
    const match = matchPage(routes, url);
    const refusal = await refuseUnlessAllowed(request, match, true);

    if (refusal === RENDER_NOT_FOUND) return new Response("Not found", { status: 404 });
    if (refusal) return refusal;

    const answered = await engine.handleQuery(id, args, match?.route.component ?? "");

    // Unknown id, registered-but-not-a-query and a query of another page's
    // are the same answer on purpose.
    if (!answered) return unknownId();

    // The read refused. Answered as a status with the message in the body, so
    // the fetcher rejects with something a person can read — a failure rendered
    // into a 200 would reach the browser as React's opaque error instead.
    if (!("stream" in answered)) {
      return new Response(
        JSON.stringify({ message: answered.message, errors: answered.errors, refusal: answered.refusal }),
        {
          status: answered.status,
          headers: withVersion({
            "Content-Type": "application/json",
            "Cache-Control": PER_CLIENT,
          }),
        },
      );
    }

    return new Response(answered.stream, {
      headers: withVersion({
        "Content-Type": FLIGHT_TYPE,
        "Cache-Control": answered.cacheControl,
        // The answer is narrowed by who is asking whenever a read touches the
        // session, and the request that carries that is the cookie. Without
        // this a shared cache keyed on the url alone hands one visitor
        // another's answer — for any query that opted out of no-store.
        // And the header, though the url already differs from the page's:
        // the same url without it is the page.
        Vary: "Cookie, " + HEADER.query,
      }),
    });
  }

  async function handleAction(request: Request, url: URL): Promise<Response> {
    // Present: the only way here is a POST that carries it.
    const actionId = request.headers.get(HEADER.action)!;

    // The body travels as application/octet-stream so a host that parses
    // multipart cannot consume it first; its real type rides in a header.
    const body = await readBodyUpTo(request, maxActionBody);

    if (body === null) {
      return new Response(`Action body over ${maxActionBody} bytes`, {
        status: 413,
      });
    }

    const contentType =
      request.headers.get(HEADER.contentType) ?? "text/plain;charset=UTF-8";

    // The page it was posted to is the page it was invoked from: anything the
    // action invalidates is re-rendered against it, and its middleware - the
    // engine's and the host's - decides first whether this visitor may act
    // here at all. The engine then answers only the actions this page shows
    // (actionRoutes.ts), so another page's url is no way around it.
    const match = matchPage(routes, url);
    const refusal = await refuseUnlessAllowed(request, match, true);

    if (refusal === RENDER_NOT_FOUND) return new Response("Not found", { status: 404 });
    if (refusal) return refusal;

    const page = match
      ? pageContext(match, await propsFor(match, request), url.pathname, pageHref(request, url))
      : undefined;

    // Scoped to this action: revalidate() called anywhere inside it, at any
    // depth, marks here and nowhere else — two requests can be in flight and
    // marking is per-request state. And redirect(): the guide says "throw
    // from the action and the client follows it", and the client does
    // follow an X-RSC-Redirect on an action's response — but the signal the
    // throw raises was never caught here, so every login that redirected
    // after signing in was a 500. Caught, it is the instruction the client
    // already knows how to read.
    return await withRedirect(async (redirected) => {
      let stream: ReadableStream;
      let limit: number | null | undefined;
      let marked: () => string[] = () => [];

      try {
        ({ stream, limit } = await withRevalidation((taken) => {
          marked = taken;

          return engine.handleAction(actionId, body, contentType, page, taken);
        }));
      } catch (error) {
        const to = redirected();

        // What it revalidated before redirecting goes with the redirect:
        // dropped, revalidate('all') then redirect() left every layout as it
        // was, and the one way to ask for them did nothing.
        if (to) return redirectResponse(to, true, marked());

        // An id the build never registered: nothing of this app's, said the
        // way a url nothing owns is.
        if ((error as { unknownAction?: boolean } | null)?.unknownAction) return unknownId();

        throw error;
      }

      // Refused with 429: answered as one, so whatever is in front can see a
      // rate limit - the payload is still the body, and the client decodes
      // it whatever the status. Vary, because a page's actions all post to its
      // url: something that holds a client after a 429 holds this action
      // alone, not signing out with signing in.
      return new Response(stream, {
        ...(limit !== undefined ? { status: 429 } : {}),
        headers: withVersion({
          "Content-Type": "text/x-component; charset=utf-8",
          ...(limit !== undefined ? { Vary: HEADER.action, ...retryAfter(limit) } : {}),
        }),
      });
    });
  }
}

