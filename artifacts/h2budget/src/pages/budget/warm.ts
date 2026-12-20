import type { QueryClient } from "@tanstack/react-query";
import { WARM_DEFAULT, WARM_SLOW, WARM_TXN } from "@/lib/warmCache";
import {
  getBudgetMonth,
  getBudgetPicture,
  getGetBudgetMonthQueryKey,
  getGetWeeklySplitQueryKey,
  getListCategoriesQueryKey,
  getListTransactionsQueryKey,
  getWeeklySplit,
  listCategories,
  listTransactions,
} from "@workspace/api-client-react";
import { householdToday } from "@/lib/householdDay";
import { monthLastDay } from "./monthMath";

/**
 * ⭐ (PERF) THE BUDGET PAGE'S FIRST REQUESTS, BUILT IN ONE PLACE so the page and every early warm (module-load on a
 * direct open, the nav's hover, the landing's idle warm-up) ask for byte-identical keys. A warmed key that differs by
 * one argument from the page's is worse than no warm-up.
 *
 * The Picture card used to ask for its data only after the month had come back AND its lazy chunk had loaded: two
 * round trips in a row. It is asked here, with the month, under the card's own key (`PictureCard.tsx`, pinned by a test).
 */
export const BUDGET_MIN_MONTH = "2026-04-01";
/** Biggest charges: asked for by month with a floor and a small limit; a full answer is said on screen. */
export const BIGGEST_FLOOR = "50";
export const BIGGEST_LIMIT = 100;

/** The month the page opens on with an empty address. */
export function budgetOpeningMonth(now: Date = new Date()): string {
  const tm = `${householdToday(now).slice(0, 7)}-01`;
  return tm < BUDGET_MIN_MONTH ? BUDGET_MIN_MONTH : tm;
}

/** The month's biggest charges (this month only, a floor, a small limit: never the whole ledger). */
export function biggestParams(monthStart: string) {
  return { from: monthStart, to: monthLastDay(monthStart), excludeTransfers: true, minAmount: BIGGEST_FLOOR, limit: BIGGEST_LIMIT };
}

/** The Picture card's key: the card's own literal (`PictureCard.tsx`), `month` = "YYYY-MM". */
export const budgetPictureKey = (monthStart: string) => ["/api/budget/picture", { month: monthStart.slice(0, 7) }] as const;

/** The month's own read and the weekly split: what the Overview's over-budget card and the Budget page both open on. */
export function warmBudgetMonth(qc: QueryClient, now: Date = new Date()): void {
  const month = budgetOpeningMonth(now);
  void qc.prefetchQuery({ queryKey: getGetBudgetMonthQueryKey(month), queryFn: ({ signal }) => getBudgetMonth(month, { signal }), ...WARM_DEFAULT });
  void qc.prefetchQuery({ queryKey: getGetWeeklySplitQueryKey(), queryFn: ({ signal }) => getWeeklySplit({ signal }), ...WARM_DEFAULT });
}

export function warmBudget(qc: QueryClient, now: Date = new Date()): void {
  const month = budgetOpeningMonth(now);
  warmBudgetMonth(qc, now);
  void qc.prefetchQuery({ queryKey: getListCategoriesQueryKey(), queryFn: () => listCategories(), ...WARM_SLOW });
  const biggest = biggestParams(month);
  void qc.prefetchQuery({ queryKey: getListTransactionsQueryKey(biggest), queryFn: ({ signal }) => listTransactions(biggest, { signal }), ...WARM_TXN });
  // The Picture card, beside the month (not after it). Its own cache options: 30 s fresh.
  void qc.prefetchQuery({
    queryKey: budgetPictureKey(month),
    queryFn: ({ signal }) => getBudgetPicture({ month: month.slice(0, 7) }, { signal }),
    staleTime: 30_000,
    // 30 min, not the card's own 5: a query keeps the LONGEST gcTime anyone asked for, so the Picture is still in
    // memory after a half-hour away from Budget (it was dropped after 5 and showed an empty box again).
    gcTime: 30 * 60_000,
  });
}
