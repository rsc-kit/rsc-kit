// Matching a url to a route, and deciding how much of the page to send.
//
// Pure: no Request, no Response, no filesystem. That is what lets the same
// implementation serve three callers — the request handler, the prerenderer
// enumerating what to build, and the generated server bundle, which embeds its
// own route table and answers these without a manifest being passed around at
// all.
//
// Every host would otherwise write this, and would get the same two things
// wrong: answering /docs/new with [slug], and treating the layout chain as a
// set rather than a sequence.

import type {
  ManifestApiRoute,
  ManifestRoute,
  RouteManifest,
  RouteSegment,
} from "./manifest.js";

/** A matched route and the params its url segments bound. */
export interface MatchedRoute {
  route: ManifestRoute;
  params: Record<string, string>;
}

/**
 * Match a pathname against the manifest's segments.
 *
 * The manifest stores segments rather than a pattern string, because the
 * pattern is the host's dialect — Laravel writes `{slug}`, Hono writes
 * `:slug`, and neither is the build's business. Matching them directly means
 * no dialect at all.
 *
 * Static segments beat dynamic ones at the same position: /docs/new is the
 * page called new, not the page called [slug] with slug=new.
 */
/** A `route.ts` the url matched, and the params it bound. */
export interface MatchedApiRoute {
  route: ManifestApiRoute;
  params: Record<string, string>;
}

/**
 * The api route a url answers, if one does.
 *
 * Exact segment binding only, scored the same way pages are: more static
 * segments wins, a catch-all is weakest. Reusing that is the point — an api
 * route takes `[id]` and `[...rest]` because the matcher was already there.
 */
/**
 * A manifest's routes, indexed once.
 *
 * Every request used to score every route with a reduce over its segments,
 * which at fifty routes is nothing and at five hundred is the request. The
 * score is a property of the route, so it is computed once; and a path that
 * is entirely static - most of them - is answered from a map without
 * touching the list at all. Keyed by the manifest object, so a host that
 * swaps manifests gets a fresh index and a dropped one is collected.
 */
interface Indexed<R extends { segments: RouteSegment[] }> {
  /** Most specific first: the first that binds is the match. */
  ranked: R[];
  exact: Map<string, R>;
}

/**
 * How specific a route is, as a string that sorts: a character a segment,
 * static over a parameter over a catch-all, and the end of the route over
 * all three. Compared position by position, so the first segment that
 * differs decides.
 *
 * It was a sum - two for a static segment, one for a parameter - and a sum
 * forgets where. /docs/x/y went to /[a]/[b]/[c], three parameters and a
 * score of three, over /docs/[...path] and its two; /a/b/c between
 * /a/[x]/c and /a/b/[y] went to whichever the manifest listed first.
 */
export function specificity(segments: readonly RouteSegment[]): string {
  return segments.map((s) => (s.type === "static" ? "3" : s.type === "catchAll" ? "1" : "2")).join("") + "4";
}

function bySpecificity<R extends { segments: RouteSegment[] }>(routes: readonly R[]): R[] {
  const ranks = new Map(routes.map((route) => [route, specificity(route.segments)]));

  // Stable: two routes of one shape keep the order the manifest gave them.
  return [...routes].sort((a, b) => (ranks.get(a)! < ranks.get(b)! ? 1 : ranks.get(a)! > ranks.get(b)! ? -1 : 0));
}

const indexes = new WeakMap<object, Indexed<ManifestRoute>>();
const apiIndexes = new WeakMap<object, Indexed<ManifestApiRoute>>();

function indexRoutes<R extends { segments: RouteSegment[] }>(
  routes: R[],
): Indexed<R> {
  const exact = new Map<string, R>();

  for (const route of routes) {
    // An all-static route matches exactly one path, and nothing is more
    // specific for that path. First one in wins, as in the scan.
    if (route.segments.every((s) => s.type === "static")) {
      const key = route.segments.map((s) => s.value).join("/");

      if (!exact.has(key)) exact.set(key, route);
    }
  }

  return { ranked: bySpecificity(routes), exact };
}

function indexed(manifest: RouteManifest): Indexed<ManifestRoute> {
  let found = indexes.get(manifest);

  if (!found) {
    found = indexRoutes(manifest.routes);
    indexes.set(manifest, found);
  }

  return found;
}

function indexedApis(manifest: RouteManifest): Indexed<ManifestApiRoute> {
  let found = apiIndexes.get(manifest);

  if (!found) {
    found = indexRoutes(manifest.apis ?? []);
    apiIndexes.set(manifest, found);
  }

  return found;
}

export function matchApiRoute(
  manifest: RouteManifest,
  pathname: string,
): MatchedApiRoute | null {
  const parts = pathname.split("/").filter(Boolean);
  const { ranked, exact } = indexedApis(manifest);
  const direct = exact.get(parts.join("/"));

  if (direct) return { route: direct, params: {} };

  for (const route of ranked) {
    const bound = bindSegments(route.segments, parts);

    if (bound) return { route, params: bound };
  }

  return null;
}

/**
 * What a 405 should say this route does answer.
 *
 * HEAD is included whenever GET is, because it is answered by GET.
 */
export function allowFor(route: ManifestApiRoute): string {
  const methods =
    route.methods.includes("HEAD") || !route.methods.includes("GET")
      ? route.methods
      : [...route.methods, "HEAD"];

  return methods.join(", ");
}

export function matchRoute(
  manifest: RouteManifest,
  pathname: string,
  host: string | null = null,
): MatchedRoute | null {
  const parts = pathname.split("/").filter(Boolean);
  const { ranked, exact } = indexed(manifest);
  const direct = exact.get(parts.join("/"));

  if (direct) return { route: direct, params: {} };

  // Most specific first - see specificity() - so the first that binds is it.
  for (const route of ranked) {
    const bound = bindSegments(route.segments, parts, host);

    if (bound) return { route, params: bound };
  }

  return null;
}

/**
 * The interceptor registered for a slot, if this url has one.
 *
 * Matched against the url being navigated *to*: `(.)posts/[slug]` intercepts
 * /posts/anything, and the params it binds are the target's, not the page the
 * modal opens over.
 */
export function matchIntercept(
  manifest: RouteManifest,
  pathname: string,
  slot: string,
): { component: string; params: Record<string, string> } | null {
  const parts = pathname.split("/").filter(Boolean);
  // Ordered exactly as matchRoute orders, and for the same reason: a static
  // segment beats a dynamic one at the same position. Taking the first match
  // instead made the two disagree about which route a url belongs to — and
  // the guard is chosen by one while the content comes from the other, so a
  // url could be checked against the unguarded route and rendered from the
  // guarded one.
  for (const intercept of bySpecificity(manifest.intercepts.filter((entry) => entry.slot === slot))) {
    const params = bindSegments(intercept.segments, parts);

    if (params) return { component: intercept.component, params };
  }

  return null;
}

function bindSegments(
  segments: RouteSegment[],
  parts: string[],
  host: string | null = null,
): Record<string, string> | null {
  const params: Record<string, string> = {};

  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];

    if (segment.type === "catchAll") {
      // Swallows the rest, including none of it - as one string, slashes
      // kept, and decoded part by part as a parameter is: /files/my%20notes
      // arrived as 'my%20notes' here and as 'my notes' from [name].
      const rest = parts.slice(i).map(decoded);

      if (rest.includes(null)) return null;

      params[segment.value] = rest.join("/");

      return params;
    }

    if (i >= parts.length) return null;

    // The leading part is the host's when one was given: a static directory
    // of that name takes it (admin.example.com -> app/admin), and so does a
    // host segment. A path part never binds a host segment, so
    // example.com/nope is not a tenant called "nope".
    const fromHost = i === 0 && host !== null;

    if (segment.type === "static") {
      // The url spells app/café as caf%C3%A9, and compared as it arrived a
      // directory with a letter outside ASCII in its name matched nothing.
      if (parts[i] !== segment.value && (!parts[i].includes("%") || decoded(parts[i]) !== segment.value)) return null;
      continue;
    }

    if (segment.type === "host") {
      if (!fromHost) return null;

      params[segment.value] = parts[i];
      continue;
    }

    if (fromHost) return null;

    const value = decoded(parts[i]);

    if (value === null) return null;

    params[segment.value] = value;
  }

  return segments.length === parts.length ? params : null;
}

/**
 * A part of the path as the text it spells, or null when it is not a
 * percent-encoding of anything - /docs/%E0%A4%A - and so is no page's:
 * decoding it throws, and that was a 500 before any guard ran.
 */
function decoded(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

/**
 * How much of the layout chain the client already holds.
 *
 * It sends the chain outermost-first; the shared prefix is what it can keep.
 * Answering with a whole document instead is not merely wasteful — it replaces
 * the root, and replacing the root unmounts every page retained behind the
 * current one, so a half-typed form does not survive going back.
 */
export function sharedDepth(held: string | null, chain: string[]): number {
  if (!held) return 0;

  const mounted = held.split(",").filter(Boolean);
  let shared = 0;

  while (
    shared < mounted.length &&
    shared < chain.length &&
    mounted[shared] === chain[shared]
  ) {
    shared++;
  }

  return shared;
}

/**
 * What a page is remembered as, for retention and for the prefetch cache.
 *
 * The same url intercepted and not intercepted are two different things to go
 * back to — a modal over the feed, and the post on its own page — so they
 * cannot share a key or restoring one returns the other.
 *
 * Shared because both halves compute it: the host stores under this key and
 * the client looks under it. Written out at each of the seven places that
 * needed it, they only had to disagree once, and the symptom is a navigation
 * that silently rebuilds a page it was holding.
 */
export function retentionKey(
  path: string,
  interceptSlot?: string | null,
): string {
  const normalised = normalisePath(path);

  return interceptSlot
    ? `__intercept:${interceptSlot}:${normalised}`
    : normalised;
}

/**
 * The same page written two ways is one key.
 *
 * A static host serves /orders as a directory, so the browser's url ends in a
 * slash while the build wrote the page down as /orders. Left unequal, the
 * entry retained for a page is never the one looked up on the way back: it
 * stays in the document, hidden, while a second copy is fetched and rendered
 * beside it — so the form you were filling in is there, and not the one you
 * are looking at.
 */
function normalisePath(path: string): string {
  // Absolute urls reach this from the initial page, which is identified by
  // href rather than by the path a link would use.
  const withoutOrigin = path.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+/i, "");
  const [pathname, rest = ""] = splitQuery(withoutOrigin);

  return (pathname.replace(/\/+$/, "") || "/") + rest;
}

function splitQuery(url: string): [string, string] {
  const cut = url.search(/[?#]/);

  return cut === -1 ? [url, ""] : [url.slice(0, cut), url.slice(cut)];
}

/** The dynamic segment names in a route file's own path: `[team]`, `[...slug]`, `[[...rest]]`. */
export function segmentNames(component: string): string[] {
  return [...component.matchAll(/\[\[?(?:\.\.\.)?([^\]]+)\]\]?/g)].map((m) => m[1]!);
}

/**
 * The params a layout may see: its own segments' and those above it, never a
 * deeper one's. A navigation that keeps a layout mounted does not render it
 * again, so a value from below it would go stale the moment it changed.
 */
export function paramsFor(component: string, params: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  for (const name of segmentNames(component)) {
    if (name in params) out[name] = params[name];
  }

  return out;
}

/**
 * The chain a client holds, as it is compared: each layout by its file and
 * the values of its own dynamic segments.
 *
 * By file alone, /acme/settings and /globex/settings shared every layout, so
 * app/[team]/layout was kept mounted and showed the team it was rendered for.
 * With the value in it, the layout is a different one for another team and is
 * rendered again; a layout with no dynamic segment of its own is still kept.
 */
export function layoutChain(layouts: string[], params: Record<string, unknown>): string[] {
  return layouts.map((component) => {
    const own = paramsFor(component, params);
    const keys = Object.keys(own);

    return keys.length === 0
      ? component
      : component + "@" + keys.map((k) => k + "=" + encodeURIComponent(JSON.stringify(own[k]))).join("&");
  });
}
