import type { Queue } from "pg-boss";

// (AI-0) Every queue the reinvention program will use, named once. Later
// packages register handlers for these; this package creates them (and their
// dead-letter queues) and only handles the maintenance prune.

export const QUEUES = {
  txnArrived: "txn.arrived",
  categorizeBatch: "categorize.batch",
  monitorHousehold: "monitor.household",
  watchHousehold: "watch.household",
  watchLearn: "watch.learn",
  brainLearn: "brain.learn",
  receiptExtract: "receipt.extract",
  smsInbound: "sms.inbound",
  metricsSnapshot: "metrics.snapshot",
  maintenancePruneSyncAttempts: "maintenance.prune-sync-attempts",
  // (Watch W2) The texts: the morning text and the alert sweep, every 15 minutes.
  watchMorning: "watch.morning",
  // (Watch W7) The Sunday week review, Sundays 6:00 PM.
  watchReview: "watch.review",
} as const;

/**
 * (Stage 12) Queues a retired feature left behind in pg-boss. They are no longer created or worked; their cron
 * schedules are removed at boot (`registerJobs`) so nothing keeps queueing for a worker that is gone. Rows already in
 * those queues are left alone.
 */
export const RETIRED_SCHEDULES: readonly string[] = [
  "recap.tick", // the morning text
  "wishlist.evaluate", // the wish list
];

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export const ALL_QUEUES: readonly QueueName[] = Object.values(QUEUES);

export const DLQ_SUFFIX = ".dlq";

export function dlqName(queue: QueueName): string {
  return `${queue}${DLQ_SUFFIX}`;
}

/**
 * Shared options for every work queue: a job may run 5 minutes, is retried 3
 * times with exponential backoff, then lands in `<queue>.dlq`. Handlers must
 * be idempotent (keyed on DB rows), because a retry re-runs them.
 */
export const SHARED_QUEUE_OPTIONS = {
  expireInSeconds: 300,
  retryLimit: 3,
  retryBackoff: true,
} as const;

export function queueOptions(queue: QueueName): Omit<Queue, "name"> {
  return { ...SHARED_QUEUE_OPTIONS, deadLetter: dlqName(queue) };
}
