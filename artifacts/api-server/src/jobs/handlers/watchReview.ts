import type { Job } from "pg-boss";
import { logger } from "../../lib/logger";
import { householdDayOf } from "../../lib/householdClock";
import { runWeekReview } from "../../lib/watch/weekReviewRun";
import { lastFullWeek } from "../../lib/watch/weekReview";
import { emit } from "../emit";
import { QUEUES } from "../queues";
import { householdsToText } from "./watchMorning";

// (Watch W7) The Sunday week review: queue `watch.review`.
//
//   { fanout: true }     the cron tick, Sundays 6:00 PM America/Chicago: one job per household.
//   { householdId }      one household: review the last full week, store it once, text the members who are due.
//
// Idempotent per household per week: the per-household job is a pg-boss singleton for the week, the review row is
// unique on (household, week start) and each text carries a key of member + week start. Nothing here calls a bank
// or a model.

export const WATCH_REVIEW_CRON = "0 18 * * 0";
export const WATCH_REVIEW_TZ = "America/Chicago";

export interface WatchReviewJobData {
  householdId?: string;
  fanout?: boolean;
}

export function watchReviewSendOptions(householdId: string, now: Date = new Date()) {
  const { weekStart } = lastFullWeek(householdDayOf(now));
  return { singletonKey: `watchreview:${householdId}:${weekStart}`, singletonSeconds: 6 * 3600, expireInSeconds: 600, retryLimit: 2 } as const;
}

export async function handleWatchReview(jobs: Job<WatchReviewJobData>[]): Promise<{ households: number; fannedOut: number }> {
  let households = 0;
  let fannedOut = 0;
  for (const job of jobs) {
    const data = job.data ?? {};
    if (data.fanout) {
      for (const id of await householdsToText()) {
        await emit(QUEUES.watchReview, { householdId: id }, watchReviewSendOptions(id));
        fannedOut++;
      }
      continue;
    }
    if (!data.householdId) {
      logger.warn({ jobId: job.id }, "watch review job without a household; dropped");
      continue;
    }
    await runWeekReview(data.householdId);
    households++;
  }
  return { households, fannedOut };
}
