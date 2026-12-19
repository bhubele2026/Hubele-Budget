import { getGetWatchWeekRowsQueryKey, getWatchWeekRows, type GetWatchWeekRowsParams } from "@workspace/api-client-react/features";
import type { RowsSource } from "./types";

const MIN = 60_000;


/**
 * ⭐ (click-in 2b) A Watch week figure as a rows source: the parts of the figure the hourly look STORED. `figure` is the number
 * that was clicked; the server lists the week's rows for those categories by the same pass that made the figure, and when
 * the ledger has moved since the look one short row says by how much, so the footer is always the figure clicked.
 * `lineKey` is a weekly line's category id, or the stored Last week review's place for a review line (`reviewLine`).
 */
export function watchWeekRowsSource(input: {
  title: string;
  start: string;
  end: string;
  figure: number;
  categoryIds?: readonly string[];
  reviewLine?: string;
  /** When the look ran (ISO): rows created after it are said to have come in since. */
  asOf?: string | null;
  expectedCount?: number;
}): RowsSource {
  const params: GetWatchWeekRowsParams = {
    start: input.start,
    end: input.end,
    figure: input.figure.toFixed(2),
    ...(input.asOf ? { asOf: input.asOf } : {}),
    ...(input.reviewLine !== undefined ? { reviewLine: input.reviewLine } : { categoryIds: (input.categoryIds ?? []).join(",") }),
  };
  return {
    id: `watch-week-rows:${JSON.stringify(params)}`,
    title: input.title,
    noun: { one: "charge", many: "charges" },
    empty: "Nothing was spent.",
    rowSign: -1,
    ...(input.expectedCount != null ? { expectedCount: input.expectedCount } : {}),
    query: {
      queryKey: getGetWatchWeekRowsQueryKey(params),
      queryFn: () => getWatchWeekRows(params),
      // As the Cards rows: a minute fresh so a hover's prefetch is kept; any write refetches it (`mutationInvalidation`'s `/api/watch` prefix).
      staleTime: MIN,
      gcTime: 10 * MIN,
    },
  };
}
