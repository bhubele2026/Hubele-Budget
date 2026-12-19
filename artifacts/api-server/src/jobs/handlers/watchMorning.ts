import type { Job } from "pg-boss";
import { db, householdsTable } from "@workspace/db";
import { logger } from "../../lib/logger";
import { sweepNewFindings } from "../../lib/watch/deliver";
import { runMorning } from "../../lib/watch/morning";
import { emit } from "../emit";
import { QUEUES } from "../queues";

// (Watch W2) The texts' clock: queue `watch.morning`.
//
//   { householdId }   one household's pass, every 15 minutes: (1) the morning text for each member who is due and has
//                     none today (`runMorning`: exactly one a day per member, the day's key is member + date), then
//                     (2) the alert sweep: findings the Watch wrote without calling the alert hook, texted under the
//                     same rules (`sweepNewFindings`; a finding already queued for a member is never texted again).
//   { fanout: true }  the cron tick: one job per household. The per-household job is a pg-boss singleton per slot.
//
// Idempotent: a retry or a second run in the same quarter-hour changes nothing (the recap row, the delivery key and
// the queue's unique pair each stop a repeat). Nothing here calls a bank or a model.

export const WATCH_MORNING_CRON = "*/15 * * * *";
export const WATCH_MORNING_TZ = "America/Chicago";

export interface WatchMorningJobData {
  householdId?: string;
  fanout?: boolean;
}

export function watchMorningSendOptions(householdId: string, now: Date = new Date()) {
  const slot = Math.floor(now.getTime() / (15 * 60_000));
  return { singletonKey: `watchmorning:${householdId}:${slot}`, singletonSeconds: 600, expireInSeconds: 300, retryLimit: 2 } as const;
}

export async function householdsToText(): Promise<string[]> {
  return (await db.select({ id: householdsTable.id }).from(householdsTable)).map((h) => h.id);
}

export async function handleWatchMorning(jobs: Job<WatchMorningJobData>[]): Promise<{ households: number; fannedOut: number }> {
  let households = 0;
  let fannedOut = 0;
  for (const job of jobs) {
    const data = job.data ?? {};
    if (data.fanout) {
      for (const id of await householdsToText()) {
        await emit(QUEUES.watchMorning, { householdId: id }, watchMorningSendOptions(id));
        fannedOut++;
      }
      continue;
    }
    if (!data.householdId) {
      logger.warn({ jobId: job.id }, "watch morning job without a household; dropped");
      continue;
    }
    await runMorning(data.householdId);
    await sweepNewFindings(data.householdId);
    households++;
  }
  return { households, fannedOut };
}
