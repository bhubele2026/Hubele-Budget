import type { QueryClient } from "@tanstack/react-query";
import { prefetchRoute } from "./routePrefetch";

// (PERF) The ENTRY-resident half of the warm-up. The data half (`warmRoutesData.ts`: every page's first reads, with the
// request functions they call) is not needed before the first paint, so it loads with a dynamic import and stays out of
// the landing JS (scripts/check-entry-graph.mjs). The route's chunk is still asked for synchronously.

/**
 * (P4) ⭐ EACH SECTION WARMS ITS REAL FIRST QUERIES.
 *
 * Hover, focus, pointer-down and touch-start on a nav link (and a dashboard
 * tile) call `warmRoute`: the route's JS chunk, then the requests its page
 * makes first, under the page's own keys (the pages export the param builders
 * this file calls, so a warmed key cannot drift from the page's).
 *
 * The pages' builders sit in lazy modules that import the features/ledger
 * clients, which the landing must not import: they are loaded on demand here.
 *
 * Nothing here is a figure; `prefetchQuery` honours staleTime, so repeated
 * hovers cost nothing.
 */
export const WARM_EVENTS = ["onMouseEnter", "onFocus", "onPointerDown", "onTouchStart"] as const;

/** The props that warm `href` on hover, focus and the first touch of the press. */
export function warmHandlers(warm: (href: string) => void, href: string) {
  const go = () => warm(href);
  return { onMouseEnter: go, onFocus: go, onPointerDown: go, onTouchStart: go };
}


const pathOf = (href: string) => href.split(/[?#]/)[0]!;

/** A route's first READS only, no chunk (the data module loads on first use). */
export function warmRouteData(qc: QueryClient, hrefWithHash: string): void {
  void import("./warmRoutesData").then((m) => m.warmRouteData(qc, hrefWithHash)).catch(() => {});
}

export function warmRoute(qc: QueryClient, hrefWithHash: string): void {
  // The route's JS chunk first: the data is no use before the page can render it.
  prefetchRoute(pathOf(hrefWithHash.split("#")[0]!));
  warmRouteData(qc, hrefWithHash);
}
