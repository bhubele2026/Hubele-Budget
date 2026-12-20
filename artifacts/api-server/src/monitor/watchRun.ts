import { and, desc, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { agentFindingsTable, db, householdMetricsDailyTable, householdsTable, watchRunsTable } from "@workspace/db";
import { METRICS_VERSION } from "@workspace/avalanche-core";
import { logger, scrubbedErr } from "../lib/logger";
import { householdTodayISO } from "../lib/householdClock";
import { writeDailyMetrics } from "../lib/metricsSnapshot";
import { runWatchChecks, type CheckDetail } from "./detectors";
import { loadMonitorFacts } from "./facts";
import { upsertFindings, type FindingEvent } from "./store";
import { learnFromAnswers } from "./learn/expected";
import { deliverNewFindings } from "../lib/watch/deliver";
import type { FindingKind, MonitorFacts } from "./types";

// (Watch W1) ONE LOOK at one household's budget: read what is already stored once, run every check, upsert the
// findings through the monitor's own store, write one `watch_runs` row, and start today's record if it has none.
//
// ⭐ NEVER A BANK CALL. The look reads only what the free webhook sync already stored (`loadMonitorFacts` reads the
// database; watch.integration.test.ts traps the Plaid client and fails if a look calls it). ⭐ It writes no money
// data: no transaction, budget, plan or balance changes. It writes its own run row, findings, and the daily record.
// ⭐ It judges ONLY the ten Watch kinds (`WATCH_CHECKS`). The monitor's six kinds stay with `monitor/run.ts`, which
// writes their Activity rows.

/** At most this many new findings per look (highest severity first); the rest wait for the next look. */
export const MAX_NEW_PER_RUN = 8;

export type WatchTrigger = "hourly" | "sync" | "manual";

export interface WatchRunResult {
  runId: string | null;
  trigger: WatchTrigger;
  checksRun: number;
  findingsOpen: number;
  findingsNew: number;
  /** What the look did with each finding it touched (new, a new step, a plain refresh, a re-open): the texts stage reads this. */
  events: Array<{ id: string; kind: string; event: FindingEvent }>;
  detail: Record<string, CheckDetail | Record<string, unknown> | number | boolean>;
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
/** A look that failed left a row with an error: it is not "this hour's look" and not a first look's predecessor. */
const noError = sql`${watchRunsTable.detail}->>'error' is null`;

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
      .where(and(eq(watchRunsTable.householdId, householdId), eq(watchRunsTable.trigger, "hourly"), gte(watchRunsTable.ranAt, hourStart), lt(watchRunsTable.ranAt, new Date(hourStart.getTime() + HOUR_MS)), noError))
      .limit(1);
    if (existing) return { runId: existing.id, trigger, checksRun: 0, findingsOpen: 0, findingsNew: 0, events: [], detail: {}, alreadyDone: true };
  }

  let ownerUserId = opts.ownerUserId;
  if (!ownerUserId) {
    const [h] = await db.select({ owner: householdsTable.ownerUserId }).from(householdsTable).where(eq(householdsTable.id, householdId));
    if (!h) throw new Error("watch: household not found");
    ownerUserId = h.owner;
  }
  const todayISO = opts.todayISO ?? householdTodayISO(now);

  try {
    return await look(householdId, ownerUserId, trigger, now, todayISO, started, opts.facts);
  } catch (err) {
    // A look that throws still leaves its own row, with the error, so the page can say it could not look.
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 300);
    await db
      .insert(watchRunsTable)
      .values({ householdId, ranAt: now, trigger, checksRun: 0, findingsOpen: 0, findingsNew: 0, detail: { error: message }, durationMs: Date.now() - started })
      .catch((e) => logger.error({ err: scrubbedErr(e) }, "watch: could not record the failure"));
    throw err;
  }
}

async function look(
  householdId: string,
  ownerUserId: string,
  trigger: WatchTrigger,
  now: Date,
  todayISO: string,
  started: number,
  handedFacts: MonitorFacts | undefined,
): Promise<WatchRunResult> {
  const facts = handedFacts ?? (await loadMonitorFacts(householdId, ownerUserId, todayISO, now, { watch: true, force: trigger === "manual" }));
  const checked = runWatchChecks(facts);
  const { ranKinds, detail } = checked;
  // (Watch W3) What a member already answered: an "expected" rule drops the same thing next time, and a kind they keep
  // dismissing speaks one step softer. Nothing protected (late bills, cash under the cushion, shortfalls, the debt pace,
  // an actual weekly overage) is dropped or lowered. A dropped finding counts as not seen. The order is: the Brain's
  // never-flag filter (inside `upsertFindings`), then this, then the cap of 8 and the quiet marking, then the write.
  const learning = await learnFromAnswers(householdId, checked.findings, now);
  const findings = learning.kept;

  // A household's first look, and the one after a look that held findings back, is catch-up: what it creates is
  // marked quiet and never texted.
  const [lastRun] = await db
    .select({ detail: watchRunsTable.detail })
    .from(watchRunsTable)
    .where(and(eq(watchRunsTable.householdId, householdId), noError))
    .orderBy(desc(watchRunsTable.ranAt))
    .limit(1);
  const lastDeferred = Number((lastRun?.detail as { deferred?: unknown } | undefined)?.deferred ?? 0);
  const quiet = !lastRun || lastDeferred > 0;

  const result = await db.transaction((tx) =>
    upsertFindings(tx, householdId, findings, ranKinds as FindingKind[], now, { watch: true, quiet, maxNew: MAX_NEW_PER_RUN }),
  );
  // (Watch W2) Tell the household's members what is new, re-opened or a step worse (never a plain refresh). The
  // look's first run marked its findings quiet, and `deliverNewFindings` drops those. Every text leaves through
  // the one SMS door, with the member's quiet hours, daily limit, volume and verified number applied there. A failure to
  // text never fails the look.
  const toTell = result.events.filter((e) => e.event !== "bump").map((e) => e.finding.id);
  let texts: { sent: number; held: number; skipped: number } = { sent: 0, held: 0, skipped: 0 };
  try {
    texts = await deliverNewFindings(householdId, toTell, now);
  } catch (err) {
    logger.error({ err: scrubbedErr(err), householdId }, "watch: alert delivery after a look failed");
  }
  const [open] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(agentFindingsTable)
    .where(and(eq(agentFindingsTable.householdId, householdId), isNull(agentFindingsTable.resolvedAt), isNull(agentFindingsTable.dismissedAt)));

  // Start today's record the day the Watch ships, and on any day no nightly pass has written one yet.
  const out: WatchRunResult["detail"] = { ...detail, deferred: result.deferred, quiet, sent: texts.sent, held: texts.held, learning: { suppressed: learning.suppressed.length, lowered: learning.lowered.length } };
  // What the page shows beside the findings, so the strip and the findings are one look: this week's lines and the
  // bank balance with its as-of time, and the avalanche's next payment day for the next look to judge.
  if (facts.watch) {
    out.week = { start: facts.watch.week.start, end: facts.watch.week.end, lines: facts.watch.week.lines, weeklyAmount: facts.watch.week.weeklyAmount };
    out.bank = { balance: facts.watch.bank.bankToday, asOf: facts.watch.bank.dataAsOf, debtTotal: facts.watch.debtTotal, avalancheMtd: facts.watch.avalanche?.mtd ?? null };
    if (facts.watch.debt.nextWeek) out.debtWeek = facts.watch.debt.nextWeek;
    if (facts.watch.debt.afterWeek) out.debtWeekAfter = facts.watch.debt.afterWeek;
    // Each bank-fed card's balance and the bank's own stamp on it: next week's look compares only real readings (card_creep).
    out.cardReadings = (facts.watch.snapshots.readings ?? []) as unknown as Record<string, unknown>;
  }
  if (detail.card_plan?.status === "ran") out.cardPlan = { day: todayISO, found: detail.card_plan.found };
  try {
    out.record = await ensureTodayRecord(householdId, ownerUserId, todayISO, facts);
  } catch (err) {
    logger.warn({ err: scrubbedErr(err), householdId }, "watch: could not write today's record; continuing");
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

  return { runId: row!.id, trigger, checksRun, findingsOpen: open?.n ?? 0, findingsNew: result.created.length, events: result.events.map((e) => ({ id: e.finding.id, kind: e.finding.kind, event: e.event })), detail: out, alreadyDone: false };
}

/**
 * Today's `household_metrics_daily` row is the day's LAST reading: it is written when today has none or only an older
 * definition's, and every later look of the day writes it again with its own facts. The day then ends holding the last
 * look's figures, the same ones the page shows for today, so a past day never reads differently from how it read on the
 * day. A past day is never written here: only today's row is, and `computeMetricsForDay` keeps a past day's own.
 */
export async function ensureTodayRecord(
  householdId: string,
  ownerUserId: string,
  todayISO: string,
  facts: MonitorFacts,
): Promise<{ status: "written" | "refreshed" | "kept" }> {
  const [row] = await db
    .select({ version: householdMetricsDailyTable.version })
    .from(householdMetricsDailyTable)
    .where(and(eq(householdMetricsDailyTable.householdId, householdId), eq(householdMetricsDailyTable.asOf, todayISO)))
    .orderBy(desc(householdMetricsDailyTable.asOf))
    .limit(1);
  if (row && row.version >= METRICS_VERSION && !facts.watch) return { status: "kept" };
  await writeDailyMetrics(householdId, ownerUserId, todayISO, facts.watch ? { watch: facts.watch } : {});
  return { status: row && row.version >= METRICS_VERSION ? "refreshed" : "written" };
}
