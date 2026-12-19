import type { Job } from "pg-boss";
import { eq } from "drizzle-orm";
import { db, householdsTable, plaidItemsTable, debtsTable } from "@workspace/db";
import { householdTodayISO } from "../../lib/householdClock";
import { logger } from "../../lib/logger";
import { runLearner } from "../../watch/brain/learn";
import { emit } from "../emit";
import { QUEUES } from "../queues";

// (Watch W6) The nightly learner: queue `brain.learn`.
//
//   { householdId, ownerUserId, day }  one household's pass (`runLearner`).
//   { fanout: true }                   the 04:15 America/Chicago tick (after the 03:30 snapshot has stored the day's
//                                      record): one per-household job for each household with a Plaid item or a debt.
//
// A per-household job is a pg-boss singleton per household per day, and `runLearner` is idempotent (a second pass over
// the same data writes nothing), so a retry or a second tick is harmless. ⭐ It reads only what is already stored: it
// never calls Plaid and never calls a model. A throw fails the job; pg-boss retries it and then parks it in the DLQ.

export const BRAIN_CRON = "15 4 * * *";
export const BRAIN_TZ = "America/Chicago";

export interface BrainJobData {
  householdId?: string;
  ownerUserId?: string;
  day?: string;
  fanout?: boolean;
}

export function brainSendOptions(householdId: string, day: string) {
  return { singletonKey: `brain:${householdId}:${day}`, singletonSeconds: 6 * 60 * 60, expireInSeconds: 300, retryLimit: 2 } as const;
}

export async function enqueueBrainLearn(householdId: string, ownerUserId: string, day: string = householdTodayISO()): Promise<string | null> {
  return emit(QUEUES.brainLearn, { householdId, ownerUserId, day }, brainSendOptions(householdId, day));
}

/** Households with a debt or a Plaid item, with their owners (the nightly snapshot's own list). */
export async function householdsToLearn(): Promise<Array<{ householdId: string; ownerUserId: string }>> {
  const [withItems, withDebts] = await Promise.all([
    db.selectDistinct({ householdId: householdsTable.id, ownerUserId: householdsTable.ownerUserId }).from(plaidItemsTable).innerJoin(householdsTable, eq(plaidItemsTable.householdId, householdsTable.id)),
    db.selectDistinct({ householdId: householdsTable.id, ownerUserId: householdsTable.ownerUserId }).from(debtsTable).innerJoin(householdsTable, eq(debtsTable.householdId, householdsTable.id)),
  ]);
  const byId = new Map<string, string>();
  for (const r of [...withItems, ...withDebts]) byId.set(r.householdId, r.ownerUserId);
  return [...byId].map(([householdId, ownerUserId]) => ({ householdId, ownerUserId }));
}

export async function handleBrainJobs(jobs: Job<BrainJobData>[]): Promise<{ households: number; fannedOut: number }> {
  let households = 0;
  let fannedOut = 0;
  for (const job of jobs) {
    const data = job.data ?? {};
    if (data.fanout) {
      for (const h of await householdsToLearn()) {
        await enqueueBrainLearn(h.householdId, h.ownerUserId);
        fannedOut++;
      }
      continue;
    }
    if (!data.householdId || !data.ownerUserId) {
      logger.warn({ jobId: job.id }, "brain job without a household; dropped");
      continue;
    }
    await runLearner(data.householdId, data.ownerUserId);
    households++;
  }
  return { households, fannedOut };
}
