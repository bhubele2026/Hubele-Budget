import type { Job } from "pg-boss";
import { eq } from "drizzle-orm";
import { db, householdsTable, plaidItemsTable } from "@workspace/db";
import { logger } from "../../lib/logger";
import { runWatch, type WatchTrigger } from "../../monitor/watchRun";
import { emit } from "../emit";
import { QUEUES } from "../queues";

// (Watch W1) The hourly look: queue `watch.household`.
//
//   { householdId, ownerUserId, trigger }  one household's look (`runWatch`).
//   { fanout: true }                       the tick at five past every hour, America/Chicago: one per-household job for
//                                          each household with a Plaid item. One schedule, however many households.
//
// A per-household job is a pg-boss singleton per household per hour, so a second tick in the same hour does nothing
// (and `runWatch` itself makes one hourly look per household per hour). A look after a bank sync (`txn.arrived`) is a
// separate job, throttled to one per 10 minutes. ⭐ A look reads only what is already stored: it never calls Plaid.

export const WATCH_CRON = "5 * * * *";
export const WATCH_TZ = "America/Chicago";

export interface WatchJobData {
  householdId?: string;
  ownerUserId?: string;
  fanout?: boolean;
  trigger?: WatchTrigger;
  /** The hour this look belongs to (`YYYY-MM-DDTHH`, UTC): part of the singleton key. */
  hour?: string;
}

export function hourKeyOf(now: Date = new Date()): string {
  return now.toISOString().slice(0, 13);
}

/** pg-boss send options for one household's job. */
export function watchSendOptions(householdId: string, trigger: WatchTrigger, hour: string = hourKeyOf()) {
  return trigger === "hourly"
    ? ({ singletonKey: `watch:${householdId}:${hour}`, singletonSeconds: 3600, expireInSeconds: 300, retryLimit: 2 } as const)
    : ({ singletonKey: `watch-sync:${householdId}`, singletonSeconds: 600, expireInSeconds: 300, retryLimit: 2 } as const);
}

export async function enqueueWatch(householdId: string, ownerUserId: string, trigger: "hourly" | "sync" = "hourly", hour: string = hourKeyOf()): Promise<string | null> {
  return emit(QUEUES.watchHousehold, { householdId, ownerUserId, trigger, hour }, watchSendOptions(householdId, trigger, hour));
}

/** Households with at least one Plaid item (the monitor's own list), with their owners. */
export async function householdsToWatch(): Promise<Array<{ householdId: string; ownerUserId: string }>> {
  return db
    .selectDistinct({ householdId: householdsTable.id, ownerUserId: householdsTable.ownerUserId })
    .from(plaidItemsTable)
    .innerJoin(householdsTable, eq(plaidItemsTable.householdId, householdsTable.id));
}

export async function handleWatchJobs(jobs: Job<WatchJobData>[]): Promise<{ households: number; fannedOut: number }> {
  let households = 0;
  let fannedOut = 0;
  const hour = hourKeyOf();
  for (const job of jobs) {
    const data = job.data ?? {};
    if (data.fanout) {
      for (const h of await householdsToWatch()) {
        await enqueueWatch(h.householdId, h.ownerUserId, "hourly", hour);
        fannedOut++;
      }
      continue;
    }
    if (!data.householdId || !data.ownerUserId) {
      logger.warn({ jobId: job.id }, "watch job without a household; dropped");
      continue;
    }
    await runWatch(data.householdId, { ownerUserId: data.ownerUserId, trigger: data.trigger ?? "hourly" });
    households++;
  }
  return { households, fannedOut };
}
