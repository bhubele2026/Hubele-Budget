// (Watch W3) What the Watch learns, against the real test Postgres, on invented households ("Cedar Hollow", the clock
// set to Wednesday 2026-12-16):
//
//  - the baselines: each statistic, idempotent, scoped to the household, from the app's own spend functions;
//  - the learned checks end to end: pace_ahead on a front-loaded and a back-loaded line with the SAME spend so far
//    (the proof it learned), never doubling with the 80% heads-up; learned big_charge; price_creep; line_habit;
//    renewal_ahead + category_trend on a 13-month household; fees_interest;
//  - answers: an "expected" rule drops the same thing next look and not a different amount or store; the protected
//    kinds are never dropped; three dismissals lower a kind one step;
//  - the ranked fix against the app's own payoff simulation;
//  - the routes' household scoping; the nightly job calls no Plaid; and a before / after: the spine, the forecast, the
//    Budget month, the debts and the debt plan are identical with all of it on.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { and, eq } from "drizzle-orm";

const OWNER = `wlearn-${process.pid}-${randomUUID().slice(0, 8)}`;
const OWNER2 = `${OWNER}-two`;
const STRANGER = `${OWNER}-stranger`;
let HH: string;
let HH2: string;
let ACTOR = OWNER;
let CURRENT_HH = "";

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
  debtLedgerEventsTable,
  debtProgressSnapshotsTable,
  debtsTable,
  householdMetricsDailyTable,
  recurringItemsTable,
  settingsTable,
  transactionsTable,
  watchBaselinesTable,
  watchExpectedTable,
  watchRunsTable,
  weeklySplitLinesTable,
} from "@workspace/db";
import { addDaysISO, debtFreeRange } from "@workspace/avalanche-core";
import { runWatch } from "../monitor/watchRun";
import { buildSpendingFacts } from "../lib/spendingFacts";
import { buildBudgetMonthView } from "../routes/budget";
import { computeCashSignal, computeCashSignalDetailed } from "../lib/cashSignal";
import { buildMoneyPosition, POSITION_HORIZON_DAYS } from "../lib/moneyPosition";
import { computeDebtPlan, loadPlanDebts, loadPlanSettings } from "../lib/debtPlan";
import { readStoredSpend, recomputeBaselines } from "../monitor/learn/baselines";
import { findSupersededPendingForRange } from "../lib/supersededPending";
import { handleWatchLearn } from "../jobs/handlers/watchLearn";
import { shortHash } from "../monitor/hash";
import { merchantSignature } from "../lib/merchantNameExtract";
import watchRouter from "../routes/watch";
import watchLearnedRouter from "../routes/watchLearned";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json());
app.use(watchRouter);
app.use(watchLearnedRouter);
let server: Server;
let baseUrl: string;

const NOW = new Date("2026-12-16T18:00:00Z"); // Wednesday, noon in Chicago
const TODAY = "2026-12-16";
const WEEK = { start: "2026-12-13", end: "2026-12-19" };
const WEEK0 = "2026-10-18"; // the first full week of history (8 full weeks: 10-18 .. 12-06)
const cat: Record<string, string> = {};
const cat2: Record<string, string> = {};

const call = async (method: string, p: string, body?: unknown) => {
  const r = await fetch(`${baseUrl}${p}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any };
};

async function tx(h: string, owner: string, description: string, amount: number, occurredOn: string, categoryId: string | null) {
  const [row] = await db
    .insert(transactionsTable)
    .values({ userId: owner, householdId: h, occurredOn, description, amount: (-amount).toFixed(2), categoryId, source: "manual", pending: false })
    .returning({ id: transactionsTable.id });
  return row!.id;
}
const t1 = (description: string, amount: number, date: string, c: string | null) => tx(HH, OWNER, description, amount, date, c);

const findings = async (h = HH) => db.select().from(agentFindingsTable).where(eq(agentFindingsTable.householdId, h));
const factsOf = (f: { payload: unknown }) => (f.payload as { facts: Record<string, any> }).facts;
const ofKind = async (kind: string, h = HH) => (await findings(h)).filter((f) => f.kind === kind);
const look = (h = HH, owner = OWNER, nowMs = 0) => runWatch(h, { trigger: "manual", ownerUserId: owner, now: new Date(NOW.getTime() + nowMs) });
const baseline = async (kind: string, key: string, h = HH) => {
  const [r] = await db.select().from(watchBaselinesTable).where(and(eq(watchBaselinesTable.householdId, h), eq(watchBaselinesTable.kind, kind), eq(watchBaselinesTable.key, key)));
  return r;
};
const hashOf = (description: string) => shortHash(merchantSignature(description));

// Line shapes (Sun..Sat) per full week of history. A is front-loaded, B is back-loaded; both total $100 a week.
const A_DAYS = [40, 30, 10, 10, 5, 5, 0];
const B_DAYS = [0, 10, 10, 10, 10, 30, 30];


beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  HH = (await createTestHousehold(OWNER)).householdId;
  HH2 = (await createTestHousehold(OWNER2)).householdId;
  CURRENT_HH = HH;
  await createTestHousehold(STRANGER);
  await new Promise<void>((resolve) => {
    server = createServer(app).listen(0, () => {
      const a = server.address();
      baseUrl = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
      resolve();
    });
  });

  const mk = async (h: string, owner: string, name: string) => {
    const [r] = await db.insert(budgetCategoriesTable).values({ userId: owner, householdId: h, name, kind: "expense", sourceKind: "manual", groupName: "Everyday" }).returning({ id: budgetCategoriesTable.id });
    return r!.id;
  };
  for (const n of ["pool", "a", "b", "c", "fun", "fit", "bills"]) cat[n] = await mk(HH, OWNER, { pool: "Weekly pool", a: "Line A", b: "Line B", c: "Line C", fun: "Fun money", fit: "Fitness", bills: "Utilities" }[n]!);

  // The weekly item ($220 a week) split A 100 / B 100 / C 20.
  const [item] = await db
    .insert(recurringItemsTable)
    .values({ userId: OWNER, householdId: HH, name: "Weekly everyday", kind: "bill", amount: "220.00", frequency: "weekly", anchorDate: "2026-06-06", categoryId: cat.pool })
    .returning({ id: recurringItemsTable.id });
  const prefs = { budgetMay2026AmountsV1: true, everydayHooks: { weekly: { recurringItemId: item!.id } } };
  await db.insert(settingsTable).values({ userId: OWNER, householdId: HH, preferences: prefs }).onConflictDoUpdate({ target: settingsTable.userId, set: { preferences: prefs } });
  await db.insert(weeklySplitLinesTable).values([
    { householdId: HH, categoryId: cat.a, amount: "100.00", effectiveFrom: "2026-06-01" },
    { householdId: HH, categoryId: cat.b, amount: "100.00", effectiveFrom: "2026-06-01" },
    { householdId: HH, categoryId: cat.c, amount: "20.00", effectiveFrom: "2026-06-01" },
  ]);
  // A bill that never arrives (late): a protected kind.
  await db.insert(recurringItemsTable).values({ userId: OWNER, householdId: HH, name: "Cedar Water", kind: "bill", amount: "210.00", frequency: "monthly", dayOfMonth: 3, categoryId: cat.bills, createdAt: new Date("2026-06-01T12:00:00Z") });
  await db.insert(budgetLinesTable).values([{ userId: OWNER, householdId: HH, monthStart: "2026-12-01", categoryId: cat.fun, plannedAmount: "500.00" }]);

  // Debts the payoff simulation runs on, and the plan's extra.
  const [card] = await db
    .insert(debtsTable)
    .values({ userId: OWNER, householdId: HH, name: "Harbor Card", balance: "3200.00", apr: "0.2499", minPayment: "80.00", type: "credit", status: "active" })
    .returning({ id: debtsTable.id });
  await db.insert(debtsTable).values({ userId: OWNER, householdId: HH, name: "Cedar Loan", balance: "5000.00", apr: "0.07", minPayment: "150.00", type: "loan", status: "active" });
  await db.insert(avalancheSettingsTable).values({ userId: OWNER, householdId: HH, manualExtra: "100.00", extraCadence: "monthly", extraWeekday: 5 });
  // This morning's nightly snapshot on the card: interest and a fee, and a bank feed that records both.
  await db.insert(debtProgressSnapshotsTable).values({
    householdId: HH, debtId: card!.id, asOf: TODAY, balanceEffective: "3249.20", delta: "49.20", paymentsConfirmed: "0", interest: "14.20", fees: "35.00", newCharges: "0", unexplained: "0",
  });
  await db.insert(debtLedgerEventsTable).values({ householdId: HH, debtId: card!.id, kind: "fee", amount: "35.00", occurredOn: TODAY });

  // Eight full weeks of history: A front-loaded, B back-loaded (each its own merchant per day), C over in 5 of the last 6.
  for (let w = 0; w < 8; w++) {
    for (let d = 0; d < 7; d++) {
      const date = addDaysISO(WEEK0, w * 7 + d);
      if (A_DAYS[d]) await t1(`HOLLOW A W${w}D${d}`, A_DAYS[d]!, date, cat.a);
      if (B_DAYS[d]) await t1(`HOLLOW B W${w}D${d}`, B_DAYS[d]!, date, cat.b);
    }
    await t1(`HOLLOW C W${w}`, w >= 2 && w <= 6 ? 30 : 10, addDaysISO(WEEK0, w * 7 + 2), cat.c);
  }
  // Merchants with their own normal.
  for (const [d, a] of [["2026-11-02", 20], ["2026-11-12", 22], ["2026-11-25", 25], ["2026-12-02", 28], ["2026-12-09", 30]] as const) await t1("CEDAR PHARMACY", a, d, cat.fun);
  for (const [d, a] of [["2026-10-20", 138], ["2026-11-03", 142], ["2026-11-17", 135], ["2026-12-01", 141], ["2026-12-08", 139], ["2026-12-14", 140]] as const) await t1("HARBOR GAS", a, d, cat.fun);
  for (let i = 0; i < 8; i++) await t1("CEDAR GYM", 12, addDaysISO("2026-10-19", i * 7), cat.fit);
  await t1("CEDAR GYM", 14, "2026-12-14", cat.fit);
  // This week so far: A and B each $60 by Wednesday; C $5; today's big one-off at the pharmacy.
  await t1("HOLLOW A NOW0", 40, "2026-12-13", cat.a);
  await t1("HOLLOW A NOW1", 20, "2026-12-14", cat.a);
  await t1("HOLLOW B NOW1", 30, "2026-12-14", cat.b);
  await t1("HOLLOW B NOW2", 30, "2026-12-15", cat.b);
  await t1("HOLLOW C NOW0", 5, "2026-12-13", cat.c);
  await t1("CEDAR PHARMACY", 75, "2026-12-15", cat.fun);

  // A second household with 13 months: a yearly pass, a category that crept up, a repeat charge that rose.
  for (const n of ["fuel", "misc"]) cat2[n] = await mk(HH2, OWNER2, n === "fuel" ? "Fuel" : "Odds and ends");
  await tx(HH2, OWNER2, "OLD START", 9, "2025-11-20", cat2.misc);
  await tx(HH2, OWNER2, "ANNUAL ZOO PASS", 59.99, "2025-12-28", cat2.misc);
  for (const [m, a] of [["06", 15], ["07", 15], ["08", 15], ["09", 15], ["10", 15], ["11", 18]] as const) await tx(HH2, OWNER2, "CEDAR STREAMING", a, `2026-${m}-05`, cat2.misc);
  for (const [m, a] of [["06", 100], ["07", 100], ["08", 100], ["09", 140], ["10", 140], ["11", 140]] as const) await tx(HH2, OWNER2, "CEDAR FUEL STOP", a, `2026-${m}-05`, cat2.fuel);

  await recomputeBaselines(HH, OWNER, TODAY, NOW);
  await recomputeBaselines(HH2, OWNER2, TODAY, NOW);
});

afterAll(async () => {
  vi.useRealTimers();
  for (const h of [HH, HH2]) {
    for (const t of [watchExpectedTable, watchBaselinesTable, watchRunsTable, agentFindingsTable, householdMetricsDailyTable, debtLedgerEventsTable, debtProgressSnapshotsTable, transactionsTable, weeklySplitLinesTable, budgetLinesTable, recurringItemsTable, debtsTable, budgetCategoriesTable, settingsTable, avalancheSettingsTable]) {
      await db.delete(t).where(eq((t as any).householdId, h));
    }
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("the baselines: what is normal", () => {
  it("a category's weekly spend: median, p75, p90 over the full weeks, and the monthly median", async () => {
    const a = (await baseline("category", cat.a))!;
    const s = a.stats as any;
    expect(s.weekly).toEqual({ median: 100, p75: 100, p90: 100, weeks: 8 });
    expect(a.sampleN).toBe(8);
    // ⭐ parity: a stored week is `buildSpendingFacts` of that week, to the cent
    const wk = await buildSpendingFacts(HH, "2026-11-29", "2026-12-05");
    expect(wk.byCategory.find((c) => c.categoryId === cat.a)!.total).toBe(100);
    // the monthly median rests on the full months (October and November here are partial or full by the first day)
    expect(s.monthly.months.every((m: { month: string }) => m.month < "2026-12")).toBe(true);
    const c = (await baseline("category", cat.c))!.stats as any;
    expect(c.weekly).toEqual({ median: 30, p75: 30, p90: 30, weeks: 8 });
  });

  it("a merchant's normal: median, p90, usual gap, last charge, months, count", async () => {
    const gas = (await baseline("merchant", hashOf("HARBOR GAS")))!;
    expect(gas.stats).toMatchObject({ count: 6, median: 139.5, p90: 141.5, gapDays: 14, lastAmount: 140, lastDate: "2026-12-14", monthsCharged: 3 });
    expect(gas.sampleN).toBe(6);
    expect((gas.stats as any).charges).toHaveLength(6);
    // the merchant is a hash: no merchant string in a key or in the stats
    expect(JSON.stringify(gas)).not.toMatch(/HARBOR|harbor/);
    const rep = (await baseline("repeat_merchant", hashOf("HARBOR GAS")))!;
    expect((rep.stats as any).months).toEqual([
      { month: "2026-10", total: 138 },
      { month: "2026-11", total: 277 },
      { month: "2026-12", total: 420 },
    ]);
    // a store charged in only two months is not a repeat
    expect(await baseline("repeat_merchant", hashOf("CEDAR PHARMACY"))).toBeUndefined();
    expect((await baseline("merchant", hashOf("CEDAR PHARMACY")))!.stats).toMatchObject({ count: 6, monthsCharged: 2 });
  });

  it("a weekly line's shape of the week and its habit", async () => {
    const a = (await baseline("line", cat.a))!.stats as any;
    expect(a.shares).toEqual([0.4, 0.7, 0.8, 0.9, 0.95, 1, 1]);
    expect(a).toMatchObject({ shapeWeeks: 8, overWeeks: 0, habitWeeks: 8, plan: 100 });
    const b = (await baseline("line", cat.b))!.stats as any;
    expect(b.shares).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.7, 1]);
    const c = (await baseline("line", cat.c))!.stats as any;
    expect(c).toMatchObject({ overWeeks: 5, habitWeeks: 8, avgOvershoot: 10, plan: 20 });
  });

  it("is idempotent, and one household's baselines never touch another's", async () => {
    const rows = async (h: string) => (await db.select().from(watchBaselinesTable).where(eq(watchBaselinesTable.householdId, h))).map((r) => [r.kind, r.key, JSON.stringify(r.stats), r.sampleN]).sort();
    const first = await rows(HH);
    const other = await rows(HH2);
    const run = await recomputeBaselines(HH, OWNER, TODAY, new Date(NOW.getTime() + 3600_000));
    expect(run.truncated).toBe(false);
    expect(await rows(HH)).toEqual(first);
    expect(await rows(HH2)).toEqual(other);
    expect(first.length).toBe(run.rows);
    expect(first.some((r) => r[0] === "line")).toBe(true);
    expect(other.some((r) => r[0] === "line")).toBe(false); // no weekly split in the second household
  });

  it("the nightly job runs the same pass, calls no Plaid, and a second run changes nothing", async () => {
    const before = (await db.select().from(watchBaselinesTable).where(eq(watchBaselinesTable.householdId, HH))).map((r) => [r.kind, r.key, JSON.stringify(r.stats)]).sort();
    const out = await handleWatchLearn([{ id: "j1", data: { householdId: HH, ownerUserId: OWNER, asOf: TODAY } } as never]);
    expect(out.households).toBe(1);
    expect(out.runs[0]!.rows).toBe(before.length);
    const after = (await db.select().from(watchBaselinesTable).where(eq(watchBaselinesTable.householdId, HH))).map((r) => [r.kind, r.key, JSON.stringify(r.stats)]).sort();
    expect(after).toEqual(before);
    expect(plaidCalls).toEqual([]);
    // a job with no household is dropped, not run
    expect((await handleWatchLearn([{ id: "j2", data: {} } as never])).households).toBe(0);
  });
});

describe("the learned checks, end to end", () => {
  it("⭐ pace_ahead: the same $60 so far is fine on the front-loaded line and trouble on the back-loaded one", async () => {
    await look();
    const week = await buildSpendingFacts(HH, WEEK.start, WEEK.end);
    const spent = (id: string) => week.byCategory.find((c) => c.categoryId === id)?.total ?? 0;
    expect(spent(cat.a)).toBe(60);
    expect(spent(cat.b)).toBe(60);
    const pace = await ofKind("pace_ahead");
    expect(pace).toHaveLength(1);
    expect(pace[0]).toMatchObject({ severity: "watch", confidence: "estimate", dedupeKey: `pace_ahead:${cat.b}:${WEEK.start}` });
    expect(factsOf(pace[0]!)).toMatchObject({ categoryId: cat.b, spent: spent(cat.b), amount: 100, usualShare: 0.3, projected: 200, runsOutDay: 5, weeksUsed: 8 });
    expect((pace[0]!.payload as any).summary).toBe("Line B: $60 spent of $100; at your usual pace the week ends near $200 and it runs out Friday.");
  });

  it("⭐ never doubles with the 80% heads-up: crossing 80% later keeps the one pace finding", async () => {
    await t1("HOLLOW B NOW3", 25, "2026-12-16", cat.b);
    const r = await look(undefined, undefined, 60_000);
    const rows = await findings();
    const forB = rows.filter((f) => f.dedupeKey.includes(cat.b) && f.dedupeKey.includes(WEEK.start) && ["pace_ahead", "weekly_line"].includes(f.kind));
    expect(forB.map((f) => f.dedupeKey)).toEqual([`pace_ahead:${cat.b}:${WEEK.start}`]);
    expect(factsOf(forB[0]!)).toMatchObject({ spent: 85 });
    expect(r.findingsNew).toBe(0);
    // and the heads-up still speaks for a line pace_ahead is not telling: (none open for A)
    expect(rows.filter((f) => f.kind === "weekly_line" && f.dedupeKey.includes(cat.a))).toEqual([]);
  });

  it("learned big_charge: a $75 charge at a $25 store is big; a $140 charge at a $140 store is not (the flat $100 got both wrong)", async () => {
    const big = await ofKind("big_charge");
    const facts = big.map(factsOf);
    const pharmacy = facts.find((f) => f.amount === 75)!;
    expect(pharmacy).toMatchObject({ basis: "merchant", usual: 25, p90: 29.2, sample: 5, merchantHash: hashOf("CEDAR PHARMACY") });
    expect(facts.some((f) => f.amount === 140)).toBe(false);
    expect(big).toHaveLength(1);
  });

  it("price_creep: a repeat store whose latest charge is up 8% and $1; and the figures are the stored charges'", async () => {
    const creep = await ofKind("price_creep");
    expect(creep).toHaveLength(1);
    expect(factsOf(creep[0]!)).toMatchObject({ merchantHash: hashOf("CEDAR GYM"), amount: 14, usual: 12, rise: 2, previousCharges: 6 });
    expect(creep[0]!.dedupeKey).toBe(`price_creep:${hashOf("CEDAR GYM")}:1400`);
    expect(JSON.stringify(creep[0])).not.toMatch(/GYM/i);
  });

  it("line_habit: 5 of the last 8 weeks over, one a month", async () => {
    const habit = await ofKind("line_habit");
    expect(habit).toHaveLength(1);
    expect(habit[0]!.dedupeKey).toBe(`line_habit:${cat.c}:2026-12`);
    expect(factsOf(habit[0]!)).toMatchObject({ overWeeks: 5, weeks: 8, avgOvershoot: 10, amount: 20 });
  });

  it("⭐ fees_interest: equals the nightly debt snapshot to the cent", async () => {
    const fi = await ofKind("fees_interest");
    expect(fi.map((f) => f.dedupeKey.split(":").slice(2).join(":")).sort()).toEqual(["2026-12-16:fee", "2026-12-16:interest"]);
    const [snap] = await db.select().from(debtProgressSnapshotsTable).where(eq(debtProgressSnapshotsTable.householdId, HH));
    expect(factsOf(fi.find((f) => f.dedupeKey.endsWith(":fee"))!).fees).toBe(Number(snap!.fees));
    expect(factsOf(fi.find((f) => f.dedupeKey.endsWith(":interest"))!).interest).toBe(Number(snap!.interest));
  });

  it("a household with a thin history skips the checks that need more, with the reason", async () => {
    const r = await look();
    expect(r.detail.renewal_ahead).toEqual({ status: "skipped", reason: "stored history is shorter than 11 months" });
    expect(r.detail.category_trend).toEqual({ status: "skipped", reason: "fewer than 6 full months of history" });
    expect(r.detail.pace_ahead).toMatchObject({ status: "ran" });
  });

  it("a household with 13 months: renewal_ahead, category_trend (equal to the month totals) and price_creep", async () => {
    await look(HH2, OWNER2);
    const ren = await ofKind("renewal_ahead", HH2);
    expect(ren).toHaveLength(1);
    expect(ren[0]!.dedupeKey).toBe(`renewal_ahead:${hashOf("ANNUAL ZOO PASS")}:2026-12-28`);
    expect(factsOf(ren[0]!)).toMatchObject({ amount: 59.99, lastDate: "2025-12-28", renewsOn: "2026-12-28" });

    const trend = await ofKind("category_trend", HH2);
    expect(trend).toHaveLength(1);
    const month = async (m: string, end: string) => (await buildSpendingFacts(HH2, `2026-${m}-01`, `2026-${m}-${end}`)).byCategory.find((c) => c.categoryId === cat2.fuel)!.total;
    const totals = [await month("06", "30"), await month("07", "31"), await month("08", "31"), await month("09", "30"), await month("10", "31"), await month("11", "30")];
    expect(factsOf(trend[0]!)).toMatchObject({ months: totals, beforeMedian: 100, recentMedian: 140, rise: 40 });

    const creep = await ofKind("price_creep", HH2);
    expect(creep).toHaveLength(1);
    // a steady $15 a month that came in at $18; the fuel stop (a different price each month) is not a price and raises nothing
    expect(factsOf(creep[0]!)).toMatchObject({ amount: 18, usual: 15, merchantHash: hashOf("CEDAR STREAMING") });
    // the 13-month fixture's one-off from last November is past its date and not raised
    expect(ren.map((f) => factsOf(f).lastDate)).not.toContain("2025-11-20");
  });
});

describe("learning from answers", () => {
  it("⭐ 'expected' stores a rule; the same thing (within 10%) is dropped next look, a different amount or store is not", async () => {
    const [big] = await ofKind("big_charge");
    const r = await call("POST", `/watch/findings/${big!.id}/answer`, { answer: "expected" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ answer: "expected" });
    const rules = await db.select().from(watchExpectedTable).where(eq(watchExpectedTable.householdId, HH));
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ kind: "big_charge", key: hashOf("CEDAR PHARMACY"), amountCents: 7500, createdFromFindingId: big!.id, createdBy: OWNER, removedAt: null });
    expect(Number(rules[0]!.tolerance)).toBe(0.1);

    // the same store, $78 (within 10% of $75): dropped; $150 at the same store: not; another store at $400: not
    await t1("CEDAR PHARMACY", 78, "2026-12-16", cat.fun);
    await t1("CEDAR PHARMACY", 150, "2026-12-16", cat.fun);
    await t1("CEDAR HARDWARE", 400, "2026-12-16", cat.fun); // no store history: judged on the category's weekly p90
    const run = await look(undefined, undefined, 120_000);
    expect((run.detail.learning as any).suppressed).toBe(2); // the $75 it was answered on (still in the 3-day window) and the $78
    const amounts = (await ofKind("big_charge")).filter((f) => !f.resolvedAt).map((f) => factsOf(f).amount).sort((x, y) => x - y);
    expect(amounts).toEqual([150, 400]);
    // a second look changes nothing
    expect((await look(undefined, undefined, 180_000)).findingsNew).toBe(0);
  });

  it("⭐ a protected kind answered 'expected' stores no rule and is raised again", async () => {
    const late = await ofKind("bill_late");
    expect(late.length).toBeGreaterThan(0);
    const r = await call("POST", `/watch/findings/${late[0]!.id}/answer`, { answer: "expected" });
    expect(r.status).toBe(200);
    const rules = await db.select().from(watchExpectedTable).where(eq(watchExpectedTable.householdId, HH));
    expect(rules.map((x) => x.kind)).toEqual(["big_charge"]);
  });

  it("⭐ three dismissals of a kind in 30 days lower it one step (an overage speaks as watch, not high)", async () => {
    const dismissed = (i: number) => ({
      householdId: HH, kind: "weekly_line", dedupeKey: `weekly_line:old-${i}:2026-11-29`, severity: "high", confidence: "confirmed", payload: { summary: "x", facts: {} },
      firstSeen: new Date("2026-12-01T12:00:00Z"), lastSeen: new Date("2026-12-01T12:00:00Z"), dismissedAt: new Date("2026-12-10T12:00:00Z"), answer: "dismiss",
    });
    await db.insert(agentFindingsTable).values([dismissed(1), dismissed(2)]);
    await t1("HOLLOW C NOW1", 25, "2026-12-16", cat.c); // Line C: $30 of $20, over
    await look(undefined, undefined, 240_000);
    let over = (await ofKind("weekly_line")).find((f) => f.dedupeKey === `weekly_line:${cat.c}:${WEEK.start}`)!;
    expect(over.severity).toBe("high"); // two dismissals are not enough
    await db.insert(agentFindingsTable).values([dismissed(3)]);
    await db.delete(agentFindingsTable).where(eq(agentFindingsTable.id, over.id));
    const run = await look(undefined, undefined, 300_000);
    over = (await ofKind("weekly_line")).find((f) => f.dedupeKey === `weekly_line:${cat.c}:${WEEK.start}`)!;
    expect(over.severity).toBe("watch");
    expect((run.detail.learning as any).lowered).toBeGreaterThanOrEqual(1);
  });
});

describe("the routes", () => {
  it("GET /watch/learned: counts, when, the active rule as one plain line, the lowered kinds", async () => {
    const r = await call("GET", "/watch/learned");
    expect(r.status).toBe(200);
    expect(r.body.counts.categories).toBeGreaterThanOrEqual(5);
    expect(r.body.counts.merchants).toBeGreaterThan(20);
    expect(r.body.counts.lines).toBe(3);
    expect(r.body.counts.repeatMerchants).toBe(2);
    expect(r.body.weeksCovered).toBe(8);
    expect(new Date(r.body.computedAt).getTime()).toBeGreaterThan(0);
    expect(r.body.loweredKinds).toEqual(["weekly_line"]);
    expect(r.body.expected).toHaveLength(1);
    expect(r.body.expected[0].line).toBe("A big charge: Cedar Pharmacy, about $75 is expected.") // the display name every page shows, not the bank's capitals;
  });

  it("⭐ household scoping: another household sees nothing of ours and cannot forget our rule", async () => {
    const rule = (await call("GET", "/watch/learned")).body.expected[0];
    ACTOR = STRANGER;
    CURRENT_HH = (await createTestHousehold(STRANGER)).householdId;
    const seen = await call("GET", "/watch/learned");
    expect(seen.body).toMatchObject({ counts: { merchants: 0, categories: 0, lines: 0, repeatMerchants: 0, yearly: 0 }, computedAt: null, expected: [], loweredKinds: [] });
    expect((await call("DELETE", `/watch/learned/expected/${rule.id}`)).status).toBe(404);
    expect((await call("GET", "/watch/fixes")).body).toEqual({ debtFreeMonth: null, skipped: "no debt is in the plan", fixes: [] });
    ACTOR = OWNER;
    CURRENT_HH = HH;
    expect((await call("DELETE", "/watch/learned/expected/not-an-id")).status).toBe(404);
    expect((await db.select().from(watchExpectedTable).where(eq(watchExpectedTable.id, rule.id)))[0]!.removedAt).toBeNull();
  });

  it("DELETE /watch/learned/expected/:id forgets the rule, and the thing is raised again", async () => {
    const rule = (await call("GET", "/watch/learned")).body.expected[0];
    expect((await call("DELETE", `/watch/learned/expected/${rule.id}`)).body).toEqual({ ok: true });
    expect((await call("GET", "/watch/learned")).body.expected).toEqual([]);
    expect((await call("DELETE", `/watch/learned/expected/${rule.id}`)).status).toBe(404); // already forgotten
    const [row] = await db.select().from(watchExpectedTable).where(eq(watchExpectedTable.id, rule.id));
    expect(row!.removedAt).not.toBeNull();
    // the $78 charge is judged again (the rule no longer covers it)
    await look(undefined, undefined, 360_000);
    expect((await ofKind("big_charge")).filter((f) => !f.resolvedAt && factsOf(f).amount === 78)).toHaveLength(1);
  });
});

describe("the ranked fix", () => {
  it("⭐ GET /watch/fixes: the app's own payoff simulation, sorted by days sooner, top 5", async () => {
    const r = await call("GET", "/watch/fixes");
    expect(r.status).toBe(200);
    const debts = await loadPlanDebts(HH);
    const plan = await loadPlanSettings(OWNER);
    expect(plan.extraMonthly).toBe(100);
    const page = debtFreeRange(debts.sim, plan.extraMonthly, 0, { startISO: "2026-12" }).runs[0]!;
    expect(r.body.debtFreeMonth).toBe(page.debtFreeMonth);
    const fixes = r.body.fixes as any[];
    expect(fixes.length).toBeGreaterThanOrEqual(3);
    expect(fixes.length).toBeLessThanOrEqual(5);
    const days = fixes.map((f) => f.daysSooner);
    expect([...days].sort((a, b) => b - a)).toEqual(days);
    // each is the page's own function at extra + that amount
    for (const f of fixes) {
      const direct = debtFreeRange(debts.sim, plan.extraMonthly + f.monthly, 0, { startISO: "2026-12" }).runs[0]!;
      expect(f.debtFreeMonth).toBe(direct.debtFreeMonth);
      expect(f.interestSaved).toBe(Math.round((page.totalInterest! - direct.totalInterest!) * 100) / 100);
    }
    // the biggest unplanned repeat (a gas station, $277 a month by its median month) leads; the pharmacy is not a repeat
    expect(fixes[0]).toMatchObject({ kind: "repeat_charge", name: "Harbor Gas", monthly: 277 });
    const line = fixes.find((f) => f.kind === "line_overshoot");
    expect(line).toMatchObject({ name: "Line C", monthly: 27.06 }); // 10 x 5/8 x 4.33
    expect(fixes.map((f) => f.name)).not.toContain("Cedar Pharmacy");
  });
});

describe("with all of it on, nothing the household sees moved", () => {
  it("⭐ the spine, the forecast, the Budget month, the debts and the debt plan are identical before and after", async () => {
    const snap = async () => {
      const cash = await computeCashSignal(HH, OWNER, { horizonDays: 90 });
      const detailed = await computeCashSignalDetailed(HH, OWNER, { horizonDays: POSITION_HORIZON_DAYS });
      return JSON.stringify({
        spine: await buildMoneyPosition(HH, OWNER),
        forecast: detailed.signal,
        budget: await buildBudgetMonthView({ householdId: HH, householdOwnerId: OWNER, userId: OWNER }, "2026-12-01"),
        debts: (await db.select().from(debtsTable).where(eq(debtsTable.householdId, HH))).sort((a, b) => a.id.localeCompare(b.id)),
        plan: await computeDebtPlan(HH, OWNER, cash),
      });
    };
    const a = await snap();
    await recomputeBaselines(HH, OWNER, TODAY, new Date(NOW.getTime() + 7_200_000));
    await handleWatchLearn([{ id: "j3", data: { householdId: HH, ownerUserId: OWNER, asOf: TODAY } } as never]);
    await look(undefined, undefined, 420_000);
    await call("GET", "/watch/learned");
    await call("GET", "/watch/fixes");
    const b = await snap();
    expect(b).toBe(a);
    expect(plaidCalls).toEqual([]);
    // nothing but the Watch's own tables were written for the learning: no transaction was added or changed by it
    const n = (await db.select().from(transactionsTable).where(eq(transactionsTable.householdId, HH))).length;
    await look(undefined, undefined, 480_000);
    expect((await db.select().from(transactionsTable).where(eq(transactionsTable.householdId, HH))).length).toBe(n);
  });
});

describe("⭐ the older-history read and the pages' purchase rule are one rule", () => {
  it("for a window inside tracking, readStoredSpend yields the same row ids and amounts as buildSpendingFacts().spendRows", async () => {
    // The awkward rows: a transfer, a held charge, a refund-sized positive row, a card payment look-alike.
    await db.insert(transactionsTable).values([
      { userId: OWNER, householdId: HH, occurredOn: "2026-11-10", description: "TRANSFER TO SAVINGS", amount: "-200.00", source: "manual", pending: false, isTransfer: true },
      { userId: OWNER, householdId: HH, occurredOn: "2026-12-10", description: "CEDAR HELD CHARGE", amount: "-33.00", source: "manual", pending: true },
      { userId: OWNER, householdId: HH, occurredOn: "2026-11-20", description: "CEDAR REFUND", amount: "12.00", source: "manual", pending: false },
    ]);
    const from = "2026-10-01";
    const to = "2026-12-15";
    const supersede = await findSupersededPendingForRange(HH, from, to);
    const stored = await readStoredSpend(HH, from, to, supersede);
    const pages = await buildSpendingFacts(HH, from, to, { supersede });
    const key = (r: { id: string; amount?: number; spend?: number }) => `${r.id}:${Math.round((r.amount ?? r.spend ?? 0) * 100)}`;
    expect(stored.rows.length).toBeGreaterThan(20);
    expect(stored.truncated).toBe(false);
    expect(stored.rows.map(key).sort()).toEqual(pages.spendRows.map(key).sort());
  });
});
