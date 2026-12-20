import type { QueryClient } from "@tanstack/react-query";
import {
  getAvalancheExtra,
  getAvalancheSettings,
  getAvalancheWeekly,
  getAvalancheWeeklyPicture,
  getBillsSummary,
  getForecast,
  getForecastCashSignal,
  getGetAvalancheExtraQueryKey,
  getGetAvalancheSettingsQueryKey,
  getGetAvalancheWeeklyPictureQueryKey,
  getGetAvalancheWeeklyQueryKey,
  getGetBillsSummaryQueryKey,
  getGetForecastCashSignalQueryKey,
  getGetForecastQueryKey,
  getGetWatchBrainQueryKey,
  getGetWatchFixesQueryKey,
  getGetWatchLearnedQueryKey,
  getGetWatchMorningQueryKey,
  getGetWatchQueryKey,
  getGetWatchRecordQueryKey,
  getGetWatchReviewQueryKey,
  getListCategoriesQueryKey,
  getListDebtBalanceHistoryQueryKey,
  getListDebtsQueryKey,
  getListRecurringItemsQueryKey,
  getWatch,
  getWatchBrain,
  getWatchFixes,
  getWatchLearned,
  getWatchMorning,
  getWatchRecord,
  getWatchReview,
  listCategories,
  listDebtBalanceHistory,
  listDebts,
  listRecurringItems,
} from "@workspace/api-client-react";
import { warmBudget, warmBudgetMonth } from "@/pages/budget/warm";
import { householdToday } from "@/lib/householdDay";
import { prefetchRoute } from "./routePrefetch";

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

/** The path alone: no query, no `#fragment` (`/banking#needs-you` warms Banking). */
const pathOf = (href: string) => href.split(/[?#]/)[0]!;
const lazyWarm = (load: () => Promise<void>) => void load().catch(() => {});

/** (Q4) Every ledger row's category word reads this list: warmed so it is not "Unknown" on the first paint. */
function warmCategories(qc: QueryClient): void {
  void qc.prefetchQuery({ queryKey: getListCategoriesQueryKey(), queryFn: () => listCategories() });
}

/**
 * (PERF) The Overview's own reads that sit behind its lazy cards (the over-budget card's month, the cards card's week, the
 * debt card's inputs): asked at the open, beside the spine, not when each card's chunk has mounted a round trip later.
 */
export function warmHome(qc: QueryClient): void {
  warmBudgetMonth(qc);
  lazyWarm(async () => (await import("@/pages/amexQueries")).warmAmex(qc));
  void qc.prefetchQuery({ queryKey: getListDebtsQueryKey(), queryFn: () => listDebts() });
  void qc.prefetchQuery({ queryKey: getGetAvalancheSettingsQueryKey(), queryFn: () => getAvalancheSettings() });
  void qc.prefetchQuery({ queryKey: getGetAvalancheExtraQueryKey(), queryFn: () => getAvalancheExtra() });
}

/** The Watch page's record window (30 days to today, the page's own default: `pages/watch/index.tsx`). */
export function watchRecordParams(now: Date = new Date()) {
  const today = householdToday(now);
  const from = new Date(`${today}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 29);
  return { from: from.toISOString().slice(0, 10), to: today };
}

/**
 * (PERF) The Debt page's first reads. The weekly plan (and the picture's weekly curve) are only wanted by a household on
 * the weekly cadence, which the settings say; asking AFTER the settings made the page's slowest call start a full round
 * trip late (1.5 s on a slow link). So they are asked beside the settings, unless the settings are already known and say
 * monthly (Home's "Pay this week" makes the same bet, `warmPayThisWeek`).
 */
export function warmDebt(qc: QueryClient): void {
  void qc.prefetchQuery({ queryKey: getListDebtsQueryKey(), queryFn: () => listDebts() });
  void qc.prefetchQuery({ queryKey: getGetAvalancheSettingsQueryKey(), queryFn: () => getAvalancheSettings() });
  void qc.prefetchQuery({ queryKey: getGetAvalancheExtraQueryKey(), queryFn: () => getAvalancheExtra() });
  void qc.prefetchQuery({ queryKey: getListDebtBalanceHistoryQueryKey(), queryFn: () => listDebtBalanceHistory() });
  void qc.prefetchQuery({ queryKey: getListCategoriesQueryKey(), queryFn: () => listCategories() });
  const known = qc.getQueryData<{ extraCadence?: string }>(getGetAvalancheSettingsQueryKey());
  if (known && known.extraCadence !== "weekly") return;
  const weekly = { staleTime: 5 * 60_000, gcTime: 30 * 60_000 } as const;
  void qc.prefetchQuery({ queryKey: getGetAvalancheWeeklyQueryKey(), queryFn: ({ signal }) => getAvalancheWeekly({ signal }), ...weekly });
  void qc.prefetchQuery({
    queryKey: getGetAvalancheWeeklyPictureQueryKey(),
    queryFn: ({ signal }) => getAvalancheWeeklyPicture({ signal }),
    ...weekly,
  });
}

/** (PERF) The Forecast page's first reads: the 90-day bundle and its cash signal, and the three lists it reads beside them. */
export function warmForecast(qc: QueryClient): void {
  void qc.prefetchQuery({ queryKey: getGetForecastQueryKey({ days: 90 }), queryFn: () => getForecast({ days: 90 }) });
  void qc.prefetchQuery({
    queryKey: getGetForecastCashSignalQueryKey({ horizonDays: 90 }),
    queryFn: () => getForecastCashSignal({ horizonDays: 90 }),
  });
  void qc.prefetchQuery({ queryKey: getListRecurringItemsQueryKey(), queryFn: () => listRecurringItems() });
  void qc.prefetchQuery({ queryKey: getListDebtsQueryKey(), queryFn: () => listDebts() });
  void qc.prefetchQuery({ queryKey: getGetAvalancheSettingsQueryKey(), queryFn: () => getAvalancheSettings() });
  void qc.prefetchQuery({ queryKey: getGetAvalancheExtraQueryKey(), queryFn: () => getAvalancheExtra() });
}

/** (PERF) The Watch page's first reads, under the page's own keys and cache (`pages/watch/index.tsx`, its week review and morning read). */
export function warmWatch(qc: QueryClient, now: Date = new Date()): void {
  const params = watchRecordParams(now);
  void qc.prefetchQuery({ queryKey: getGetWatchQueryKey(), queryFn: ({ signal }) => getWatch({ signal }), staleTime: 2 * 60_000, gcTime: 30 * 60_000 });
  void qc.prefetchQuery({
    queryKey: getGetWatchRecordQueryKey(params),
    queryFn: ({ signal }) => getWatchRecord(params, { signal }),
    staleTime: 10 * 60_000,
    gcTime: 60 * 60_000,
  });
  void qc.prefetchQuery({
    queryKey: getGetWatchMorningQueryKey(),
    queryFn: ({ signal }) => getWatchMorning({ signal }),
    staleTime: 60_000,
    gcTime: 30 * 60_000,
  });
  void qc.prefetchQuery({
    queryKey: getGetWatchReviewQueryKey(),
    queryFn: ({ signal }) => getWatchReview({ signal }),
    staleTime: 10 * 60_000,
    gcTime: 60 * 60_000,
  });
  // The Brain and what the Watch has learned sit on the same page. "Best cut" used to ask only after the learned list had
  // come back (it mounts inside it): a full round trip late. All three start together.
  void qc.prefetchQuery({ queryKey: getGetWatchBrainQueryKey(), queryFn: ({ signal }) => getWatchBrain({ signal }), staleTime: 5 * 60_000, gcTime: 30 * 60_000 });
  void qc.prefetchQuery({ queryKey: getGetWatchLearnedQueryKey(), queryFn: ({ signal }) => getWatchLearned({ signal }), staleTime: 5 * 60_000, gcTime: 30 * 60_000 });
  void qc.prefetchQuery({ queryKey: getGetWatchFixesQueryKey(), queryFn: ({ signal }) => getWatchFixes({ signal }), staleTime: 5 * 60_000, gcTime: 30 * 60_000 });
}

export function warmRoute(qc: QueryClient, hrefWithHash: string): void {
  // The route's JS chunk first: the data is no use before the page can render it.
  prefetchRoute(pathOf(hrefWithHash.split("#")[0]!));
  warmRouteData(qc, hrefWithHash);
}

/** (PERF) A route's first READS only, no chunk: the idle warm-up fetches data for a chart page before its chunk. */
export function warmRouteData(qc: QueryClient, hrefWithHash: string): void {
  const rawHref = hrefWithHash.split("#")[0]!;
  const href = pathOf(rawHref);
  const query = new URLSearchParams(rawHref.includes("?") ? rawHref.slice(rawHref.indexOf("?") + 1) : "");
  if (href === "/banking") {
    // A tile names its account (`?account=`); that is the account the page asks for.
    const account = query.get("account") ?? "";
    lazyWarm(async () => (await import("@/pages/banking/reviewParams")).warmBanking(qc, account));
    // (PERF) Needs you reads the category list; it mounts only after the review, so it asked a round trip late.
    warmCategories(qc);
  } else if ([...query.keys()].some((k) => !(href.startsWith("/forecast") && (k === "horizon" || k === "day")))) {
    // A link that names a month, card or period asks for a view the empty address does not: no guess.
    return;
  } else if (href === "/transactions") {
    lazyWarm(async () => (await import("@/pages/transactions/warm")).warmChase(qc));
    warmCategories(qc);
  } else if (href === "/amex") {
    lazyWarm(async () => (await import("@/pages/amexQueries")).warmAmex(qc));
    warmCategories(qc);
  } else if (href === "/forecast/overview" || href === "/forecast" || href === "/review") {
    // Review renders the same ForecastPage in a different mode, reading the identical bundle.
    warmForecast(qc);
  } else if (href === "/debt" || href === "/avalanche" || href === "/debts") {
    warmDebt(qc);
  } else if (href === "/watch") {
    warmWatch(qc);
  } else if (href === "/home") {
    warmHome(qc);
  } else if (href === "/bills") {
    // The Bills page asks for its month by name (this month's first day), so that is the key warmed.
    const now = new Date();
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
    void qc.prefetchQuery({ queryKey: getGetBillsSummaryQueryKey({ month }), queryFn: () => getBillsSummary({ month }) });
  } else if (href === "/budget") {
    warmBudget(qc);
  }
}
