import type { Job } from "pg-boss";
import { logger } from "../../lib/logger";
import { prunePlaidSyncAttempts } from "../../lib/plaidSyncAttempts";
import { pruneWatchRuns } from "../../monitor/watchPrune";
import { pruneTextRecords } from "../../lib/sms/retention";

// (#279, moved from node-cron in AI-0) Daily prune of the plaid_sync_attempts
// audit log so it stays bounded. No Plaid API calls — free. 03:47 UTC, as
// before. A throw fails the job, so pg-boss retries it and, after the last
// retry, parks it in the DLQ where /ops/jobs shows it.

export const PRUNE_SYNC_ATTEMPTS_CRON = "47 3 * * *";
export const PRUNE_SYNC_ATTEMPTS_TZ = "UTC";

export async function handlePruneSyncAttempts(_jobs: Job<object>[]): Promise<{ deleted: number }> {
  const deleted = await prunePlaidSyncAttempts();
  logger.info({ deleted }, "Daily plaid_sync_attempts prune complete");
  // (Watch W1) The Watch keeps 90 days of runs. A failure here never fails the plaid prune.
  try {
    const watchDeleted = await pruneWatchRuns();
    logger.info({ watchDeleted }, "Daily watch_runs prune complete");
  } catch (err) {
    logger.warn({ err }, "watch_runs prune failed");
  }
  // (Watch) Text bodies and inbound audit rows are kept 90 days.
  const texts = await pruneTextRecords();
  logger.info(texts, "Daily text-record prune complete");
  return { deleted };
}
