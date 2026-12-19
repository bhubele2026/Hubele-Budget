import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { agentFindingsTable, db, householdMetricsDailyTable, householdsTable, watchRunsTable } from "@workspace/db";
import { METRICS_VERSION } from "@workspace/avalanche-core";
import { logger } from "../lib/logger";
import { householdTodayISO } from "../lib/householdClock";
import { writeDailyMetrics } from "../lib/metricsSnapshot";
import { runWatchChecks, type CheckDetail } from "./detectors";
import { loadMonitorFacts } from "./facts";
import { upsertFindings } from "./store";
import type { FindingKind, MonitorFacts } from "./types";

// (Watch W1) ONE LOOK at one household's budget: read what is already stored once, run every check, upsert the
// findings through the monitor's own store, write one `watch_runs` row, and start today's record if it has none.
//
// ⭐ NEVER A BANK CALL. The look reads only what the free webhook sync already stored (`loadMonitorFacts` reads the
// database; watchNoPlaid.test.ts fails if anything under the Watch imports the Plaid client). ⭐ It writes no money
// data: no transaction, budget, plan or balance changes. It writes its own run row, findings, and the daily record.

export type WatchTrigger = "hourly" | "sync" | "manual";

export interface WatchRunResult {
  runId: string | null;
  trigger: WatchTrigger;
  checksRun: number;
  findingsOpen: number;
  findingsNew: number;
  detail: Record<string, CheckDetail | Record<string, unknown>>;
  /** True when an hourly tick found this hour's look already made. */
  alreadyDone: boolean;
}

export interface RunWatchOptions {
  trigger?: WatchTrigger;
  ownerUserId?: string;
  now?: Date;
  todayISO?: string;
  /** Tests hand in facts instead of reading the household. */
  facts?: MonitorFacts;
}

const HOUR_MS = 3600 * 1000;

export async function runWatch(householdId: string, opts: RunWatchOptions = {}): Promise<WatchRunResult> {
  const started = Date.now();
  const now = opts.now ?? new Date();
  const trigger = opts.trigger ?? "hourly";

  // One hourly look per household per hour, even if two ticks arrive (the queue's singleton is the first guard).
  if (trigger === "hourly") {
    const hourStart = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS);
    const [existing] = await db
      .select({ id: watchRunsTable.id })
      .from(watchRunsTable)
      .where(and(eq(watchRunsTable.householdId, householdId), eq(watchRunsTable.trigger, "hourly"), gte(watchRunsTable.ranAt, hourStart)))
      .limit(1);
    if (existing) return { runId: existing.id, trigger, checksRun: 0, findingsOpen: 0, findingsNew: 0, detail: {}, alreadyDone: true };
  }

  let ownerUserId = opts.ownerUserId;
  if (!ownerUserId) {
    const [h] = await db.select({ owner: householdsTable.ownerUserId }).from(householdsTable).where(eq(householdsTable.id, householdId));
    if (!h) throw new Error("watch: household not found");
    ownerUserId = h.owner;
  }
  const todayISO = opts.todayISO ?? householdTodayISO(now);

  const facts = opts.facts ?? (await loadMonitorFacts(householdId, ownerUserId, todayISO, now, { watch: true }));
  const { findings, ranKinds, detail } = runWatchChecks(facts);

  const result = await db.transaction((tx) => upsertFindings(tx, householdId, findings, ranKinds as FindingKind[], now));
  const [open] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(agentFindingsTable)
    .where(and(eq(agentFindingsTable.householdId, householdId), isNull(agentFindingsTable.resolvedAt), isNull(agentFindingsTable.dismissedAt)));

  // Start today's record the day the Watch ships, and on any day no nightly pass has written one yet.
  const out: WatchRunResult["detail"] = { ...detail };
  try {
    out.record = await ensureTodayRecord(householdId, ownerUserId, todayISO, facts);
  } catch (err) {
    logger.warn({ err, householdId }, "watch: could not write today's record; continuing");
    out.record = { status: "failed" };
  }

  const checksRun = Object.values(detail).filter((d) => d.status === "ran").length;
  const [row] = await db
    .insert(watchRunsTable)
    .values({
      householdId,
      ranAt: now,
      trigger,
      bankDataAsOf: facts.watch?.bank.dataAsOf ? new Date(facts.watch.bank.dataAsOf) : null,
      checksRun,
      findingsOpen: open?.n ?? 0,
      findingsNew: result.created.length,
      detail: out,
      durationMs: Date.now() - started,
    })
    .returning({ id: watchRunsTable.id });

  return { runId: row!.id, trigger, checksRun, findingsOpen: open?.n ?? 0, findingsNew: result.created.length, detail: out, alreadyDone: false };
}

/** Write today's `household_metrics_daily` row only when today has none, or only an older definition's. */
export async function ensureTodayRecord(
  householdId: string,
  ownerUserId: string,
  todayISO: string,
  facts: MonitorFacts,
): Promise<{ status: "written" | "kept" }> {
  const [row] = await db
    .select({ version: householdMetricsDailyTable.version })
    .from(householdMetricsDailyTable)
    .where(and(eq(householdMetricsDailyTable.householdId, householdId), eq(householdMetricsDailyTable.asOf, todayISO)))
    .orderBy(desc(householdMetricsDailyTable.asOf))
    .limit(1);
  if (row && row.version >= METRICS_VERSION) return { status: "kept" };
  await writeDailyMetrics(householdId, ownerUserId, todayISO, facts.watch ? { watch: facts.watch } : {});
  return { status: "written" };
}
