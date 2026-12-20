import { getGetOnItsWayQueryKey, getOnItsWay } from "@workspace/api-client-react/features";
import type { DetailsRow, RowsSource } from "@/components/details/types";
import { ON_ITS_WAY_CACHE, ON_ITS_WAY_PARAMS } from "./useOnItsWay";

/**
 * (ON ITS WAY) The rows behind the chip: each card payment the bank has not matched yet, as the figure counts it (money
 * leaving checking, so the amounts are negative and add up to the chip). Each row has the one action, "Not from checking",
 * which drops that hold. The same query as the chip's own (one request).
 */
export function onItsWaySource(input: { expectedCount?: number; notFromChecking: (row: DetailsRow) => Promise<unknown> }): RowsSource {
  return {
    id: "on-its-way",
    title: "On its way",
    noun: { one: "row", many: "rows" },
    empty: "No rows.",
    rowSign: -1,
    hideCategory: true,
    ...(input.expectedCount != null ? { expectedCount: input.expectedCount } : {}),
    rowAction: { label: "Not from checking", run: input.notFromChecking },
    query: {
      queryKey: getGetOnItsWayQueryKey(ON_ITS_WAY_PARAMS),
      queryFn: () => getOnItsWay(ON_ITS_WAY_PARAMS),
      ...ON_ITS_WAY_CACHE,
    },
  };
}
