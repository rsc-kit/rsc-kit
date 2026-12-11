/**
 * Programmatic navigation API for use from client components.
 *
 * Reads from window globals set by createViteRscApp, since client components
 * are built in a separate build graph and cannot directly import navigate.ts.
 */

import type { Route, RevalidateTarget } from "../routes.js";

export function visit(
  url: Route,
  opts?: {
    replace?: boolean;
    notFound?: boolean;
    /**
     * The page on screen, at a new address: a team renamed, and its slug
     * with it. It is rendered where it is, scrolled where it was, and each
     * section keeps what it shows until its new content arrives - no
     * skeletons. Only for the same record: a link to another team is a page
     * of its own, or the first team's sections stay on screen under the
     * second's url until they are replaced.
     */
    moved?: boolean;
  }
): Promise<void> {
  const nav = (window as any).__rsc_navigate;

  if (!nav) {
    throw new Error("This runs in the browser, after the page has hydrated.");
  }

  return nav(url, opts?.moved ? { preserveScroll: true, ...opts } : opts);
}

/**
 * Fetch a page's payload before a navigation asks for it.
 *
 * `intent: true` also decodes it as it lands, which loads the client chunks
 * the page names - for a link the visitor is about to follow, not for one
 * that may never be.
 */
export function prefetch(url: Route, cacheForMs?: number, opts?: { intent?: boolean }): void {
  const fn = (window as any).__rsc_prefetch;

  if (!fn) {
    throw new Error("This runs in the browser, after the page has hydrated.");
  }

  fn(url, cacheForMs, opts?.intent ?? false);
}

/**
 * Ask the server for part of the current page again.
 *
 *   refresh()          the page, leaving the layouts mounted
 *   refresh('all')     the whole document
 *   refresh('orders')  one parallel slot
 *
 * The page form leaves the layouts alone, so anything living in one — a count
 * in a sidebar, say — will not move until you ask for 'all'.
 */
export function refresh(target?: RevalidateTarget): Promise<void> {
  const fn = (window as any).__rsc_refresh;

  if (!fn) {
    throw new Error("This runs in the browser, after the page has hydrated.");
  }

  return fn(target);
}

/** A refresh because a name changed, saying which: the watcher's, not for apps. */
export function refreshOnChange(target: string, changedBy: string): Promise<void> {
  const fn = (window as any).__rsc_refresh;

  if (!fn) return Promise.resolve();

  return fn(target, changedBy);
}

const router = { visit, prefetch, refresh };
export default router;
