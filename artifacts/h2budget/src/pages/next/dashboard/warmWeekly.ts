import type { QueryClient } from "@tanstack/react-query";
import { getAvalancheWeekly, getGetAvalancheWeeklyQueryKey } from "@workspace/api-client-react/features";
import { lastKnown } from "@/lib/lastKnown";

const MIN = 60_000;
/** The Debt page's own weekly-plan cache (`usePayThisFriday`): one plan, one key, for the row and the page. */
const WEEKLY_CACHE = { staleTime: 5 * MIN, gcTime: 30 * MIN } as const;

/**
 * (perf) Ask for the weekly plan as soon as the Overview's "Pay this Friday" chunk has run, under the Debt page's own
 * key and cache. The device's last plan for this person paints at once (lib/lastKnown.ts) and is asked again here.
 * Lazy only: it reads the `features` module.
 */
export function warmWeekly(qc: QueryClient): void {
  const lk = lastKnown();
  const painted = !!(lk?.w && lk.wt && qc.getQueryData(getGetAvalancheWeeklyQueryKey()) === undefined);
  if (painted) qc.setQueryData(getGetAvalancheWeeklyQueryKey(), lk!.w, { updatedAt: lk!.wt });
  void qc.prefetchQuery({
    queryKey: getGetAvalancheWeeklyQueryKey(),
    queryFn: ({ signal }) => getAvalancheWeekly({ signal }),
    ...WEEKLY_CACHE,
    // A painted copy is never "fresh": ask the server even when the copy is recent.
    ...(painted ? { staleTime: 0 } : {}),
  });
}
