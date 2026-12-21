import { Router, type IRouter } from "express";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { agentFindingsTable, budgetCategoriesTable, db, householdMetricsDailyTable, transactionsTable, watchRunsTable, type AgentFinding } from "@workspace/db";
import { debtBasisLabels, type DailyMetrics } from "@workspace/avalanche-core";
import { basisDayOf, isFullRecordDay } from "../lib/watch/recordDays";
import { buildWeekRows } from "../lib/watch/weekRows";
import { loadCardRespeller } from "../lib/debtNames";
import type { CardRespeller } from "../lib/watch/cardWords";
import { latestWeekReview } from "../lib/watch/weekReview";

export { isFullRecordDay, basisDayOf };
import { AnswerWatchFindingBody, AnswerWatchFindingParams } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/requireAuth";
import { addDaysISO, householdTodayISO } from "../lib/householdClock";
import { SEVERITY_RANK, type FindingSeverity } from "../monitor/types";
import { runWatch } from "../monitor/watchRun";
import { createExpectedRule } from "../monitor/learn/expected";

// (Watch W1) The Watch page's reads and its three writes. Everything is scoped by `req.householdId`; a row of another
// household is a 404, never a 403. Nothing here computes a figure: the page shows what the hourly look and the
// nightly snapshot stored.

const router: IRouter = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const WATCH_RUNS_SHOWN = 24;
export const WATCH_CLOSED_SHOWN = 20;
/** The most open findings one read returns (a household never has this many; the cap keeps the read bounded). */
export const WATCH_OPEN_SHOWN = 200;
/** The most days one `GET /watch/record` may ask for (inclusive of both ends), as `GET /metrics`. */
export const MAX_RECORD_DAYS = 93;
const DEFAULT_RECORD_DAYS = 30;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const isRealDay = (s: string): boolean => DAY_RE.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const dayCount = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const money = (n: unknown): string => {
  const v = Math.round(Number(n) || 0);
  return `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-US")}`;
};

/** The six monitor detectors predate the Watch: they carry figures but no summary line. */
export function legacySummary(kind: string, p: Record<string, unknown>, categoryName?: string): string {
  switch (kind) {
    case "bill_increase":
      return "A bill came in higher than its recent payments.";
    case "category_acceleration":
      return categoryName ? `${categoryName} is spending faster than its month allows.` : "A category is spending faster than its month allows.";
    case "shortfall_before_income":
      return `Checking is projected to reach ${money(p.lowestUntilPayday)} before payday, under the ${money(p.cashBuffer)} cushion.`;
    case "duplicate_charge":
      return `Two charges of ${money(p.amount)} landed close together.`;
    case "goal_behind":
      return "A goal is behind its pace.";
    case "bank_stale":
      return "The bank has not sent anything new in a while.";
    default:
      return "H2 noticed something.";
  }
}

function findingParts(f: AgentFinding, categoryNames: Map<string, string> = new Map()): { summary: string; facts: Record<string, unknown>; txnIds: string[] } {
  const p = (f.payload ?? {}) as Record<string, unknown>;
  const facts = (p.facts && typeof p.facts === "object" ? p.facts : p) as Record<string, unknown>;
  const catId = typeof p.categoryId === "string" ? p.categoryId : undefined;
  const summary = typeof p.summary === "string" ? p.summary : legacySummary(f.kind, p, catId ? categoryNames.get(catId) : undefined);
  const ids = Array.isArray(facts.txnIds) ? facts.txnIds.filter((x): x is string => typeof x === "string" && UUID_RE.test(x)) : [];
  return { summary, facts, txnIds: ids };
}

const closedAtOf = (f: AgentFinding): Date | null => f.dismissedAt ?? f.resolvedAt;

// Card names in a stored sentence are respelled now (`respell`, loaded once per request), to the one current title: display only, the row is untouched.
async function viewAll(householdId: string, respell: CardRespeller, rows: AgentFinding[]) {
  // The name of the charge a finding points at is read now, from the household's own row: never stored on the finding.
  // An older finding names its category by id only: read the name now, from this household's own categories.
  const catIds = [...new Set(rows.map((f) => (f.payload as Record<string, unknown> | null)?.categoryId).filter((x): x is string => typeof x === "string" && UUID_RE.test(x)))];
  const categoryNames = new Map<string, string>();
  if (catIds.length > 0) {
    const cats = await db
      .select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name })
      .from(budgetCategoriesTable)
      .where(and(eq(budgetCategoriesTable.householdId, householdId), inArray(budgetCategoriesTable.id, catIds)));
    for (const c of cats) categoryNames.set(c.id, c.name);
  }
  const parts = rows.map((f) => findingParts(f, categoryNames));
  const ids = [...new Set(parts.flatMap((p) => p.txnIds))];
  const names = new Map<string, string>();
  if (ids.length > 0) {
    const tx = await db
      .select({ id: transactionsTable.id, description: transactionsTable.description })
      .from(transactionsTable)
      .where(and(eq(transactionsTable.householdId, householdId), inArray(transactionsTable.id, ids)));
    for (const t of tx) names.set(t.id, t.description.trim().replace(/\s+/g, " ").slice(0, 60));
  }
  return rows.map((f, i) => {
    const { summary, facts, txnIds } = parts[i]!;
    return {
      id: f.id,
      kind: f.kind,
      severity: f.severity,
      summary: respell(summary),
      facts,
      merchant: txnIds.length > 0 ? (names.get(txnIds[0]!) ?? null) : null,
      firstSeen: f.firstSeen.toISOString(),
      lastSeen: f.lastSeen.toISOString(),
      closedAt: closedAtOf(f)?.toISOString() ?? null,
      answer: f.answer === "expected" || f.answer === "dismiss" ? f.answer : null,
    };
  });
}

router.get("/watch", requireAuth, async (req, res): Promise<void> => {
  const householdId = req.householdId!;
  const [respell, runs, openRows, closedRows] = await Promise.all([
    loadCardRespeller(householdId, req.householdOwnerId),
    db
      .select()
      .from(watchRunsTable)
      .where(eq(watchRunsTable.householdId, householdId))
      .orderBy(desc(watchRunsTable.ranAt))
      .limit(WATCH_RUNS_SHOWN),
    db
      .select()
      .from(agentFindingsTable)
      .where(and(eq(agentFindingsTable.householdId, householdId), isNull(agentFindingsTable.resolvedAt), isNull(agentFindingsTable.dismissedAt)))
      .orderBy(desc(agentFindingsTable.lastSeen))
      .limit(WATCH_OPEN_SHOWN),
    db
      .select()
      .from(agentFindingsTable)
      .where(and(eq(agentFindingsTable.householdId, householdId), or(isNotNull(agentFindingsTable.resolvedAt), isNotNull(agentFindingsTable.dismissedAt))))
      .orderBy(desc(sql`greatest(${agentFindingsTable.resolvedAt}, ${agentFindingsTable.dismissedAt})`))
      .limit(WATCH_CLOSED_SHOWN),
  ]);
  const open = [...openRows].sort(
    (a, b) =>
      (SEVERITY_RANK[b.severity as FindingSeverity] ?? 0) - (SEVERITY_RANK[a.severity as FindingSeverity] ?? 0) ||
      b.lastSeen.getTime() - a.lastSeen.getTime(),
  );
  // The strip and the balance are the latest successful look's own, so they agree with the findings it made.
  const latest = runs.find((r) => (r.detail as { week?: unknown } | null)?.week !== undefined);
  const ld = (latest?.detail ?? {}) as { week?: { start: string; end: string; weeklyAmount: number | null; lines: unknown[] | null }; bank?: { balance: number | null; asOf: string | null; debtTotal?: number | null; avalancheMtd?: number | null } };
  res.json({
    week: ld.week ?? null,
    bank: ld.bank ? { balance: ld.bank.balance, asOf: ld.bank.asOf, debtTotal: ld.bank.debtTotal ?? null, avalancheMtd: ld.bank.avalancheMtd ?? null } : null,
    runs: runs.map((r) => ({
      id: r.id,
      ranAt: r.ranAt.toISOString(),
      trigger: r.trigger,
      bankDataAsOf: r.bankDataAsOf ? r.bankDataAsOf.toISOString() : null,
      checksRun: r.checksRun,
      findingsNew: r.findingsNew,
      findingsOpen: r.findingsOpen,
      error: typeof (r.detail as { error?: unknown } | null)?.error === "string" ? ((r.detail as { error: string }).error) : null,
    })),
    open: await viewAll(householdId, respell, open),
    closed: await viewAll(householdId, respell, closedRows),
    // Texting is stage W2; until then the Watch only shows.
    texts: { mode: "off" },
  });
});

/** A stored day's `metrics`, read for either definition version: a version-1 row simply has no `watch` part. */
export function recordDayOf(row: { asOf: string; version: number; metrics: unknown }) {
  const m = (row.metrics ?? {}) as Partial<DailyMetrics>;
  const w = m.watch ?? null;
  return {
    date: row.asOf,
    version: row.version,
    bankBalance: num(w?.bankBalance),
    weeklySpent: num(w?.weeklySpent),
    weeklyCap: num(w?.weeklyCap),
    weeklyLines: Array.isArray(w?.weeklyLines) ? w!.weeklyLines : null,
    debtTotal: num(m.totalDebtEffective),
    avalancheMtd: num(w?.avalancheMtd),
    avalanchePlanMonthly: num(w?.avalanchePlanMonthly),
    needsYou: typeof w?.needsYou === "number" ? w.needsYou : null,
    debtFreeMonth: typeof w?.debtFreeMonth === "string" ? w.debtFreeMonth : null,
    debtSet: typeof w?.debtSet === "string" ? w.debtSet : null,
  };
}

router.get("/watch/record", requireAuth, async (req, res): Promise<void> => {
  const q = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
  const to = q(req.query.to) ?? householdTodayISO();
  const from = q(req.query.from) ?? addDaysISO(to, -(DEFAULT_RECORD_DAYS - 1));
  if (!isRealDay(from) || !isRealDay(to)) {
    res.status(400).json({ error: "from and to must be YYYY-MM-DD" });
    return;
  }
  if (from > to) {
    res.status(400).json({ error: "from must not be after to" });
    return;
  }
  if (dayCount(from, to) > MAX_RECORD_DAYS) {
    res.status(400).json({ error: `the range is capped at ${MAX_RECORD_DAYS} days` });
    return;
  }
  const rows = await db
    .select({ asOf: householdMetricsDailyTable.asOf, version: householdMetricsDailyTable.version, metrics: householdMetricsDailyTable.metrics })
    .from(householdMetricsDailyTable)
    .where(and(eq(householdMetricsDailyTable.householdId, req.householdId!), gte(householdMetricsDailyTable.asOf, from), lte(householdMetricsDailyTable.asOf, to)))
    .orderBy(asc(householdMetricsDailyTable.asOf));
  // The Debt column is one basis per run of days (`debtBasisLabels`): the label stands in `debtSet`, so the page draws a
  // change of basis as a break, never as debt paid or added.
  const full = rows.filter(isFullRecordDay);
  const labels = debtBasisLabels(full.map(basisDayOf));
  res.json({ from, to, days: full.map((r, i) => ({ ...recordDayOf(r), debtSet: labels[i] ?? null })) });
});

// (click-in 2b) The rows behind a week figure the Watch stores (a weekly line, the week's total, a Last week line). The window and
// the categories are the figure's own; `figure` is the stored number that was clicked, and the answer's total is that number.
// A Last week line names no category in its response, so it is asked for by its place in the stored review (`reviewLine`).
router.get("/watch/week-rows", requireAuth, async (req, res): Promise<void> => {
  const q = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
  const start = q(req.query.start);
  const end = q(req.query.end);
  const figure = Number(q(req.query.figure));
  const reviewLine = q(req.query.reviewLine);
  let ids = (q(req.query.categoryIds) ?? "").split(",").filter(Boolean);
  const bad = () => res.status(400).json({ error: "invalid_query" });
  if (!start || !end || !isRealDay(start) || !isRealDay(end) || start > end || dayCount(start, end) > 8 || !Number.isFinite(figure)) return void bad();
  if (reviewLine !== undefined) {
    const review = await latestWeekReview(req.householdId!);
    if (!review || review.weekStart !== start) return void bad();
    if (reviewLine === "all") ids = review.lines.map((l) => l.categoryId);
    else {
      const line = /^\d{1,3}$/.test(reviewLine) ? review.lines[Number(reviewLine)] : undefined;
      if (!line) return void bad();
      ids = [line.categoryId];
    }
  }
  if (ids.length === 0 || ids.length > 60 || !ids.every((x) => UUID_RE.test(x))) return void bad();
  const asOfRaw = q(req.query.asOf);
  let asOf = asOfRaw ? new Date(asOfRaw) : undefined;
  if (asOf && Number.isNaN(asOf.getTime())) return void bad();
  // A week line's figure is the one the latest look STORED (the run `GET /watch` reads the strip from); "since the look" is that run's time.
  if (!asOf && reviewLine === undefined) {
    const recent = await db
      .select({ ranAt: watchRunsTable.ranAt, detail: watchRunsTable.detail })
      .from(watchRunsTable)
      .where(eq(watchRunsTable.householdId, req.householdId!))
      .orderBy(desc(watchRunsTable.ranAt))
      .limit(WATCH_RUNS_SHOWN);
    asOf = recent.find((r) => (r.detail as { week?: unknown } | null)?.week !== undefined)?.ranAt;
  }
  res.json(await buildWeekRows(req.householdId!, { start, end, categoryIds: ids, figure, asOf }, req.householdOwnerId));
});

router.post("/watch/run", requireAuth, async (req, res): Promise<void> => {
  if (!req.actualUserId || req.actualUserId !== req.householdOwnerId) {
    res.status(403).json({ error: "Only the household owner asks for a look" });
    return;
  }
  const r = await runWatch(req.householdId!, { trigger: "manual", ownerUserId: req.householdOwnerId! });
  res.json({ runId: r.runId, checksRun: r.checksRun, findingsOpen: r.findingsOpen, findingsNew: r.findingsNew });
});

router.post("/watch/findings/:id/answer", requireAuth, async (req, res): Promise<void> => {
  const params = AnswerWatchFindingParams.safeParse(req.params);
  if (!params.success || !UUID_RE.test(params.data.id)) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const body = AnswerWatchFindingBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "answer must be expected or dismiss" });
    return;
  }
  const now = new Date();
  // "expected" closes as resolved, "dismiss" as dismissed; `answer` keeps the two apart for what H2 learns later.
  const set =
    body.data.answer === "expected" ? { resolvedAt: now, answer: "expected" } : { dismissedAt: now, answer: "dismiss" };
  const [row] = await db
    .update(agentFindingsTable)
    .set(set)
    .where(and(eq(agentFindingsTable.id, params.data.id), eq(agentFindingsTable.householdId, req.householdId!)))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  // (Watch W3) "Expected" is also taught: a rule so the same thing is not raised again.
  if (body.data.answer === "expected") await createExpectedRule(req.householdId!, row, req.actualUserId ?? req.userId ?? "unknown");
  res.json((await viewAll(req.householdId!, await loadCardRespeller(req.householdId!, req.householdOwnerId), [row]))[0]);
});

export default router;
