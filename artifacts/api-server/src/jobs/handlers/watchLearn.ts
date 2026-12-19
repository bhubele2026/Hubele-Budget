import type { Job } from "pg-boss";
import { householdTodayISO } from "../../lib/householdClock";
import { logger } from "../../lib/logger";
import { recomputeBaselines, type BaselineRun } from "../../monitor/learn/baselines";
import { emit } from "../emit";
import { QUEUES } from "../queues";
import { householdsToSnapshot } from "./metricsSnapshot";

// (Watch W3) The nightly learning pass: queue `watch.learn`.
//
//   { householdId, ownerUserId, asOf? }  one household's pass (`recomputeBaselines`).
//   { fanout: true }                     the 03:50 America/Chicago tick, twenty minutes after the nightly record
//                                        (`metrics.snapshot`, 03:30): one per-household job for every household with a
//                                        debt or a Plaid item. One schedule, however many households there are.
//
// Idempotent: every row is an upsert on (household, kind, key), so a retry or a second run in a day leaves the same
// rows with the same numbers. A per-household job is a pg-boss singleton per household per day.
// ⭐ It reads only what is already stored: it never calls Plaid, a model, or the bank.

export const WATCH_LEARN_CRON = "50 3 * * *";
export const WATCH_LEARN_TZ = "America/Chicago";

export interface WatchLearnJobData {
  householdId?: string;
  ownerUserId?: string;
  asOf?: string;
  fanout?: boolean;
}

export function watchLearnSendOptions(householdId: string, day: string) {
  return { singletonKey: `watch-learn:${householdId}:${day}`, singletonSeconds: 6 * 60 * 60, expireInSeconds: 300, retryLimit: 2 } as const;
}

export async function enqueueWatchLearn(householdId: string, ownerUserId: string, day: string = householdTodayISO()): Promise<string | null> {
  return emit(QUEUES.watchLearn, { householdId, ownerUserId, asOf: day }, watchLearnSendOptions(householdId, day));
}

export async function handleWatchLearn(jobs: Job<WatchLearnJobData>[]): Promise<{ households: number; fannedOut: number; runs: BaselineRun[] }> {
  let households = 0;
  let fannedOut = 0;
  const runs: BaselineRun[] = [];
  for (const job of jobs) {
    const data = job.data ?? {};
    if (data.fanout) {
      for (const h of await householdsToSnapshot()) {
        await enqueueWatchLearn(h.householdId, h.ownerUserId);
        fannedOut++;
      }
      continue;
    }
    if (!data.householdId || !data.ownerUserId) {
      logger.warn({ jobId: job.id }, "watch learn job without a household; dropped");
      continue;
    }
    runs.push(await recomputeBaselines(data.householdId, data.ownerUserId, data.asOf ?? householdTodayISO()));
    households++;
  }
  return { households, fannedOut, runs };
}
