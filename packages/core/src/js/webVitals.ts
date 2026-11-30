"use client";

/**
 * Core Web Vitals from real visitors: LCP, INP and CLS, with FCP and TTFB.
 *
 *     // src/app/layout.tsx - every page, sent to your own route
 *     <WebVitals endpoint="/api/vitals" />
 *
 *     // or each metric to an analytics tool, from a client component
 *     useWebVitals((metric, { path }) => gtag('event', metric.name, { value: metric.value, page_path: path }))
 *
 * Measured by Google's `web-vitals`, which the app installs: it is a peer of
 * this module and of nothing else, so an app that never imports this has
 * neither in its build. The library loads after the page's load event and an
 * idle moment - never in hydration's way - and reads what the browser
 * buffered since navigation start, so loading it late loses nothing.
 */

import { useEffect, useEffectEvent } from "react";
import { subscribeVitals, vitalsBatch, type VitalsReport } from "./vitalsReport.js";

export type { Metric } from "web-vitals";
export type { SentMetric, VitalsBatch, VitalsPage, VitalsReport } from "./vitalsReport.js";

/** Each metric as it is reported, with the page it was measured on. */
export function useWebVitals(report: VitalsReport): void {
  const onMetric = useEffectEvent(report);

  useEffect(() => subscribeVitals((metric, page) => onMetric(metric, page)), []);
}

/**
 * Sends this document's metrics to `endpoint`, as one JSON POST each time the
 * tab is hidden: `{ path, navigations, metrics: [{ name, value, rating, delta,
 * id, navigationType }] }`. Renders nothing.
 */
export function WebVitals({ endpoint }: { endpoint: string }): null {
  useEffect(() => {
    const batch = vitalsBatch(endpoint);
    const unsubscribe = subscribeVitals(batch.report);

    return () => {
      unsubscribe();
      batch.stop();
    };
  }, [endpoint]);

  return null;
}
