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
import { and, eq, inArray } from "drizzle-orm";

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
  budgetCategoriesTable,
  budgetLinesTable,
  debtProgressSnapshotsTable,
  debtsTable,
  householdMetricsDailyTable,
  recurringItemsTable,
  settingsTable,
  transactionsTable,
  watchRunsTable,
  weeklySplitLinesTable,
} from "@workspace/db";
import { envelopesFromLines, summarizeEnvelopes, type MonthLineLike } from "@workspace/avalanche-core";
import { runWatch, ensureTodayRecord } from "../monitor/watchRun";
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
let strangerHH: string;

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
  await db.insert(budgetLinesTable).values([
    { userId: OWNER, householdId: HH, monthStart: "2026-12-01", categoryId: cat.fun, plannedAmount: "50.00" },
    { userId: OWNER, householdId: HH, monthStart: "2026-12-01", categoryId: cat.aval, plannedAmount: "400.00" },
  ]);
  await db.insert(avalancheSettingsTable).values({ userId: OWNER, householdId: HH, manualExtra: "400.00", extraCadence: "weekly", extraWeekday: 5 });

  // This week: Line A $52 (over $12), Line B $17 (85%), one $120 charge on no plan, a first subscription charge.
  await tx("HOLLOW GROCER", 52, "2026-12-14", cat.a);
  await tx("HOLLOW CAFE", 17, "2026-12-15", cat.b);
  await tx("CEDAR HARDWARE", 120, "2026-12-18", cat.fun);
  await tx("HARBOR STREAM PLUS", 15.99, "2026-12-17", cat.subs);
  // A repeat from last two months.
  await tx("MAPLE BAKERY CLUB", 30, "2026-10-09", null);
  await tx("MAPLE BAKERY CLUB", 31.5, "2026-11-09", null);
  // A card that crept up: $40 in 7 days.
  const [card] = await db
    .insert(debtsTable)
    .values({ userId: OWNER, householdId: HH, name: "Harbor Card", balance: "1040.00", apr: "0.2499", minPayment: "35.00", type: "credit", status: "active" })
    .returning({ id: debtsTable.id });
  cardId = card!.id;
  const snap = (asOf: string, balance: string) => ({
    householdId: HH, debtId: cardId, asOf, balanceEffective: balance, delta: "0", paymentsConfirmed: "0", interest: "0", fees: "0", newCharges: "0", unexplained: "0",
  });
  await db.insert(debtProgressSnapshotsTable).values([snap("2026-12-11", "1000.00"), snap("2026-12-19", "1040.00")]);
});

afterAll(async () => {
  vi.useRealTimers();
  for (const h of [HH, strangerHH]) {
    for (const t of [watchRunsTable, agentFindingsTable, householdMetricsDailyTable, debtProgressSnapshotsTable, transactionsTable, weeklySplitLinesTable, budgetLinesTable, recurringItemsTable, debtsTable, budgetCategoriesTable, settingsTable, avalancheSettingsTable]) {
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
  it("runs every check, writes one run row and the findings, and starts today's record", async () => {
    const r = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: NOW });
    expect(r.alreadyDone).toBe(false);
    expect(r.checksRun).toBeGreaterThanOrEqual(14);
    expect(r.findingsNew).toBe(r.findingsOpen);
    expect(r.findingsNew).toBeGreaterThan(8);

    const [run] = await db.select().from(watchRunsTable).where(eq(watchRunsTable.householdId, HH));
    expect(run).toMatchObject({ trigger: "manual", checksRun: r.checksRun, findingsNew: r.findingsNew, findingsOpen: r.findingsOpen });
    expect(run!.durationMs).toBeGreaterThanOrEqual(0);
    const detail = run!.detail as Record<string, any>;
    expect(detail.weekly_line).toMatchObject({ status: "ran" });
    expect(detail.record).toMatchObject({ status: "written" });

    const [day] = await db.select().from(householdMetricsDailyTable).where(and(eq(householdMetricsDailyTable.householdId, HH), eq(householdMetricsDailyTable.asOf, TODAY)));
    expect(day!.version).toBe(2);
    expect((day!.metrics as any).watch).toMatchObject({ weeklySpent: 69, weeklyCap: 70 });
  });

  it("⭐ weekly_line / weekly_total: figures equal the spine's week spend and the Overview card's rule", async () => {
    const rows = await findings();
    const week = await buildSpendingFacts(HH, WEEK.start, WEEK.end);
    const spentOf = (id: string) => week.byCategory.find((c) => c.categoryId === id)?.total ?? 0;

    const a = one(rows, "weekly_line", (f) => f.categoryId === cat.a);
    expect(a).toMatchObject({ severity: "high", dedupeKey: `weekly_line:${cat.a}:${WEEK.start}:over1` });
    expect(factsOf(a)).toMatchObject({ spent: spentOf(cat.a), amount: 40, over: 12, step: 1 });
    expect(spentOf(cat.a)).toBe(52);

    const b = one(rows, "weekly_line", (f) => f.categoryId === cat.b);
    expect(b).toMatchObject({ severity: "watch", dedupeKey: `weekly_line:${cat.b}:${WEEK.start}:warn` });
    expect(factsOf(b)).toMatchObject({ spent: spentOf(cat.b), amount: 20, fraction: 0.85 });

    // 52 + 17 = 69 of 70: a heads-up on the total, not over.
    const total = one(rows, "weekly_total");
    expect(total).toMatchObject({ severity: "watch", dedupeKey: `weekly_total:household:${WEEK.start}:warn` });
    expect(factsOf(total)).toMatchObject({ spent: spentOf(cat.a) + spentOf(cat.b) + spentOf(cat.c), cap: 70 });
  });

  it("⭐ monthly_line: equals `summarizeEnvelopes` over the budget month's own lines", async () => {
    const view = await buildBudgetMonthView({ householdId: HH, householdOwnerId: OWNER, userId: OWNER }, "2026-12-01");
    const lines = view.lines as unknown as MonthLineLike[];
    const weekly = new Set(lines.filter((l) => l.plannedSource?.bills?.some((b) => b.id === weeklyItemId)).map((l) => l.categoryId));
    const card = summarizeEnvelopes(envelopesFromLines(lines, weekly)).overRows.filter((r) => !r.weekly && !r.extraToDebt && r.group !== "debt");
    const rows = (await findings()).filter((f) => f.kind === "monthly_line");
    expect(rows.map((f) => factsOf(f).categoryId).sort()).toEqual(card.map((r) => r.id).sort());
    for (const c of card) {
      const f = rows.find((x) => factsOf(x).categoryId === c.id)!;
      expect(factsOf(f)).toMatchObject({ spent: c.spent, plan: c.plan, over: c.over });
    }
    // The $120 hardware charge put Fun money over its $50 line.
    expect(card.find((r) => r.name === "Fun money")).toMatchObject({ plan: 50, spent: 120, over: 70 });
  });

  it("big_charge, repeat_unplanned, new_subscription: one finding each, ids and figures only", async () => {
    const rows = await findings();
    const big = one(rows, "big_charge");
    expect(factsOf(big)).toMatchObject({ amount: 120, date: "2026-12-18" });
    expect(big.dedupeKey).toBe(`big_charge:${factsOf(big).txnIds[0]}`);
    const rep = one(rows, "repeat_unplanned");
    expect(factsOf(rep)).toMatchObject({ amounts: [30, 31.5], months: ["2026-10", "2026-11"] });
    const sub = one(rows, "new_subscription");
    expect(factsOf(sub)).toMatchObject({ amount: 15.99, date: "2026-12-17" });
    for (const f of [big, rep, sub]) {
      expect(JSON.stringify(f)).not.toMatch(/MAPLE|HARBOR|CEDAR HARDWARE|BAKERY/i);
    }
  });

  it("⭐ bill_late: equals the planned month's late items from the forecast ledger", async () => {
    const cash = await computeCashSignalDetailed(HH, OWNER, { horizonDays: POSITION_HORIZON_DAYS });
    const late = computePlannedMonth(cash.ledger.planOccurrences, TODAY, TODAY).lateItems;
    expect(late.length).toBeGreaterThanOrEqual(1);
    const rows = (await findings()).filter((f) => f.kind === "bill_late");
    expect(rows.map((f) => f.dedupeKey).sort()).toEqual(late.map((l) => `bill_late:${l.key}`).sort());
    const water = late.find((l) => l.label.includes("Water"))!;
    const f = rows.find((r) => r.dedupeKey === `bill_late:${water.key}`)!;
    expect(factsOf(f)).toMatchObject({ dueDate: water.dueDate, planned: Math.abs(Number(water.planned)), label: water.label });
  });

  it("⭐ debt_pace: the week's Friday is unpaid, and the month is behind the plan line the Budget shows", async () => {
    const rows = (await findings()).filter((f) => f.kind === "debt_pace");
    const week = rows.find((f) => factsOf(f).kind === "week_unpaid")!;
    expect(week.dedupeKey).toBe("debt_pace:week:2026-12-18");
    const month = rows.find((f) => factsOf(f).kind === "month_behind")!;
    const view = await buildBudgetMonthView({ householdId: HH, householdOwnerId: OWNER, userId: OWNER }, "2026-12-01");
    const av = view.lines.find((l: any) => l.categoryName === "Avalanche payment")!;
    expect(factsOf(month)).toMatchObject({ paid: Number(av.actualAmount), planMonthly: Number(av.plannedAmount) });
    expect(factsOf(month).weeklyPayment).toBe(92.31); // 400 x 12 / 52, the planner's own weeklyShare
  });

  it("card_creep: the plain difference between the two stored snapshots", async () => {
    const f = one(await findings(), "card_creep");
    expect(factsOf(f)).toMatchObject({ debtId: cardId, card: "Harbor Card", today: 1040, weekAgo: 1000, rose: 40 });
    expect(f.payload).toMatchObject({ summary: "Harbor Card: balance up $40 in 7 days, to $1,040." });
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
    const r2 = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: new Date(NOW.getTime() + 60_000) });
    expect(r2.findingsNew).toBe(0);
    const after = await findings();
    expect(after).toHaveLength(before.length);
    expect(after.map((f) => f.firstSeen.getTime()).sort()).toEqual(before.map((f) => f.firstSeen.getTime()).sort());
    expect(await db.select().from(watchRunsTable).where(eq(watchRunsTable.householdId, HH))).toHaveLength(2);
    // Today's record already stands: kept, not rewritten.
    expect((r2.detail.record as any).status).toBe("kept");
  });

  it("when the cause clears the finding closes by itself (no answer)", async () => {
    await db.delete(transactionsTable).where(and(eq(transactionsTable.householdId, HH), eq(transactionsTable.description, "CEDAR HARDWARE")));
    const r = await runWatch(HH, { trigger: "sync", ownerUserId: OWNER, now: new Date(NOW.getTime() + 120_000) });
    expect(r.findingsNew).toBe(0);
    const big = (await findings()).filter((f) => f.kind === "big_charge");
    expect(big).toHaveLength(1);
    expect(big[0]!.resolvedAt).not.toBeNull();
    expect(big[0]!.answer).toBeNull();
  });
});

describe("the hourly singleton", () => {
  it("two ticks in one hour make one hourly run row (the job and the run both hold it)", async () => {
    const hourly = async () => (await db.select().from(watchRunsTable).where(and(eq(watchRunsTable.householdId, HH), eq(watchRunsTable.trigger, "hourly")))).length;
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
    await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: new Date(NOW.getTime() + 300_000) });
    expect(await snap()).toEqual(before);
  });
});

describe("the record", () => {
  it("a version-1 row reads with nulls for the Watch fields, beside a version-2 row", async () => {
    await db.insert(householdMetricsDailyTable).values({ householdId: HH, asOf: "2026-12-10", version: 1, metrics: { totalDebtEffective: 2500.5 } });
    const { status, body } = await get("/watch/record?from=2026-12-10&to=2026-12-19");
    expect(status).toBe(200);
    const old = body.days.find((d: any) => d.date === "2026-12-10");
    expect(old).toMatchObject({ version: 1, debtTotal: 2500.5, bankBalance: null, weeklySpent: null, weeklyLines: null, needsYou: null, avalancheMtd: null, debtFreeMonth: null });
    const today = body.days.find((d: any) => d.date === TODAY);
    expect(today).toMatchObject({ version: 2, weeklySpent: 69, weeklyCap: 70, avalanchePlanMonthly: 400 });
    expect(today.weeklyLines).toHaveLength(3);
    expect(body.days.map((d: any) => d.date)).toEqual([...body.days.map((d: any) => d.date)].sort());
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
    expect((await ensureTodayRecord(HH, OWNER, TODAY, facts)).status).toBe("kept");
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
    const a = open.find((f) => f.kind === "repeat_unplanned");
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
    // An answered repeat is not raised again (the next look keeps it closed).
    await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: new Date(NOW.getTime() + 600_000) });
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
    await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: new Date(NOW.getTime() + 900_000) });
    const after = await readAll();
    expect(after).toEqual(before);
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
