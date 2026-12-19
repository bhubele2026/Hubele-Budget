import type { PgBoss } from "pg-boss";
import {
  PRUNE_SYNC_ATTEMPTS_CRON,
  PRUNE_SYNC_ATTEMPTS_TZ,
  handlePruneSyncAttempts,
} from "./handlers/maintenance";
import { handleCategorizeJobs } from "./handlers/categorize";
import { METRICS_CRON, METRICS_TZ, handleMetricsSnapshot } from "./handlers/metricsSnapshot";
import { MONITOR_CRON, MONITOR_TZ, handleMonitorJobs } from "./handlers/monitor";
import { handleSmsInbound } from "./handlers/smsInbound";
import { WATCH_CRON, WATCH_TZ, handleWatchJobs } from "./handlers/watch";
import { handleTxnArrived } from "./handlers/txnArrived";
import { WATCH_MORNING_CRON, WATCH_MORNING_TZ, handleWatchMorning } from "./handlers/watchMorning";
import { ALL_QUEUES, QUEUES, RETIRED_SCHEDULES, dlqName, queueOptions } from "./queues";
import { logger } from "../lib/logger";

// (AI-0) Create every queue (dead-letter queue first — a queue's deadLetter
// must already exist), converge options on queues an older deploy created,
// register handlers, and upsert cron schedules. Safe to run on every boot.

export async function registerJobs(boss: PgBoss): Promise<void> {
  for (const q of ALL_QUEUES) {
    await boss.createQueue(dlqName(q));
  }
  for (const q of ALL_QUEUES) {
    const opts = queueOptions(q);
    await boss.createQueue(q, opts);
    // createQueue leaves an existing queue untouched; make it match the code.
    await boss.updateQueue(q, opts);
  }

  await boss.work(QUEUES.maintenancePruneSyncAttempts, handlePruneSyncAttempts);
  await boss.schedule(QUEUES.maintenancePruneSyncAttempts, PRUNE_SYNC_ATTEMPTS_CRON, null, {
    tz: PRUNE_SYNC_ATTEMPTS_TZ,
  });

  // (AI-3) The proactive monitor: a worker, and one daily fan-out tick.
  await boss.work(QUEUES.monitorHousehold, handleMonitorJobs);
  await boss.schedule(QUEUES.monitorHousehold, MONITOR_CRON, { fanout: true }, { tz: MONITOR_TZ });
  // (Watch W1) The hourly look at each household's budget: a worker, and one fan-out tick at five past every hour.
  await boss.work(QUEUES.watchHousehold, handleWatchJobs);
  await boss.schedule(QUEUES.watchHousehold, WATCH_CRON, { fanout: true }, { tz: WATCH_TZ });
  // (PR-E) The nightly progress snapshot: a worker, and one 03:30 fan-out tick.
  await boss.work(QUEUES.metricsSnapshot, handleMetricsSnapshot);
  await boss.schedule(QUEUES.metricsSnapshot, METRICS_CRON, { fanout: true }, { tz: METRICS_TZ });
  // (AI-1) A sync landed rows → categorize the ambiguous ones and run the monitor.
  await boss.work(QUEUES.txnArrived, handleTxnArrived);
  await boss.work(QUEUES.categorizeBatch, handleCategorizeJobs);
  // (AI-4b) Inbound texts that are not STOP / START / HELP.
  await boss.work(QUEUES.smsInbound, handleSmsInbound);

  // (Watch W2) The Watch's texts: the morning text and the alert sweep, one fan-out tick every 15 minutes.
  await boss.work(QUEUES.watchMorning, handleWatchMorning);
  await boss.schedule(QUEUES.watchMorning, WATCH_MORNING_CRON, { fanout: true }, { tz: WATCH_MORNING_TZ });

  // (Stage 12) The morning text and the wish list are gone: stop their cron schedules so nothing queues for a
  // worker that no longer exists. A failure here is logged and never stops the rest of the jobs.
  for (const name of RETIRED_SCHEDULES) {
    await boss.unschedule(name).catch((err: unknown) => logger.warn({ err, name }, "could not remove a retired schedule"));
  }
}
