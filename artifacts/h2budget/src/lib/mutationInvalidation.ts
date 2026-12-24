import type { QueryClient } from "@tanstack/react-query";
import {
  getGetSpineQueryKey,
  getGetForecastBankBalanceExplainQueryKey,
} from "@workspace/api-client-react";

/**
 * ⭐ WHAT EVERY SUCCESSFUL WRITE MARKS STALE. `App.tsx`'s `mutationCache` calls
 * this on every mutation's success, so no page has to remember it.
 *
 * - The spine: almost any write can move one of its numbers.
 * - "Why this number?": it explains the spine's bank balance, so it must never
 *   be older than it.
 * - Every `/api/reports/*` aggregate: spending facts include category
 *   edits, and must refresh with the ledger even when a page only
 *   invalidates transactions.
 * - (T4) The Amex summary, and (click-in) the rows behind its figures.
 * - (T1) The banking review (`/api/banking/review`, every account and range):
 *   it shows the same balance and check as the spine.
 * - ⭐ (C5) The cash signal (`/api/forecast/cash-signal`, every horizon): a write
 *   that moves spend moves the forecast, its overview and the dashboard's forecast panel.
 *
 * - ⭐ (2026-11-12) Banking's Needs you (`/api/banking/needs-you`): a category or a
 *   match written anywhere (the register, Amex, Review) can settle one of its rows.
 *
 * - ⭐ (Budget Picture) The Picture card on Budget (`/api/budget/picture`, every month): plan lines, spending and the weekly
 *   figure all feed it, so any write marks it stale.
 *
 * - ⭐ (AVAL-W) The weekly avalanche (`/api/avalanche/weekly`): each week pays
 *   the most the forecast says is safe, so any write that moves the curve moves it.
 *
 * - ⭐ (Watch W1) The Watch (`/api/watch`, `/api/watch/record`): a write can clear what the hourly look found, and a person's
 *   answer on a finding changes the list; the next read asks again.
 *
 * - ⭐ (Watch W6) The Brain (`/api/watch/brain`): a note told, edited, pinned, deleted or marked wrong, and a "Learn now",
 *   move what H2 knows; a bank write can move what the next overnight pass learns, and the page asks again.
 *
 * - ⭐ (SAVINGS) The goals (`/api/goals…`: the list, a goal's moves and its spend candidates): paying a charge from
 *   Savings, undoing it or correcting the held amount moves what they list, and the spine's Savings with it.
 *
 * `invalidateQueries` refetches only mounted queries; anything else is simply
 * marked stale for its next reader. `mutationInvalidation.test.ts` pins every
 * key, so dropping one fails a test.
 */
/** (T1) The banking review: its balance, its check and its buckets move with any write (a prefix: every account and range). */
export const BANKING_REVIEW_KEY = ["/api/banking/review"] as const;
/** (T4) The Amex summary: a prefix, so every param suffix is covered. */
export const AMEX_SUMMARY_KEY = ["/api/amex/summary"] as const;
/** (Click-in) The rows behind the Amex summary's figures (`/api/amex/summary/rows`, every card, period, bucket and day): a distinct first element, so it needs its own prefix. */
export const AMEX_ROWS_KEY = ["/api/amex/summary/rows"] as const;
/** (Click-in 2) The rows behind the Budget, calendar, Banking and Cards-needs-you figures: each its own URL, so one pattern covers them. */
export const CLICK_IN_ROWS_PATTERN = /^\/api\/(budget\/months\/[^/]+\/rows|budget\/picture\/(day-rows|layer-lines)|banking\/(flow-rows|planned-rows)|amex\/needs-you-rows)$/;
/** (Get it back) The page and the rows behind its figures: card rows, marks and category writes all move them. */
export const GET_IT_BACK_KEY = ["/api/cards/get-it-back"] as const;
export const GET_IT_BACK_ROWS_KEY = ["/api/cards/get-it-back/rows"] as const;
/** (C5) The cash signal: a prefix, so every horizon and dry run is covered. */
export const CASH_SIGNAL_KEY = ["/api/forecast/cash-signal"] as const;
/** (2026-11-12) Banking's Needs you list: any category or match write can settle one of its rows. */
export const NEEDS_YOU_KEY = ["/api/banking/needs-you"] as const;
/** (Watch W6) What H2 knows about the household: the Brain's facts. */
export const WATCH_BRAIN_KEY = ["/api/watch/brain"] as const;
/** (Budget Picture) The Budget page's Picture card (funnel, river, boxes, calendar): a prefix, so every month is covered. */
export const BUDGET_PICTURE_KEY = ["/api/budget/picture"] as const;
/** (New bank) Which bank account is the main bank: a choice, a link or a sync can move it (and the "Pick your main bank" state). */
export const MAIN_BANK_KEY = ["/api/forecast/main-bank"] as const;
/** (On its way) The card payments held against checking (the chip, its rows, the Forecast's marked rows): any write can pair one with its bank debit. */
export const ON_ITS_WAY_KEY = ["/api/forecast/on-its-way"] as const;
/** (AVAL-W) The weekly avalanche plan: priced on the forecast curve. */
export const AVALANCHE_WEEKLY_KEY = ["/api/avalanche/weekly"] as const;

/**
 * (Watch W3) What the Watch has learned and the ranked fix. Forgetting an "expected" rule moves no money, so it opts
 * out of the app-wide refresh (`OWN_INVALIDATION`) and marks exactly these two stale: the list of rules, and the
 * ranked fix (which is read from the same stored baselines). A prefix each, so any params are covered.
 */
export const WATCH_LEARNED_KEY = ["/api/watch/learned"] as const;
export const WATCH_FIXES_KEY = ["/api/watch/fixes"] as const;

export function invalidateWatchLearned(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: WATCH_LEARNED_KEY });
  void queryClient.invalidateQueries({ queryKey: WATCH_FIXES_KEY });
}

export function invalidateAfterWrite(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: getGetSpineQueryKey() });
  void queryClient.invalidateQueries({ queryKey: getGetForecastBankBalanceExplainQueryKey() });
  void queryClient.invalidateQueries({ queryKey: BANKING_REVIEW_KEY });
  void queryClient.invalidateQueries({ queryKey: NEEDS_YOU_KEY });
  // (T4) The Amex summary moves with any write too.
  void queryClient.invalidateQueries({ queryKey: AMEX_SUMMARY_KEY });
  // (Click-in) ... and so do the rows behind its figures, whenever a pop-up has them open.
  void queryClient.invalidateQueries({ queryKey: AMEX_ROWS_KEY });
  void queryClient.invalidateQueries({ queryKey: GET_IT_BACK_KEY });
  void queryClient.invalidateQueries({ queryKey: GET_IT_BACK_ROWS_KEY });
  void queryClient.invalidateQueries({ predicate: (q) => CLICK_IN_ROWS_PATTERN.test(String(q.queryKey[0])) });
  // (C5) The forecast's hook reserves move with a plan write (and with any spend).
  void queryClient.invalidateQueries({ queryKey: CASH_SIGNAL_KEY });
  // (On its way) A bank row that arrives (or a card row that is edited) can pair a held payment; a mark "Not from checking" drops one.
  void queryClient.invalidateQueries({ queryKey: ON_ITS_WAY_KEY });
  // (AVAL-W) The weekly avalanche is priced on that curve.
  void queryClient.invalidateQueries({ queryKey: AVALANCHE_WEEKLY_KEY });
  // (Budget Picture) Plan lines, spending and the weekly figure all feed it.
  void queryClient.invalidateQueries({ queryKey: BUDGET_PICTURE_KEY });
  // (New bank) The main bank answer: a choice, a link or a sync can move it.
  void queryClient.invalidateQueries({ queryKey: MAIN_BANK_KEY });
  // (Watch W6) The Brain's facts.
  void queryClient.invalidateQueries({ queryKey: WATCH_BRAIN_KEY });
  // (Watch Best cut) It is worked out on the plan's own debt-free month, so whatever moves the plan moves it.
  void queryClient.invalidateQueries({ queryKey: WATCH_FIXES_KEY });
  // Every /api/reports/ aggregate, and (SAVINGS) the goals: the key's first element is the URL
  // (`/api/goals/<id>/moves`), so a predicate, not a prefix.
  void queryClient.invalidateQueries({
    predicate: (q) => /^\/api\/(reports\/|goals|watch)/.test(String(q.queryKey[0])),
  });
  invalidateBankLedger(queryClient);
}

/**
 * (PR14) Every ledger or ledger-balance query: the Chase list's pages (an
 * infinite key, `["infinite", "/api/transactions/ledger", …]`) and the balances
 * behind its charts. Their review counts, totals and running balances move with
 * any transaction write, and neither key starts with `/api/transactions`'s own
 * list key, so the list pages' `getListTransactionsQueryKey()` never reached
 * them.
 */
export function isBankLedgerQueryKey(key: readonly unknown[]): boolean {
  return key.some(
    (k) =>
      typeof k === "string" &&
      (k.startsWith("/api/transactions/ledger") || k.startsWith("/api/transactions/balances")),
  );
}

export function invalidateBankLedger(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ predicate: (q) => isBankLedgerQueryKey(q.queryKey) });
}

/** (PR14 review M3) The Chase list's pages only: not the balances behind its charts. */
export function isBankLedgerListKey(key: readonly unknown[]): boolean {
  return key.some((k) => typeof k === "string" && k.startsWith("/api/transactions/ledger"));
}

/**
 * (PR14 review M3) Marks the Chase list's pages stale once. A review write
 * moves the `reviewed` flag and nothing else (`chaseReviewMovesNoMoney`
 * integration test): no balance, spending figure or spine number, so it
 * refetches the lists and nothing more.
 */
export function invalidateBankLedgerLists(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ predicate: (q) => isBankLedgerListKey(q.queryKey) });
}

/**
 * (PR14 review M3) Mutation `meta` for a write that invalidates exactly what it
 * moves itself, once, instead of the rule above firing per request: the Chase
 * review writes (a 200-id chunk loop would fire it per chunk, each refetch
 * cancelling the last while the server still did the work) and the UI-preference
 * save (it moves no data at all).
 */
export const OWN_INVALIDATION = { invalidateAfterWrite: false } as const;

export function shouldInvalidateAfterWrite(meta: Record<string, unknown> | undefined): boolean {
  return meta?.invalidateAfterWrite !== false;
}

/**
 * ⚠️ (PERF) A write starts: every read still IN FLIGHT that nobody is looking at (the idle warm-up of the other pages,
 * a hover prefetch) is cancelled, so its answer, read before the write, can never land as fresh data (or reach the
 * device's copy). The cancelled query goes back to what it held; the write's own invalidation marks it stale and
 * the next page that reads it asks again. A read a page is showing is left alone: the invalidation refetches that one.
 */
export function cancelUnobservedFetches(queryClient: QueryClient): void {
  void queryClient.cancelQueries({ predicate: (q) => q.getObserversCount() === 0 && q.state.fetchStatus === "fetching" }).catch(() => {});
}

/** What `App.tsx`'s `mutationCache` runs after every successful write. */
export function onWriteSuccess(
  queryClient: QueryClient,
  mutation: { meta?: Record<string, unknown> },
): void {
  if (shouldInvalidateAfterWrite(mutation.meta)) invalidateAfterWrite(queryClient);
}

/**
 * (W5) Ask H2 (`POST /api/watch/ask`). A question moves no money and no figure, so it does NOT fire the rule above
 * (`WATCH_ASK_META`); it marks only its own history stale. The key is the generated mutation's own.
 */
export const WATCH_ASK_MUTATION_KEY = ["askWatch"] as const;
/** The signed-in person's last questions (`GET /api/watch/ask/history`). */
export const WATCH_ASK_HISTORY_KEY = ["/api/watch/ask/history"] as const;
export const WATCH_ASK_META = OWN_INVALIDATION;
