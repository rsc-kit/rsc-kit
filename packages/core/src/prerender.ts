// Rendering pages at build time, for a JavaScript host.
//
// The engine does the rendering; this decides what to render and what to do
// with the result. Two decisions, and both are easy to get subtly wrong:
//
// Which urls exist — a route with no params is one url, a route with params is
// however many `generateStaticParams` returns, and a route with params that
// declares none cannot be prerendered at all.
//
// Whether a page can be frozen — asked by rendering it, never declared. The
// shell probe replaces the host global with a promise that never resolves, so
// a page that reaches for request data suspends and says so by doing it. A
// page that simply takes too long says so by not finishing.
//
// The file layout matches the one Laravel writes, so both hosts serve the same
// shapes and anything that reads them works for either.

import type { ManifestRoute, RouteManifest } from "./manifest.js";
import { withRedirect } from "./redirect.js";
import { withCache } from "./cache.js";
import {
  cacheTagsRead,
  keepTagsAtBuild,
  requestFallbacks,
  requestReadBy,
  requestReadWhere,
  requestWasRead,
  withRequest,
} from "./request.js";
import { buildAnswerer, withBuildCalls } from "./buildScope.js";
import { watchNondeterminism, whileRendering } from "./nondeterminism.js";

/** What a prerenderer needs from the built bundle, beyond serving a request. */
/**
 * How long the root-fallback diagnostic waits before answering.
 *
 * Short on purpose: the question is whether anything painted, not what. See
 * the call site.
 */
const ROOT_FALLBACK_BUDGET_MS = 200;

/**
 * How many routes render at once.
 *
 * Each is a full React render, so this trades memory and CPU for wall time.
 * The gain flattens almost immediately — measured on a twelve-route example:
 * 10.2 s sequential, 4.1 s at four, 4.0 s at six, 4.0 s at twelve, beyond
 * which one route's own serial chain is the floor.
 *
 * Four rather than six because the difference between them is inside the
 * noise, and the smaller number leaves room for whatever else is running.
 * A build is rarely the only thing on a machine — it shares CI with other
 * jobs, and it shares a laptop with the test suite that renders its own
 * fixtures, where six was enough to turn a two-second budget into a timeout.
 */
const DEFAULT_PRERENDER_CONCURRENCY = 4;

/**
 * How many routes may be in flight at all, working or waiting.
 *
 * A route whose render has gone quiet gives its slot back and waits out the
 * rest of its budget beside the others (see the loop). Waiting costs a timer,
 * not a core, but each is still a render held in memory, so there is a
 * ceiling - high enough that a build is never queued behind its own waits.
 */
const PRERENDER_IN_FLIGHT_LIMIT = 256;

/**
 * The client components the engine itself puts around every page when the
 * bootstrap is on - the segment and slot boundaries, the title, the pathname
 * provider, the error boundary. They are in every payload, they are not the
 * app's, and a render without the bootstrap does not insert them. Anything
 * else in the list is the app's, and needs the runtime.
 */
const RUNTIME_OWN = new Set([
  "DefaultRouteError",
  "DocumentTitle",
  "LoadingBoundary",
  "PathnameProvider",
  "RouteErrorBoundary",
  "SegmentBoundary",
  "SlotBoundary",
]);

/**
 * The one line the bootstrap would have run for the worker, for a document
 * stored without a bootstrap. Same timing as the runtime's: after load, so
 * it competes with nothing the first visit needs. A page whose document has
 * no closing body tag is left alone.
 */
const WORKER_REGISTRATION =
  "<script>'serviceWorker'in navigator&&addEventListener('load',function(){navigator.serviceWorker.register('/sw.js').catch(function(){})})</script>";

/**
 * Every `<link rel="stylesheet">` whose source the reader answers for,
 * replaced by a `<style>` holding it. A link the reader declines - too big,
 * or not the build's - is left as it was.
 *
 * A page that hydrates keeps the link as well, turned to `media="print"`.
 * React looks its stylesheets up by `link[rel="stylesheet"][href]` and, not
 * finding one, inserts it - fetching the file it was just spared, and
 * holding a navigation that needs it until it lands. Kept for print, the
 * link is what React finds; the browser fetches it at the lowest priority
 * without blocking a paint, and never applies it to the screen, so the
 * cascade is the `<style>`'s alone.
 */
export function withInlineStylesheets(
  html: string,
  read: (href: string) => string | null,
  hydrates = false,
): string {
  return html.replace(/<link\b[^>]*\brel="stylesheet"[^>]*>/g, (tag) => {
    const href = /\bhref="([^"]+)"/.exec(tag)?.[1];
    // A link with a media query of its own applies only sometimes; inlined,
    // it would apply always.
    const css = href && !/\bmedia=/.test(tag) ? read(href) : null;

    if (css === null) return tag;
    if (!hydrates) return `<style>${css}</style>`;

    return `<style>${css}</style>` + tag.replace(/\s*\/?>$/, ' media="print">');
  });
}

export function withWorkerRegistration(html: string): string {
  const at = html.lastIndexOf("</body>");

  return at === -1
    ? html
    : html.slice(0, at) + WORKER_REGISTRATION + html.slice(at);
}

export interface PrerenderEngine {
  manifest?(): RouteManifest;
  /**
   * A route.ts, answered. Optional: a bundle built before api routes existed
   * has none, and the build then simply stores no route.
   */
  handleApiRoute?(
    name: string,
    request: Request,
    params: Record<string, string>,
    allow: string,
  ): Promise<Response>;
  /** `params` are the values the layouts above have chosen; a bundle that predates them ignores the argument. */
  getStaticParams?(component: string, params?: Record<string, string>): Promise<Record<string, string>[] | null>;
  handleRscPprShell(
    component: string,
    props?: Record<string, unknown>,
    layouts?: { component: string; props: Record<string, unknown> }[],
    loadings?: string[],
    parallelSlots?: Record<string, string>,
    pageKey?: string,
    /** How long to render before taking what has flushed. Defaults to the full budget. */
    budgetMs?: number,
    /** Whether rpc() is answered for whoever asked. False at build, which has the build's own answers (buildScope.ts). */
    canReachHost?: boolean,
    /**
     * Called once, when the render has stopped producing anything and is only
     * waiting. The budget still runs; this is so the caller can start other
     * work meanwhile. An engine built before this existed never calls it.
     */
    onQuiet?: () => void,
  ): Promise<{
    shellHtml: string;
    timedOut: boolean;
    usedDynamicApis: boolean;
    /**
     * The host calls this render made, by name.
     *
     * So the build can say which one kept the page from being frozen rather
     * than only that something did. Optional: an engine built before this
     * existed reports nothing, and the line is printed without a reason.
     */
    dynamicBecause?: string[];
    error?: string;
    /**
     * Where the render stopped, when it stopped — React's own resumable state.
     *
     * Null when the page finished, which is the same thing as `timedOut` being
     * false. An engine built before this existed returns undefined, and the
     * shell is then served the way it always was: holes filled by the client
     * after hydration rather than resumed at the origin.
     */
    postponed?: unknown;
    /**
     * Anything that failed while producing the shell, including a rejection a
     * Suspense boundary caught.
     *
     * Such a rejection never reaches the caller: React keeps the fallback and
     * the render finishes, so without this a page whose data source was
     * unreachable looked complete and its loading state was frozen as a
     * finished page.
     */
    renderFailure?: string;
  }>;
  handleRsc(
    component: string,
    props?: Record<string, unknown>,
    callbackSocket?: string | null,
    layouts?: { component: string; props: Record<string, unknown> }[],
    loadings?: string[],
    parallelSlots?: Record<string, string>,
    from?: number,
    pageKey?: string,
    bootstrap?: boolean,
    /**
     * Whether rpc() is answered for whoever asked.
     *
     * False during a build, which asks the backend itself (buildScope.ts): a
     * call that needs a visitor, or any call when there is no backend to ask,
     * suspends and is reported, instead of resolving to undefined and being
     * stored holding it.
     */
    canReachHost?: boolean,
  ): Promise<{
    body: string;
    rscPayload: string;
    clientComponents: string[];
    /** A server action is in the tree - a form or a client prop - so a runtime is needed to submit it. */
    serverReferences?: boolean;
    usedDynamicApis?: boolean;
  }>;
  handleRscPayload(
    component: string,
    props?: Record<string, unknown>,
    layouts?: { component: string; props: Record<string, unknown> }[],
    loadings?: string[],
    parallelSlots?: Record<string, string>,
    from?: number,
    pageKey?: string,
  ): Promise<{ rscPayload: string }>;
}

export interface PrerenderOptions {
  engine: PrerenderEngine;
  /**
   * The app has a service worker. A page stored without the bootstrap has
   * nothing to register it, so one line is put in its place - the worker is
   * for the second visit, and a visitor who lands on such a page first should
   * still get one.
   */
  serviceWorker?: boolean;
  /**
   * A stylesheet's source, by the href the document links it with, or null
   * to leave the link alone. A page stored without the runtime has nothing
   * to hydrate, so its stylesheet can be inlined into the document rather
   * than fetched before the first paint - one request and a round trip off
   * the critical path. The build passes a reader that answers only for small
   * files; a page with the runtime keeps its link, because React expects to
   * find it in the DOM.
   */
  stylesheet?: (href: string) => string | null;
  /**
   * Where the output goes, as a sink rather than a directory.
   *
   * `writeTo` in `@rsc-kit/core/files` is the one for a disk, which is what a
   * build normally wants. A function because the read side is one — a host
   * that supplies a reader should be able to supply the matching writer —
   * and because a test can hand it a Map instead of a temp directory.
   */
  write: (name: string, contents: string) => Promise<void> | void;
  /** The route table. Defaults to the one the bundle carries. */
  manifest?: RouteManifest;
  /**
   * Props for a page at build time.
   *
   * There is no request here, which is the point: anything a page needs that
   * only a request can supply is exactly what makes it un-freezable. Defaults
   * to the url params alone.
   */
  props?: (
    route: ManifestRoute,
    params: Record<string, string>,
  ) => Record<string, unknown>;
  /**
   * How many routes to render at once. Defaults to 4; 1 renders sequentially.
   *
   * Counts renders doing work. One that has gone quiet - waiting out the
   * budget on something that may never answer - steps aside for the next, so
   * a slow query already in flight can overlap with new ones. Worth lowering
   * when the pages talk to something that will not enjoy many concurrent
   * callers — a local database, a rate-limited API.
   */
  concurrency?: number;
  /** Identifies the build in what gets written, so a stale page can be spotted. */
  version?: string;
  /** Called as each url is decided, for build output. */
  onResult?: (result: PrerenderResult) => void;
}

/** What React says when a server component hands the browser something it cannot send. */
const UNSENDABLE =
  /Functions cannot be passed directly to Client Components|Event handlers cannot be passed to Client Component props|Client Functions cannot be passed|Classes or other objects with methods|Only plain objects(?:, and a few built-ins,)? can be passed to Client Components/;

/** What a runtime says when the other end was not there. */
const UNREACHABLE =
  /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|Unable to connect|fetch failed|getaddrinfo|connection (?:refused|terminated|timed out)/i;

/** A backend that failed a call the build made, or went away during one. */
const HOST_CALL = /Host call "|rpc\("[^"]*"\) failed: |The backend's build process /;

/**
 * What to do about routes that threw while the build rendered them, by what
 * they threw. One answer used to be printed for all of them - make what the
 * page needs reachable from the build - and an app missing a "use client" was
 * sent to look at whether its backend was running.
 */
export function renderFailureAdvice(failures: readonly { url: string; reason: string | null }[]): string {
  const of = (kind: (reason: string) => boolean) => failures.filter((f) => kind(f.reason ?? ""));
  const unsendable = of((reason) => UNSENDABLE.test(reason));
  const backend = of((reason) => HOST_CALL.test(reason));
  const unreachable = of((reason) => !UNSENDABLE.test(reason) && !HOST_CALL.test(reason) && UNREACHABLE.test(reason));
  const other = of((reason) => !UNSENDABLE.test(reason) && !HOST_CALL.test(reason) && !UNREACHABLE.test(reason));
  const names = (routes: typeof failures) => routes.map((f) => f.url).join(", ");
  const advice: string[] = [];

  if (unsendable.length > 0) {
    advice.push(
      `${names(unsendable)}: a server component passed a client component something the browser\n` +
        "can't be sent: a function, or an object that isn't plain data. The error above names\n" +
        "the prop. If it belongs in the browser - an event handler, or the function inside a\n" +
        '<Form> - put "use client" at the top of the file that writes it. If it runs on the\n' +
        'server, make it a "use server" action. An object: pass its fields instead.',
    );
  }

  if (backend.length > 0) {
    advice.push(
      `${names(backend)}: the backend failed a call the build made. The build asks it what rpc()\n` +
        "answers, so data that is the same for everyone is stored with the page. Give the build\n" +
        "what the backend needs - its database, its environment. Or put `await connection()`\n" +
        "before the call: that part renders per request, and the rest of the page is still\n" +
        "stored. `hostManifest: { calls: false }` in rscKit({}) stops the build asking at all.",
    );
  }

  if (unreachable.length > 0) {
    advice.push(
      `${names(unreachable)}: the build couldn't reach something the page reads. Prerendering runs your\n` +
        "app, so a database or an API it calls has to be running and reachable while you build.\n" +
        "Or put `await connection()` before the read: that part renders per request, and the\n" +
        "rest of the page is still stored.",
    );
  }

  if (other.length > 0) {
    advice.push(
      `${names(other)}: the page threw the error above while it rendered, and would for a visitor too\n` +
        "unless it needs something only a running server has. If it does, put\n" +
        "`await connection()` before that read: that part renders per request, and the rest\n" +
        "of the page is still stored.",
    );
  }

  return advice.join("\n\n");
}

/**
 * The build's refusal to store a route it cannot answer ahead of time.
 *
 * Thrown rather than reported, because the alternative is a category: a bucket
 * of routes that quietly render per request, which is where the slow ones go
 * to be forgotten. Every route is either stored or has said it will not be.
 */
export class NotPrerenderable extends Error {
  public readonly routes: PrerenderResult[];

  constructor(routes: PrerenderResult[]) {
    // Two different problems arrive here, and the advice for one is useless for
    // the other. A page that reads the request above every boundary needs a
    // boundary; a page whose render threw needs whatever it was reaching for.
    // A revalidate page is refused for its own reason - what it read cannot
    // be kept for everyone - and the way out is not a boundary.
    const kept = routes.filter((r) => r.revalidate);
    const threw = routes.filter((r) =>
      !r.revalidate && r.reason?.startsWith("could not be rendered"),
    );
    const unpaintable = routes.filter(
      (r) => !r.revalidate && !r.reason?.startsWith("could not be rendered"),
    );

    const advice: string[] = [];

    if (kept.length > 0) {
      advice.push(
        "These export revalidate, so the build renders each one and serves that copy to\n" +
          "every visitor until it is revalidate seconds old:\n\n" +
          kept.map((r) => `  ${r.url} — ${r.reason}`).join("\n") +
          "\n\n" +
          KEPT_ADVICE,
      );
    }

    if (unpaintable.length > 0) {
      advice.push(
        "These read request data — params, headers, cookies, or the host — above\n" +
          "every Suspense boundary, so nothing can paint without it:\n\n" +
          unpaintable
            .map((r) => `  ${r.url} — ${r.reason ?? "nothing to paint"}`)
            .join("\n") +
          "\n\nPut the part that waits inside <Suspense>, or add a loading.tsx beside\n" +
          "the page, so there is something to store while the rest arrives.",
      );
    }

    if (threw.length > 0) {
      advice.push(
        "These failed while rendering:\n\n" +
          threw.map((r) => `  ${r.url} — ${r.reason}`).join("\n") +
          "\n\n" +
          renderFailureAdvice(threw) +
          // The host call is the one read a build with no backend to ask never
          // has to make. When it has one, the calls are the reads.
          (!buildAnswerer() && threw.some((r) => UNREACHABLE.test(r.reason ?? "") && !UNSENDABLE.test(r.reason ?? ""))
            ? "\n\nReaching for data through the host — `await rpc(...)` — avoids this\n" +
              "entirely: the build stubs that call, so the page freezes a shell\n" +
              "without the data being available."
            : ""),
      );
    }

    super(
      "Some routes could not be prerendered.\n\n" + advice.join("\n\n") + "\n",
    );
    this.name = "NotPrerenderable";
    this.routes = routes;

    // Not enumerable: Vite prints an error's own properties under its stack,
    // and this list is the message again, as an object dump.
    Object.defineProperty(this, "routes", { value: routes, enumerable: false });
  }
}

/**
 * What a revalidate page the build refused can do about it. Two ways out,
 * because there are two reasons a page lands here: it belongs to one visitor,
 * or it belongs to the server it runs on.
 */
export const KEPT_ADVICE =
  "A page that is different for each visitor cannot be kept for all of them: take revalidate\n" +
  "off and put `await connection()` where it reads, and it renders per request. A page whose\n" +
  "output depends on where it runs - an environment variable the server sets, a database or\n" +
  "a backend only the server can reach - can skip the build with `export const prerender = false`:\n" +
  "it is rendered on its first visit instead, then kept as before.";

/** What a revalidate page's build copy says about itself, beside it. */
export interface KeptAtBuildMeta {
  /** Seconds it is fresh for, from builtAt. */
  revalidate: number;
  /** When its render started, in ms: its Age counts from here. */
  builtAt: number;
  /** The tags of every cache() answer it used: a version newer than builtAt is a change it has not seen. */
  tags: string[];
  /** The build that wrote it, which is the only one that may serve it. */
  version: string | null;
  /** The layouts it was rendered under, outermost first: which payload variant fits a client. */
  layouts: string[];
  component: string;
}

/**
 * The build copy of a revalidate page: its document, its payload whole
 * (depth 0) or for a client holding `depth` layouts, and its meta.
 *
 * `.isr` and never `.html` or `.flight` alone: those are a frozen page, served
 * as they are until the next deploy, and this copy is only good for as long
 * as its revalidate. One spelling, for the build that writes these and the
 * host that reads them.
 */
/**
 * Whether this build renders revalidate pages at all. RSC_PRERENDER_REVALIDATE=0
 * leaves every one to its first visit: for a host whose one build serves many
 * deployments - previews, every app made from a template - where a page that
 * reads its environment would otherwise carry the build's values into all of
 * them until each refreshed. The page's own `prerender = false` says it for one
 * page; this says it for the build, so no author has to remember.
 */
export function renderRevalidateAtBuild(): boolean {
  return process.env.RSC_PRERENDER_REVALIDATE !== "0";
}

export function keptAtBuildName(key: string, what: "html" | "meta" | number): string {
  if (what === "html") return `${key}.isr.html`;
  if (what === "meta") return `${key}.isr.json`;

  return what > 0 ? `${key}.isr.seg${what}.flight` : `${key}.isr.flight`;
}

export interface PrerenderResult {
  url: string;
  component: string;
  /**
   * frozen — the whole page is on disk.
   * kept — a revalidate page, rendered whole into a copy served until it is
   *   revalidate seconds old, then refreshed like any page the engine keeps.
   * shell — the chrome is on disk and the rest is rendered per request.
   * blocked — nothing could be stored. Fails the build.
   * error — the render itself failed, or the build refused what it produced.
   *
   * dynamic — answered per request, and correctly so. An api route; or a
   *   revalidate page the build could not render for everyone without
   *   failing it - no backend to ask, a redirect, notFound() - which is then
   *   rendered on its first visit and kept from there, as before.
   *
   * There is no such outcome for a PAGE. A page that cannot be stored has its
   * boundary in the wrong place, and the fix is to move it — not to declare
   * the problem away, which is how the slow ones get forgotten. An api route
   * has no boundary to move: it either depends on the request or it does not,
   * and depending on it is the ordinary case rather than a mistake.
   */
  type: "frozen" | "kept" | "shell" | "blocked" | "error" | "dynamic";
  reason: string | null;
  /**
   * The page's revalidate, when it has one: its outcome is the kept copy's,
   * never a frozen page's. Absent for every other route.
   */
  revalidate?: number;
  /**
   * Something worth knowing that is not a failure.
   *
   * The one that matters: a page whose only boundary is the root loading.tsx.
   * It is stored, so the build has nothing to refuse — but the fallback that
   * caught it belongs to the whole app rather than to this page, and every
   * page in the app shows the same thing while this one's data arrives.
   */
  warning?: string;
  /** A fact about how it was stored that is neither a reason nor a warning. */
  note?: string;
}

/**
 * What stands in for a param the build has no value for.
 *
 * A pattern shell is rendered once for every url its route matches, so
 * every param is this. The resume uses it too - the tree above the holes
 * has to be the one the shell froze; see the host.
 */
export const PARAM_PLACEHOLDER = "_";

/**
 * The file name a route's shell is stored under, with params standing in for
 * themselves: /posts/[slug] → posts/_slug_.
 *
 * A shell contains nothing that varies by param — everything that does is
 * behind a boundary the client fills — so one shell serves every url the
 * route matches, including the ones the app never listed.
 */
export function patternKey(route: ManifestRoute): string {
  const parts = route.segments.map((s) =>
    s.type === "static" ? s.value : `_${s.value}_`,
  );

  return parts.join("/") || "index";
}

/** Close a document the render was aborted in the middle of. */
export function closeDocument(html: string): string {
  let out = html;

  if (!/<\/body>/i.test(out) && /<body/i.test(out)) out += "</body>";
  if (!/<\/html>/i.test(out) && /<html/i.test(out)) out += "</html>";

  return out;
}

/**
 * The file name a url is stored under: / → index, /a/b → a/b.
 *
 * Refuses a key that could leave the directory it is written into. The input is
 * whatever generateStaticParams() returned — typically slugs from a database or
 * a CMS — so a record named `../../../../etc/cron.d/x` is an arbitrary file
 * write on the build machine with content the same record influences.
 *
 * Checked here rather than in the writer, because the writer is supplied by the
 * host: `writeTo` on disk does the obvious thing, but a KV or edge binding has
 * no notion of a parent directory and no reason to look for one.
 */
/**
 * The key, showing only the marks that actually appear above it.
 *
 * Wording follows Next's build output deliberately. Most people arriving here
 * have read that legend already, and inventing a second vocabulary for the same
 * three states costs them a translation for nothing.
 */
export function legend(results: { type: string }[]): string {
  const has = (type: string) => results.some((r) => r.type === type);
  const lines: string[] = [];

  if (has("frozen")) {
    lines.push("  \u25CB  (Static)             prerendered as static content");
  }

  if (has("kept")) {
    lines.push("  \u21BB  (ISR)                prerendered, then refreshed every revalidate seconds");
  }

  if (has("shell")) {
    lines.push(
      "  \u25D0  (Partial Prerender)  prerendered as static HTML with dynamic server-streamed content",
    );
  }

  if (has("dynamic")) {
    lines.push("  \u0192  (Dynamic)            server-rendered on demand");
  }

  if (has("error") || has("blocked")) {
    lines.push(
      "  \u2717  (Failed)             did not render, or painted nothing — the build stops here",
    );
  }

  return lines.join("\n");
}

/**
 * How much JavaScript a route makes the browser download.
 *
 * Gzipped, because that is what crosses the wire — uncompressed bytes are a
 * number nobody is served.
 *
 * A real per-route figure only because client components are chunked per
 * module. Grouped the way plugin-rsc groups them by default, every route in an
 * app loads every client component and this column is one number repeated down
 * the page.
 */
export function clientJsSize(bytes: number): string {
  if (bytes === 0) return "no js";

  const kb = bytes / 1000;

  return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} kB`;
}

/**
 * The paragraph a mark cannot hold.
 *
 * "dynamic — called rpc(\"getUser\")" says what happened and not why the build
 * could not simply make the call, which is the first thing someone asks when a
 * page they expected to be static is not. The backend is running; the build is
 * not talking to it.
 *
 * Printed once under the summary rather than beside each route: an app where
 * every page reads from the backend would otherwise repeat the same paragraph
 * forty times.
 */
export function notes(
  results: { type?: string; reason?: string | null }[],
): string {
  const said = (text: string) => results.some((r) => r.reason?.includes(text));
  const parts: string[] = [];

  // Every route not frozen, all for one reason, is the shape a read in the
  // root layout leaves: one cookies() in a header component and nothing on
  // the site can be stored. The build cannot see which component read it -
  // only that every page did - so it says what that usually means.
  const pages = results.filter(
    (r) => r.type && r.type !== "error" && r.type !== "blocked",
  );
  const reasons = new Set(pages.map((r) => r.reason ?? ""));

  if (
    pages.length > 1 &&
    !pages.some((r) => r.type === "frozen" || r.type === "kept") &&
    reasons.size === 1
  ) {
    const [reason] = reasons;

    parts.push(
      `  Every route: ${reason}. When one read reaches every page it is usually\n` +
        "  in the root layout - a header reading the session, a locale from a cookie.\n" +
        "  Move that read into the component that needs it, under a <Suspense>, and\n" +
        "  the rest of the site can freeze around it.",
    );
  }

  if (said("rpc(")) parts.push(rpcNote());

  return parts.join("\n\n");
}

function rpcNote(): string {
  if (buildAnswerer()) {
    return (
      "  The build asked the backend what rpc() answers. What is the same for everyone is\n" +
      "  stored; a call that read the visitor - named in brackets - streams, so whoever\n" +
      "  asks is answered for themselves.\n" +
      "\n" +
      "  A stored answer is kept until the next build. If it should be read per request\n" +
      "  instead, say so with await connection(), or export const revalidate = 60."
    );
  }

  return (
    "  This build has no backend to ask. rpc() suspends instead of answering, so a page\n" +
    "  that reads through one ships a shell and finishes for whoever asks.\n" +
    "\n" +
    "  With hostManifest, and a backend that answers build calls, the data that is the\n" +
    "  same for everyone is stored instead. If a page should be per request whatever the\n" +
    "  build can ask, say so with await connection()."
  );
}

/** What a stored page holds of the backend's, for its line in the build. */
export function storedAnswers(calls: string[]): string {
  return `${calls.join(", ")} answered at build time, and stored`;
}

/**
 * The one-line tally under the legend, in the legend's own words.
 */
export function summary(results: { type: string }[]): string {
  const count = (type: string) => results.filter((r) => r.type === type).length;
  const parts: string[] = [];

  if (count("frozen")) parts.push(`${count("frozen")} static`);
  if (count("kept")) parts.push(`${count("kept")} isr`);
  if (count("shell")) parts.push(`${count("shell")} partial prerender`);
  if (count("dynamic")) parts.push(`${count("dynamic")} dynamic`);
  if (count("error") + count("blocked"))
    parts.push(`${count("error") + count("blocked")} failed`);

  return parts.join(", ") || "nothing to store";
}

/**
 * The stored payload for a page, whole or for a client already holding the
 * first `depth` layouts. One spelling, because the prerender writes these, the
 * host reads them and an export copies them, and a name that differed in one
 * place would be a variant nobody is ever served.
 */
export function storedPayloadName(key: string, depth = 0): string {
  return depth > 0 ? `${key}.seg${depth}.flight` : `${key}.flight`;
}

export function pathKey(url: string): string {
  // Trimmed by hand: the regex this was, /^\/+|\/+$/, is quadratic on a run
  // of slashes, and it runs on every request's path.
  let start = 0;
  let end = url.length;

  while (start < end && url.charCodeAt(start) === 47) start++;
  while (end > start && url.charCodeAt(end - 1) === 47) end--;

  const key = url.slice(start, end) || "index";

  if (key.split("/").some((segment) => segment === ".." || segment === ".")) {
    throw new Error(
      "Refusing to store " +
        JSON.stringify(url) +
        ": the path leaves the output directory. " +
        'A url segment came from generateStaticParams() or a route param and contains "..".',
    );
  }

  return key;
}

/**
 * Substitute params into a route's segments to get a concrete url.
 *
 * A param is one segment, so a value carrying a slash is not a deeper url — it
 * is a value that was never a single segment. A catch-all is the exception and
 * is spelled as one in the route.
 */
export function urlFor(
  route: ManifestRoute,
  params: Record<string, string>,
): string {
  const parts = route.segments.map((segment) => {
    if (segment.type === "static") return segment.value;

    const value = params[segment.value] ?? "";

    if (segment.type !== "catchAll" && /[/\\]/.test(value)) {
      throw new Error(
        "The " +
          segment.value +
          " param is " +
          JSON.stringify(value) +
          ", which is not one url " +
          "segment. A value with a slash in it has to be a catch-all route, or be encoded.",
      );
    }

    return value;
  });

  return "/" + parts.filter((p) => p !== "").join("/");
}

/**
 * Every url this build should attempt, and the params each was built from.
 *
 * A parameterised route that declares no `generateStaticParams` yields
 * nothing — not an error: rendering on demand is a legitimate answer, and the
 * alternative is guessing at slugs the app never listed.
 */
/** Stand-in values for a route whose real urls were never listed. */
function placeholders(route: ManifestRoute): Record<string, string> {
  const params: Record<string, string> = {};

  for (const segment of route.segments) {
    if (segment.type !== "static") params[segment.value] = PARAM_PLACEHOLDER;
  }

  return params;
}

/**
 * The param sets the route's layouts and page list between them, outermost
 * first: each is asked once per set the ones above it produced, and what it
 * returns is added to that set - so app/[locale]/layout.tsx lists the locales
 * and a page beneath it, given { params: { locale } }, lists that locale's
 * slugs. Null when none of them declares a list.
 */
async function listedParams(
  route: ManifestRoute,
  engine: PrerenderEngine,
): Promise<Record<string, string>[] | null> {
  let sets: Record<string, string>[] | null = null;

  for (const component of [...route.layouts, route.component]) {
    const parents: Record<string, string>[] = sets ?? [{}];
    const next: Record<string, string>[] = [];
    let declared = false;

    for (const parent of parents) {
      const own = (await engine.getStaticParams?.(component, parent)) ?? null;

      // One that declares none says so on the first ask, and asking again
      // for the next parent would say the same.
      if (!own) break;

      declared = true;
      for (const params of own) next.push({ ...parent, ...params });
    }

    if (declared) sets = next;
  }

  if (!sets) return null;

  // A page that lists whole param sets of its own under a layout that also
  // lists produces each url once per parent; one is enough.
  const seen = new Set<string>();

  return sets.filter((params) => {
    const url = urlFor(route, params);

    if (seen.has(url)) return false;
    seen.add(url);

    return true;
  });
}

export async function urlsToBuild(
  manifest: RouteManifest,
  engine: PrerenderEngine,
): Promise<
  { route: ManifestRoute; params: Record<string, string>; url: string }[]
> {
  const entries: {
    route: ManifestRoute;
    params: Record<string, string>;
    url: string;
  }[] = [];

  for (const route of manifest.routes) {
    const parameterised = route.segments.some((s) => s.type !== "static");

    // A revalidate page is rendered here into a copy served until it is N
    // seconds old, then refreshed - not frozen until the next deploy. Unless
    // it said `export const prerender = false`, and is left to its first
    // visit. A guarded one is left there too: the build has no visitor to
    // run a guard for, and host middleware keeps every answer private. And a
    // [param] route only for the urls it lists: a shell for the pattern is
    // no copy of any one page, so the rest render on first visit, as in Next.
    // A static export has no server to refresh one, and leaves them out.
    if ((route.revalidate ?? 0) > 0) {
      if (route.prerender === false || manifest.build?.output === "export" || !renderRevalidateAtBuild()) continue;
      if ((route.middleware?.length ?? 0) > 0 || (route.hostMiddleware?.length ?? 0) > 0) continue;
      if (parameterised && !route.staticParams) continue;
    }

    if (!parameterised) {
      entries.push({ route, params: {}, url: urlFor(route, {}) });
      continue;
    }

    // A route that lists no urls still gets one attempt, with placeholder
    // params, so it can ship a shell. Nothing in a shell varies by param.
    if (!route.staticParams) {
      entries.push({
        route,
        params: placeholders(route),
        url: urlFor(route, placeholders(route)),
      });
      continue;
    }

    const sets = await listedParams(route, engine);

    // Null means the route declares none, so it is rendered on demand. An
    // empty array means the app looked and there is nothing to build — both
    // produce no files, and only one of them is a mistake to warn about.
    if (!sets) continue;

    for (const params of sets) {
      entries.push({ route, params, url: urlFor(route, params) });
    }
  }

  return entries;
}

export async function prerender(
  options: PrerenderOptions,
): Promise<PrerenderResult[]> {
  const { engine, write, version } = options;
  const manifest = options.manifest ?? engine.manifest?.();

  if (!manifest) {
    throw new Error(
      "No route table. Pass `manifest`, or build with a plugin version that embeds one.",
    );
  }

  const entries = await urlsToBuild(manifest, engine);
  const results: PrerenderResult[] = new Array(entries.length);

  // Rendered a few at a time rather than one after another.
  //
  // Most of a build is this loop, and most of this loop is waiting: a page
  // whose shell is decided by a two-second budget spends two seconds doing
  // nothing while the next page waits its turn. Nothing here is shared between
  // routes — the probe's stand-in host is held in async context, so concurrent
  // renders cannot see each other's — which is what makes overlapping them
  // safe, and was not true until it was scoped.
  //
  // Bounded, because each one is a full React render: unbounded would turn a
  // large site into as many concurrent renders as it has pages.
  //
  // Results are placed by index, so what a build reports does not depend on
  // which page happened to finish first.
  //
  // The bound is on renders doing work, not on renders waiting. A page with a
  // hole the build can never fill - a cookie, a pattern's params, a host call -
  // sits out the whole budget with nothing left to do, and holding a slot for
  // that queued every such page behind four others doing the same: 574 of
  // them took 294 s, of which the rendering was about four. So a render that
  // goes quiet hands its slot back and keeps its budget, and the waits
  // overlap. What a page is classified as does not change - it is given
  // exactly as long as before - only what else runs while it waits.
  const concurrency = Math.max(
    1,
    options.concurrency ?? DEFAULT_PRERENDER_CONCURRENCY,
  );
  const working = gate(concurrency);
  const inFlight = gate(Math.max(concurrency, PRERENDER_IN_FLIGHT_LIMIT));
  const runs: Promise<void>[] = [];
  let failure: { error: unknown } | null = null;

  const unwatch = watchNondeterminism();

  try {
    for (let index = 0; index < entries.length && !failure; index++) {
      await inFlight.take();
      await working.take();

      const { route, params, url } = entries[index];
      let holding = true;
      const release = () => {
        if (holding) {
          holding = false;
          working.give();
        }
      };

      runs.push(
        withBuildCalls(async (made) => {
          const result = await prerenderOne(route, params, url, release);
          const { answered, failed } = made();

          // Whether or not the page caught it. A page that catches a failed
          // call and renders "unavailable" is right for a visitor whose
          // backend is down, and wrong to store for all of them.
          if (failed.length && result.type !== "error" && result.type !== "blocked") {
            return { ...result, type: "blocked" as const, reason: `could not be rendered at build time: ${failed[0]}` };
          }

          // What the backend answered is in what was stored, until the next
          // build. Said, so the line shows what a page will keep.
          if (answered.length && (result.type === "frozen" || result.type === "shell" || result.type === "kept")) {
            result.note = [result.note, storedAnswers(answered)].filter(Boolean).join("; ");
          }

          return result;
        })
          .then((result) => {
            results[index] = result;
            options.onResult?.(result);
          })
          .catch((error) => {
            failure ??= { error };
          })
          .finally(() => {
            release();
            inFlight.give();
          }),
      );
    }

    await Promise.all(runs);
  } finally {
    unwatch();
  }

  if (failure) throw (failure as { error: unknown }).error;

  const refused = results.filter((r) => r.type === "blocked");

  if (refused.length > 0) {
    throw new NotPrerenderable(refused);
  }

  return results;

  async function prerenderOne(
    route: ManifestRoute,
    params: Record<string, string>,
    url: string,
    // Hands this route's slot back once its render is only waiting.
    quiet: () => void = () => {},
  ): Promise<PrerenderResult> {
    if ((route.revalidate ?? 0) > 0) return await prerenderKept(route, params, url, quiet);

    const props = options.props ? options.props(route, params) : params;
    const layouts = route.layouts.map((component) => ({
      component,
      props: {},
    }));
    const unlistedNow =
      route.segments.some((seg) => seg.type !== "static") &&
      !route.staticParams;
    /**
     * Why this route ships a shell rather than a whole page.
     *
     * In the order that answers the question soonest. A named call is the most
     * actionable — you can go and look at it — so it wins over the two
     * structural reasons, either of which may also be true.
     */
    const shellReason = (calls: string[]): string | null => {
      // The shell is stored; what streams is named. "dynamic" would say the
      // page is, and the mark beside the line says it is not.
      if (calls.length)
        return (
          calls.join(", ") +
          (calls.length > 1 ? " stream" : " streams") +
          " per request; the rest is stored"
        );

      // One shell serving every url the route matches. generateStaticParams is
      // what turns it into a page per url.
      if (unlistedNow)
        return "one shell for every url — add generateStaticParams to store each";

      // Nothing reached for the request; the data simply took too long. The
      // page is fine, it just finishes per visitor.
      if (shell?.timedOut) return "data took longer than the build budget";

      return null;
    };

    const said = (
      type: PrerenderResult["type"],
      reason: string | null,
    ): PrerenderResult => ({
      // A route standing in for many urls reports the pattern. Reporting the
      // placeholder url instead prints `/posts/_`, which looks like a page.
      url: unlistedNow ? "/" + patternKey(route) : url,
      component: route.component,
      type,
      reason,
    });

    const unlisted =
      route.segments.some((seg) => seg.type !== "static") &&
      !route.staticParams;

    // Classify by rendering, never by asking. The probe is cheap and cannot
    // hang: anything still suspended when its budget expires is the answer.
    //
    // Wrapped so a redirect has somewhere to be recorded. Reading the scope
    // rather than inspecting the thrown error is the only thing that works
    // from out here: React catches what a component throws and re-raises its
    // own, whose message is stripped in production — so a redirect above the
    // boundaries arrives as a generic render failure, and one from inside a
    // boundary never arrives at all.
    // A build renders each url once, and each gets its own table: two routes
    // must not share an answer just because they were built in the same run.
    // No request, deliberately: a page that reads one is caught below rather
    // than frozen holding whatever the build machine happened to send.
    const [
      { shell, redirected, readRequest, readBy, readWhere, fallbacks },
      nondeterministic,
    ] = await whileRendering(() =>
      withRequest(null, () =>
        withCache(() =>
          withRedirect(async (taken) => {
            try {
              return {
                shell: await engine.handleRscPprShell(
                  route.component,
                  props,
                  layouts,
                  route.loadings,
                  route.slots,
                  // Only when this shell serves one url. A parameterised route's
                  // shell is shared, so baking a url into it would put the wrong one
                  // on every page but the one that happened to be built.
                  unlistedNow ? "" : url,
                  undefined,
                  undefined,
                  quiet,
                ),
                redirected: taken(),
                readRequest: requestWasRead(),
                // What reached for it, so the build can name the call rather than
                // only report that the page is dynamic.
                readBy: requestReadBy(),
                // And from which component, so the message is a line to open
                // rather than a category to search for.
                readWhere: requestReadWhere(),
                fallbacks: requestFallbacks(),
              };
            } catch (error) {
              // A guard refusing throws out of the probe rather than being caught
              // inside it: middleware run before the render, so there is no render yet
              // to capture the failure. A refusal is a classification, not a build
              // error — the route is one that cannot be frozen.
              const refused = taken();

              if (!refused) throw error;

              return {
                shell: null,
                redirected: refused,
                readRequest: requestWasRead(),
                readBy: requestReadBy(),
                readWhere: requestReadWhere(),
                fallbacks: requestFallbacks(),
              };
            }
          }),
        ),
      ),
    );

    // A page that leaves rather than renders is not a build failure, and it is
    // not something to freeze either: what would be stored is the redirect's
    // own emptiness, served for ever to everyone. Rendered on demand instead,
    // where the redirect can actually happen.
    /**
     * Did this page's own boundary catch the wait, or the app's?
     *
     * A root loading.tsx wraps every page, so a page that blocks — or throws,
     * which is how a client hook says it has no server answer — is caught
     * whatever it does. The route is stored either way and the build has
     * nothing to refuse, which makes a page whose boundary is in the wrong
     * place look exactly like one whose boundary is right.
     *
     * Asked by rendering again without the root fallback, and only for a route
     * that has no closer one.
     *
     * Only for a route that came out as a shell. A frozen one rendered to
     * completion with the root boundary present, and removing a boundary
     * cannot stop a render that already finished — so the second probe
     * finishes too, its markup is the whole document, and the emptiness test
     * cannot fire. It was being paid for anyway: a second full render of every
     * frozen page, which on a site whose pages are mostly frozen is most of
     * the prerender.
     */
    async function withRootFallbackChecked(
      result: PrerenderResult,
    ): Promise<PrerenderResult> {
      // Also for a frozen page whose SSR threw and was caught at a boundary -
      // useSearchParams() with nothing closer than the root loading.tsx. That
      // render finished, with the root fallback standing in for the page;
      // without it the throw reaches the root and nothing paints, which is
      // the question this asks.
      if (
        result.type !== "shell" &&
        !(result.type === "frozen" && fallbacks.length)
      )
        return result;
      if (!engine.handleRscPprShell) return result;

      // Only when the one fallback in the chain is the root layout's. A page
      // with its own loading.tsx beside it has put the boundary exactly where
      // the waiting is, and this used to tell it otherwise - "exactly one
      // loading" is not the same as "only the root one".
      const [only] = route.loadings;
      const root = route.layouts[0];
      const dirOf = (name: string) => name.slice(0, name.lastIndexOf("/"));

      if (
        route.loadings.length !== 1 ||
        !only ||
        !root ||
        dirOf(only) !== dirOf(root)
      ) {
        // A boundary of its own caught it: the fallback there is stored and
        // the value is read in the browser. Said, because the page is not
        // quite what the source shows at first paint.
        if (fallbacks.length && !result.note) {
          result.note =
            fallbacks.join(", ") +
            " — its fallback is stored; the value is read in the browser";
        }

        return result;
      }

      // A tenth of the shell budget, because this is a different question.
      //
      // Deciding what a page's shell IS means waiting out everything that can
      // resolve. Asking whether anything paints at all without the root
      // fallback is a boolean about the first flush — and a page that paints,
      // paints immediately. Given the full budget it cost two seconds a route
      // to learn what the first millisecond already said, which on this
      // example was 40% of the entire prerender.
      const withoutRoot = await withRequest(
        null,
        () =>
          withCache(() =>
            withRedirect(async () =>
              engine.handleRscPprShell(
                route.component,
                props,
                layouts,
                [],
                route.slots,
                url,
                ROOT_FALLBACK_BUDGET_MS,
              ),
            ),
          ),
        // A caught read with no boundary of its own: without the root's the
        // throw reaches the root, and the render fails rather than paints.
      ).catch(() => (fallbacks.length ? { shellHtml: "" } : null));

      if (withoutRoot && closeDocument(withoutRoot.shellHtml.trim()) === "") {
        result.warning = fallbacks.length
          ? fallbacks.join(", ") +
            " has no boundary closer than the root loading.tsx, so that is the whole page at first paint. " +
            "Put a <Suspense> around the component that reads, and the rest of the page is stored."
          : "nothing painted without the root loading.tsx — the fallback the whole app shares " +
            "is standing in for this page. Put a boundary where the waiting is.";
      } else if (fallbacks.length && !result.note) {
        result.note =
          fallbacks.join(", ") +
          " — its fallback is stored; the value is read in the browser";
      }

      return result;
    }

    // A route that only redirects still has an answer to freeze — the answer
    // is the redirect, not a page. Rendering it per request re-derives a
    // constant, and on a static host there would be nothing to derive it with.
    if (redirected) {
      await write(
        `${pathKey(url)}.redirect.json`,
        JSON.stringify({
          status: redirected.status,
          location: redirected.location,
        }),
      );

      return said("frozen", `redirects to ${redirected.location}`);
    }

    if (!shell) return said("error", "refused before it rendered");

    // The server render's own message first. The shell's error is that same
    // failure decoded by the HTML render, where React's production build has
    // replaced the message with "omitted in production builds" - which is all
    // the build and explain_route used to show.
    if (shell.error) return said("error", shell.renderFailure ?? shell.error);

    // Something failed while rendering. Not necessarily the page's fault — a
    // build machine that cannot reach the database produces this, and so does a
    // genuinely broken component — so it is not fatal. It is simply not
    // something to freeze: whatever this render produced is a failure state,
    // and freezing it serves that state to everyone until the next build.
    //
    // Rendering per request is the honest answer. It works as soon as whatever
    // was missing is reachable, which at runtime it usually is.
    if (shell.renderFailure) {
      return said(
        "blocked",
        `could not be rendered at build time: ${shell.renderFailure}`,
      );
    }

    // A timeout is the ordinary path for a page that streams, not a failure:
    // the probe hands the page a host global that never resolves, React
    // flushes everything that does not depend on it, and the abort happens
    // once there is nothing left to flush. So the captured markup IS the
    // shell — layouts, static content, and the fallbacks standing in for what
    // has not arrived.
    if (shell.timedOut) {
      const body = closeDocument(shell.shellHtml.trim());

      // Nothing was flushed before the page blocked, so there is no shell to
      // ship — a page that blocks above every boundary can only be rendered on
      // demand. `reaches for the host` is the specific reason when both are
      // true; a page that merely ran long says the other thing.
      // A layout awaiting its params: there is no value to render a shared
      // shell with, and a loading.tsx beside the page sits below it, so the
      // usual advice cannot help. Named first, ahead of whatever else read.
      const layoutRead = [...readBy, ...readWhere].find((r) => r.startsWith("params in "));

      if (body === "" && layoutRead) {
        return said(
          "blocked",
          `awaits ${layoutRead} above every boundary, and this route lists no urls, ` +
            "so there is no value to store a page with. Put what needs the params " +
            "inside <Suspense> in that layout, or list the urls with " +
            "generateStaticParams in the page.",
        );
      }

      if (body === "") {
        return said(
          "blocked",
          (readRequest
            ? "reads " +
              (readWhere.length
                ? readWhere
                : readBy.length
                  ? readBy
                  : ["the request"]
              ).join(", ")
            : shell.usedDynamicApis
              ? shell.dynamicBecause?.length
                ? "waits on " + shell.dynamicBecause.join(", ")
                : "reaches for the host"
              : "blocks") +
            " before anything can paint." +
            (readWhere.some((w) => w.includes(" awaited by "))
              ? " One of those has no boundary above it."
              : "") +
            " Add a loading.tsx beside it, or put a " +
            "<Suspense> above the waiting, and it has a skeleton to store.",
        );
      }

      await writeShell(route, url, body, shell.postponed);

      // Why it is a shell rather than a whole page. "◐ /orders" on its own
      // leaves someone reading the build output to guess what did it, which is
      // the question this line exists to answer.
      const calls = [
        ...(shell.dynamicBecause ?? []),
        ...(readWhere.length ? readWhere : readBy),
      ];

      return await withRootFallbackChecked(said("shell", shellReason(calls)));
    }

    // Warned, not refused.
    //
    // A frozen `new Date()` may be exactly what the author meant — a build
    // stamp, a copyright year — and the build cannot tell that from a
    // "3 minutes ago" that will still say three minutes next month. Refusing
    // would make the honest case unbuildable in order to protect the careless
    // one, and there is no flag to add here without inventing the declaration
    // this design exists to avoid.
    //
    // So it says what happened, names what was called, and gives the repair.
    // The escape hatch is that a warning does not stop the build — which is the
    // right weight for something that is occasionally correct.
    //
    // Only for a page frozen WHOLE. On a shell the call may sit inside a hole,
    // which renders per request, where it is correct.
    const noteNondeterminism = (result: PrerenderResult): PrerenderResult => {
      if (nondeterministic.length === 0) return result;

      result.warning =
        `froze ${nondeterministic.join(" and ")} — a stored page keeps whatever that ` +
        "returned at build time. If it should differ per visitor, await connection() so " +
        "the page renders per request; if only the browser needs it, use(browser()) keeps " +
        "it out of the build entirely.";

      return result;
    };

    // Rendered whole, with params that were invented because the route listed
    // none. Freezing that stores a page whose id is literally `_`, and a shell
    // is no better: the value is in the markup rather than behind a boundary
    // the client fills. A route reaches this only by rendering its params
    // before it can paint, which is exactly the shape that cannot be shared
    // across urls.
    if (unlisted) {
      return said(
        "blocked",
        "renders its params before it can paint, and lists no urls to build",
      );
    }

    const rendered = await engine.handleRsc(
      route.component,
      props,
      null,
      layouts,
      // Not empty: a page whose layout declares a parallel slot renders without
      // it otherwise, and nothing says so — the page comes out whole apart from
      // the missing region.
      route.loadings,
      route.slots,
      0,
      url,
      true,
      // No visitor, so a host call is answered by the build or must suspend
      // rather than resolve. Without this they found no host at all and the
      // page was frozen holding whatever undefined rendered to — a document
      // that looks right, hydrates against an undefined prop, and blanks.
      false,
    );

    // The render reached for the host, so its data is not the same for
    // everyone and there is no build-time answer for it. Not frozen: a shell
    // is shipped instead and the page finishes for whoever asks.
    if (rendered.usedDynamicApis) {
      return said("shell", "reaches the host for data");
    }

    // Nothing for a runtime to do. No client component means nothing to
    // hydrate, and no server reference means no form that would post through
    // React - so the bootstrap is 70 kB of javascript that runs and changes
    // nothing. Rendered once more without it and stored that way.
    //
    // No declaration in either direction, on purpose. A page cannot need the
    // runtime without a client component or an action in its tree - "use
    // client" IS the opt-in - and a page that must stay this way is an
    // assertion for the build report, not a switch.
    let note: string | undefined;
    let body = rendered.body;

    if (
      rendered.clientComponents.every((name) => RUNTIME_OWN.has(name)) &&
      !rendered.serverReferences
    ) {
      // Only the document. The flight payload stays the bootstrap render's:
      // a Link elsewhere navigating here fetches it and expects the segment
      // and title wrappers that render puts in, which this one leaves out.
      const bare = await engine.handleRsc(
        route.component,
        props,
        null,
        layouts,
        route.loadings,
        route.slots,
        0,
        url,
        false,
        false,
      );

      body = options.serviceWorker
        ? withWorkerRegistration(bare.body)
        : bare.body;

      let inlined = false;

      if (options.stylesheet) {
        const before = body;
        body = withInlineStylesheets(body, options.stylesheet);
        inlined = body !== before;
      }

      note =
        "no client components, so ships no javascript" +
        (inlined ? "; stylesheet inlined" : "");
    } else if (options.stylesheet) {
      body = withInlineStylesheets(body, options.stylesheet, true);
    }

    const key = pathKey(url);

    await write(`${key}.html`, body);
    await write(storedPayloadName(key), rendered.rscPayload);

    // One variant per depth the client might already hold. Without them every
    // navigation to a prerendered route is a whole document, which replaces the
    // root and unmounts the pages retained behind it — so going back does not
    // restore the form you were filling in. Most routes in a real app are
    // prerendered, which makes this the common path rather than an edge case.
    for (let depth = 1; depth <= route.layouts.length; depth++) {
      const { rscPayload } = await engine.handleRscPayload(
        route.component,
        props,
        layouts,
        route.loadings,
        route.slots,
        depth,
        url,
      );

      await write(storedPayloadName(key, depth), rscPayload);
    }

    await write(
      `${key}.meta.json`,
      JSON.stringify(
        {
          layouts: route.layouts,
          component: route.component,
          version: version ?? null,
        },
        null,
        2,
      ),
    );

    const frozen = noteNondeterminism(
      await withRootFallbackChecked(said("frozen", null)),
    );

    return note ? { ...frozen, note } : frozen;
  }


  /**
   * A revalidate page, rendered whole into the copy a host serves until it is
   * `revalidate` seconds old - then refreshed behind a visitor, exactly as a
   * page the engine kept from a visit. ISR, as Next does it: the first visitor
   * after a deploy is not the one who pays for the render.
   *
   * Only a render that finished for everyone is written. A page that read the
   * visitor fails the build, since no copy of it can be kept for all of them;
   * one the build cannot finish for reasons of its own - no backend to ask, a
   * redirect, notFound(), data slower than the budget - is left to its first
   * visit, as every revalidate page was before.
   *
   * The copy is never a frozen page: it is written under .isr names, beside
   * the time it was rendered and the cache() tags it read, and the host
   * stops serving it at revalidate + the stale window, or the moment one of
   * those tags changes.
   */
  async function prerenderKept(
    route: ManifestRoute,
    params: Record<string, string>,
    url: string,
    quiet: () => void,
  ): Promise<PrerenderResult> {
    const revalidate = route.revalidate!;
    const props = options.props ? options.props(route, params) : params;
    const layouts = route.layouts.map((component) => ({ component, props: {} }));
    const said = (type: PrerenderResult["type"], reason: string | null): PrerenderResult => ({
      url,
      component: route.component,
      type,
      reason,
      revalidate,
    });
    const firstVisit = (why: string) =>
      said("dynamic", `${why}, so it is rendered on its first visit and kept ${revalidate} s from there`);
    // Before the render, so a changed(tag) that lands while it runs is newer
    // than the copy and a host misses on it.
    const builtAt = Date.now();

    const probe = await withRequest(null, () =>
      withCache(() =>
        withRedirect(async (taken, missing) => {
          // The tags it reads go beside the copy: a changed(tag) after the
          // build is a miss, as it is for a page kept from a visit.
          keepTagsAtBuild();

          const scope = () => ({
            redirected: taken(),
            missing: missing(),
            readRequest: requestWasRead(),
            readBy: requestReadBy(),
            readWhere: requestReadWhere(),
            fallbacks: requestFallbacks(),
            tags: [...cacheTagsRead()],
          });

          try {
            const shell = await engine.handleRscPprShell(
              route.component,
              props,
              layouts,
              route.loadings,
              route.slots,
              url,
              undefined,
              undefined,
              quiet,
            );

            return { shell, ...scope() };
          } catch (error) {
            // A guard has no visitor to refuse at build, but a redirect
            // thrown above the render arrives this way too.
            if (!taken()) throw error;

            return { shell: null, ...scope() };
          }
        }),
      ),
    );

    const { shell } = probe;
    const reads = probe.readWhere.length ? probe.readWhere : probe.readBy;

    // Leaving, at build, is no page to keep - and freezing the redirect would
    // outlive the revalidate the page asked for. Decided again per request.
    if (probe.redirected) return firstVisit(`redirects to ${probe.redirected.location} at build time`);
    if (probe.missing) return firstVisit("said notFound() at build time");
    if (!shell) return said("error", "refused before it rendered");

    // Thrown at build: most often a database or service only the server is
    // given - a host that builds without the app's DATABASE_URL, a CI with no
    // network. Not the build's to fail: until this rendered at build, every
    // revalidate page was a first visit, and an app that built yesterday has
    // to build today. A page that is really broken throws on its first visit
    // too, where its error has a request to belong to; the build says why
    // here, and the render's own error was printed as it happened.
    if (shell.error || shell.renderFailure) {
      return firstVisit(`threw at build (${shell.renderFailure ?? shell.error})`);
    }

    // connection() is the page saying it is per request: never kept, so
    // there is nothing to render ahead of it, and nothing to refuse.
    if (probe.readRequest && probe.readBy.every((read) => read.startsWith("connection()"))) {
      return firstVisit("calls connection(), which keeps every answer private,");
    }

    if (probe.readRequest) {
      return said("blocked", `reads ${reads.join(", ")}, which belongs to one visitor`);
    }

    if (shell.usedDynamicApis) {
      const calls = shell.dynamicBecause?.length ? shell.dynamicBecause.join(", ") : "the backend";

      // Ordinary for a backend built apart from its renderer - a Laravel or
      // Go app whose CI builds the JavaScript alone. Not a fault of the page.
      if (!buildAnswerer()) return firstVisit(`calls ${calls}, and this build has no backend to ask`);

      return said("blocked", `calls ${calls}, which the backend answered for a visitor`);
    }

    if (shell.timedOut) return firstVisit("took longer than the build's budget");

    // A read caught at a boundary - useSearchParams() - stores its fallback,
    // and a visit renders the value: the copy would not be what a visit sends.
    if (probe.fallbacks.length) return firstVisit(`reads ${probe.fallbacks.join(", ")}`);

    // The document a visit renders - with the runtime, whatever is in the
    // tree - so a refresh replaces the copy with the same kind of page.
    const rendered = await engine.handleRsc(
      route.component,
      props,
      null,
      layouts,
      route.loadings,
      route.slots,
      0,
      url,
      true,
      false,
    );

    if (rendered.usedDynamicApis) {
      return buildAnswerer()
        ? said("blocked", "reaches the backend for a visitor")
        : firstVisit("reaches the backend, and this build has none to ask");
    }

    const key = pathKey(url);

    await write(keptAtBuildName(key, "html"), rendered.body);
    await write(keptAtBuildName(key, 0), rendered.rscPayload);

    // One payload per depth a client may hold, as for a frozen page.
    for (let depth = 1; depth <= route.layouts.length; depth++) {
      const { rscPayload } = await engine.handleRscPayload(
        route.component,
        props,
        layouts,
        route.loadings,
        route.slots,
        depth,
        url,
      );

      await write(keptAtBuildName(key, depth), rscPayload);
    }

    const meta: KeptAtBuildMeta = {
      revalidate,
      builtAt,
      tags: probe.tags,
      version: version ?? null,
      layouts: route.layouts,
      component: route.component,
    };

    // Last: a host reads the meta first, and finds no copy until it is whole.
    await write(keptAtBuildName(key, "meta"), JSON.stringify(meta, null, 2));

    return {
      ...said("kept", null),
      note: `kept ${revalidate} s, then refreshed behind a visitor` + (probe.tags.length ? `, or when ${probe.tags.join(", ")} changes` : ""),
    };
  }

  /**
   * Freeze a shell, under the url when it is one and under the route's pattern
   * when it stands for many.
   *
   * A route whose urls were never listed still gets a shell: nothing in it
   * varies by param, so the same markup is correct for every url the route
   * matches. That is most of the value — the routes you can enumerate are the
   * ones you could already freeze whole.
   */
  async function writeShell(
    route: ManifestRoute,
    url: string,
    body: string,
    postponed?: unknown,
  ): Promise<void> {
    const parameterised = route.segments.some((s) => s.type !== "static");
    const key =
      parameterised && !route.staticParams ? patternKey(route) : pathKey(url);

    // A shell hydrates, so its link stays for React - see withInlineStylesheets.
    await write(
      `${key}.ppr.html`,
      options.stylesheet
        ? withInlineStylesheets(body, options.stylesheet, true)
        : body,
    );

    // Written only when there is something to resume from. Its absence is
    // meaningful rather than incidental: a host that finds no postponed state
    // serves the shell and lets the client fill it, which is what every build
    // before this one did.
    if (postponed != null) {
      await write(`${key}.postponed.json`, JSON.stringify(postponed));
    }
    await write(
      `${key}.ppr-meta.json`,
      JSON.stringify(
        {
          layouts: route.layouts,
          component: route.component,
          parameterised,
          version: version ?? null,
        },
        null,
        2,
      ),
    );
  }
}

/** A counting semaphore: take() waits for a unit, give() returns one. */
function gate(size: number): { take(): Promise<void>; give(): void } {
  let free = size;
  const waiting: (() => void)[] = [];

  return {
    take() {
      if (free > 0) {
        free--;
        return Promise.resolve();
      }

      return new Promise((resolve) => waiting.push(resolve));
    },
    give() {
      const next = waiting.shift();

      if (next) next();
      else free++;
    },
  };
}
