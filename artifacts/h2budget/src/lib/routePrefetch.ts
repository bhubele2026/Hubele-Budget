// (#perf) Route-CHUNK prefetch. Each page is code-split (see App.tsx's
// `lazy()` calls), so the *first* visit to a route pays a network round-trip to
// stream in that route's JS chunk before it can render — the visible lag on a
// deliberate click. This module warms those chunks ahead of the click: on nav
// hover/focus and on idle after first paint. By the time the user clicks, the
// chunk is already in the browser cache and the page mounts instantly.
//
// The importer functions here are the SINGLE source of truth for each route's
// dynamic import — App.tsx consumes these exact same functions in its `lazy()`
// calls, so the prefetch map can never drift from what actually renders (a
// hover that warms one chunk while the route renders another would be a silent
// waste). Import specifiers are relative to this file (`../pages/...`); they
// resolve to the same modules App.tsx references (`./pages/...`), so the
// bundler emits one shared chunk per page.

import { loadedModule, preloadImporter } from "./lazyWithPreload";
import { chartsLoaded } from "./speculative";

// ── Per-page importers (reused by App.tsx's lazy() calls) ────────────────────
// ⚠️ NO IMPORTER FOR THE LANDING HERE, DELIBERATELY. The landing (/home) is the
// dashboard page, statically imported by App.tsx: it is the default destination
// of every open, so code-splitting it only bought a guaranteed extra round trip
// on the one route that must feel instant. Nothing to prefetch when the chunk
// is already the entry.
export const importCommandCenter = () => import("../pages/command-center");
export const importForecast = () => import("../pages/forecast");
// (PERF) A page's lazy CARD (the Debt Picture, the Budget Picture) rides with its page: the route is "loaded" only once
// both chunks are in, so the card's frame is never an empty box waiting for a second download after the page painted.
// The page imports the card through the same importer (`lazyWithPreload(importDebtPicture)`), so it is one load.
export const importDebtPicture = () => import("../pages/debt/picture/PicturePanel");
export const importBudgetPicture = () => import("../pages/budget/picture/PictureCard");
/**
 * The route's own chunk, with its card chunks asked for beside it. ⚠️ A CARD chunk that fails to load must not fail the
 * ROUTE (the page and the card each have their own lazy boundary, which retries on its own): only the route's chunk
 * rejects the importer.
 */
const withCards = <T>(route: Promise<T>, ...cards: Array<Promise<unknown>>): Promise<T> =>
  Promise.all([route, Promise.allSettled(cards)]).then(([m]) => m);
export const importAvalanche = () => {
  const route = import("../pages/avalanche");
  return withCards(route, preloadImporter(importDebtPicture));
};
export const importReviewCategories = () => import("../pages/review-categories");
export const importAmex = () => import("../pages/amexCards");
export const importGetItBack = () => import("../pages/getItBack");
export const importTransactions = () => import("../pages/transactions");
// (Stage 3) Banking › Register: the account tiles over the account's rows.
// The register's first screen IS the ledger, a lazy chunk of its own behind the page: asked for with the page.
export const importRegisterLedger = () => import("../pages/transactions");
export const importRegister = () => {
  const route = import("../pages/banking/Register");
  return withCards(route, preloadImporter(importRegisterLedger));
};
export const importBills = () => import("../pages/bills");
export const importBudget = () => {
  const route = import("../pages/budget");
  return withCards(route, preloadImporter(importBudgetPicture));
};
export const importMappingRules = () => import("../pages/mapping-rules");
export const importSettings = () => import("../pages/settings");
// (Watch W1) Overview › Watch: the hourly look, its findings and the day-by-day record.
// (PERF) The Watch's two lazy pieces (this morning's read, Ask H2) used to arrive a round trip after the page and pop in
// (their Suspense fallback is nothing); they ride with the page's chunk now, through the same importers the page uses.
export const importWatchMorning = () => import("../pages/watch/MorningRead").then((m) => ({ default: m.MorningRead }));
export const importWatchAsk = () => import("../pages/watch/AskBox");
export const importWatch = () => {
  const route = import("../pages/watch");
  return withCards(route, preloadImporter(importWatchMorning), preloadImporter(importWatchAsk));
};

// ── href → importer map (keyed exactly as the nav links / routes) ────────────
// A route may map to a shared page component (e.g. /forecast + /review both
// render the Forecast page); both keys point at the same importer so either
// hover warms the right chunk.
export const routeImporters: Record<string, () => Promise<unknown>> = {
  "/banking": importCommandCenter,
  "/bills": importBills,
  "/forecast": importForecast,
  // (Stage 3) /review and /review/categories redirect to Reconcile: warm that page.
  "/review": importCommandCenter,
  "/review/categories": importCommandCenter,
  "/debt": importAvalanche,
  "/avalanche": importAvalanche,
  "/amex": importAmex,
  "/amex/back": importGetItBack,
  "/transactions": importRegister,
  "/budget": importBudget,
  "/settings": importSettings,
  "/watch": importWatch,
  "/mapping-rules": importMappingRules,
};

// ── Which routes' chunks STATICALLY pull the chart library (vendor-charts) ───
// (perf phase 2) A speculative warm never fetches vendor-charts: these routes are
// warmed on idle only once a chart the person could see has loaded it. Hover,
// focus and press still warm them (`prefetchRoute`). `speculativeWarm.test.ts`
// walks each page's static imports and keeps this list exact.
export const CHART_ROUTES: ReadonlySet<string> = new Set([
  "/forecast",
  "/amex",
]);

/** True when warming `href` would fetch the chart library. */
export function routeNeedsCharts(href: string): boolean {
  const key = bestKey(href);
  return key !== null && CHART_ROUTES.has(key);
}

/**
 * A GUESSED warm (idle, not a hover): the route's chunk, unless that would bring
 * the chart library before any chart is on screen. Returns whether it warmed.
 */
export function prefetchRouteSpeculatively(href: string): boolean {
  if (routeNeedsCharts(href) && !chartsLoaded()) return false;
  prefetchRoute(href);
  return true;
}

// Chunks we've already kicked off — prefetch is a no-op after the first call
// for a given importer, so repeated hovers cost nothing.
const prefetched = new Set<string>();

/** The map key (longest-prefix match) for `href`, or null when it has no chunk. */
function bestKey(raw: string): string | null {
  // The path only: `/banking#needs-you` and `/banking?account=…` are Banking's chunk.
  const href = raw.split(/[?#]/)[0]!;
  let best: string | null = null;
  for (const key of Object.keys(routeImporters)) {
    if (href === key || href.startsWith(key + "/")) {
      if (best === null || key.length > best.length) best = key;
    }
  }
  return best;
}

/**
 * Warm the JS chunk for the route `href` maps to. Finds the best (longest-
 * prefix) matching importer — so `/bills/all` warms the Bills list (not the
 * Overview) and `/reports/debt` warms the Debt report (not the Reports hub) —
 * and calls it once. Safe to call on every hover/focus/idle: SSR-guarded and
 * deduped, so it never double-fetches.
 */
export function prefetchRoute(href: string): void {
  if (typeof window === "undefined") return;
  const best = bestKey(href);
  if (best === null || prefetched.has(best)) return;
  prefetched.add(best);
  // Fire-and-forget; on failure, drop from the set so a later hover retries.
  // (#perf) Through `preloadImporter`, not the bare importer: App.tsx's
  // `lazyWithPreload` shares that cache, so a warmed route renders without
  // suspending (no ~300 ms Suspense retry hold).
  void preloadImporter(routeImporters[best] as () => Promise<{ default: never }>).catch(() => {
    prefetched.delete(best);
    failed.add(best);
  });
}

// Chunks that failed to load: the shell stops waiting on them and lets the
// route's own `lazyWithPreload` fallback (and error boundary) take over.
const failed = new Set<string>();

/**
 * (#perf) null when the page for `href` can render RIGHT NOW without suspending
 * (no chunk of its own, already loaded, or known to have failed). Otherwise a
 * promise that settles when its chunk is in. The shell waits on this instead of
 * mounting a `lazy()` that would suspend: React holds a suspended tree's retry
 * ~300 ms after the fallback commits, even when the chunk arrives in 20 ms.
 */
export function whenRouteChunkLoaded(href: string): Promise<void> | null {
  const key = bestKey(href);
  if (key === null || failed.has(key)) return null;
  const importer = routeImporters[key] as () => Promise<{ default: never }>;
  if (loadedModule(importer)) return null;
  prefetched.add(key);
  return preloadImporter(importer).then(
    () => undefined,
    () => {
      failed.add(key);
    },
  );
}

/** Tests only: forget which chunks were asked for. */
export function _resetRoutePrefetchForTests(): void {
  prefetched.clear();
  failed.clear();
}
