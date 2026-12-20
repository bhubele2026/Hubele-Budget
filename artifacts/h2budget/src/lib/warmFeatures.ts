import type { QueryClient } from "@tanstack/react-query";
import {
  getAvalancheWeekly,
  getAvalancheWeeklyPicture,
  getGetAvalancheWeeklyPictureQueryKey,
  getGetAvalancheWeeklyQueryKey,
  getGetWatchBrainQueryKey,
  getGetWatchCardPlanQueryKey,
  getGetWatchFixesQueryKey,
  getGetWatchLearnedQueryKey,
  getGetWatchMorningQueryKey,
  getGetWatchQueryKey,
  getGetWatchRecordQueryKey,
  getGetWatchReviewQueryKey,
  getWatch,
  getWatchBrain,
  getWatchCardPlan,
  getWatchFixes,
  getWatchLearned,
  getWatchMorning,
  getWatchRecord,
  getWatchReview,
} from "@workspace/api-client-react/features";

// (PERF) The warm-ups whose operations live in the `features` sub-module. `warmRoutes.ts` (and, through it, warmRoutesData.ts) is not to import it statically and may not
// import that module (featuresImportGraph.test.ts), so it loads THIS file with a dynamic import, the way it loads warmAmex.

/** The Debt page's weekly plan and the picture's weekly curve, asked beside the settings (see `warmDebt`). */
export function warmDebtWeekly(qc: QueryClient): void {
  const weekly = { staleTime: 5 * 60_000, gcTime: 30 * 60_000 } as const;
  void qc.prefetchQuery({ queryKey: getGetAvalancheWeeklyQueryKey(), queryFn: ({ signal }) => getAvalancheWeekly({ signal }), ...weekly });
  void qc.prefetchQuery({
    queryKey: getGetAvalancheWeeklyPictureQueryKey(),
    queryFn: ({ signal }) => getAvalancheWeeklyPicture({ signal }),
    ...weekly,
  });
}

/** (PERF) The Watch page's first reads, under the page's own keys and cache (`pages/watch/index.tsx`, its week review and morning read). */
export function warmWatch(qc: QueryClient, params: { from: string; to: string }): void {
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
  // The Card plan card (same options as its own hook), so it is there with the page and does not push "This week" down.
  void qc.prefetchQuery({ queryKey: getGetWatchCardPlanQueryKey(), queryFn: ({ signal }) => getWatchCardPlan({ signal }), staleTime: 2 * 60_000, gcTime: 30 * 60_000 });
}
