// (Watch W1) The hourly look against the real test Postgres, on an invented household ("Cedar Hollow", the clock set
// to Saturday 2026-12-19): the real facts loader, every check, the run row, the record, the routes.
//
//  - ⭐ PARITY: each finding's figures equal the owning function's, to the cent (the spending facts the spine's week
//    reads, the budget month view + the Overview card's rule, the planned month's late items, the cash signal).
//  - ⭐ NEVER PLAID: the Plaid client factory is a trap; nothing the Watch does may touch it.
//  - the hourly singleton, idempotence, the record, household scoping, answers kept apart.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { and, eq, ne, gte, inArray } from "drizzle-orm";

const OWNER = `watch-${process.pid}-${randomUUID().slice(0, 8)}`;
const MEMBER = `${OWNER}-member`;
const STRANGER = `${OWNER}-stranger`;
let HH: string;
let ACTOR = OWNER;
let CURRENT_HH = "";

// The Plaid client factory is a trap: any call is recorded and throws.
const plaidCalls: string[] = [];
vi.mock("../lib/plaid", async (orig) => {
  const actual = await orig<typeof import("../lib/plaid")>();
  return {
    ...actual,
    plaid: () => {
      plaidCalls.push("plaid()");
      throw new Error("the Watch must never call Plaid");
    },
  };
});

// A switch to make the Watch's fact loader fail (the nightly row and the failed-look row are tested with it).
const breakWatchFacts = { on: false };
vi.mock("../monitor/watchFacts", async (orig) => {
  const actual = await orig<typeof import("../monitor/watchFacts")>();
  return {
    ...actual,
    loadWatchFacts: (...args: Parameters<typeof actual.loadWatchFacts>) => (breakWatchFacts.on ? Promise.reject(new Error("watch facts broke")) : actual.loadWatchFacts(...args)),
  };
});

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: async (
    req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string },
    _res: unknown,
    next: () => void,
  ) => {
    req.userId = ACTOR;
    req.actualUserId = ACTOR;
    req.householdId = CURRENT_HH;
    req.householdOwnerId = ACTOR === STRANGER ? STRANGER : OWNER;
    next();
  },
}));

import {
  db,
  agentFindingsTable,
  avalancheSettingsTable,
  plaidItemsTable,
  budgetCategoriesTable,
  budgetLinesTable,
  debtProgressSnapshotsTable,
  plaidAccountsTable,
  agentActionsTable,
  debtsTable,
  forecastResolutionsTable,
  householdMetricsDailyTable,
  recurringItemsTable,
  settingsTable,
  debtMilestonesTable,
  transactionsTable,
  watchRunsTable,
  weeklySplitLinesTable,
} from "@workspace/db";
import { effectiveDebtBalance, envelopesFromLines, inPayoffPopulation, summarizeEnvelopes, weeklyCategoryIdsOf, type MonthLineLike } from "@workspace/avalanche-core";
import { loadBrainData } from "../watch/brain/load";
import { runWatch, ensureTodayRecord, MAX_NEW_PER_RUN } from "../monitor/watchRun";
import { runMonitor } from "../monitor/run";
import { computeDebtPlan, loadPlanDebts } from "../lib/debtPlan";
import { loadWeeklyAvalanchePlan } from "../lib/avalancheWeeklyPlan";
import { loadDebtNamer, loadLabelNamer, withDebtNames, withPlanDisplayNames } from "../lib/debtNames";
import { buildForecastLedger } from "../lib/forecastLedger";
import { upsertFindings } from "../monitor/store";
import { writeDailyMetrics } from "../lib/metricsSnapshot";
import { AVALANCHE_EXTRA_EVENT_ITEM_ID } from "../lib/debtMinSchedule";
import { loadMonitorFacts } from "../monitor/facts";
import { buildSpendingFacts } from "../lib/spendingFacts";
import { buildBudgetMonthView } from "../routes/budget";
import { computeCashSignalDetailed } from "../lib/cashSignal";
import { computePlannedMonth } from "../lib/plannedMonth";
import { POSITION_HORIZON_DAYS } from "../lib/moneyPosition";
import { handleWatchJobs } from "../jobs/handlers/watch";
import { pruneWatchRuns } from "../monitor/watchPrune";
import watchRouter, { MAX_RECORD_DAYS } from "../routes/watch";
import spineRouter from "../routes/spine";
import forecastRouter from "../routes/forecast";
import budgetRouter from "../routes/budget";
import debtsRouter from "../routes/debts";
import { createTestHousehold } from "./_helpers/testHousehold";
import { calmFacts } from "./_helpers/monitorFacts";

const app = express();
app.use(express.json());
app.use(watchRouter);
app.use(spineRouter);
app.use(forecastRouter);
app.use(budgetRouter);
app.use(debtsRouter);
let server: Server;
let baseUrl: string;

const NOW = new Date("2026-12-19T18:00:00Z"); // Saturday, noon in Chicago
const TODAY = "2026-12-19";
const WEEK = { start: "2026-12-13", end: "2026-12-19" };
const cat: Record<string, string> = {};
let weeklyItemId: string;
let cardId: string;
let bigTx: string;
let strangerHH: string;

// Looks are minutes apart, always moving forward.
let ticks = 0;
const tick = (): Date => new Date(NOW.getTime() + ++ticks * 60_000);

const get = async (p: string) => {
  const r = await fetch(`${baseUrl}${p}`);
  return { status: r.status, body: (await r.json()) as any };
};
const post = async (p: string, body?: unknown) => {
  const r = await fetch(`${baseUrl}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  return { status: r.status, body: (await r.json()) as any };
};

async function tx(description: string, amount: number, occurredOn: string, categoryId: string | null) {
  const [row] = await db
    .insert(transactionsTable)
    .values({
      userId: OWNER,
      householdId: HH,
      occurredOn,
      description,
      amount: (-amount).toFixed(2),
      categoryId,
      source: "manual",
      pending: false,
    })
    .returning({ id: transactionsTable.id });
  return row!.id;
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  HH = (await createTestHousehold(OWNER)).householdId;
  CURRENT_HH = HH;
  strangerHH = (await createTestHousehold(STRANGER)).householdId;
  await new Promise<void>((resolve) => {
    server = createServer(app).listen(0, () => {
      const a = server.address();
      baseUrl = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
      resolve();
    });
  });

  const mk = async (name: string, kind = "expense", sourceKind = "manual") => {
    const [r] = await db
      .insert(budgetCategoriesTable)
      .values({ userId: OWNER, householdId: HH, name, kind, sourceKind, groupName: "Everyday" })
      .returning({ id: budgetCategoriesTable.id });
    return r!.id;
  };
  cat.pool = await mk("Weekly pool");
  cat.a = await mk("Line A");
  cat.b = await mk("Line B");
  cat.c = await mk("Line C");
  cat.fun = await mk("Fun money");
  cat.subs = await mk("Subscriptions");
  cat.bills = await mk("Utilities");
  cat.aval = await mk("Avalanche payment");

  // The weekly item ($70 a week, Saturdays) split 40 / 20 / 10.
  const [item] = await db
    .insert(recurringItemsTable)
    .values({ userId: OWNER, householdId: HH, name: "Weekly everyday", kind: "bill", amount: "70.00", frequency: "weekly", anchorDate: "2026-06-06", categoryId: cat.pool })
    .returning({ id: recurringItemsTable.id });
  weeklyItemId = item!.id;
  const prefs = { budgetMay2026AmountsV1: true, everydayHooks: { weekly: { recurringItemId: weeklyItemId } } };
  await db.insert(settingsTable).values({ userId: OWNER, householdId: HH, preferences: prefs }).onConflictDoUpdate({ target: settingsTable.userId, set: { preferences: prefs } });
  await db.insert(weeklySplitLinesTable).values([
    { householdId: HH, categoryId: cat.a, amount: "40.00", effectiveFrom: "2026-06-01" },
    { householdId: HH, categoryId: cat.b, amount: "20.00", effectiveFrom: "2026-06-01" },
    { householdId: HH, categoryId: cat.c, amount: "10.00", effectiveFrom: "2026-06-01" },
  ]);
  // A subscription item (so a subscription category exists), and a bill that never arrives (late).
  await db.insert(recurringItemsTable).values({ userId: OWNER, householdId: HH, name: "Cedar Streaming", kind: "subscription", amount: "9.99", frequency: "monthly", dayOfMonth: 20, categoryId: cat.subs });
  await db.insert(recurringItemsTable).values({ userId: OWNER, householdId: HH, name: "Cedar Water", kind: "bill", amount: "84.50", frequency: "monthly", dayOfMonth: 3, categoryId: cat.bills, createdAt: new Date("2026-06-01T12:00:00Z") });
  // The month's plan: Fun money $50; the avalanche line $400.
  // A planned monthly bill whose bank text never matches its name, paid in the two earlier months (outside the ledger's window).
  await db.insert(recurringItemsTable).values({ userId: OWNER, householdId: HH, name: "Hollow Electric", kind: "bill", amount: "142.00", frequency: "monthly", dayOfMonth: 28, categoryId: cat.bills, createdAt: new Date("2026-06-01T12:00:00Z") });
  await tx("ELEC CO 8841", 142, "2026-10-12", cat.bills);
  await tx("ELEC CO 8841", 144, "2026-11-12", cat.bills);
  await db.insert(budgetLinesTable).values([
    { userId: OWNER, householdId: HH, monthStart: "2026-12-01", categoryId: cat.fun, plannedAmount: "50.00" },
    { userId: OWNER, householdId: HH, monthStart: "2026-12-01", categoryId: cat.aval, plannedAmount: "400.00" },
  ]);
  await db.insert(avalancheSettingsTable).values({ userId: OWNER, householdId: HH, manualExtra: "400.00", extraCadence: "weekly", extraWeekday: 5 });

  // This week: Line A $52 (over $12), Line B $17 (85%), one $120 charge on no plan, a first subscription charge.
  await tx("HOLLOW GROCER", 52, "2026-12-14", cat.a);
  await tx("HOLLOW CAFE", 17, "2026-12-15", cat.b);
  await tx("CEDAR HARDWARE", 120, "2026-12-18", cat.fun); // budgeted line: Fun money's own check says it, not big_charge
  bigTx = await tx("HOLLOW ELECTRONICS", 237, "2026-12-18", null); // no budget line holds it
  await tx("HARBOR STREAM PLUS", 15.99, "2026-12-17", cat.subs);
  // A repeat from last two months.
  await tx("MAPLE BAKERY CLUB", 30, "2026-10-09", null);
  await tx("MAPLE BAKERY CLUB", 30.5, "2026-11-10", null); // the same amount (within $1) on a steady spacing
  // A card that crept up: $40 in 7 days, read from the bank both times (each reading carries the bank's own stamp from its day), on a card the
  // pages name by its account ("Platinum Card ••4410"), not by the saved debt name ("Harbor Card").
  const [pItem] = await db
    .insert(plaidItemsTable)
    .values({ userId: OWNER, householdId: HH, itemId: "seed-fix3-card-item", accessToken: "synthetic-no-access", institutionName: "Harbor Credit", lastSyncedAt: new Date("2026-12-19T17:00:00Z") })
    .returning({ id: plaidItemsTable.id });
  const [pAcct] = await db
    .insert(plaidAccountsTable)
    .values({ userId: OWNER, householdId: HH, itemId: pItem!.id, accountId: "fix3-harbor-card", name: "Platinum Card", mask: "4410", type: "credit", subtype: "credit card", liabilityKind: "credit", liabilityBalance: "1040.00", liabilityLastFetchedAt: new Date("2026-12-19T15:00:00Z") })
    .returning({ id: plaidAccountsTable.id });
  const [card] = await db
    .insert(debtsTable)
    .values({ userId: OWNER, householdId: HH, name: "Harbor Card", balance: "1040.00", apr: "0.2499", minPayment: "35.00", type: "credit_card", status: "active", balanceSource: "plaid", plaidAccountId: pAcct!.id, lastBalanceUpdate: new Date("2026-12-19T15:00:00Z") })
    .returning({ id: debtsTable.id });
  cardId = card!.id;
  // A look seven days back noted the card's balance with the bank's own stamp from that day (the week-ago reading). It
  // carries an `error` so the first look of the run below still counts as the household's first (quiet and capped).
  await db.insert(watchRunsTable).values({
    householdId: HH,
    ranAt: new Date("2026-12-12T18:00:00Z"),
    trigger: "hourly",
    detail: { error: "seed", cardReadings: [{ debtId: cardId, balance: 1000, lastBalanceUpdate: "2026-12-12T15:00:00Z" }] },
  });
});

afterAll(async () => {
  vi.useRealTimers();
  for (const h of [HH, strangerHH]) {
    for (const t of [watchRunsTable, agentFindingsTable, householdMetricsDailyTable, debtProgressSnapshotsTable, transactionsTable, weeklySplitLinesTable, budgetLinesTable, recurringItemsTable, debtsTable, plaidAccountsTable, budgetCategoriesTable, settingsTable, avalancheSettingsTable, plaidItemsTable]) {
      await db.delete(t).where(eq((t as any).householdId, h));
    }
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const findings = async (h = HH) => db.select().from(agentFindingsTable).where(eq(agentFindingsTable.householdId, h));
const factsOf = (f: { payload: unknown }) => (f.payload as { facts: Record<string, any> }).facts;
const one = (rows: Awaited<ReturnType<typeof findings>>, kind: string, pick?: (f: Record<string, any>) => boolean) => {
  const hits = rows.filter((r) => r.kind === kind && (!pick || pick(factsOf(r))));
  expect(hits, `${kind} findings`).toHaveLength(1);
  return hits[0]!;
};

describe("one look, on invented data", () => {
  const RANK: Record<string, number> = { high: 2, watch: 1, info: 0 };
  let firstIds: string[] = [];

  it("the first look is quiet and capped: at most 8 new findings, highest severity first, one run row with the week and the bank", async () => {
    const r = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    expect(r.alreadyDone).toBe(false);
    expect(MAX_NEW_PER_RUN).toBe(8);
    expect(r.checksRun).toBeGreaterThanOrEqual(8);
    expect(r.findingsNew).toBe(8);
    expect(r.detail.deferred).toBeGreaterThan(0);

    const rows = await findings();
    firstIds = rows.map((f) => f.id);
    expect(rows).toHaveLength(8);
    for (const f of rows) expect(factsOf(f).quiet, f.kind).toBe(true);
    // The Watch never touches the monitor's kinds.
    expect(rows.filter((f) => ["bank_stale", "bill_increase", "category_acceleration", "shortfall_before_income", "duplicate_charge", "goal_behind"].includes(f.kind))).toEqual([]);

    // The household also holds the seeded week-ago look (an `hourly` run with no checks, carrying the card readings): pick this look by its trigger, never by whatever row the table returns first.
    const [run] = await db.select().from(watchRunsTable).where(and(eq(watchRunsTable.householdId, HH), eq(watchRunsTable.trigger, "manual")));
    expect(run).toMatchObject({ trigger: "manual", checksRun: r.checksRun, findingsNew: 8 });
    const detail = run!.detail as Record<string, any>;
    expect(detail.weekly_line).toMatchObject({ status: "ran" });
    expect(detail.record).toMatchObject({ status: "written" });
    expect(detail.quiet).toBe(true);
    // ⭐ The strip's data is stored with the look: this week's lines and the bank balance with its as-of.
    expect(detail.week).toMatchObject({ start: WEEK.start, end: WEEK.end, weeklyAmount: 70 });
    expect(detail.week.lines).toHaveLength(3);
    expect(detail).toHaveProperty("bank");

    const [day] = await db.select().from(householdMetricsDailyTable).where(and(eq(householdMetricsDailyTable.householdId, HH), eq(householdMetricsDailyTable.asOf, TODAY)));
    expect(day!.version).toBe(2);
    expect((day!.metrics as any).watch).toMatchObject({ weeklySpent: 69, weeklyCap: 70 });
  });

  it("the rest wait for the next looks (also quiet); none of the first eight ranks below one that waited", async () => {
    // A past payment day the plan once listed with $92.31 due: an earlier look saw it (the plan forgets a day once it passes).
    await db.insert(watchRunsTable).values({ householdId: HH, ranAt: new Date("2026-12-18T15:00:00Z"), trigger: "hourly", detail: { debtWeek: { date: "2026-12-18", due: 92.31, answered: false }, debtWeekAfter: { date: "2026-12-25", due: 9999999 } } });
    for (let i = 0; i < 6; i++) {
      const r = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
      expect(r.findingsNew).toBeLessThanOrEqual(8);
      if (r.detail.deferred === 0) break;
    }
    const rows = await findings();
    expect(rows.length).toBeGreaterThan(8);
    const first = rows.filter((f) => firstIds.includes(f.id));
    const later = rows.filter((f) => !firstIds.includes(f.id));
    expect(Math.min(...first.map((f) => RANK[f.severity]!))).toBeGreaterThanOrEqual(Math.max(...later.map((f) => RANK[f.severity]!)));
    // The catch-up is quiet too, and the look after it is not.
    for (const f of rows) expect(factsOf(f).quiet, f.kind).toBe(true);
    const next = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    expect(next.findingsNew).toBe(0);
    expect(next.detail.quiet).toBe(false);
  });

  it("⭐ weekly_line / weekly_total: figures equal the spine's week spend and the Overview card's rule; one finding per line per week", async () => {
    const rows = await findings();
    const week = await buildSpendingFacts(HH, WEEK.start, WEEK.end);
    const spentOf = (id: string) => week.byCategory.find((c) => c.categoryId === id)?.total ?? 0;

    const a = one(rows, "weekly_line", (f) => f.categoryId === cat.a);
    expect(a).toMatchObject({ severity: "high", dedupeKey: `weekly_line:${cat.a}:${WEEK.start}` });
    expect(factsOf(a)).toMatchObject({ spent: spentOf(cat.a), amount: 40, over: 12, step: 1 });
    expect(spentOf(cat.a)).toBe(52);

    const b = one(rows, "weekly_line", (f) => f.categoryId === cat.b);
    expect(b).toMatchObject({ severity: "watch", dedupeKey: `weekly_line:${cat.b}:${WEEK.start}` });
    expect(factsOf(b)).toMatchObject({ spent: spentOf(cat.b), amount: 20, fraction: 0.85, step: 0 });

    // 52 + 17 = 69 of 70: a heads-up on the total, not over.
    const total = one(rows, "weekly_total");
    expect(total).toMatchObject({ severity: "watch", dedupeKey: `weekly_total:household:${WEEK.start}` });
    expect(factsOf(total)).toMatchObject({ spent: spentOf(cat.a) + spentOf(cat.b) + spentOf(cat.c), cap: 70, step: 0 });
  });

  it("⭐ monthly_line: ONE finding, and its count and dollars are `summarizeEnvelopes`' own, to the cent (what Budget shows)", async () => {
    // The Budget page's own two reads, over HTTP, and its own call (`pages/budget.tsx`): the figures the page prints.
    const monthRes = await get("/budget/months/2026-12-01");
    const splitRes = await get("/budget/weekly-split");
    expect([monthRes.status, splitRes.status]).toEqual([200, 200]);
    const lines = monthRes.body.lines as MonthLineLike[];
    const card = summarizeEnvelopes(envelopesFromLines(lines, weeklyCategoryIdsOf(lines, splitRes.body.weeklyItemId)));
    const rows = (await findings()).filter((f) => f.kind === "monthly_line");
    expect(card.overCount).toBeGreaterThan(1);
    // BEFORE (watch/ship): one finding per over line. AFTER: one line that opens Budget.
    expect(rows).toHaveLength(1);
    expect(rows[0]!.dedupeKey).toBe("monthly_line:over:2026-12");
    expect(factsOf(rows[0]!)).toMatchObject({ kind: "over_lines", count: card.overCount, total: card.overTotal });
    expect(rows[0]!.payload).toMatchObject({ summary: `${card.overCount} lines over, $${Math.round(card.overTotal).toLocaleString("en-US")}` });
    // The $120 hardware charge put Fun money over its $50 line: it is one of the lines counted.
    expect(card.overRows.find((r) => r.name === "Fun money")).toMatchObject({ plan: 50, spent: 120, over: 70 });
  });

  it("big_charge, repeat_unplanned, new_subscription: one finding each, ids and figures only", async () => {
    const rows = await findings();
    // Only the purchase no budget line holds: the $120 in Fun money has its own check.
    const big = one(rows, "big_charge");
    expect(factsOf(big)).toMatchObject({ amount: 237, date: "2026-12-18", txnIds: [bigTx] });
    expect(big.dedupeKey).toBe(`big_charge:${bigTx}`);
    expect(big.payload).toMatchObject({ summary: "A charge of $237 on Dec 18 is not in any budget line." });
    const rep = one(rows, "repeat_unplanned");
    expect(factsOf(rep)).toMatchObject({ amounts: [30, 30.5], months: ["2026-10", "2026-11"] });
    expect(rep.dedupeKey).toBe(`repeat_unplanned:${factsOf(rep).merchantHash}`);
    expect(rep.payload).toMatchObject({ summary: "A charge of about $31 came in October and November and is on no plan." });
    const sub = one(rows, "new_subscription");
    expect(factsOf(sub)).toMatchObject({ amount: 15.99, date: "2026-12-17" });
    expect(sub.payload).toMatchObject({ summary: "First charge H2 has seen from this store: $16 on Dec 17." });
    for (const f of [big, rep, sub]) {
      expect(JSON.stringify(f)).not.toMatch(/MAPLE|HARBOR|CEDAR HARDWARE|HOLLOW ELEC|BAKERY/i);
    }
  });

  it("a planned monthly bill whose bank text does not match its name, paid in the two earlier months, raises nothing", async () => {
    const rows = await findings();
    const hits = rows.filter((f) => f.kind === "repeat_unplanned" && /ELEC CO/i.test(JSON.stringify(factsOf(f))));
    expect(hits).toEqual([]);
    const repeats = rows.filter((f) => f.kind === "repeat_unplanned");
    expect(repeats).toHaveLength(1); // only the bakery club
  });

  it("⭐ bill_late: equals the planned month's late items from the forecast ledger", async () => {
    const cash = await computeCashSignalDetailed(HH, OWNER, { horizonDays: POSITION_HORIZON_DAYS });
    const late = computePlannedMonth(cash.ledger.planOccurrences, TODAY, TODAY).lateItems;
    expect(late.length).toBeGreaterThanOrEqual(1);
    const rows = (await findings()).filter((f) => f.kind === "bill_late");
    expect(rows.map((f) => f.dedupeKey).sort()).toEqual(late.filter((l) => l.fate !== "suggested" && l.itemId !== AVALANCHE_EXTRA_EVENT_ITEM_ID).map((l) => `bill_late:${l.key}`).sort());
    const water = late.find((l) => l.label.includes("Water"))!;
    const f = rows.find((r) => r.dedupeKey === `bill_late:${water.key}`)!;
    expect(factsOf(f)).toMatchObject({ dueDate: water.dueDate, planned: Math.abs(Number(water.planned)), label: water.label });
    expect(f.payload).toMatchObject({ summary: "Cedar Water: $85 was due Dec 3 and has not shown up." });
  });

  it("⭐ debt_pace: Friday's payment (listed with $92.31 due by an earlier look) is unpaid: one finding, and no month-pace finding", async () => {
    const rows = (await findings()).filter((f) => f.kind === "debt_pace");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.dedupeKey).toBe("debt_pace:week:2026-12-18");
    expect(factsOf(rows[0]!)).toMatchObject({ kind: "week_unpaid", payDate: "2026-12-18", due: 92.31 });
    expect(rows[0]!.payload).toMatchObject({ summary: "The avalanche payment of $92 for Dec 18 is not marked paid." });
  });

  it("debt_pace: answering that day (skipped) closes it by itself; a day no earlier look listed is never judged", async () => {
    await db.insert(forecastResolutionsTable).values({ userId: OWNER, householdId: HH, recurringItemId: AVALANCHE_EXTRA_EVENT_ITEM_ID, occurrenceDate: "2026-12-18", status: "skipped" });
    await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    const row = (await findings()).find((f) => f.kind === "debt_pace")!;
    expect(row.resolvedAt).not.toBeNull();
    expect(row.answer).toBeNull();
    await db.delete(forecastResolutionsTable).where(and(eq(forecastResolutionsTable.householdId, HH), eq(forecastResolutionsTable.recurringItemId, AVALANCHE_EXTRA_EVENT_ITEM_ID)));
  });

  // The payment-day looks of the seeded household are swapped for a test's own and put back after.
  const withPayDayLooks = async (looks: Array<{ ranAt: string; due: number; after?: { date: string; due: number } }>, body: () => Promise<void>) => {
    const own = (await db.select().from(watchRunsTable).where(eq(watchRunsTable.householdId, HH))).filter((r) => (r.detail as any)?.debtWeek?.date === "2026-12-18");
    await db.delete(watchRunsTable).where(inArray(watchRunsTable.id, own.map((r) => r.id)));
    const rows = await db
      .insert(watchRunsTable)
      .values(looks.map((l) => ({ householdId: HH, ranAt: new Date(l.ranAt), trigger: "hourly", detail: { debtWeek: { date: "2026-12-18", due: l.due, answered: false }, ...(l.after ? { debtWeekAfter: l.after } : {}) } })))
      .returning({ id: watchRunsTable.id });
    try {
      await body();
    } finally {
      await db.delete(watchRunsTable).where(inArray(watchRunsTable.id, rows.map((r) => r.id)));
      await db.insert(watchRunsTable).values(own.map(({ id: _id, ...rest }) => rest));
    }
  };
  const missedNow = async () => (await loadMonitorFacts(HH, OWNER, TODAY, NOW, { watch: true })).watch!;

  it("⭐ the missed payment is quoted at the FIRST look made on the payment day (a later, larger figure after a deposit is not used)", async () => {
    // BEFORE (watch/ship): the current plan figure. AFTER: what the plan said on Dec 18's first look.
    const next = (await missedNow()).debt.nextWeek!;
    const notRolled = { date: next.date, due: next.due }; // the next payment has not grown: not rolled in
    await withPayDayLooks(
      [
        { ranAt: "2026-12-17T22:00:00Z", due: 55, after: notRolled }, // the day before: used only when none was made on the day
        { ranAt: "2026-12-18T13:00:00Z", due: 118.4, after: notRolled }, // 7:00 in Chicago: the first look of the day
        { ranAt: "2026-12-18T20:00:00Z", due: 18040, after: notRolled }, // after a deposit, the plan shows far more
      ],
      async () => expect((await missedNow()).debt.missedWeek).toEqual({ date: "2026-12-18", due: 118.4 }),
    );
    // No look on the day: the last look before it.
    await withPayDayLooks([{ ranAt: "2026-12-16T22:00:00Z", due: 40, after: notRolled }, { ranAt: "2026-12-17T22:00:00Z", due: 55, after: notRolled }], async () =>
      expect((await missedNow()).debt.missedWeek).toEqual({ date: "2026-12-18", due: 55 }),
    );
  });

  it("⭐ a missed payment closes only when the NEXT payment grew by what was missed since the payment-day look", async () => {
    const next = (await missedNow()).debt.nextWeek!;
    const day = "2026-12-18T13:00:00Z";
    // paid but unmarked, and a new paycheck changed nothing in the next payment: it stays open
    await withPayDayLooks([{ ranAt: day, due: 118.4, after: { date: next.date, due: next.due } }], async () => expect((await missedNow()).debt.missedWeek).toMatchObject({ due: 118.4 }));
    // it grew by less than was missed: still open
    await withPayDayLooks([{ ranAt: day, due: 118.4, after: { date: next.date, due: next.due - 100 } }], async () => expect((await missedNow()).debt.missedWeek).toMatchObject({ due: 118.4 }));
    // it grew by exactly what was missed (the missed money is in it): closed
    await withPayDayLooks([{ ranAt: day, due: 118.4, after: { date: next.date, due: Math.round((next.due - 118.4) * 100) / 100 } }], async () => expect((await missedNow()).debt.missedWeek).toBeNull());
    // a look stored before the next figure was recorded cannot be judged: closed
    await withPayDayLooks([{ ranAt: day, due: 118.4 }], async () => expect((await missedNow()).debt.missedWeek).toBeNull());
  });

  it("a past avalanche extra occurrence in the planned month's late items is skipped by bill_late (one missed payment, one finding)", async () => {
    const cash = await computeCashSignalDetailed(HH, OWNER, { horizonDays: POSITION_HORIZON_DAYS });
    const late = computePlannedMonth(cash.ledger.planOccurrences, TODAY, TODAY).lateItems;
    const rows = (await findings()).filter((f) => f.kind === "bill_late");
    expect(rows.some((f) => factsOf(f).itemId === AVALANCHE_EXTRA_EVENT_ITEM_ID)).toBe(false);
    // Whether or not the ledger lists one here, every other late item is reported once.
    expect(rows.map((f) => f.dedupeKey).sort()).toEqual(late.filter((l) => l.itemId !== AVALANCHE_EXTRA_EVENT_ITEM_ID && l.fate !== "suggested").map((l) => `bill_late:${l.key}`).sort());
  });

  it("card_creep: the live balance against the stored one a week ago, one finding per card", async () => {
    const f = one(await findings(), "card_creep");
    // ⭐ (fix pass 3) The card is named the way the pages name it, not by its saved debt name.
    expect(factsOf(f)).toMatchObject({ debtId: cardId, card: "Platinum Card ••4410", today: 1040, weekAgo: 1000, rose: 40 });
    expect(f.dedupeKey).toBe(`card_creep:${cardId}`);
    expect(f.payload).toMatchObject({ summary: "Platinum Card ••4410 is $40 higher than a week ago." });
  });

  it("⭐ the cash facts are the cash signal's own", async () => {
    const facts = await loadMonitorFacts(HH, OWNER, TODAY, NOW, { watch: true });
    const cash = await computeCashSignalDetailed(HH, OWNER, { horizonDays: POSITION_HORIZON_DAYS });
    const b = facts.watch!.bank;
    expect(b.lowestProjected).toBe(Number(cash.signal.lowestProjected));
    expect(b.lowestDate).toBe(cash.signal.lowestDate);
    expect(b.cashBuffer).toBe(Number(cash.signal.cashBuffer));
    expect(b.bankToday).toBe(cash.signal.bankToday === null ? null : Number(cash.signal.bankToday));
  });
});

describe("a second look", () => {
  it("is idempotent: no new finding, no changed first-seen, one more run row", async () => {
    const before = await findings();
    const runsBefore = (await db.select().from(watchRunsTable).where(eq(watchRunsTable.householdId, HH))).length;
    const r2 = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    expect(r2.findingsNew).toBe(0);
    // Nothing new and no new step: a refresh, or a re-open of what the look itself closed earlier.
    expect(r2.events.every((e) => e.event === "bump" || e.event === "reopen")).toBe(true);
    const after = await findings();
    expect(after).toHaveLength(before.length);
    expect(after.map((f) => f.firstSeen.getTime()).sort()).toEqual(before.map((f) => f.firstSeen.getTime()).sort());
    expect(await db.select().from(watchRunsTable).where(eq(watchRunsTable.householdId, HH))).toHaveLength(runsBefore + 1);
    // Today's record already stands: the look writes its own reading over it (the day keeps its LAST reading).
    expect((r2.detail.record as any).status).toBe("refreshed");
  });

  it("when the cause clears the finding closes by itself (no answer)", async () => {
    await db.delete(transactionsTable).where(eq(transactionsTable.id, bigTx));
    const r = await runWatch(HH, { trigger: "sync", ownerUserId: OWNER, now: tick() });
    expect(r.findingsNew).toBe(0);
    const big = (await findings()).filter((f) => f.kind === "big_charge");
    expect(big).toHaveLength(1);
    expect(big[0]!.resolvedAt).not.toBeNull();
    expect(big[0]!.answer).toBeNull();
  });

  it("⭐ a weekly line moves through its steps in ONE finding, updated in place: new, then a step, then a plain refresh", async () => {
    const before = one(await findings(), "weekly_line", (f) => f.categoryId === cat.a);
    expect(factsOf(before).step).toBe(1);
    // $25 more in Line A: $77 of $40 is $37 over, step 2.
    const extra = await tx("HOLLOW GROCER", 25, "2026-12-16", cat.a);
    const r = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    expect(r.events.find((e) => e.id === before.id)).toMatchObject({ event: "step" });
    const after = one(await findings(), "weekly_line", (f) => f.categoryId === cat.a);
    expect(after.id).toBe(before.id);
    expect(after.firstSeen.getTime()).toBe(before.firstSeen.getTime());
    expect(factsOf(after)).toMatchObject({ step: 2, spent: 77, over: 37 });
    expect(after.payload).toMatchObject({ summary: "Line A: $77 spent of $40 this week, $37 over." });
    expect(r.findingsNew).toBe(0);
    const r2 = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    expect(r2.events.find((e) => e.id === before.id)).toMatchObject({ event: "bump" });
    await db.delete(transactionsTable).where(eq(transactionsTable.id, extra));
    await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
  });

  it("⭐ a finding the look closed re-opens (not new) when its line goes over again inside 7 days", async () => {
    const [cafe] = await db.select().from(transactionsTable).where(and(eq(transactionsTable.householdId, HH), eq(transactionsTable.description, "HOLLOW CAFE")));
    await db.delete(transactionsTable).where(eq(transactionsTable.id, cafe!.id));
    await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    const closed = one(await findings(), "weekly_line", (f) => f.categoryId === cat.b);
    expect(closed.resolvedAt).not.toBeNull();
    await db.insert(transactionsTable).values({ userId: OWNER, householdId: HH, occurredOn: "2026-12-15", description: "HOLLOW CAFE", amount: "-17.00", categoryId: cat.b, source: "manual", pending: false });
    const r = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    const back = one(await findings(), "weekly_line", (f) => f.categoryId === cat.b);
    expect(back.id).toBe(closed.id);
    expect(back.resolvedAt).toBeNull();
    expect(back.firstSeen.getTime()).toBe(closed.firstSeen.getTime());
    expect(r.findingsNew).toBe(0);
    expect(r.events.find((e) => e.id === closed.id)).toMatchObject({ event: "reopen" });
  });

  it("⭐ an answered finding is never raised again, however long it has been (not after 7 days, not on a higher severity)", async () => {
    const rep = one(await findings(), "repeat_unplanned");
    const ans = await post(`/watch/findings/${rep.id}/answer`, { answer: "expected" });
    expect(ans.status).toBe(200);
    // Ten days on, the same merchant pair is still in the window.
    const later = new Date(NOW.getTime() + 10 * 86_400_000);
    vi.setSystemTime(later);
    const r = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: later }).finally(() => vi.setSystemTime(NOW));
    const row = (await findings()).find((f) => f.id === rep.id)!;
    expect(row).toMatchObject({ answer: "expected" });
    expect(row.resolvedAt).not.toBeNull();
    expect(r.events.some((e) => e.id === rep.id)).toBe(false);
    await db.delete(watchRunsTable).where(and(eq(watchRunsTable.householdId, HH), gte(watchRunsTable.ranAt, new Date(NOW.getTime() + 86_400_000))));
  });
});

describe("the monitor's own kinds stay the monitor's", () => {
  it("⭐ a monitor finding crossing during a Watch run is not taken: the Watch leaves it, and the monitor still writes its Activity row", async () => {
    const stale = calmFacts({
      householdId: HH,
      todayISO: TODAY,
      freshness: { stale: true, staleReason: "no word from the bank", quietHours: 100 },
    });
    const w = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick(), facts: stale });
    expect(w.events.some((e) => e.kind === "bank_stale")).toBe(false);
    expect((await findings()).filter((f) => f.kind === "bank_stale")).toEqual([]);
    expect(await db.select().from(agentActionsTable).where(eq(agentActionsTable.householdId, HH))).toEqual([]);

    const m = await runMonitor(HH, { trigger: "schedule", ownerUserId: OWNER, now: tick(), facts: stale });
    expect(m.created).toBeGreaterThanOrEqual(1);
    const row = (await findings()).find((f) => f.kind === "bank_stale")!;
    expect(row).toBeDefined();
    const actions = await db.select().from(agentActionsTable).where(eq(agentActionsTable.householdId, HH));
    expect(actions.map((a) => a.targetId)).toContain(row.id);

    // And a later Watch run leaves that finding exactly as the monitor made it.
    await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    const after = (await findings()).find((f) => f.id === row.id)!;
    expect(after.resolvedAt).toBeNull();
  });
});

describe("what is a purchase is the pages' rule", () => {
  it("a card e-payment, a bank transfer, an Ignore-filed row and a reimbursement raise no big_charge or repeat_unplanned", async () => {
    const mk = async (name: string) => {
      const [r] = await db.insert(budgetCategoriesTable).values({ userId: OWNER, householdId: HH, name, kind: "expense", sourceKind: "manual", groupName: "Everyday" }).returning({ id: budgetCategoriesTable.id });
      return r!.id;
    };
    const ignoreCat = await mk("Ignore");
    const reimbCat = await mk("Reimbursement");
    const ids: string[] = [];
    ids.push(await tx("AMEX EPAYMENT 4417", 450, "2026-12-18", null)); // card payment by description pattern
    ids.push(await tx("ONLINE TRANSFER TO SAVINGS", 300, "2026-12-18", null)); // bank noise by pattern
    ids.push(await tx("HOLLOW LAUNDRY", 200, "2026-12-18", ignoreCat)); // filed Ignore
    ids.push(await tx("HOLLOW LAUNDRY", 200, "2026-10-14", ignoreCat));
    ids.push(await tx("HOLLOW LAUNDRY", 200, "2026-11-14", ignoreCat));
    ids.push(await tx("WORK TRIP REFUND DESK", 180, "2026-12-17", reimbCat)); // filed Reimbursement
    ids.push(await tx("WORK TRIP REFUND DESK", 60, "2026-10-14", reimbCat));
    ids.push(await tx("WORK TRIP REFUND DESK", 60, "2026-11-14", reimbCat));
    for (let i = 0; i < 3; i++) await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    const mentions = (await findings()).filter((f) => ["big_charge", "repeat_unplanned"].includes(f.kind)).flatMap((f) => (factsOf(f).txnIds ?? []) as string[]);
    for (const id of ids) expect(mentions, id).not.toContain(id);
    // The same rows are not purchases on the pages either.
    const week = await buildSpendingFacts(HH, "2026-10-01", TODAY);
    const counted = new Set(week.spendRows.map((r) => r.id));
    for (const id of ids) expect(counted.has(id), id).toBe(false);
  });
});

describe("the Watch page's strip is the findings' own look", () => {
  it("GET /watch: the strip's figures are the latest look's, and equal the open finding's", async () => {
    const { body } = await get("/watch");
    expect(body.week).toMatchObject({ start: WEEK.start, end: WEEK.end });
    const lineA = body.week.lines.find((l: any) => l.categoryId === cat.a);
    const finding = body.open.find((f: any) => f.kind === "weekly_line" && f.facts.categoryId === cat.a);
    expect(finding).toBeDefined();
    expect(lineA.spent).toBe(finding.facts.spent);
    expect(lineA.amount).toBe(finding.facts.amount);
    expect(body).toHaveProperty("bank");
    expect(body.runs[0]).toHaveProperty("error", null);
  });
});

describe("the strip and the headline figures", () => {
  it("a valid weekly split with no spend yet in the week lists every line at $0 of its amount", async () => {
    const later = new Date(NOW.getTime() + 8 * 86_400_000); // the next week: nothing spent yet
    vi.setSystemTime(later);
    try {
      await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: later });
      const { body } = await get("/watch");
      expect(body.week.lines).toHaveLength(3);
      for (const l of body.week.lines) expect(l.spent).toBe(0);
      expect(body.week.lines.map((l: any) => l.amount).sort((x: number, y: number) => x - y)).toEqual([10, 20, 40]);
    } finally {
      vi.setSystemTime(NOW);
      await db.delete(watchRunsTable).where(and(eq(watchRunsTable.householdId, HH), gte(watchRunsTable.ranAt, new Date(NOW.getTime() + 86_400_000))));
    }
  });

  it("the headline debt is the daily record's own total (the same netted sum), as the latest look saw it", async () => {
    await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    const { body } = await get("/watch");
    const [row] = await db.select().from(householdMetricsDailyTable).where(and(eq(householdMetricsDailyTable.householdId, HH), eq(householdMetricsDailyTable.asOf, TODAY)));
    expect(body.bank.debtTotal).toBe((row!.metrics as any).totalDebtEffective);
    expect(body.bank.debtTotal).toBe(1040);
  });

  it("⭐ ONE DEBT TOTAL: the Record's headline, today's Record row, today's stored day, the Brain's \"$X owed\" and the Debt page's total are one figure, even with an archived debt on the books", async () => {
    // An archived debt that still carries a balance, and a second active debt: the Debt page counts only the active ones.
    const inserted = await db
      .insert(debtsTable)
      .values([
        { userId: OWNER, householdId: HH, name: "Old Store Card", balance: "700.00", apr: "0.2", minPayment: "25.00", type: "credit", status: "archived" },
        { userId: OWNER, householdId: HH, name: "Maple Loan", balance: "2000.00", apr: "0.069", minPayment: "90.00", type: "loan", status: "active" },
      ])
      .returning({ id: debtsTable.id });
    try {
      await db.delete(householdMetricsDailyTable).where(and(eq(householdMetricsDailyTable.householdId, HH), eq(householdMetricsDailyTable.asOf, TODAY)));
      await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
      const debtPage = ((await get("/debts")).body as Array<any>).filter((d) => inPayoffPopulation(d)).reduce((t, d) => t + Math.round(effectiveDebtBalance(d) * 100), 0);
      expect(debtPage).toBe(304000); // 1,040 + 2,000: the archived 700 is not owed
      const watch = (await get("/watch")).body;
      const record = (await get(`/watch/record?from=${TODAY}&to=${TODAY}`)).body;
      const [stored] = await db.select().from(householdMetricsDailyTable).where(and(eq(householdMetricsDailyTable.householdId, HH), eq(householdMetricsDailyTable.asOf, TODAY)));
      const brain = await loadBrainData(HH, OWNER, TODAY);
      const cents = (n: number) => Math.round(n * 100);
      expect(cents(watch.bank.debtTotal)).toBe(debtPage); // the Record's headline (the latest look's)
      expect(cents(record.days[0].debtTotal)).toBe(debtPage); // today's Record row, as stored
      expect(cents((stored!.metrics as any).totalDebtEffective)).toBe(debtPage);
      expect(brain.debts!.totalCents).toBe(debtPage); // the Brain's "N debts, $X owed"
    } finally {
      for (const r of inserted) await db.delete(debtsTable).where(eq(debtsTable.id, r.id));
    }
  });
});

describe("a look that cannot be made", () => {
  it("⭐ the nightly row is never lost: a Watch part that fails is stored as null and everything else stays", async () => {
    await db.delete(householdMetricsDailyTable).where(and(eq(householdMetricsDailyTable.householdId, HH), eq(householdMetricsDailyTable.asOf, TODAY)));
    breakWatchFacts.on = true;
    try {
      const w = await writeDailyMetrics(HH, OWNER, TODAY);
      expect(w.written).toBe(true);
      expect((w.metrics as any).watch).toBeNull();
    } finally {
      breakWatchFacts.on = false;
    }
    const [row] = await db.select().from(householdMetricsDailyTable).where(and(eq(householdMetricsDailyTable.householdId, HH), eq(householdMetricsDailyTable.asOf, TODAY)));
    expect(row).toBeDefined();
    expect(row!.version).toBe(2);
    expect((row!.metrics as any).watch).toBeNull();
    expect(typeof (row!.metrics as any).totalDebtEffective).toBe("number");
    // Readers of the record see nulls, not an error.
    // ... and a day with no Watch part is not shown at all (the record starts on a real look; no row of dashes).
    expect((await get(`/watch/record?from=${TODAY}&to=${TODAY}`)).body.days).toEqual([]);
    // Put the full row back for the record tests below.
    await writeDailyMetrics(HH, OWNER, TODAY);
  });

  it("⭐ a look that throws leaves its own run row with the error, and an hourly retry is not 'already done'", async () => {
    const at = new Date("2026-12-19T22:05:00Z");
    breakWatchFacts.on = true;
    try {
      await expect(runWatch(HH, { trigger: "hourly", ownerUserId: OWNER, now: at })).rejects.toThrow("watch facts broke");
    } finally {
      breakWatchFacts.on = false;
    }
    const rows = (await db.select().from(watchRunsTable).where(eq(watchRunsTable.householdId, HH))).filter((r) => r.ranAt.getTime() === at.getTime());
    expect(rows).toHaveLength(1);
    expect((rows[0]!.detail as any).error).toBe("watch facts broke");
    expect((await get("/watch")).body.runs.find((r: any) => r.id === rows[0]!.id).error).toBe("watch facts broke");
    const retry = await runWatch(HH, { trigger: "hourly", ownerUserId: OWNER, now: new Date(at.getTime() + 60_000) });
    expect(retry.alreadyDone).toBe(false);
    // The strip still reads the last look that worked.
    expect((await get("/watch")).body.week).not.toBeNull();
  });
});

describe("the hourly singleton", () => {
  it("two ticks in one hour make one hourly run row (the job and the run both hold it)", async () => {
    const hourly = async () =>
      (await db.select().from(watchRunsTable).where(and(eq(watchRunsTable.householdId, HH), eq(watchRunsTable.trigger, "hourly")))).filter((r) => /^2026-12-19T(19|20):/.test(r.ranAt.toISOString())).length;
    expect(await hourly()).toBe(0);
    const first = await runWatch(HH, { trigger: "hourly", ownerUserId: OWNER, now: new Date("2026-12-19T19:05:00Z") });
    const second = await runWatch(HH, { trigger: "hourly", ownerUserId: OWNER, now: new Date("2026-12-19T19:40:00Z") });
    expect(first.alreadyDone).toBe(false);
    expect(second.alreadyDone).toBe(true);
    expect(second.runId).toBe(first.runId);
    expect(await hourly()).toBe(1);
    // The next hour is a new look.
    const third = await runWatch(HH, { trigger: "hourly", ownerUserId: OWNER, now: new Date("2026-12-19T20:05:00Z") });
    expect(third.alreadyDone).toBe(false);
    expect(await hourly()).toBe(2);
  });

  it("the job handler makes the same single look per household per hour", async () => {
    vi.setSystemTime(new Date("2026-12-19T21:10:00Z"));
    const job = { id: "j1", data: { householdId: HH, ownerUserId: OWNER, trigger: "hourly" } } as any;
    await handleWatchJobs([job]);
    await handleWatchJobs([{ ...job, id: "j2" }]);
    vi.setSystemTime(NOW);
    const rows = (await db.select().from(watchRunsTable).where(and(eq(watchRunsTable.householdId, HH), eq(watchRunsTable.trigger, "hourly")))).filter((r) => r.ranAt.toISOString().startsWith("2026-12-19T21"));
    expect(rows).toHaveLength(1);
  });
});

describe("⭐ it never calls Plaid and writes no money data", () => {
  it("the Plaid client factory was never called through all of the above", () => {
    expect(plaidCalls).toEqual([]);
  });

  it("none of the Watch's own files imports the Plaid client or a bank sync", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const src = path.resolve(here, "..");
    const files = [
      "monitor/watchRun.ts", "monitor/watchFacts.ts", "monitor/watchPrune.ts", "monitor/hash.ts",
      "jobs/handlers/watch.ts", "routes/watch.ts",
      "monitor/detectors/weeklyLine.ts", "monitor/detectors/weeklyTotal.ts", "monitor/detectors/monthlyLine.ts",
      "monitor/detectors/repeatUnplanned.ts", "monitor/detectors/newSubscription.ts", "monitor/detectors/bigCharge.ts",
      "monitor/detectors/billLate.ts", "monitor/detectors/cashUnderCushion.ts", "monitor/detectors/debtPace.ts",
      "monitor/detectors/cardCreep.ts", "monitor/detectors/watchHelpers.ts",
    ];
    for (const f of files) {
      const text = readFileSync(path.join(src, f), "utf8");
      const imports = [...text.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]!);
      for (const i of imports) expect(i, `${f} imports ${i}`).not.toMatch(/plaid(?!ItemsTable)|plaidSync|syncPlaid/i);
    }
  });

  it("writes no transaction, budget line, plan or balance: the money rows are unchanged by a look", async () => {
    const snap = async () => ({
      tx: (await db.select().from(transactionsTable).where(eq(transactionsTable.householdId, HH))).map((t) => [t.id, t.amount, t.categoryId, t.occurredOn]).sort(),
      lines: (await db.select().from(budgetLinesTable).where(eq(budgetLinesTable.householdId, HH))).map((l) => [l.id, l.plannedAmount]).sort(),
      items: (await db.select().from(recurringItemsTable).where(eq(recurringItemsTable.householdId, HH))).map((i) => [i.id, i.amount]).sort(),
      debts: (await db.select().from(debtsTable).where(eq(debtsTable.householdId, HH))).map((d) => [d.id, d.balance]).sort(),
    });
    const before = await snap();
    await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    expect(await snap()).toEqual(before);
  });
});

describe("the record", () => {
  it("⭐ the record starts on the first real look: a day the nightly pass wrote alone (a Debt figure, dashes everywhere else) is not shown, and no row is deleted", async () => {
    await db.insert(householdMetricsDailyTable).values([
      { householdId: HH, asOf: "2026-12-10", version: 1, metrics: { totalDebtEffective: 2500.5 } },
      // a version-2 row whose Watch part could not be built: nothing but the Debt figure, so it is not a full record either
      { householdId: HH, asOf: "2026-12-11", version: 2, metrics: { totalDebtEffective: 2510, watch: null } },
    ]);
    const { status, body } = await get("/watch/record?from=2026-12-10&to=2026-12-19");
    expect(status).toBe(200);
    expect(body.days.map((d: any) => d.date)).toEqual([TODAY]);
    // no row of dashes: every shown day carries its Watch figures
    for (const d of body.days) expect([d.bankBalance, d.weeklySpent, d.avalancheMtd, d.needsYou].some((v) => typeof v === "number")).toBe(true);
    const today = body.days.find((d: any) => d.date === TODAY);
    expect(today).toMatchObject({ version: 2, weeklySpent: 69, weeklyCap: 70, avalanchePlanMonthly: 400 });
    expect(today.weeklyLines).toHaveLength(3);
    // the day carries a fingerprint of the debts its total sums, so a change of basis is never read as a change in debt
    expect(typeof today.debtSet).toBe("string");
    // nothing was deleted: the older rows are still stored
    const stored = await db.select().from(householdMetricsDailyTable).where(eq(householdMetricsDailyTable.householdId, HH));
    expect(stored.map((r) => r.asOf)).toEqual(expect.arrayContaining(["2026-12-10", "2026-12-11", TODAY]));
  });

  it("the cap is 93 days inclusive", async () => {
    expect(MAX_RECORD_DAYS).toBe(93);
    expect((await get("/watch/record?from=2026-09-18&to=2026-12-19")).status).toBe(200); // 93 days
    expect((await get("/watch/record?from=2026-09-17&to=2026-12-19")).status).toBe(400); // 94 days
    expect((await get("/watch/record?from=2026-12-19&to=2026-12-01")).status).toBe(400);
    expect((await get("/watch/record?from=12-01&to=2026-12-19")).status).toBe(400);
  });

  it("ensureTodayRecord keeps a row at the current version and upgrades an older one", async () => {
    await db.delete(householdMetricsDailyTable).where(and(eq(householdMetricsDailyTable.householdId, HH), eq(householdMetricsDailyTable.asOf, TODAY)));
    await db.insert(householdMetricsDailyTable).values({ householdId: HH, asOf: TODAY, version: 1, metrics: { totalDebtEffective: 1 } });
    const facts = await loadMonitorFacts(HH, OWNER, TODAY, NOW, { watch: true });
    expect((await ensureTodayRecord(HH, OWNER, TODAY, facts)).status).toBe("written");
    expect((await ensureTodayRecord(HH, OWNER, TODAY, facts)).status).toBe("refreshed");
    // Without the Watch facts a look has nothing to add: the stored row is kept.
    expect((await ensureTodayRecord(HH, OWNER, TODAY, { ...facts, watch: undefined })).status).toBe("kept");
  });

  it("⭐ (small truths T4-1) a day's row is its LAST reading and never changes after the day: the same on that evening and on the next day, after the rows under it changed", async () => {
    const [before] = await db.select().from(householdMetricsDailyTable).where(and(eq(householdMetricsDailyTable.householdId, HH), eq(householdMetricsDailyTable.asOf, TODAY)));
    const withBank = (f: Awaited<ReturnType<typeof loadMonitorFacts>>, bank: number) => {
      const c = structuredClone(f);
      c.watch!.bank.bankToday = bank;
      return c;
    };
    const base = await loadMonitorFacts(HH, OWNER, TODAY, NOW, { watch: true });
    const bankOn = async (day: string) => (await get(`/watch/record?from=${day}&to=${day}`)).body.days[0]?.bankBalance;
    try {
      // The morning look, then the evening look: the day holds the evening's figure.
      await ensureTodayRecord(HH, OWNER, TODAY, withBank(base, 1000));
      expect(await bankOn(TODAY)).toBe(1000);
      await ensureTodayRecord(HH, OWNER, TODAY, withBank(base, 1234.56));
      expect(await bankOn(TODAY)).toBe(1234.56);
      const evening = (await get(`/watch/record?from=${TODAY}&to=${TODAY}`)).body.days[0];
      // The next day: the rows under the old day move, the new day is written, a recompute of the old day is asked for.
      vi.setSystemTime(new Date("2026-12-20T15:00:00Z"));
      await tx("NEXT DAY CAFE", 11, TODAY, cat.b);
      const next = await loadMonitorFacts(HH, OWNER, "2026-12-20", new Date("2026-12-20T15:00:00Z"), { watch: true });
      await ensureTodayRecord(HH, OWNER, "2026-12-20", withBank(next, 777));
      await writeDailyMetrics(HH, OWNER, TODAY);
      const after = (await get(`/watch/record?from=${TODAY}&to=2026-12-20`)).body.days;
      expect(after.find((d: any) => d.date === TODAY)).toEqual(evening);
      expect(after.find((d: any) => d.date === "2026-12-20").bankBalance).toBe(777);
    } finally {
      vi.setSystemTime(NOW);
      await db.delete(householdMetricsDailyTable).where(and(eq(householdMetricsDailyTable.householdId, HH), eq(householdMetricsDailyTable.asOf, "2026-12-20")));
      await db.delete(transactionsTable).where(and(eq(transactionsTable.householdId, HH), eq(transactionsTable.description, "NEXT DAY CAFE")));
      if (before) await db.update(householdMetricsDailyTable).set({ metrics: before.metrics, version: before.version }).where(eq(householdMetricsDailyTable.id, before.id));
    }
  });
});

describe("the routes", () => {
  it("GET /watch: the last runs, the open findings with a summary and facts, the closed ones, texts off", async () => {
    const { status, body } = await get("/watch");
    expect(status).toBe(200);
    expect(body.texts).toEqual({ mode: "off" });
    expect(body.runs.length).toBeLessThanOrEqual(24);
    expect(body.runs[0]).toEqual(expect.objectContaining({ trigger: expect.any(String), findingsNew: expect.any(Number), findingsOpen: expect.any(Number) }));
    expect(body.open.length).toBeGreaterThan(5);
    for (const f of body.open) {
      expect(typeof f.summary).toBe("string");
      expect(f.summary.length).toBeGreaterThan(5);
      expect(f.closedAt).toBeNull();
    }
    // High before watch before info.
    const rank = { high: 2, watch: 1, info: 0 } as Record<string, number>;
    const ranks = body.open.map((f: any) => rank[f.severity]);
    expect(ranks).toEqual([...ranks].sort((x: number, y: number) => y - x));
    // The merchant is read at request time from the charge the finding names.
    expect(body.open.find((f: any) => f.kind === "new_subscription").merchant).toBe("HARBOR STREAM PLUS");
    expect(body.closed.some((f: any) => f.kind === "big_charge")).toBe(true);
  });

  it("answer: 'expected' and 'dismiss' close it, and are kept apart", async () => {
    const open = (await get("/watch")).body.open as any[];
    const a = open.find((f) => f.kind === "new_subscription");
    const b = open.find((f) => f.kind === "card_creep");
    const ra = await post(`/watch/findings/${a.id}/answer`, { answer: "expected" });
    const rb = await post(`/watch/findings/${b.id}/answer`, { answer: "dismiss" });
    expect(ra.status).toBe(200);
    expect(ra.body).toMatchObject({ id: a.id, answer: "expected" });
    expect(ra.body.closedAt).not.toBeNull();
    expect(rb.body).toMatchObject({ id: b.id, answer: "dismiss" });
    const rows = await findings();
    const rowA = rows.find((r) => r.id === a.id)!;
    const rowB = rows.find((r) => r.id === b.id)!;
    expect(rowA).toMatchObject({ answer: "expected", dismissedAt: null });
    expect(rowA.resolvedAt).not.toBeNull();
    expect(rowB).toMatchObject({ answer: "dismiss", resolvedAt: null });
    expect(rowB.dismissedAt).not.toBeNull();
    const after = (await get("/watch")).body;
    expect(after.open.map((f: any) => f.id)).not.toContain(a.id);
    expect(after.closed.map((f: any) => f.id)).toEqual(expect.arrayContaining([a.id, b.id]));
    // An answered finding is not raised again (the next look keeps it closed).
    await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    expect((await findings()).find((r) => r.id === a.id)!.resolvedAt).not.toBeNull();
  });

  it("refuses a bad answer and an unknown id", async () => {
    const open = (await get("/watch")).body.open as any[];
    expect((await post(`/watch/findings/${open[0].id}/answer`, { answer: "later" })).status).toBe(400);
    expect((await post(`/watch/findings/${randomUUID()}/answer`, { answer: "expected" })).status).toBe(404);
    expect((await post(`/watch/findings/not-a-uuid/answer`, { answer: "expected" })).status).toBe(404);
  });

  it("⭐ household scoping: another household's runs and findings are never returned, and its finding id is a 404", async () => {
    await runWatch(strangerHH, { trigger: "manual", ownerUserId: STRANGER, now: NOW });
    const strangerFindings = await findings(strangerHH);
    const mine = (await get("/watch")).body;
    expect(mine.runs.every((r: any) => r.id !== undefined)).toBe(true);
    const mineIds = new Set([...mine.open, ...mine.closed].map((f: any) => f.id));
    for (const f of strangerFindings) expect(mineIds.has(f.id)).toBe(false);
    const theirRuns = (await db.select().from(watchRunsTable).where(eq(watchRunsTable.householdId, strangerHH))).map((r) => r.id);
    for (const r of mine.runs) expect(theirRuns).not.toContain(r.id);

    // Another household's finding: 404 for me; and it stays open for them.
    if (strangerFindings.length > 0) {
      const r = await post(`/watch/findings/${strangerFindings[0]!.id}/answer`, { answer: "dismiss" });
      expect(r.status).toBe(404);
      expect((await findings(strangerHH)).find((f) => f.id === strangerFindings[0]!.id)!.answer).toBeNull();
    }
    // Their record is theirs.
    await db.insert(householdMetricsDailyTable).values({ householdId: strangerHH, asOf: "2026-12-05", version: 1, metrics: { totalDebtEffective: 99 } });
    const rec = (await get("/watch/record?from=2026-12-01&to=2026-12-19")).body.days;
    expect(rec.find((d: any) => d.date === "2026-12-05")).toBeUndefined();
  });

  it("POST /watch/run: the owner only", async () => {
    ACTOR = MEMBER;
    expect((await post("/watch/run")).status).toBe(403);
    ACTOR = OWNER;
    const ok = await post("/watch/run");
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ runId: expect.any(String), checksRun: expect.any(Number), findingsOpen: expect.any(Number), findingsNew: expect.any(Number) });
    const [row] = await db.select().from(watchRunsTable).where(eq(watchRunsTable.id, ok.body.runId));
    expect(row!.trigger).toBe("manual");
  });
});

describe("⭐ the pages' figures do not move", () => {
  // Timestamps and timings differ between two reads; every other byte must match.
  const strip = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(strip)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v as Record<string, unknown>)
              .filter(([k]) => !/(^|[a-z])(At|Ms)$|^asOf$|^generated|^timing|^computed|^now$/.test(k))
              .map(([k, x]) => [k, strip(x)]),
          )
        : v;
  const READS = ["/spine", "/forecast", "/budget/months/2026-12-01", "/debts"];
  const readAll = async () => Object.fromEntries(await Promise.all(READS.map(async (p) => [p, strip((await get(p)).body)])));

  it("the spine, /forecast, the budget month and the debts list are identical before and after a look", async () => {
    const before = await readAll();
    for (const p of READS) expect(JSON.stringify(before[p]).length, p).toBeGreaterThan(50);
    await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    const after = await readAll();
    expect(after).toEqual(before);
  });
});

describe("⭐ card_creep compares only two readings the bank really sent", () => {
  const cardRuns = async () => (await db.select().from(watchRunsTable).where(eq(watchRunsTable.householdId, HH))).filter((r) => (r.detail as any)?.cardReadings);
  const swapCardRuns = async (own: Array<{ ranAt: string; balance: number; stamp: string | null }>, body: () => Promise<void>) => {
    const old = await cardRuns();
    await db.delete(watchRunsTable).where(inArray(watchRunsTable.id, old.map((r) => r.id)));
    const rows = await db
      .insert(watchRunsTable)
      .values(own.map((o) => ({ householdId: HH, ranAt: new Date(o.ranAt), trigger: "hourly", detail: { error: "seed", cardReadings: [{ debtId: cardId, balance: o.balance, lastBalanceUpdate: o.stamp }] } })))
      .returning({ id: watchRunsTable.id });
    try {
      await body();
    } finally {
      await db.delete(watchRunsTable).where(inArray(watchRunsTable.id, rows.map((r) => r.id)));
      await db.insert(watchRunsTable).values(old.map(({ id: _id, ...rest }) => rest));
    }
  };

  it("a stale value a page view recorded a week back is not a reading: no pair, and GET /debts's own history row changes nothing", async () => {
    await swapCardRuns([{ ranAt: "2026-12-12T18:00:00Z", balance: 500, stamp: "2026-11-01T15:00:00Z" }], async () => {
      // The Debts page lists every debt and writes today's history row from the stored balance.
      expect((await get("/debts")).status).toBe(200);
      const w = (await loadMonitorFacts(HH, OWNER, TODAY, NOW, { watch: true })).watch!;
      expect(w.snapshots.cards).toEqual([]);
      expect(w.snapshots.hasBankCards).toBe(true);
    });
  });

  it("two true bank readings a week apart: the pair, to the cent", async () => {
    await swapCardRuns([{ ranAt: "2026-12-12T18:00:00Z", balance: 1000.25, stamp: "2026-12-12T15:00:00Z" }], async () => {
      const w = (await loadMonitorFacts(HH, OWNER, TODAY, NOW, { watch: true })).watch!;
      expect(w.snapshots.cards).toEqual([expect.objectContaining({ debtId: cardId, today: 1040, weekAgo: 1000.25 })]);
    });
  });

  const withCard = async (patch: { acct?: Partial<typeof plaidAccountsTable.$inferInsert>; debt?: Partial<typeof debtsTable.$inferInsert> }, body: () => Promise<void>) => {
    const [acct] = await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.householdId, HH));
    const [debt] = await db.select().from(debtsTable).where(eq(debtsTable.id, cardId));
    if (patch.acct) await db.update(plaidAccountsTable).set(patch.acct).where(eq(plaidAccountsTable.id, acct!.id));
    if (patch.debt) await db.update(debtsTable).set(patch.debt).where(eq(debtsTable.id, cardId));
    try {
      await body();
    } finally {
      await db.update(plaidAccountsTable).set({ liabilityLastFetchedAt: acct!.liabilityLastFetchedAt, liabilityBalance: acct!.liabilityBalance }).where(eq(plaidAccountsTable.id, acct!.id));
      await db.update(debtsTable).set({ plaidAccountId: debt!.plaidAccountId, balanceSource: debt!.balanceSource, lastBalanceUpdate: debt!.lastBalanceUpdate, balance: debt!.balance }).where(eq(debtsTable.id, cardId));
    }
  };

  it("a logged payment writes the debt's stamp but is not a bank reading: the stamp is the card's own bank fetch", async () => {
    // The last real fetch was on the 12th; a payment logged today re-wrote the debt row's stamp to today.
    await swapCardRuns([{ ranAt: "2026-12-12T18:00:00Z", balance: 1000, stamp: "2026-12-12T15:00:00Z" }], () =>
      withCard({ acct: { liabilityLastFetchedAt: new Date("2026-12-12T15:00:00Z") }, debt: { lastBalanceUpdate: new Date("2026-12-19T16:00:00Z") } }, async () => {
        const w = (await loadMonitorFacts(HH, OWNER, TODAY, NOW, { watch: true })).watch!;
        expect(w.snapshots.readings).toEqual([expect.objectContaining({ debtId: cardId, lastBalanceUpdate: "2026-12-12T15:00:00.000Z" })]);
        expect(w.snapshots.cards).toEqual([]);
      }),
    );
  });

  it("a card whose source was flipped to manual but is still linked is read the way the pages read it (the bank's figure)", async () => {
    await withCard({ debt: { balanceSource: "manual" } }, async () => {
      const w = (await loadMonitorFacts(HH, OWNER, TODAY, NOW, { watch: true })).watch!;
      expect(w.snapshots.hasBankCards).toBe(true);
      expect(w.snapshots.cards).toEqual([expect.objectContaining({ debtId: cardId, today: 1040, weekAgo: 1000 })]);
    });
  });

  it("a card that is not linked is not read at all", async () => {
    await withCard({ debt: { plaidAccountId: null } }, async () => {
      const w = (await loadMonitorFacts(HH, OWNER, TODAY, NOW, { watch: true })).watch!;
      expect(w.snapshots.hasBankCards).toBe(false);
      expect(w.snapshots.readings).toEqual([]);
    });
  });

  it("an open card_creep finding closes on the next look when no bank-fed card remains", async () => {
    const [f] = await db
      .insert(agentFindingsTable)
      .values({ householdId: HH, kind: "card_creep", dedupeKey: `card_creep:${cardId}`, severity: "watch", confidence: "confirmed", payload: { summary: "Platinum Card is $40 higher than a week ago." } })
      .onConflictDoNothing()
      .returning({ id: agentFindingsTable.id });
    const id = f?.id ?? (await db.select().from(agentFindingsTable).where(and(eq(agentFindingsTable.householdId, HH), eq(agentFindingsTable.dedupeKey, `card_creep:${cardId}`))))[0]!.id;
    await db.update(agentFindingsTable).set({ resolvedAt: null }).where(eq(agentFindingsTable.id, id));
    await withCard({ debt: { plaidAccountId: null } }, async () => {
      const r = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
      expect((r.detail as any).card_creep).toMatchObject({ status: "ran" });
      const row = (await db.select().from(agentFindingsTable).where(eq(agentFindingsTable.id, id)))[0]!;
      expect(row.resolvedAt).not.toBeNull();
    });
  });

  it("the reading is the RAW bank figure: a logged payment not yet posted moves the pages' balance, never the bank's, so it is no rise and no hidden rise", async () => {
    // day 12: bank 1,000 with a 200 unposted logged payment (the pages show 800); later the payment is gone and the bank is still 1,000
    const [pay] = await db
      .insert(transactionsTable)
      .values({ userId: OWNER, householdId: HH, occurredOn: "2026-12-19", createdAt: new Date("2026-12-19T12:00:00Z"), description: "Payment to Harbor Card", amount: "-200.00", account: "checking", source: "manual", debtId: cardId, paymentState: "claimed" })
      .returning({ id: transactionsTable.id });
    try {
      await swapCardRuns([{ ranAt: "2026-12-12T18:00:00Z", balance: 1000, stamp: "2026-12-12T15:00:00Z" }], () =>
        withCard({ acct: { liabilityBalance: "1000.00" } }, async () => {
          const w = (await loadMonitorFacts(HH, OWNER, TODAY, NOW, { watch: true })).watch!;
          expect(w.snapshots.readings).toEqual([expect.objectContaining({ debtId: cardId, balance: 1000 })]); // not 800
          expect(w.snapshots.cards).toEqual([expect.objectContaining({ today: 1000, weekAgo: 1000 })]);
        }),
      );
    } finally {
      await db.delete(transactionsTable).where(eq(transactionsTable.id, pay!.id));
    }
    // and with the payment gone the bank's figure is unchanged: still no rise
    await swapCardRuns([{ ranAt: "2026-12-12T18:00:00Z", balance: 1000, stamp: "2026-12-12T15:00:00Z" }], () =>
      withCard({ acct: { liabilityBalance: "1000.00" } }, async () => {
        const w = (await loadMonitorFacts(HH, OWNER, TODAY, NOW, { watch: true })).watch!;
        expect(w.snapshots.cards).toEqual([expect.objectContaining({ today: 1000, weekAgo: 1000, days: 7 })]);
      }),
    );
  });

  it("the current look is 'now' by the look's own clock: a stored run from earlier the same day never outranks it", async () => {
    vi.setSystemTime(new Date("2026-12-19T10:00:00Z")); // a wall clock earlier than the stored run below
    try {
      await swapCardRuns(
        [
          { ranAt: "2026-12-12T18:00:00Z", balance: 1000, stamp: "2026-12-12T15:00:00Z" },
          { ranAt: "2026-12-19T17:30:00Z", balance: 2000, stamp: "2026-12-18T15:00:00Z" },
        ],
        async () => {
          const w = (await loadMonitorFacts(HH, OWNER, TODAY, NOW, { watch: true })).watch!;
          expect(w.snapshots.cards).toEqual([expect.objectContaining({ debtId: cardId, today: 1040, weekAgo: 1000 })]);
        },
      );
    } finally {
      vi.setSystemTime(NOW);
    }
  });

  it("a card with no valid pair still RAN the check, so an older open card_creep finding closes on the next look", async () => {
    const [f] = await db
      .insert(agentFindingsTable)
      .values({ householdId: HH, kind: "card_creep", dedupeKey: "card_creep:gone-card", severity: "watch", confidence: "confirmed", payload: { summary: "Old card is $40 higher than a week ago." } })
      .returning({ id: agentFindingsTable.id });
    await swapCardRuns([{ ranAt: "2026-12-12T18:00:00Z", balance: 500, stamp: "2026-11-01T15:00:00Z" }], async () => {
      const r = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
      expect((r.detail as any).card_creep).toMatchObject({ status: "ran" });
      const row = (await db.select().from(agentFindingsTable).where(eq(agentFindingsTable.id, f!.id)))[0]!;
      expect(row.resolvedAt).not.toBeNull();
    });
  });
});

describe("⭐ the one over-lines finding grows", () => {
  it("N growing is a new step; an answered one shows again only when N grows", async () => {
    const mk = (count: number) => ({
      kind: "monthly_line" as const,
      dedupeKey: "monthly_line:over:2099-01",
      severity: "watch" as const,
      confidence: "confirmed" as const,
      payload: { summary: `${count} lines over, $10`, facts: { kind: "over_lines", month: "2099-01", count, total: 10 * count, step: count } },
    });
    const run = (count: number) => db.transaction((tx) => upsertFindings(tx, HH, [mk(count)], ["monthly_line"], tick(), { watch: true }));
    const created = await run(3);
    expect(created.events.map((e) => e.event)).toEqual(["insert"]);
    const grew = await run(4);
    expect(grew.events.map((e) => e.event)).toEqual(["step"]); // one more line over: a new step
    const same = await run(4);
    expect(same.events.map((e) => e.event)).toEqual(["bump"]);
    // the household said "expected": it stays closed while N holds or falls, and shows again when N grows
    const id = created.created[0]!.id;
    await db.update(agentFindingsTable).set({ answer: "expected", resolvedAt: new Date() }).where(eq(agentFindingsTable.id, id));
    expect((await run(4)).events).toEqual([]);
    expect((await run(3)).events).toEqual([]);
    const again = await run(5);
    expect(again.events.map((e) => e.event)).toEqual(["insert"]);
    const [row] = await db.select().from(agentFindingsTable).where(eq(agentFindingsTable.id, id));
    expect(row).toMatchObject({ answer: null, resolvedAt: null });
    await db.delete(agentFindingsTable).where(eq(agentFindingsTable.id, id));
  });
});

describe("⭐ the over-lines finding texts only when N passes its month high-water mark", () => {
  const key = "monthly_line:over:2099-02";
  const mk = (count: number) => ({
    kind: "monthly_line" as const,
    dedupeKey: key,
    severity: "watch" as const,
    confidence: "confirmed" as const,
    payload: { summary: `${count} lines over, $10`, facts: { kind: "over_lines", month: "2099-02", count, total: 10 * count, step: count } },
  });
  const run = (count: number) => db.transaction((tx) => upsertFindings(tx, HH, count > 0 ? [mk(count)] : [], ["monthly_line"], tick(), { watch: true })).then((r) => r.events.map((e) => e.event));
  afterAll(async () => {
    await db.delete(agentFindingsTable).where(and(eq(agentFindingsTable.householdId, HH), eq(agentFindingsTable.dedupeKey, key)));
  });

  it("1, then 0 (it clears), then 1 again is one text, not two", async () => {
    expect(await run(1)).toEqual(["insert"]);
    expect(await run(0)).toEqual([]);
    expect(await run(1)).toEqual(["bump"]); // re-opened in place, not a new high: no text
    await db.delete(agentFindingsTable).where(and(eq(agentFindingsTable.householdId, HH), eq(agentFindingsTable.dedupeKey, key)));
  });

  it("5, 6, 5, 6 texts 5 and then 6 once, and the swing back to 6 is silent", async () => {
    expect(await run(5)).toEqual(["insert"]);
    expect(await run(6)).toEqual(["step"]);
    expect(await run(5)).toEqual(["bump"]);
    expect(await run(6)).toEqual(["bump"]);
    expect(await run(7)).toEqual(["step"]);
    const [row] = await db.select().from(agentFindingsTable).where(and(eq(agentFindingsTable.householdId, HH), eq(agentFindingsTable.dedupeKey, key)));
    expect((row!.payload as any).facts.maxStep).toBe(7);
    await db.delete(agentFindingsTable).where(and(eq(agentFindingsTable.householdId, HH), eq(agentFindingsTable.dedupeKey, key)));
  });

  it("a finding resolved more than 7 days ago that comes back in the same month texts only when N passes the high-water mark", async () => {
    expect(await run(3)).toEqual(["insert"]);
    expect(await run(0)).toEqual([]);
    await db.update(agentFindingsTable).set({ resolvedAt: new Date(NOW.getTime() - 8 * 86_400_000) }).where(and(eq(agentFindingsTable.householdId, HH), eq(agentFindingsTable.dedupeKey, key)));
    expect(await run(3)).toEqual(["bump"]); // the same 3 again: not a new high
    expect(await run(0)).toEqual([]);
    await db.update(agentFindingsTable).set({ resolvedAt: new Date(NOW.getTime() - 8 * 86_400_000) }).where(and(eq(agentFindingsTable.householdId, HH), eq(agentFindingsTable.dedupeKey, key)));
    expect(await run(4)).toEqual(["insert"]); // 4 passes it
    await db.delete(agentFindingsTable).where(and(eq(agentFindingsTable.householdId, HH), eq(agentFindingsTable.dedupeKey, key)));
  });

  it("the deploy: the new key's first insert is quiet while old per-line findings are open, and those close silently", async () => {
    const [old] = await db.insert(agentFindingsTable).values({ householdId: HH, kind: "monthly_line", dedupeKey: "monthly_line:line-x:2099-02", severity: "watch", confidence: "confirmed", payload: { summary: "Fun is over." } }).returning({ id: agentFindingsTable.id });
    const r = await db.transaction((tx) => upsertFindings(tx, HH, [mk(2)], ["monthly_line"], tick(), { watch: true }));
    expect(r.created[0]!.payload).toMatchObject({ facts: { quiet: true } });
    const [closed] = await db.select().from(agentFindingsTable).where(eq(agentFindingsTable.id, old!.id));
    expect(closed!.resolvedAt).not.toBeNull();
    await db.delete(agentFindingsTable).where(eq(agentFindingsTable.id, old!.id));
    await db.delete(agentFindingsTable).where(and(eq(agentFindingsTable.householdId, HH), eq(agentFindingsTable.dedupeKey, key)));
  });
});

describe("a milestone's debt name is shown as the card's one name; the stored label is left alone", () => {
  it("'<debt> paid off' reads the card title in the plan, and the row keeps the saved name", async () => {
    await db.insert(debtMilestonesTable).values({ householdId: HH, debtId: cardId, key: `debt_zero:${cardId}`, label: "Harbor Card paid off", achievedOn: "2026-12-01" });
    try {
      const cash = await computeCashSignalDetailed(HH, OWNER, { horizonDays: POSITION_HORIZON_DAYS });
      const plan = await computeDebtPlan(HH, OWNER, cash.signal);
      expect(plan.milestones.achieved.find((a) => a.key === `debt_zero:${cardId}`)!.label).toBe("Platinum Card ••4410 paid off");
      const [row] = await db.select().from(debtMilestonesTable).where(and(eq(debtMilestonesTable.householdId, HH), eq(debtMilestonesTable.key, `debt_zero:${cardId}`)));
      expect(row!.label).toBe("Harbor Card paid off");
    } finally {
      await db.delete(debtMilestonesTable).where(eq(debtMilestonesTable.householdId, HH));
    }
  });
});

describe("a payoff is noted at write time", () => {
  it("an archived debt with nothing left is in debtPaidOff; one archived with a balance is not", async () => {
    const mkDebt = (name: string, balance: string) => db.insert(debtsTable).values({ userId: OWNER, householdId: HH, name, balance, apr: "0.1", minPayment: "10", type: "loan", status: "archived" }).returning({ id: debtsTable.id });
    const [paid] = await mkDebt("Cedar Paid Loan", "0.00");
    const [left] = await mkDebt("Cedar Left Loan", "250.00");
    try {
      const w = (await loadMonitorFacts(HH, OWNER, TODAY, NOW, { watch: true })).watch!;
      expect(w.debtPaidOff).toContain(paid!.id);
      expect(w.debtPaidOff).not.toContain(left!.id);
      expect(w.debtIds).not.toContain(paid!.id);
    } finally {
      await db.delete(debtsTable).where(inArray(debtsTable.id, [paid!.id, left!.id]));
    }
  });
});

describe("⭐ one name for a bank-linked card on every sentence that PRINTS it, none on what the matcher reads", () => {
  it("the plan's debts and every printed plan label say the card's title; the plan itself keeps the saved name", async () => {
    const { all } = await loadPlanDebts(HH);
    expect(all.find((d) => d.id === cardId)!.name).toBe("Platinum Card ••4410");
    // The weekly plan feeds the forecast ledger's labels, whose words the bank-row matcher reads: it keeps the saved name.
    const plan = (await loadWeeklyAvalanchePlan(HH, OWNER))!;
    const targetNames = plan.weeks.flatMap((w) => w.targets.map((t) => t.name));
    expect(targetNames.length).toBeGreaterThan(0);
    expect(targetNames).toContain("Harbor Card");
    // A response that prints it renames AFTER the plan is built.
    const shown = await withPlanDisplayNames(HH, OWNER, plan);
    expect(shown.weeks.flatMap((w) => w.targets.map((t) => t.name))).not.toContain("Harbor Card");
    expect(shown.weeks.flatMap((w) => w.targets.map((t) => t.name))).toContain("Platinum Card ••4410");
    // A ledger label that a Watch or Ask sentence prints: exact parts only
    const label = await loadLabelNamer(HH, OWNER);
    expect(label("Harbor Card minimum")).toBe("Platinum Card ••4410 minimum");
    expect(label("Avalanche payment → Harbor Card + Cedar Auto Loan")).toBe("Avalanche payment → Platinum Card ••4410 + Cedar Auto Loan");
    expect(label("Harbor Cardigan Co")).toBe("Harbor Cardigan Co");
    const named = await withDebtNames(HH, OWNER, await db.select().from(debtsTable).where(eq(debtsTable.householdId, HH)));
    expect(named.find((d) => d.id === cardId)!.name).toBe("Platinum Card ••4410");
    // a saved debt row is never rewritten
    const [stored] = await db.select({ name: debtsTable.name }).from(debtsTable).where(eq(debtsTable.id, cardId));
    expect(stored!.name).toBe("Harbor Card");
  });

  it("the forecast ledger matches the same bank rows to the same plans before and after a card is given a nickname", async () => {
    const project = async () => {
      const ledger = await buildForecastLedger(HH, OWNER, { horizonDays: 90 });
      return JSON.stringify({
        matches: ledger.matches,
        occurrences: ledger.planOccurrences.map((o) => [o.planKey, o.fate, o.txnId, o.onCurve, o.label]),
      });
    };
    const before = await project();
    expect(before).toContain("Harbor Card");
    const [prefs] = await db.select().from(settingsTable).where(eq(settingsTable.userId, OWNER));
    const old = (prefs?.preferences as Record<string, unknown> | undefined) ?? {};
    await db.update(settingsTable).set({ preferences: { ...old, amexCardNames: { "fix3-harbor-card": "Joint Platinum" } } }).where(eq(settingsTable.userId, OWNER));
    try {
      expect((await (await loadDebtNamer(HH, OWNER))({ name: "Harbor Card", type: "credit_card", plaidAccountId: (await db.select().from(debtsTable).where(eq(debtsTable.id, cardId)))[0]!.plaidAccountId }))).toContain("Joint Platinum");
      expect(await project()).toBe(before);
    } finally {
      await db.update(settingsTable).set({ preferences: old }).where(eq(settingsTable.userId, OWNER));
    }
  });
});

describe("keeping 90 days", () => {
  it("prunes runs older than 90 days and keeps the rest", async () => {
    const old = new Date(NOW.getTime() - 91 * 86_400_000);
    const young = new Date(NOW.getTime() - 89 * 86_400_000);
    await db.insert(watchRunsTable).values([
      { householdId: HH, ranAt: old, trigger: "hourly" },
      { householdId: HH, ranAt: young, trigger: "hourly" },
    ]);
    const n = await pruneWatchRuns(NOW);
    expect(n).toBeGreaterThanOrEqual(1);
    const left = (await db.select({ at: watchRunsTable.ranAt }).from(watchRunsTable).where(eq(watchRunsTable.householdId, HH))).map((r) => r.at.getTime());
    expect(left).toContain(young.getTime());
    expect(left).not.toContain(old.getTime());
  });
});

describe("⭐ the look's bank time is the top bar's stamp", () => {
  const item = (o: { name: string; at: string | null }) => ({ userId: OWNER, householdId: HH, itemId: `item-${randomUUID()}`, accessToken: "test-token", institutionName: o.name, lastSyncedAt: o.at ? new Date(o.at) : null });
  const runRow = async (id: string) => (await db.select().from(watchRunsTable).where(eq(watchRunsTable.id, id)))[0]!;

  it("with two banks synced at different times it is the OLDER one, on the run row, in the page's data, and the look carries the Avalanche figure", async () => {
    await db.insert(plaidItemsTable).values([item({ name: "Harbor Bank", at: "2026-12-19T17:00:00Z" }), item({ name: "Cedar Credit", at: "2026-12-19T22:30:00Z" })]);
    const r = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    const run = await runRow(r.runId!);
    expect(run.bankDataAsOf?.toISOString()).toBe("2026-12-19T17:00:00.000Z");
    expect((run.detail as any).bank.asOf).toBe("2026-12-19T17:00:00.000Z");
    // Earlier tests' looks sit later in time than this one; the page reads the newest, so leave only this look.
    await db.delete(watchRunsTable).where(and(eq(watchRunsTable.householdId, HH), ne(watchRunsTable.id, r.runId!)));
    const { body } = await get("/watch");
    expect(body.bank.asOf).toBe("2026-12-19T17:00:00.000Z");
    expect(body.runs[0].bankDataAsOf).toBe("2026-12-19T17:00:00.000Z");
    // Today's row's Avalanche figure is stored with the look, equal to the daily record's.
    const rec = await get(`/watch/record?from=${TODAY}&to=${TODAY}`);
    expect(body.bank.avalancheMtd).not.toBeNull();
    expect(body.bank.avalancheMtd).toBe(rec.body.days.find((d: any) => d.date === TODAY).avalancheMtd);
  });

  it("a bank never synced means no bank time, exactly as the stamp reads Not synced", async () => {
    await db.insert(plaidItemsTable).values(item({ name: "Newly Linked", at: null }));
    const r = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    const run = await runRow(r.runId!);
    expect(run.bankDataAsOf).toBeNull();
    expect((run.detail as any).bank.asOf).toBeNull();
  });

  it("no banks at all means no bank time", async () => {
    await db.delete(plaidItemsTable).where(eq(plaidItemsTable.householdId, HH));
    const r = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    expect((await runRow(r.runId!)).bankDataAsOf).toBeNull();
  });
});
