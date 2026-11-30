/**
 * What `@rsc-kit/core/web-vitals` does underneath: one subscription to
 * Google's `web-vitals` per document, loaded once the page has settled, and
 * the batch `<WebVitals endpoint>` sends when the tab is hidden.
 *
 * `web-vitals` itself measures. Each metric has edge cases a few
 * PerformanceObservers get wrong without saying so - LCP stops at the first
 * input, CLS is the worst five-second session window rather than a sum, INP
 * is a high percentile of interactions, a page restored from the back/forward
 * cache starts every metric again, a prerendered page counts from its
 * activation - and the library is what Chrome's own field data is measured
 * with, so a number here agrees with Search Console's.
 */

import type { Metric } from "web-vitals";

/** Where the numbers were measured, as the router saw it. */
export interface VitalsPage {
  /**
   * The path the document was loaded at - or restored at, from the
   * back/forward cache. LCP, FCP and TTFB describe that load.
   */
  path: string;
  /**
   * Client navigations since then. CLS and INP keep counting across them, as
   * the browser does, so a value above 0 means they cover more than `path`.
   */
  navigations: number;
}

export type VitalsReport = (metric: Metric, page: VitalsPage) => void;

/** One metric as `<WebVitals endpoint>` sends it: what a dashboard needs, not its entries. */
export interface SentMetric {
  name: Metric["name"];
  value: number;
  rating: Metric["rating"];
  delta: number;
  id: string;
  navigationType: Metric["navigationType"];
}

/** The body of one POST. */
export interface VitalsBatch extends VitalsPage {
  metrics: SentMetric[];
}

type Source = () => Promise<Pick<typeof import("web-vitals"), "onCLS" | "onFCP" | "onINP" | "onLCP" | "onTTFB">>;

const reporters = new Set<VitalsReport>();
const seen: Metric[] = [];
let source: Source = () => import("web-vitals");
let started = false;
let page: VitalsPage = { path: "/", navigations: 0 };
let lastPath = "/";

/** The test's stand-in for the library. */
export function setVitalsSource(load: Source): void {
  source = load;
}

/**
 * Hear every metric this document reports. The first subscriber starts the
 * measuring; one that arrives later is told what was already reported, so a
 * component mounted after the load still hears its LCP.
 */
export function subscribeVitals(report: VitalsReport): () => void {
  reporters.add(report);

  for (const metric of seen) report(metric, { ...page });

  if (!started) {
    started = true;
    start();
  }

  return () => {
    reporters.delete(report);
  };
}

function start(): void {
  // The navigation entry's url, not location: a component mounted after a
  // client navigation would otherwise name a page the load never measured.
  const entry = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  lastPath = page.path = new URL(entry?.name || location.href, location.href).pathname;

  const moved = () => {
    if (location.pathname === lastPath) return;

    lastPath = location.pathname;
    page.navigations++;
  };

  addEventListener("rsc-navigate", moved);
  addEventListener("popstate", moved);
  // A page back from the bfcache is a new load to web-vitals, which reports
  // every metric again for it: count from where it was restored.
  addEventListener("pageshow", (event) => {
    if (!(event as PageTransitionEvent).persisted) return;

    lastPath = page.path = location.pathname;
    page.navigations = 0;
  });

  // After the load and an idle moment, so the library is never a request the
  // page's own scripts wait behind, or work hydration shares a frame with.
  // Measuring late loses nothing: every observer it opens reads the entries
  // the browser buffered since navigation start.
  const load = () => {
    const idle = (globalThis as { requestIdleCallback?: (fn: () => void, opts: { timeout: number }) => void })
      .requestIdleCallback;

    if (idle) idle(measure, { timeout: 3000 });
    else setTimeout(measure, 1);
  };

  if (document.readyState === "complete") load();
  else addEventListener("load", load, { once: true });
}

async function measure(): Promise<void> {
  let vitals: Awaited<ReturnType<Source>>;

  try {
    vitals = await source();
  } catch {
    // A chunk this deploy no longer serves, or a blocked request: the page is
    // whole without its measurements.
    return;
  }

  const each = (metric: Metric) => {
    seen.push(metric);

    for (const report of reporters) report(metric, { ...page });
  };

  vitals.onCLS(each);
  vitals.onFCP(each);
  vitals.onINP(each);
  vitals.onLCP(each);
  vitals.onTTFB(each);
}

/**
 * The metrics for one endpoint, held until the tab is hidden and sent as one
 * request.
 *
 * Hidden is the moment the browser offers - a tab switched away from, the app
 * backgrounded on a phone, the page closed - and the last one it reliably
 * does: `unload` and `beforeunload` do not fire on a phone that discards the
 * tab. It is also when web-vitals reports CLS and INP, from a listener of
 * its own, which is why the flush listens on the document: an event bubbling
 * there runs after the library's, which listens on the window in the capture
 * phase, so a batch sent on hidden carries the CLS and INP that hiding it
 * produced.
 */
export function vitalsBatch(endpoint: string, send: (endpoint: string, body: string) => void = sendVitals) {
  const queue: SentMetric[] = [];
  let at: VitalsPage = { path: "/", navigations: 0 };

  const flush = () => {
    if (queue.length === 0) return;

    const batch: VitalsBatch = { ...at, metrics: queue.splice(0) };
    send(endpoint, JSON.stringify(batch));
  };

  const onHidden = () => {
    if (document.visibilityState === "hidden") flush();
  };

  document.addEventListener("visibilitychange", onHidden);

  return {
    report(metric: Metric, page: VitalsPage): void {
      const { name, value, rating, delta, id, navigationType } = metric;

      queue.push({ name, value, rating, delta, id, navigationType });
      at = page;
    },
    flush,
    stop(): void {
      document.removeEventListener("visibilitychange", onHidden);
      flush();
    },
  };
}

/**
 * A beacon, which the browser sends even as the page goes away, and keepalive
 * fetch where there is none or the beacon queue is full. With cookies, so a
 * same-origin endpoint knows who it is hearing from.
 */
export function sendVitals(endpoint: string, body: string): void {
  try {
    if (navigator.sendBeacon?.(endpoint, new Blob([body], { type: "application/json" }))) return;
  } catch {
    // A beacon refused outright - a url the browser will not send one to.
  }

  fetch(endpoint, {
    method: "POST",
    body,
    headers: { "Content-Type": "application/json" },
    keepalive: true,
    credentials: "same-origin",
  }).catch(() => {});
}
