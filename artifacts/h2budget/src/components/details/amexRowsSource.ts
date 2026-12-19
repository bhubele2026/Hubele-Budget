import type { QueryClient } from "@tanstack/react-query";
import { getAmexSummaryRows, getGetAmexSummaryRowsQueryKey } from "@workspace/api-client-react/features";
import type { RangeMode } from "@/lib/timeRange";
import type { RowsSource } from "./types";

/** A week of the Amex summary's rows changes only with a write; a minute of freshness keeps a re-open instant. */
const MIN = 60_000;

const DAY_WORDS = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" });
/** "Thursday, Dec 17" for a YYYY-MM-DD day. */
export const dayTitle = (iso: string): string => DAY_WORDS.format(new Date(`${iso}T00:00:00Z`));

const MODE_WORD: Record<RangeMode, string> = { wk: "week", mo: "month", yr: "year" };

export type AmexRowsBucket = "purchases" | "payments" | "refunds";

/**
 * ⭐ The Cards page's figures as rows sources: the week's purchases, a day's, what was paid, what was refunded.
 * `accountId` is the summary's own ("all" or one card's Plaid id), `period` the summary's own period. The rows come
 * from `GET /amex/summary/rows`, the same classification pass the figure was added up from.
 */
export function amexRowsSource(input: {
  accountId: string;
  period: { from: string; to: string };
  mode: RangeMode;
  bucket: AmexRowsBucket;
  /** One day of the period (a weekday bar). */
  day?: string;
  /** The count the clicked figure showed, so the frame reserves its height before the rows land. */
  expectedCount?: number;
}): RowsSource {
  const { accountId, period, mode, bucket, day, expectedCount } = input;
  const params = { accountId, from: period.from, to: period.to, bucket, ...(day ? { day } : {}) };
  const word = MODE_WORD[mode];
  const title = day
    ? `${bucket === "purchases" ? "Charged" : bucket === "payments" ? "Paid" : "Refunds"} ${dayTitle(day)}`
    : bucket === "purchases"
      ? `Charged this ${word}`
      : bucket === "payments"
        ? `Paid this ${word}`
        : `Refunds this ${word}`;
  const noun =
    bucket === "purchases"
      ? { one: "charge", many: "charges" }
      : bucket === "payments"
        ? { one: "payment", many: "payments" }
        : { one: "refund", many: "refunds" };
  return {
    id: `amex-rows:${JSON.stringify(params)}`,
    title,
    noun,
    empty: day ? "Nothing on this day." : `Nothing this ${word}.`,
    rowSign: bucket === "purchases" ? -1 : 1,
    ...(expectedCount != null ? { expectedCount } : {}),
    query: {
      queryKey: getGetAmexSummaryRowsQueryKey(params),
      queryFn: () => getAmexSummaryRows(params),
      staleTime: MIN,
      gcTime: 10 * MIN,
    },
  };
}

/** Hover or focus on a figure: fetch the rows now so the pop-up opens full. */
export function warmRows(qc: QueryClient, source: RowsSource): void {
  void qc.prefetchQuery(source.query);
}
