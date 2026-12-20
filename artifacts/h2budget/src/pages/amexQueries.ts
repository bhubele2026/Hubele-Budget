import type { QueryClient } from "@tanstack/react-query";
import {
  getListTransactionsQueryKey,
  listTransactions,
} from "@workspace/api-client-react";
import { getAmexSummary, getGetAmexSummaryQueryKey } from "@workspace/api-client-react/features";
import {
  monthFirstISO,
  monthKeyOf,
  monthLastISO,
  type MonthKey,
} from "@/components/account-page/month-navigator";
import { WARM_DEFAULT, WARM_TXN } from "@/lib/warmCache";
import { AMEX_SOURCES } from "@/lib/amexSources";
import { cardsPeriodOf } from "@/lib/cardsPeriod";
import { householdToday } from "@/lib/householdDay";

/**
 * (P4) The Amex page's FIRST requests, built in one place so the page and the
 * nav's hover warm-up ask for identical keys. A warmed key that differs by one
 * argument from the page's is worse than no warm-up (it pays for the request
 * and the page still shows a skeleton).
 */
export const AMEX_MONTH_LIMIT = 1000;

/** "All cards" lists the workbook rows by source; one card lists its own rows by account. */
export type AmexScope = { plaidAccountId: string } | { source: string };
export const amexAllScope = (): AmexScope => ({ source: AMEX_SOURCES.join(",") });

/** The focused month's rows. */
export function amexMonthParams(month: MonthKey, scope: AmexScope) {
  return { limit: AMEX_MONTH_LIMIT, from: monthFirstISO(month), to: monthLastISO(month), ...scope };
}

/**
 * The summary's request (`accountId` is "all" or one card's external account id).
 * (P1) `rowsPerGroup: 50` (the API's most): the To-review buttons narrow the
 * activity to each group's rows, so the page asks for as many as it may list.
 */
export const AMEX_ROWS_PER_GROUP = 50;
export function amexSummaryParams(accountId: string, period: { from: string; to: string } | null) {
  return { accountId, from: period?.from ?? "", to: period?.to ?? "", rowsPerGroup: AMEX_ROWS_PER_GROUP };
}

/**
 * What /amex asks first with an empty address (Stage 4: the Cards page): the "all cards" summary for this week, and the
 * week's charges of every card (one bounded read: this week, 100 rows at most).
 */
export const CARDS_LIST_LIMIT = 100;
export function amexFirstParams(now: Date = new Date()) {
  const period = cardsPeriodOf("wk", householdToday(now));
  return {
    summary: amexSummaryParams("all", period),
    list: { limit: CARDS_LIST_LIMIT, from: period.from, to: period.to, ...amexAllScope() },
    summaryOn: true,
  };
}

export function warmAmex(qc: QueryClient): void {
  const first = amexFirstParams();
  if (first.summaryOn) {
    void qc.prefetchQuery({
      queryKey: getGetAmexSummaryQueryKey(first.summary),
      queryFn: () => getAmexSummary(first.summary),
      ...WARM_DEFAULT,
    });
  }
  void qc.prefetchQuery({
    queryKey: getListTransactionsQueryKey(first.list),
    queryFn: () => listTransactions(first.list),
    ...WARM_TXN,
  });
}
