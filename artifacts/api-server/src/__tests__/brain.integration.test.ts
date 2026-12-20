// (Watch W6) The Brain against the real test Postgres, on an invented household ("Cedar Hollow", the clock set to
// Saturday 2026-12-19, sixteen weeks of history).
//
//  - ⭐ PARITY: each learned fact's figures equal the owning function's, to the cent (spending facts by week, the bills
//    summary, the weekly split, GET /debts and GET /debt-plan, the spine), and a fact is absent when history is thin.
//  - the supersede rule (10%), hidden-until-changed, idempotence, taught round-trips, limits, household scoping,
//    never-flag suppression (and the kinds it can never silence), no Plaid, no fact text in a log.
//  - ⭐ the spine, /forecast, the budget month, the debts list and GET /watch are identical with the Brain on.

import { loadWeeklyAvalanchePlan } from "../lib/avalancheWeeklyPlan";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { and, eq, isNull } from "drizzle-orm";

const OWNER = `brain-${process.pid}-${randomUUID().slice(0, 8)}`;
const MEMBER = `${OWNER}-member`;
const STRANGER = `${OWNER}-stranger`;
const THIN = `${OWNER}-thin`;
let HH: string;
let ACTOR = OWNER;
let CURRENT_HH = "";
let CURRENT_OWNER = OWNER;

const plaidCalls: string[] = [];
vi.mock("../lib/plaid", async (orig) => {
  const actual = await orig<typeof import("../lib/plaid")>();
  return {
    ...actual,
    plaid: () => {
      plaidCalls.push("plaid()");
      throw new Error("the Brain must never call Plaid");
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
    req.householdOwnerId = CURRENT_OWNER;
    next();
  },
}));

import {
  agentFindingsTable,
  avalancheSettingsTable,
  budgetCategoriesTable,
  budgetLinesTable,
  db,
  debtProgressSnapshotsTable,
  debtsTable,
  forecastResolutionsTable,
  householdFactsTable,
  householdMembersTable,
  householdMetricsDailyTable,
  recurringItemsTable,
  settingsTable,
  transactionsTable,
  weeklySplitLinesTable,
} from "@workspace/db";
import { addDaysISO, effectiveDebtBalance, envelopeRow, inPayoffPopulation, weekBounds } from "@workspace/avalanche-core";
import { logger } from "../lib/logger";
import { runWatch } from "../monitor/watchRun";
import { buildSpendingFacts } from "../lib/spendingFacts";
import { buildBillsSummary } from "../lib/billsSummary";
import { loadWeeklySplit } from "../lib/weeklySplitStore";
import { merchantSignature } from "../lib/merchantNameExtract";
import { resolveAvalancheTargetDebt } from "../lib/avalancheSim";
import { brainContext, figuresOf, neverFlagKeys, PROTECTED_KINDS, recallFacts, runLearner, teachFact } from "../watch/brain";
import { loadBrainData } from "../watch/brain/load";
import { recomputeBaselines } from "../monitor/learn/baselines";
import { watchBaselinesTable } from "@workspace/db";
import { median } from "../watch/brain/format";
import { handleBrainJobs, householdsToLearn } from "../jobs/handlers/brain";
import brainRouter, { resetBrainWriteLimit } from "../routes/watchBrain";
import watchRouter from "../routes/watch";
import spineRouter from "../routes/spine";
import forecastRouter from "../routes/forecast";
import budgetRouter from "../routes/budget";
import debtsRouter from "../routes/debts";
import debtPlanRouter from "../routes/debtPlan";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json());
app.use(brainRouter);
app.use(watchRouter);
app.use(spineRouter);
app.use(forecastRouter);
app.use(budgetRouter);
app.use(debtsRouter);
app.use(debtPlanRouter);
let server: Server;
let baseUrl: string;

const NOW = new Date("2026-12-19T18:00:00Z"); // Saturday, noon in Chicago
const TODAY = "2026-12-19";
const cat: Record<string, string> = {};
let weeklyItemId: string;
let cardId: string;
let loanId: string;
let strangerHH: string;
let thinHH: string;

const call = async (method: string, p: string, body?: unknown) => {
  const r = await fetch(`${baseUrl}${p}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: text ? (JSON.parse(text) as any) : null };
};
const get = (p: string) => call("GET", p);
const post = (p: string, body?: unknown) => call("POST", p, body ?? {});

async function spend(household: string, user: string, description: string, amount: number, occurredOn: string, categoryId: string | null) {
  const [row] = await db
    .insert(transactionsTable)
    .values({ userId: user, householdId: household, occurredOn, description, amount: (-amount).toFixed(2), categoryId, source: "manual", pending: false })
    .returning({ id: transactionsTable.id });
  return row!.id;
}

const current = (h = HH) => db.select().from(householdFactsTable).where(and(eq(householdFactsTable.householdId, h), isNull(householdFactsTable.supersededAt)));
const learned = async (h = HH) => (await current(h)).filter((f) => f.origin === "learned");
const factOf = async (key: string, h = HH) => (await learned(h)).find((f) => f.factKey === key);
const dataOf = (f: { data: unknown } | undefined) => (f?.data ?? {}) as Record<string, any>;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  HH = (await createTestHousehold(OWNER)).householdId;
  CURRENT_HH = HH;
  strangerHH = (await createTestHousehold(STRANGER)).householdId;
  thinHH = (await createTestHousehold(THIN)).householdId;
  await db.insert(householdMembersTable).values({ userId: MEMBER, householdId: HH, role: "member" }).onConflictDoNothing();
  await new Promise<void>((resolve) => {
    server = createServer(app).listen(0, () => {
      const a = server.address();
      baseUrl = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
      resolve();
    });
  });

  const mk = async (name: string, kind = "expense", sourceKind = "manual", household = HH, user = OWNER) => {
    const [r] = await db.insert(budgetCategoriesTable).values({ userId: user, householdId: household, name, kind, sourceKind, groupName: "Everyday" }).returning({ id: budgetCategoriesTable.id });
    return r!.id;
  };
  cat.pool = await mk("Weekly pool");
  cat.grocer = await mk("Groceries");
  cat.dining = await mk("Dining");
  cat.fun = await mk("Fun money");
  cat.subs = await mk("Subscriptions");
  cat.bills = await mk("Utilities");
  cat.aval = await mk("Avalanche payment");
  cat.gifts = await mk("Gifts");

  // The weekly item ($350 a week) split 190 / 100 / 60.
  const [item] = await db
    .insert(recurringItemsTable)
    .values({ userId: OWNER, householdId: HH, name: "Weekly everyday", kind: "bill", amount: "350.00", frequency: "weekly", anchorDate: "2026-06-06", categoryId: cat.pool })
    .returning({ id: recurringItemsTable.id });
  weeklyItemId = item!.id;
  const prefs = { budgetMay2026AmountsV1: true, everydayHooks: { weekly: { recurringItemId: weeklyItemId } } };
  await db.insert(settingsTable).values({ userId: OWNER, householdId: HH, preferences: prefs }).onConflictDoUpdate({ target: settingsTable.userId, set: { preferences: prefs } });
  await db.insert(weeklySplitLinesTable).values([
    { householdId: HH, categoryId: cat.grocer, amount: "190.00", effectiveFrom: "2026-06-01" },
    { householdId: HH, categoryId: cat.dining, amount: "100.00", effectiveFrom: "2026-06-01" },
    { householdId: HH, categoryId: cat.fun, amount: "60.00", effectiveFrom: "2026-06-01" },
  ]);

  // Planned bills, a subscription, and a biweekly paycheck with four matched deposits.
  const bill = (name: string, amount: string, day: number, kind = "bill", categoryId = cat.bills) =>
    db.insert(recurringItemsTable).values({ userId: OWNER, householdId: HH, name, kind, amount, frequency: "monthly", dayOfMonth: day, categoryId, createdAt: new Date("2026-06-01T12:00:00Z") });
  await bill("Hollow Rent", "1500.00", 1);
  await bill("Cedar Water", "84.50", 3);
  await bill("Cedar Power", "90.00", 25);
  await bill("Cedar Streaming", "9.99", 20, "subscription", cat.subs);
  const [pay] = await db
    .insert(recurringItemsTable)
    .values({ userId: OWNER, householdId: HH, name: "Cedar Mill pay", kind: "income", amount: "2100.00", frequency: "biweekly", anchorDate: "2026-10-02" })
    .returning({ id: recurringItemsTable.id });
  for (const [date, amount] of [["2026-10-30", "2100.00"], ["2026-11-13", "2100.00"], ["2026-11-27", "2120.00"], ["2026-12-11", "2100.00"]] as const) {
    const [t] = await db
      .insert(transactionsTable)
      .values({ userId: OWNER, householdId: HH, occurredOn: date, description: "CEDAR MILL PAYROLL", amount, source: "manual", pending: false })
      .returning({ id: transactionsTable.id });
    await db.insert(forecastResolutionsTable).values({ userId: OWNER, householdId: HH, recurringItemId: pay!.id, occurrenceDate: date, status: "matched", matchedTxnId: t!.id });
  }

  // Sixteen weeks of spending (Sunday 2026-08-30 to now): groceries 160..200 by week, dining, fun money on Saturdays.
  for (let k = 0; k < 16; k++) {
    const start = addDaysISO("2026-08-30", 7 * k);
    await spend(HH, OWNER, "HOLLOW GROCER", 160 + 10 * (k % 5), addDaysISO(start, 1), cat.grocer);
    await spend(HH, OWNER, "HARBOR CAFE", 35 + 5 * (k % 3), addDaysISO(start, 3), cat.dining);
    await spend(HH, OWNER, "CEDAR HARDWARE", 25 + 5 * (k % 4), addDaysISO(start, 6), cat.fun);
  }
  // This week (12-13 to 12-19): groceries over, dining and fun enough to put the weekly total over, one big charge.
  await spend(HH, OWNER, "HOLLOW GROCER", 60, "2026-12-15", cat.grocer);
  await spend(HH, OWNER, "HARBOR CAFE", 80, "2026-12-16", cat.dining);
  await spend(HH, OWNER, "CEDAR HARDWARE", 130, "2026-12-18", cat.fun);
  // A bakery club charged once in each of the last two months, on no plan.
  await spend(HH, OWNER, "MAPLE BAKERY CLUB", 30, "2026-10-09", null);
  await spend(HH, OWNER, "MAPLE BAKERY CLUB", 30.5, "2026-11-09", null);
  await db.insert(budgetLinesTable).values([
    { userId: OWNER, householdId: HH, monthStart: "2026-12-01", categoryId: cat.fun, plannedAmount: "50.00" },
    { userId: OWNER, householdId: HH, monthStart: "2026-12-01", categoryId: cat.aval, plannedAmount: "400.00" },
    { userId: OWNER, householdId: HH, monthStart: "2026-12-01", categoryId: cat.gifts, plannedAmount: "50.00" },
  ]);
  await spend(HH, OWNER, "MAPLE GIFT SHOP", 120, "2026-12-10", cat.gifts);
  await spend(HH, OWNER, "HOLLOW TOOLS", 150, "2026-12-17", null);
  await db.insert(avalancheSettingsTable).values({ userId: OWNER, householdId: HH, manualExtra: "400.00", extraCadence: "weekly", extraWeekday: 5 });

  // Two debts, and sixteen days of the card's snapshots with $20 of new charges a day.
  const [card] = await db
    .insert(debtsTable)
    .values({ userId: OWNER, householdId: HH, name: "Harbor Card", balance: "1040.00", originalBalance: "1400.00", apr: "0.2499", minPayment: "35.00", type: "credit", status: "active" })
    .returning({ id: debtsTable.id });
  cardId = card!.id;
  const [loan] = await db
    .insert(debtsTable)
    .values({ userId: OWNER, householdId: HH, name: "Maple Loan", balance: "8200.00", originalBalance: "9000.00", apr: "0.069", minPayment: "150.00", type: "loan", status: "active" })
    .returning({ id: debtsTable.id });
  loanId = loan!.id;
  for (let i = 0; i < 16; i++) {
    await db.insert(debtProgressSnapshotsTable).values({
      householdId: HH, debtId: cardId, asOf: addDaysISO("2026-12-04", i), balanceEffective: "1040.00", delta: "0", paymentsConfirmed: "0", interest: "0", fees: "0", newCharges: "20.00", unexplained: "0",
    });
  }
  // The daily record: October and November, each with 28 days of checking balances (lows $610 on the 24th, $590 on the 26th).
  for (const [month, lowDay, low] of [["2026-10", 24, 610], ["2026-11", 26, 590]] as const) {
    for (let d = 1; d <= 28; d++) {
      await db.insert(householdMetricsDailyTable).values({
        householdId: HH, asOf: `${month}-${String(d).padStart(2, "0")}`, version: 2, metrics: { watch: { bankBalance: d === lowDay ? low : 900 + d } },
      });
    }
  }
  // A repeat charge the Watch already found.
  await db.insert(agentFindingsTable).values({
    householdId: HH, kind: "repeat_unplanned", dedupeKey: "repeat_unplanned:abc123:2026-12", severity: "info", confidence: "estimate",
    payload: { summary: "x", facts: { merchantHash: "abc123", amounts: [30, 31.5], months: ["2026-10", "2026-11"] } }, firstSeen: new Date("2026-12-01T12:00:00Z"), lastSeen: new Date("2026-12-01T12:00:00Z"),
  });

  // A household with three weeks of spending and a weekly split: too thin for "usual".
  const [tcat] = await db.insert(budgetCategoriesTable).values({ userId: THIN, householdId: thinHH, name: "Groceries", kind: "expense", sourceKind: "manual", groupName: "Everyday" }).returning({ id: budgetCategoriesTable.id });
  for (let k = 12; k < 15; k++) await spend(thinHH, THIN, "HOLLOW GROCER", 150, addDaysISO("2026-08-30", 7 * k + 1), tcat!.id);
});

afterAll(async () => {
  vi.useRealTimers();
  for (const h of [HH, strangerHH, thinHH]) {
    for (const t of [householdFactsTable, agentFindingsTable, householdMetricsDailyTable, debtProgressSnapshotsTable, forecastResolutionsTable, transactionsTable, weeklySplitLinesTable, budgetLinesTable, recurringItemsTable, debtsTable, budgetCategoriesTable, settingsTable, avalancheSettingsTable, householdMembersTable]) {
      await db.delete(t).where(eq((t as any).householdId, h));
    }
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const READS = ["/spine", "/forecast", "/budget/months/2026-12-01", "/debts", "/watch"];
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
const readAll = async () => Object.fromEntries(await Promise.all(READS.map(async (p) => [p, strip((await get(p)).body)])));
let beforeBrain: Record<string, unknown>;

describe("the learner, on sixteen weeks of invented history", () => {
  it("captures the pages' answers before the Brain has run", async () => {
    beforeBrain = await readAll();
    for (const p of READS) expect(JSON.stringify(beforeBrain[p]).length, p).toBeGreaterThan(30);
  });

  it("learns the household: every topic that has enough history, and calls no bank", async () => {
    const r = await runLearner(HH, OWNER, { now: NOW, readNames: async () => ["Avery", "Blake"] });
    expect(r.failedPieces).toBe(0);
    expect(r.written).toBe(r.derived);
    const keys = (await learned()).map((f) => f.factKey!);
    for (const k of [
      "people.members", "income.item:" + (await db.select().from(recurringItemsTable).where(and(eq(recurringItemsTable.householdId, HH), eq(recurringItemsTable.kind, "income"))))[0]!.id,
      "income.monthly", "bills.summary", "bills.heaviest", "weekly.total", `weekly.line:${cat.grocer}`, `weekly.line:${cat.dining}`, `weekly.line:${cat.fun}`,
      "habits.weekday", "habits.weekend", "habits.charges", "stores.top", "subs.planned", "subs.repeats", "debts.summary", `debts.debt:${cardId}`, `debts.debt:${loanId}`,
      "debts.target", "debts.horizon", "debts.month", "cash.cushion", "cash.low", "cards.top", "trend.months",
    ]) {
      expect(keys, k).toContain(k);
    }
    // No savings goal in this household: no savings fact (absent, never guessed).
    expect(keys.filter((k) => k.startsWith("savings."))).toEqual([]);
    expect(plaidCalls).toEqual([]);
  });

  it("⭐ the spine, /forecast, the budget month, the debts list and GET /watch are byte-identical after the first pass", async () => {
    const after = await readAll();
    for (const p of READS) expect(after[p], p).toEqual(beforeBrain[p]);
  });

  it("people: the first names the app reads, and the count", async () => {
    const f = await factOf("people.members");
    expect(f!.statement).toBe("Avery and Blake use this budget.");
    expect(dataOf(f)).toMatchObject({ count: 2, firstNames: ["Avery", "Blake"] });
  });

  it("⭐ parity: the weekly budget and each line equal the weekly split and the spending facts by week", async () => {
    const split = await loadWeeklySplit(HH, OWNER);
    expect((await factOf("weekly.total"))!.statement).toBe("The weekly budget is $350, split over 3 lines.");
    expect(dataOf(await factOf("weekly.total")).weeklyCents).toBe(split.weeklyAmountCents);
    const week = weekBounds(TODAY);
    const weeks = await Promise.all(Array.from({ length: 8 }, (_, i) => buildSpendingFacts(HH, addDaysISO(week.start, -7 * (i + 1)), addDaysISO(week.start, -7 * (i + 1) + 6))));
    for (const l of split.lines) {
      const spent = weeks.map((w) => Math.round((w.byCategory.find((c) => c.categoryId === l.categoryId)?.total ?? 0) * 100));
      const over = spent.filter((c) => envelopeRow({ id: l.categoryId, name: l.categoryName, group: "everyday", plan: l.cents / 100, spent: c / 100, weekly: true }).over > 0).length;
      const f = await factOf(`weekly.line:${l.categoryId}`);
      expect(dataOf(f)).toMatchObject({ typicalCents: median(spent), weeksOver: over, weeks: 8, lineCents: l.cents });
    }
    // 160..200 by week, last eight full weeks: median $185, over $190 in the two $200 weeks.
    expect((await factOf(`weekly.line:${cat.grocer}`))!.statement).toBe("Groceries usually runs $185 a week; over in 2 of the last 8 weeks.");
  });

  it("⭐ parity: habits equal the weekly spending facts' weekday totals and charge counts", async () => {
    const week = weekBounds(TODAY);
    const weeks = await Promise.all(Array.from({ length: 8 }, (_, i) => buildSpendingFacts(HH, addDaysISO(week.start, -7 * (i + 1)), addDaysISO(week.start, -7 * (i + 1) + 6))));
    const dow = new Array<number>(7).fill(0);
    for (const w of weeks) for (const d of w.dayOfWeek) dow[d.dow]! += Math.round(d.total * 100);
    expect(dataOf(await factOf("habits.weekday")).weekdayCents).toEqual(dow);
    expect(dataOf(await factOf("habits.weekend")).weekendBp).toBe(Math.round(((dow[0]! + dow[6]!) / dow.reduce((a, b) => a + b, 0)) * 10000));
    expect(dataOf(await factOf("habits.charges")).chargesPerWeek).toBe(median(weeks.map((w) => w.householdSpend.transactionCount)));
  });

  it("⭐ parity: income, bills and subscriptions equal the Bills page's summary", async () => {
    const summary = await buildBillsSummary(HH, OWNER);
    expect(dataOf(await factOf("income.monthly")).monthlyCents).toBe(Math.round(Number(summary.monthly.income) * 100));
    const weeklyRow = summary.bills.find((r) => r.item.id === weeklyItemId)!;
    const b = dataOf(await factOf("bills.summary"));
    expect(b.monthlyCents).toBe(Math.round(Number(summary.monthly.bills) * 100) - Math.round(Number(weeklyRow.monthlyAmount) * 100));
    expect(b.count).toBe(summary.bills.filter((r) => r.item.active === "true" && r.item.id !== weeklyItemId).length);
    expect(b.largest.map((x: any) => x.name)).toEqual(["Hollow Rent", "Cedar Power", "Cedar Water"]);
    expect((await factOf("bills.summary"))!.statement).toBe("4 planned bills add up to $1,684 a month. Largest: Hollow Rent $1,500, Cedar Power $90, Cedar Water $85.");
    const income = (await learned()).find((f) => f.factKey!.startsWith("income.item:"))!;
    expect(income.statement).toBe("Cedar Mill pay lands every two weeks, usually on Fridays, about $2,100.");
    expect((await factOf("subs.planned"))!.statement).toBe("1 subscription cost $10 a month; the largest is Cedar Streaming at $10.");
    expect((await factOf("subs.repeats"))!.statement).toBe("1 repeat charge on no plan, about $32 a month.");
  });

  it("⭐ one figure for a weekly line: the Brain's 'usually runs' and 'over in N of 8' equal the Watch's baseline for the same line", async () => {
    await recomputeBaselines(HH, OWNER, TODAY, NOW);
    for (const id of [cat.grocer, cat.dining, cat.fun]) {
      const [b] = await db.select().from(watchBaselinesTable).where(and(eq(watchBaselinesTable.householdId, HH), eq(watchBaselinesTable.kind, "line"), eq(watchBaselinesTable.key, id)));
      const base = b!.stats as { usualWeekly: number; overWeeks: number; habitWeeks: number };
      const d = dataOf(await factOf(`weekly.line:${id}`));
      expect(Math.round(base.usualWeekly * 100), id).toBe(d.typicalCents);
      expect(base.overWeeks, id).toBe(d.weeksOver);
      expect(base.habitWeeks, id).toBe(d.weeks);
    }
    await db.delete(watchBaselinesTable).where(eq(watchBaselinesTable.householdId, HH)); // leave the look to the flat rule, as the next tests expect
  });

  it("⭐ parity: the top stores equal the spending facts' merchants for 90 days", async () => {
    const f = await buildSpendingFacts(HH, addDaysISO(TODAY, -89), TODAY);
    const stores = dataOf(await factOf("stores.top")).stores as Array<{ name: string; cents: number; visits: number; signature: string }>;
    // The pages' merchant totals, less the rows a plan covers: one $25 Cedar Hardware row is matched to a plan occurrence.
    const expected = f.byMerchant.map((m) => [m.name, Math.round(m.total * 100) - (m.name === "Cedar Hardware" ? 2500 : 0), m.count - (m.name === "Cedar Hardware" ? 1 : 0)]);
    expect(stores.map((s) => [s.name, s.cents, s.visits])).toEqual(expected.slice(0, 5));
    expect(stores[0]!.signature).toBe(merchantSignature(stores[0]!.name));
  });

  it("⭐ parity: debts equal the Debt page's rows, the spine's percent, and GET /debt-plan's headline", async () => {
    const rows = (await get("/debts")).body as Array<any>;
    const live = rows.filter((r) => inPayoffPopulation(r));
    const total = live.reduce((t, r) => t + Math.round(effectiveDebtBalance(r) * 100), 0);
    const d = dataOf(await factOf("debts.summary"));
    expect(d.totalCents).toBe(total);
    expect(d.payoffPct).toBe(Math.round((await get("/spine")).body.debt.payoffPct));
    for (const r of rows) expect(dataOf(await factOf(`debts.debt:${r.id}`)).balanceCents).toBe(Math.round(effectiveDebtBalance(r) * 100));
    expect(dataOf(await factOf("debts.target")).debtId).toBe(resolveAvalancheTargetDebt(rows)!.id);
    expect(dataOf(await factOf("debts.target")).debtId).toBe(cardId);
    const plan = (await get("/debt-plan")).body;
    const base = plan.range.runs.find((x: any) => x.key === "base");
    const h = dataOf(await factOf("debts.horizon"));
    // (Polish Q1) The month is the plan's own, the Debt page's: this household pays weekly, so it is the weekly plan's finish month
    // (it used to be the monthly run's `base.debtFreeMonth`, which ignores the weekly plan). The interest left stays the base run's.
    const weeklyPlan = await loadWeeklyAvalanchePlan(HH, OWNER);
    expect(weeklyPlan).not.toBeNull();
    expect(h.debtFreeMonth).toBe(!weeklyPlan!.ranOutOfTime && weeklyPlan!.debtFreeDate ? weeklyPlan!.debtFreeDate.slice(0, 7) : null);
    // The interest left is the SAME plan's own total (the weekly plan's), paired with its month.
    expect(h.interestLeftCents).toBe(weeklyPlan!.ranOutOfTime || !weeklyPlan!.debtFreeDate ? null : Math.round(weeklyPlan!.totalInterest * 100));
    expect(h.extraMonthlyCents).toBe(Math.round(plan.extraMonthly * 100));
    // The plan line the Budget month shows for the Avalanche payment.
    const line = (await get("/budget/months/2026-12-01")).body.lines.find((l: any) => l.categoryName === "Avalanche payment");
    expect(dataOf(await factOf("debts.month"))).toMatchObject({ planMonthlyCents: Math.round(Number(line.plannedAmount) * 100), paidMtdCents: Math.round(Number(line.actualAmount) * 100) });
  });

  it("⭐ parity: the cushion equals the spine's, the low point comes from the daily record, the card from the snapshots", async () => {
    expect(dataOf(await factOf("cash.cushion")).cushionCents).toBe(Math.round((await get("/spine")).body.forecast.cashBuffer * 100));
    expect((await factOf("cash.low"))!.statement).toBe("Checking usually dips to about $600, around the 25th of the month.");
    expect((await factOf("cards.top"))!.statement).toBe("Harbor Card carried the most new spending in the last 30 days: $320.");
  });

  it("⭐ parity: the trend equals the spending facts for each of the last three full months", async () => {
    const m = dataOf(await factOf("trend.months")).months as Array<{ month: string; totalCents: number }>;
    expect(m.map((x) => x.month)).toEqual(["2026-09", "2026-10", "2026-11"]);
    for (const x of m) {
      const f = await buildSpendingFacts(HH, `${x.month}-01`, `${x.month}-30`.replace("-30", x.month === "2026-09" || x.month === "2026-11" ? "-30" : "-31"));
      expect(x.totalCents).toBe(Math.round((f.monthlyTrends.find((t) => t.month === x.month)?.total ?? 0) * 100));
    }
  });

  it("every sentence that names an amount names one of its own fact's cents, and none is over 240 characters", async () => {
    for (const f of await learned()) {
      expect(f.statement.length).toBeLessThanOrEqual(240);
      const dollars = figuresOf(f.id, f.data).map((x) => Math.round(x.cents / 100));
      for (const m of f.statement.matchAll(/\$([\d,]+)/g)) expect(dollars, `${f.factKey}: ${f.statement}`).toContain(Number(m[1]!.replace(/,/g, "")));
    }
  });

  it("is idempotent: a second pass over the same data writes nothing, touches nothing", async () => {
    const before = await learned();
    const r = await runLearner(HH, OWNER, { now: new Date(NOW.getTime() + 3600_000), readNames: async () => ["Avery", "Blake"] });
    expect(r).toMatchObject({ written: 0, updated: 0, superseded: 0, closed: 0, unchanged: r.derived });
    const after = await learned();
    expect(after.map((f) => [f.id, f.updatedAt.getTime()])).toEqual(before.map((f) => [f.id, f.updatedAt.getTime()]));
    expect(plaidCalls).toEqual([]);
  });

  it("with too little history: no usual week, no habit, no stores, no trend; only what the plan itself says", async () => {
    await runLearner(thinHH, THIN, { now: NOW, readNames: async () => null });
    const keys = (await learned(thinHH)).map((f) => f.factKey);
    // Only the household itself and the cash cushion (a setting, not history).
    expect(keys.sort()).toEqual(["cash.cushion", "people.members"]);
    expect((await factOf("people.members", thinHH))!.statement).toBe("1 person uses this budget.");
  });

  it("the nightly job fans out to households with a debt or a Plaid item, and runs one household's pass", async () => {
    const list = await householdsToLearn();
    expect(list.map((x) => x.householdId)).toContain(HH);
    expect(list.map((x) => x.householdId)).not.toContain(strangerHH);
    expect(await handleBrainJobs([{ id: "1", data: { householdId: HH, ownerUserId: OWNER } } as any])).toEqual({ households: 1, fannedOut: 0 });
    expect(plaidCalls).toEqual([]);
  });
});

describe("the supersede rule, hidden facts and what changed", () => {
  const edit = async (change: (d: Awaited<ReturnType<typeof loadBrainData>>) => void) => {
    const data = await loadBrainData(HH, OWNER, TODAY, { readNames: async () => ["Avery", "Blake"] });
    change(data);
    return runLearner(HH, OWNER, { now: new Date(NOW.getTime() + 7200_000), data });
  };
  const rowsOf = (key: string) => db.select().from(householdFactsTable).where(and(eq(householdFactsTable.householdId, HH), eq(householdFactsTable.factKey, key)));

  it("a drift under 10% updates in place; the row, its since-date and the count of rows stay", async () => {
    const before = (await rowsOf("debts.summary"))[0]!;
    const total = dataOf(before).totalCents as number;
    const r = await edit((d) => (d.debts!.totalCents = Math.round(total * 1.05)));
    expect(r.updated).toBeGreaterThanOrEqual(1);
    const rows = await rowsOf("debts.summary");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(before.id);
    expect(rows[0]!.firstLearnedAt.getTime()).toBe(before.firstLearnedAt.getTime());
    expect(dataOf(rows[0]).totalCents).toBe(Math.round(total * 1.05));
    expect(rows[0]!.supersededAt).toBeNull();
  });

  it("a move of 10% or more closes the old row and writes a new one; the old sentence stays on the record", async () => {
    const [cur] = await rowsOf("debts.summary");
    const total = dataOf(cur).totalCents as number;
    const r = await edit((d) => (d.debts!.totalCents = Math.round(total * 1.12)));
    expect(r.superseded).toBeGreaterThanOrEqual(1);
    const rows = (await rowsOf("debts.summary")).sort((a, b) => a.firstLearnedAt.getTime() - b.firstLearnedAt.getTime());
    expect(rows).toHaveLength(2);
    expect(rows[0]!.supersededAt).not.toBeNull();
    expect(rows[1]!.supersededAt).toBeNull();
    expect(rows[0]!.statement).toBe(cur!.statement);
    // The page shows what it was, and until when.
    const page = (await get("/watch/brain")).body;
    const fact = page.topics.flatMap((t: any) => t.facts).find((f: any) => f.id === rows[1]!.id);
    expect(fact.previous).toEqual({ statement: cur!.statement, until: rows[0]!.supersededAt!.toISOString() });
  });

  it("a change in kind (the debt the plan pays) writes a new fact even though no figure moved", async () => {
    await edit((d) => (d.debts!.target = { id: loanId, name: "Maple Loan" }));
    const rows = await rowsOf("debts.target");
    expect(rows).toHaveLength(2);
    expect((await factOf("debts.target"))!.statement).toBe("The plan is paying Maple Loan first.");
  });

  it("a fact marked wrong stays hidden through a small drift and comes back only when its figures move materially", async () => {
    const f = await factOf("bills.summary");
    expect((await post(`/watch/brain/facts/${f!.id}/wrong`)).status).toBe(204);
    const visible = async () => (await get("/watch/brain")).body.topics.flatMap((t: any) => t.facts).filter((x: any) => x.statement.includes("planned bill"));
    expect(await visible()).toHaveLength(0);
    const total = dataOf(f).keyFigure as number;
    await edit((d) => (d.bills!.monthlyCents = Math.round(total * 1.04)));
    expect((await rowsOf("bills.summary")).filter((r) => r.supersededAt === null)[0]!.hidden).toBe(true);
    expect(await visible()).toHaveLength(0);
    await edit((d) => (d.bills!.monthlyCents = Math.round(total * 1.3)));
    expect(await visible()).toHaveLength(1);
  });

  it("a fact the data no longer supports is closed; if a piece could not be read, nothing is closed", async () => {
    const r1 = await edit((d) => {
      d.cash = null;
      d.failed = ["cash"];
    });
    expect(r1.closed).toBe(0);
    expect(await factOf("cash.cushion")).toBeDefined();
    const r2 = await edit((d) => (d.cash = null));
    expect(r2.closed).toBeGreaterThanOrEqual(2);
    expect(await factOf("cash.cushion")).toBeUndefined();
    // Back with the data: written again.
    await runLearner(HH, OWNER, { now: NOW, readNames: async () => ["Avery", "Blake"] });
    expect(await factOf("cash.cushion")).toBeDefined();
  });
});

describe("what a member tells H2", () => {
  const MARKUP = `  Never email me <img src=x onerror="alert(1)"> or **bold** ${"\u00e9"}  `;
  let taughtId: string;

  it("stores the words exactly as typed, and gives them back untouched", async () => {
    resetBrainWriteLimit();
    const r = await post("/watch/brain/facts", { statement: MARKUP, kind: "taught" });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ origin: "taught", statement: MARKUP, topic: "other", pinned: false, neverFlag: false, about: null, previous: null });
    taughtId = r.body.id;
    const [row] = await db.select().from(householdFactsTable).where(eq(householdFactsTable.id, taughtId));
    expect(row!.statement).toBe(MARKUP);
    expect(row!.authorUserId).toBe(OWNER);
    const page = (await get("/watch/brain")).body;
    expect(page.topics.flatMap((t: any) => t.facts).find((f: any) => f.id === taughtId).statement).toBe(MARKUP);
  });

  it("a decision is pinned and comes first on the page and in the context", async () => {
    const r = await post("/watch/brain/facts", { statement: "We pay the card down before any new gear.", kind: "decision", topic: "rules" });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ origin: "decision", pinned: true, topic: "rules" });
    const page = (await get("/watch/brain")).body;
    const first = page.topics.find((t: any) => t.topic === "rules").facts[0];
    expect(first.id).toBe(r.body.id);
    const ctx = await brainContext(HH, { maxLines: 5 });
    expect(ctx.lines[0]).toMatchObject({ id: r.body.id, origin: "decision", memberWritten: true, pinned: true });
    expect(ctx.lines[0]!.line).toBe('A member wrote (a decision): "We pay the card down before any new gear."');
    expect(ctx.lines.filter((l) => l.memberWritten).every((l) => l.line.startsWith("A member wrote"))).toBe(true);
    expect(ctx.lines.length).toBeLessThanOrEqual(5);
    expect(ctx.total).toBeGreaterThan(5);
  });

  it("edit, pin and unpin; a learned fact can be pinned but its words cannot be edited", async () => {
    const edited = await call("PATCH", `/watch/brain/facts/${taughtId}`, { statement: "Plain words now.", pinned: true });
    expect(edited.body).toMatchObject({ statement: "Plain words now.", pinned: true });
    expect((await call("PATCH", `/watch/brain/facts/${taughtId}`, { pinned: false })).body.pinned).toBe(false);
    const learnedFact = await factOf("cash.cushion");
    expect((await call("PATCH", `/watch/brain/facts/${learnedFact!.id}`, { pinned: true })).body.pinned).toBe(true);
    expect((await call("PATCH", `/watch/brain/facts/${learnedFact!.id}`, { statement: "Changed" })).status).toBe(400);
    expect((await call("PATCH", `/watch/brain/facts/${taughtId}`, { statement: "   " })).status).toBe(400);
    expect((await call("PATCH", `/watch/brain/facts/${taughtId}`, { statement: "x".repeat(241) })).status).toBe(400);
  });

  it("delete: a taught fact goes; a learned fact is marked wrong instead", async () => {
    const learnedFact = await factOf("cash.cushion");
    expect((await call("DELETE", `/watch/brain/facts/${learnedFact!.id}`)).status).toBe(400);
    expect((await post(`/watch/brain/facts/${taughtId}/wrong`)).status).toBe(400);
    expect((await call("DELETE", `/watch/brain/facts/${taughtId}`)).status).toBe(204);
    expect((await call("DELETE", `/watch/brain/facts/${taughtId}`)).status).toBe(404);
  });

  it("an about must be this household's own; a never-flag needs a store or a category", async () => {
    expect((await post("/watch/brain/facts", { statement: "x", kind: "taught", about: { type: "category", key: randomUUID(), label: "Nope" } })).status).toBe(400);
    expect((await post("/watch/brain/facts", { statement: "x", kind: "taught", about: { type: "debt", key: cardId, label: "Harbor Card" }, neverFlag: true })).status).toBe(400);
    expect((await post("/watch/brain/facts", { statement: "x", kind: "taught", neverFlag: true })).status).toBe(400);
    const ok = await post("/watch/brain/facts", { statement: "The card is on the plan.", kind: "taught", about: { type: "debt", key: cardId, label: "Harbor Card" } });
    expect(ok.body).toMatchObject({ topic: "debts", about: { type: "debt", key: cardId, label: "Harbor Card" } });
    await call("DELETE", `/watch/brain/facts/${ok.body.id}`);
  });

  it("the owner alone may ask H2 to learn now", async () => {
    ACTOR = MEMBER;
    expect((await post("/watch/brain/learn")).status).toBe(403);
    ACTOR = OWNER;
    const r = await post("/watch/brain/learn");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ derived: expect.any(Number), written: expect.any(Number), updated: expect.any(Number), superseded: expect.any(Number), closed: expect.any(Number), unchanged: expect.any(Number) });
    expect(plaidCalls).toEqual([]);
  });

  it("limits: 20 writes a minute a user, 200 taught facts a household, 240 characters", async () => {
    resetBrainWriteLimit();
    expect((await post("/watch/brain/facts", { statement: "y".repeat(241), kind: "taught" })).status).toBe(400);
    // Fill the household to 200 directly, then one more is refused.
    const now = (await current()).filter((f) => f.origin !== "learned").length;
    await db.insert(householdFactsTable).values(Array.from({ length: 200 - now }, (_, i) => ({ householdId: HH, origin: "taught", topic: "other", statement: `filler ${i}`, authorUserId: OWNER })));
    const full = await post("/watch/brain/facts", { statement: "one too many", kind: "taught" });
    expect(full.status).toBe(409);
    await db.delete(householdFactsTable).where(and(eq(householdFactsTable.householdId, HH), eq(householdFactsTable.origin, "taught"), eq(householdFactsTable.authorUserId, OWNER)));
    await db.delete(householdFactsTable).where(and(eq(householdFactsTable.householdId, HH), eq(householdFactsTable.origin, "decision")));
    resetBrainWriteLimit();
    let last = 0;
    for (let i = 0; i < 21; i++) last = (await post("/watch/brain/facts", { statement: `note ${i}`, kind: "taught" })).status;
    expect(last).toBe(429);
    resetBrainWriteLimit();
    await db.delete(householdFactsTable).where(and(eq(householdFactsTable.householdId, HH), eq(householdFactsTable.origin, "taught")));
  });

  it("teachFact stores a text message's words, without the leading 'remember'", async () => {
    expect(await teachFact(HH, MEMBER, "Remember: Grandma visits every March")).toMatchObject({ ok: true, statement: "Grandma visits every March" });
    expect(await teachFact(HH, MEMBER, "remember that the van is paid off")).toMatchObject({ ok: true, statement: "the van is paid off" });
    expect(await teachFact(HH, MEMBER, "remember")).toEqual({ ok: false, error: "empty" });
    expect(await teachFact(HH, MEMBER, `remember ${"z".repeat(241)}`)).toEqual({ ok: false, error: "too_long" });
    const [row] = await db.select().from(householdFactsTable).where(and(eq(householdFactsTable.householdId, HH), eq(householdFactsTable.statement, "Grandma visits every March")));
    expect(row).toMatchObject({ origin: "taught", authorUserId: MEMBER });
  });
});

describe("recallFacts, shaped as a tool result", () => {
  it("returns facts, every money amount in cents, and a display line each; member-written facts are marked", async () => {
    const r = await recallFacts(HH, { topic: "debts" });
    expect(r.ok).toBe(true);
    expect(r.facts.every((f) => f.topic === "debts")).toBe(true);
    const summary = r.facts.find((f) => f.statement.includes("owed"))!;
    expect(r.figures.filter((f) => f.factId === summary.id).map((f) => f.cents)).toContain(dataOf(await factOf("debts.summary")).totalCents);
    expect(r.display.split("\n")).toHaveLength(r.facts.length);
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
    const q = await recallFacts(HH, { query: "groceries a week" });
    expect(q.facts[0]!.statement).toContain("Groceries usually run");
    const mine = await recallFacts(HH, { query: "Grandma" });
    expect(mine.facts[0]).toMatchObject({ origin: "taught", memberWritten: true });
    expect(mine.display).toBe('A member wrote: "Grandma visits every March"');
    expect(mine.figures).toEqual([]);
    expect((await recallFacts(HH, { query: "zzzz nothing" })).display).toBe("H2 knows nothing about that yet.");
  });
});

describe("household scoping", () => {
  let strangerFact: string;
  it("another household's facts are never returned, by the page or by any export", async () => {
    await runLearner(strangerHH, STRANGER, { now: NOW, readNames: async () => null });
    CURRENT_HH = strangerHH;
    CURRENT_OWNER = STRANGER;
    ACTOR = STRANGER;
    const mine = await post("/watch/brain/facts", { statement: "Stranger-only secret note", kind: "taught" });
    strangerFact = mine.body.id;
    const theirs = (await get("/watch/brain")).body;
    expect(JSON.stringify(theirs)).not.toContain("Groceries");
    expect(JSON.stringify(theirs)).toContain("Stranger-only secret note");
    CURRENT_HH = HH;
    CURRENT_OWNER = OWNER;
    ACTOR = OWNER;
    expect(JSON.stringify((await get("/watch/brain")).body)).not.toContain("Stranger-only");
    expect(JSON.stringify(await brainContext(HH, { maxLines: 60 }))).not.toContain("Stranger-only");
    expect(JSON.stringify(await recallFacts(HH, { query: "Stranger" }))).not.toContain("Stranger-only");
    expect(JSON.stringify(await recallFacts(strangerHH, { query: "Groceries" }))).not.toContain("Groceries usually");
  });
  it("a fact id from another household is a 404 on every route", async () => {
    resetBrainWriteLimit();
    expect((await call("PATCH", `/watch/brain/facts/${strangerFact}`, { pinned: true })).status).toBe(404);
    expect((await call("DELETE", `/watch/brain/facts/${strangerFact}`)).status).toBe(404);
    expect((await post(`/watch/brain/facts/${strangerFact}/wrong`)).status).toBe(404);
    expect((await call("PATCH", `/watch/brain/facts/not-a-uuid`, { pinned: true })).status).toBe(404);
    const [row] = await db.select().from(householdFactsTable).where(eq(householdFactsTable.id, strangerFact));
    expect(row!.statement).toBe("Stranger-only secret note");
    expect(row!.pinned).toBe(false);
  });
  it("an about that names another household's category is refused", async () => {
    const [c] = await db.insert(budgetCategoriesTable).values({ userId: STRANGER, householdId: strangerHH, name: "Theirs", kind: "expense", sourceKind: "manual", groupName: "Everyday" }).returning({ id: budgetCategoriesTable.id });
    expect((await post("/watch/brain/facts", { statement: "x", kind: "taught", about: { type: "category", key: c!.id, label: "Theirs" }, neverFlag: true })).status).toBe(400);
    await db.delete(budgetCategoriesTable).where(eq(budgetCategoriesTable.id, c!.id));
  });
});

describe("⭐ never flag: what it silences and what it never can", () => {
  const open = async (kind: string) =>
    (await db.select().from(agentFindingsTable).where(and(eq(agentFindingsTable.householdId, HH), eq(agentFindingsTable.kind, kind), isNull(agentFindingsTable.resolvedAt), isNull(agentFindingsTable.dismissedAt))));
  const look = (n: number) => runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: new Date(NOW.getTime() + n * 60_000) });

  it("before any note, the look raises findings of the kinds this test will try to silence", async () => {
    // Stage 1 files at most 8 new findings a look (the rest wait): look until none are held back.
    for (let i = 0; i < 6; i++) {
      const r = await look(1 + i / 100);
      if (!r.detail.deferred) break;
    }
    for (const k of ["weekly_line", "monthly_line", "big_charge", "bill_late", "weekly_total", "repeat_unplanned"]) expect((await open(k)).length, k).toBeGreaterThan(0);
    expect(await neverFlagKeys(HH)).toEqual({ storeSignatures: [], categoryIds: [] });
  });

  it("a store and two categories marked never-flag silence their findings, and clear the ones already open", async () => {
    resetBrainWriteLimit();
    const store = await post("/watch/brain/facts", { statement: "The hardware store is routine.", kind: "decision", about: { type: "store", key: "Cedar Hardware", label: "Cedar Hardware" }, neverFlag: true });
    expect(store.status).toBe(201);
    await post("/watch/brain/facts", { statement: "Gifts are whatever they are.", kind: "taught", about: { type: "category", key: cat.gifts, label: "Gifts" }, neverFlag: true });
    await post("/watch/brain/facts", { statement: "Utilities are on autopay.", kind: "taught", about: { type: "category", key: cat.bills, label: "Utilities" }, neverFlag: true });
    await post("/watch/brain/facts", { statement: "Groceries run high in December.", kind: "taught", about: { type: "category", key: cat.grocer, label: "Groceries" }, neverFlag: true });
    await post("/watch/brain/facts", { statement: "Maple Bakery Club is a treat we keep.", kind: "taught", about: { type: "store", key: "MAPLE BAKERY CLUB", label: "Maple Bakery Club" }, neverFlag: true });
    const keys = await neverFlagKeys(HH);
    expect(keys.storeSignatures).toEqual([merchantSignature("Cedar Hardware"), merchantSignature("MAPLE BAKERY CLUB")].sort());
    expect(keys.categoryIds).toEqual([cat.gifts, cat.bills, cat.grocer].sort());
    for (let i = 0; i < 6; i++) {
      const r = await look(2 + i / 100);
      if (!r.detail.deferred) break;
    }
    // Silenced: a store's big charge and its repeat, a category's lines.
    // (the $150 at a store with no note stays)
    const big = await open("big_charge");
    expect(big).toHaveLength(1);
    expect((big[0]!.payload as any).facts.amount).toBe(150);
    expect(await open("repeat_unplanned")).toHaveLength(0);
    expect((await open("monthly_line")).filter((f) => ((f.payload as any).facts.categoryId) === cat.gifts)).toHaveLength(0);
    expect((await open("weekly_line")).filter((f) => ((f.payload as any).facts.categoryId) === cat.grocer)).toHaveLength(0);
  });

  it("never silenced: a late bill, the weekly total when over (and cash, shortfall and debt pace kinds by rule)", async () => {
    // Utilities is marked never-flag, and the late bill is a Utilities bill: it still stands.
    expect((await open("bill_late")).length).toBeGreaterThan(0);
    const total = await open("weekly_total");
    expect(total.length).toBeGreaterThan(0);
    expect(total.some((f) => f.severity === "high")).toBe(true);
    expect([...PROTECTED_KINDS].sort()).toEqual(["bill_late", "cash_under_cushion", "debt_pace", "shortfall_before_income", "weekly_total"]);
  });

  it("a finding that matches no note is kept; taking the note away brings the finding back", async () => {
    expect((await open("weekly_line")).filter((f) => ((f.payload as any).facts.categoryId) === cat.dining).length).toBeGreaterThan(0);
    const notes = await db.select().from(householdFactsTable).where(and(eq(householdFactsTable.householdId, HH), eq(householdFactsTable.origin, "decision")));
    resetBrainWriteLimit();
    for (const n of notes) await call("DELETE", `/watch/brain/facts/${n.id}`);
    // A new charge at the hardware store is raised again (the closed one is on its seven-day cooldown, as ever).
    // (an uncategorized charge: a charge inside a weekly line is the line check's, not big_charge's)
    await spend(HH, OWNER, "CEDAR HARDWARE", 140, "2026-12-19", null);
    for (let i = 0; i < 6; i++) {
      const r = await look(3 + i / 100);
      if (!r.detail.deferred) break;
    }
    expect((await open("big_charge")).map((f) => (f.payload as any).facts.amount).sort()).toEqual([140, 150]);
  });
});

describe("⭐ the pages' figures do not move", () => {
  it("teaching, pinning, marking wrong, deleting and learning again change none of the five pages", async () => {
    // (The never-flag tests above suppressed findings on purpose: that is tested there.) Take every note away first.
    await db.delete(householdFactsTable).where(and(eq(householdFactsTable.householdId, HH), eq(householdFactsTable.origin, "taught")));
    resetBrainWriteLimit();
    const before = await readAll();
    await post("/watch/brain/facts", { statement: "A note that changes no figure.", kind: "taught", topic: "rules" });
    const note = (await get("/watch/brain")).body.topics.flatMap((t: any) => t.facts).find((f: any) => f.origin === "taught");
    await call("PATCH", `/watch/brain/facts/${note.id}`, { pinned: true });
    const cushion = await factOf("cash.cushion");
    await post(`/watch/brain/facts/${cushion!.id}/wrong`);
    await post("/watch/brain/learn");
    await call("DELETE", `/watch/brain/facts/${note.id}`);
    expect(await readAll()).toEqual(before);
  });
});

describe("no fact text in a log, no Plaid", () => {
  it("a full pass and every route write log no name, store or sentence", async () => {
    const seen: string[] = [];
    const spies = (["info", "warn", "error", "debug", "trace"] as const).map((lvl) => vi.spyOn(logger as any, lvl).mockImplementation(((...a: unknown[]) => void seen.push(JSON.stringify(a, (_k, v) => (v instanceof Error ? v.message : v)))) as any));
    resetBrainWriteLimit();
    await runLearner(HH, OWNER, { now: new Date(NOW.getTime() + 86_400_000), readNames: async () => ["Avery", "Blake"] });
    await post("/watch/brain/facts", { statement: "Secret Bakery words", kind: "taught" });
    await post("/watch/brain/learn");
    spies.forEach((s) => s.mockRestore());
    expect(seen.length).toBeGreaterThan(0);
    const all = seen.join("\n");
    for (const needle of ["Avery", "Blake", "Hollow", "Harbor", "Cedar", "Maple", "Secret Bakery", "usually run", "owed"]) expect(all, needle).not.toContain(needle);
    expect(plaidCalls).toEqual([]);
  });

  it("the Brain's own source files log nothing but counts and ids, and import no Plaid client", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const root = path.resolve(here, "..");
    const files = [
      ...readdirSync(path.join(root, "watch/brain")).map((f) => path.join(root, "watch/brain", f)),
      path.join(root, "routes/watchBrain.ts"),
      path.join(root, "jobs/handlers/brain.ts"),
    ];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(/from "[^"]*lib\/plaid"/.test(src), `${f} imports plaid`).toBe(false);
      for (const line of src.split("\n").filter((l) => /logger\.(info|warn|error|debug)\(/.test(l))) {
        expect(line.replace(/"[^"]*"/g, '""'), `${f}: ${line}`).not.toMatch(/statement|statements|\.name|facts|firstNames|data\b/);
      }
    }
  });
});
