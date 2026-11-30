/**
 * The route table of an exported site, for the router to ask.
 *
 * Only `output: 'export'` loads this module: its browser entry imports it and
 * hands it the table the build inlined (generateEntryBrowser in vite.ts). An
 * app with a server never does - the server compares the chains and answers
 * in a header - so the matching below is not in its runtime at all. It was,
 * for every app, until the router stopped importing it: about 600 B gzipped
 * of route matching that a server-backed page could never reach.
 */

import type { ManifestRoute } from "../manifest.js";
// Shared with the host, which answers the same question for a server.
import { layoutChain, matchRoute, sharedDepth } from "../routing.js";
import { setStaticMatcher } from "./navigate.js";

export function setStaticRoutes(routes: ManifestRoute[]): void {
  // One manifest for every question: matchRoute indexes a table once per
  // object it is handed.
  const manifest = { routes };

  setStaticMatcher((pathname, held) => {
    const match = matchRoute(manifest as never, pathname);

    if (!match) return null;

    // A new array each time: the caller assigns it to the chain it holds.
    const chain = layoutChain(match.route.layouts, match.params);

    // By identity, as a server compares it: see layoutChain.
    return { depth: sharedDepth(held.join(","), chain), chain };
  });
}
