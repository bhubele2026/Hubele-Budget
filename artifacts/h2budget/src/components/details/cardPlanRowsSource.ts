import { getGetWatchCardPlanRowsQueryKey, getWatchCardPlanRows } from "@workspace/api-client-react/features";
import type { RowsSource } from "./types";

const MIN = 60_000;

/** (Watch: card plan) The rows behind one card-plan line, by their ids (`GET /watch/card-plan/rows`): read-only. */
export function cardPlanRowsSource(input: { title: string; ids: readonly string[] }): RowsSource {
  const params = { ids: input.ids.join(",") };
  return {
    id: `watch-card-plan-rows:${params.ids}`,
    title: input.title,
    noun: { one: "row", many: "rows" },
    empty: "No rows.",
    rowSign: -1,
    expectedCount: input.ids.length,
    query: {
      queryKey: getGetWatchCardPlanRowsQueryKey(params),
      queryFn: () => getWatchCardPlanRows(params),
      staleTime: MIN,
      gcTime: 10 * MIN,
    },
  };
}
