import type { ContentSecurityPolicy } from "./csp.js";
// The shape of routes.json — what the build discovered, for a host to read.
//
// The build already walks app/ to generate its entries, and every host needs
// the same facts: which url a component answers, what layouts wrap it, which
// slots and sections belong to it. Laravel used to scan the tree a second time
// to work that out; a JS host would have had to write a third walk. This is the
// one answer, and these are its types.
//
// Urls are segments rather than a pattern string, because the pattern is the
// host's dialect: Laravel writes {slug}, Hono writes :slug, and neither is the
// build's business.

export interface RouteSegment {
  /**
   * `host`: a `[name]` directory at the top of app/. Bound from the request's
   * host, never from a path segment - so `example.com/nope` is a 404 rather
   * than a tenant called "nope". See hostRouting.
   */
  type: "static" | "param" | "catchAll" | "host";
  value: string;
}

export interface ManifestRoute {
  component: string;
  segments: RouteSegment[];
  layouts: string[];
  loadings: string[];
  /**
   * `error.tsx` files above this route, outermost first.
   *
   * The nearest one to a failure catches it, the same way the nearest
   * `loading.tsx` is the fallback. Optional: a manifest from a build before
   * error boundaries existed has none.
   */
  errors?: string[];
  /**
   * `not-found.tsx` files above this route, outermost first.
   *
   * A `notFound()` from this route's page or guard is answered by the nearest
   * one, rendered inside the layouts above it; the way `error.tsx` is the
   * nearest above a failure. A url no route owns has no route to ask, and is
   * answered by the one at the root. Optional: a manifest from a build before
   * this has none, and the root one answers everything.
   */
  notFounds?: string[];
  /**
   * `middleware.ts` files above this route, outermost first.
   *
   * Run before anything at or below them renders, on every path. A check is
   * not UI, and making it a layout meant the client could decline it: layouts
   * are skipped on a partial navigation, and what gets skipped is named in a
   * header nothing can verify.
   */
  middleware: string[];
  slots: Record<string, string>;
  sections: string[];
  /**
   * Host middleware names for this route, outermost first.
   *
   * Declared in a route.ts beside or above the page. The engine does not know
   * what they mean — they are the host's own vocabulary — it only runs them
   * past the host before anything at or below this route renders.
   *
   * Empty on a route that named none, and on every route in an app that never
   * wrote a route.ts, which is why this needs no flag.
   *
   * Optional because registration boots from the PREVIOUS build's manifest: a
   * shape change takes two builds to settle, and a required field would make
   * the first of those a hard failure rather than a route with no guards.
   */
  hostMiddleware?: string[];
  /**
   * Whether the page exports generateStaticParams.
   *
   * Recorded here so a host can plan a build — which routes to ask for urls,
   * which to leave on demand — without loading the server bundle first. The
   * function itself is reached through the bundle's getStaticParams(), because
   * only the bundle can run it.
   */
  staticParams: boolean;
  /**
   * Seconds a shared cache may keep this page: the smallest
   * `export const revalidate` across its layouts and the page itself, as Next
   * takes it. Absent when none says, or one says 0 - rendered per request, as
   * before. A page with it is rendered at build into a copy served until it
   * is `revalidate` seconds old, then refreshed like any kept page; see
   * prerender.ts and pageCache.ts.
   */
  revalidate?: number;
  /**
   * `export const prerender = false` on the page or a layout above it: a
   * revalidate page the build leaves alone, rendered on its first visit
   * instead - for output that depends on the environment the server runs in.
   * Absent otherwise; any false in the chain wins.
   */
  prerender?: false;
  /**
   * `export const name = 'verification.verify'` in the page: the name a host
   * that names its routes gives this one. Absent when the page declares
   * none, and the host names it as it would anyway - Laravel by its path.
   */
  routeName?: string;
}

export interface ManifestIntercept {
  component: string;
  slot: string;
  segments: RouteSegment[];
  /** (.) same level, (..) one up, (...) from the root. */
  marker: string;
}

/**
 * A `route.ts` — an api endpoint rather than a page.
 *
 * Separate from `routes` because it is matched before them and answered
 * without rendering anything: no layouts, no payload, no client. A url cannot
 * be both, and the build refuses one that is.
 */
export interface ManifestApiRoute {
  /** The module name, as the engine's registry keys it. */
  name: string;
  /**
   * The file that answers, relative to the source directory - `app/api/x/route.ts`,
   * or `app/sitemap.ts` for a route the build synthesised from a metadata file
   * - so a line about the route can say where to look.
   */
  source?: string;
  segments: RouteSegment[];
  /** Which methods the file exports, so a 405 can name the rest. */
  methods: string[];
  /**
   * `middleware.ts` files above this route, outermost first.
   *
   * The same chain a page in that directory runs. A route.ts sits among the
   * pages it belongs with, so a guard on the directory covers it too —
   * anything else would mean adding an endpoint under a guarded path silently
   * opened a hole in it.
   */
  middleware: string[];
  /** Host middleware above this route (`export const middleware = [...]`), outermost first. */
  hostMiddleware?: string[];
  /**
   * `export const crossOrigin = true`: another site's POST, PUT, PATCH or
   * DELETE reaches the handler - without the visitor's cookies - rather than
   * a 403. For an api other sites call with a key of their own.
   */
  crossOrigin?: true;
  /** `export const name` in the route.ts: see ManifestRoute.routeName. */
  routeName?: string;
}

export interface RouteManifest {
  version: number;
  build: {
    output: string;
    exportPath: string;
    payloadName: string;
    /**
     * The site's own hosts, bare and lower-case. A request from any other
     * host is matched with that host's segment in front of its path - see
     * hostRouting. Absent or empty: every request is the site's own.
     */
    hosts?: string[];
    /**
     * Whether every response says what built it: `X-Powered-By: rsc-kit` and
     * a generator meta tag in the document. The name only, never the version.
     * `X-RSC-Kit` (how a response was served) is sent regardless.
     */
    identify?: boolean;
    /**
     * Whether any page or section declares `refreshOn`, so the server signs
     * names - and must refuse to serve, in production, without a key every
     * instance shares.
     */
    refreshOn?: boolean;
    /**
     * rscKit({ headers }): set on every response, and handed to an edge with
     * every page it serves from its cache. Fixed for the build.
     */
    headers?: Record<string, string>;
    /**
     * rscKit({ contentSecurityPolicy }), checked: the author's directives, to
     * which the host adds each document's hashes, and a nonce when it streams.
     */
    contentSecurityPolicy?: ContentSecurityPolicy;
    /**
     * rscKit({ backendPaths }), normalised: a proxy in front sends a path equal
     * to one, or under it, to the backend and everything else here. `[]` when
     * none; absent from a build before 0.30.53.
     */
    backendPaths?: string[];
    /** rscKit({ subdomains }): top-level directories served on their own subdomain. Absent when none. */
    subdomains?: string[];
  };
  routes: ManifestRoute[];
  intercepts: ManifestIntercept[];
  /** Optional: a manifest from a build before api routes existed has none. */
  apis?: ManifestApiRoute[];
}
