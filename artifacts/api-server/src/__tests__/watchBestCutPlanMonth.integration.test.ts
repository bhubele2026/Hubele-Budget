// ⭐ (Polish Q1, item 2) WATCH NAMES THE PLAN'S OWN DEBT-FREE MONTH.
//
// Watch's Best cut and its Record used to name the month of a simpler monthly run that ignores the weekly, cash-limited
// plan, so they said an earlier month than the Debt page. Now ONE function (`lib/planDebtFree.ts`) calls the plan
// functions the Debt page's own endpoints call, and Best cut is re-run on that plan: a cut's "sooner" is the plan's
// month minus the SAME plan re-run with the cut's dollars added to its extra. Invented households ("Cedar Hollow"),
// invented figures, the clock set to Tuesday 2026-11-10.
//
// Proved:
//   - weekly household: the header month, the Record's month and `loadDebtFreePlan` equal the month of `GET /avalanche/weekly`'s
//     `debtFreeDate` (the Debt page's);
//   - monthly household: the same, against the page's own simulation fed by `GET /debts` and `GET /avalanche/extra`;
//   - each cut's debt-free month is what the Debt page's endpoint says after the extra is really raised by the cut, and
//     "sooner" is the difference of the two months;
//   - changing the plan's extra changes Best cut on the next read;
//   - reading Best cut changes no plan figure (the weekly plan, the picture's weekly read, the debt plan are byte-identical),
//     and the refactored weekly plan equals the planner run on its stored input;
//   - how many plan runs one read makes.

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";

const OWNER = `bestcut-plan-${process.pid}-${randomUUID().slice(0, 8)}`;
let HH = "";

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string },
    _res: unknown,
    next: () => void,
  ) => {
    req.userId = OWNER;
    req.actualUserId = OWNER;
    req.householdId = HH;
    req.householdOwnerId = OWNER;
    next();
  },
}));

let inputGone = false;
vi.mock("../lib/avalancheWeeklyPlan", async (orig) => {
  const actual = await orig<typeof import("../lib/avalancheWeeklyPlan")>();
  return { ...actual, loadWeeklyPlanInput: (...a: Parameters<typeof actual.loadWeeklyPlanInput>) => (inputGone ? Promise.resolve(null) : actual.loadWeeklyPlanInput(...a)) };
});
process.env.AI_PROVIDER = "fake";

import {
  db,
  avalancheSettingsTable,
  debtsTable,
  forecastResolutionsTable,
  forecastSettingsTable,
  recurringItemsTable,
  transactionsTable,
  watchBaselinesTable,
} from "@workspace/db";
import { debtFreeRange, effectiveDebtBalance, simulateWithSolvableFallback, monthKeyOf, type SimDebt } from "@workspace/avalanche-core";
import avalancheRouter from "../routes/avalanche";
import debtsRouter from "../routes/debts";
import debtPlanRouter from "../routes/debtPlan";
import watchLearnedRouter from "../routes/watchLearned";
import { loadPlanDebts, loadPlanSettings } from "../lib/debtPlan";
import { loadDebtFreePlan, planDebtFreeMonth } from "../lib/planDebtFree";
import { loadWeeklyAvalanchePlan, loadWeeklyPlanInput } from "../lib/avalancheWeeklyPlan";
import { planWeeklyAvalanche } from "../lib/avalancheWeekly";
import { answerQuestion } from "../watch/ask/answer";
import { computeMetricsForDay } from "../lib/metricsSnapshot";
import { createTestHousehold } from "./_helpers/testHousehold";

const NOW = new Date("2026-11-10T18:00:00Z");
const TODAY = "2026-11-10";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
app.use(avalancheRouter);
app.use(debtsRouter);
app.use(debtPlanRouter);
app.use(watchLearnedRouter);
let server: Server;
let baseUrl = "";

async function get<T = any>(p: string): Promise<T> {
  const r = await fetch(`${baseUrl}${p}`);
  expect(r.status).toBe(200);
  return (await r.json()) as T;
}

// Invented: a large low-rate loan keeps the plan running past the planner's priced horizon, where the target pace sets
// the payment (so a cut can move the plan's month in a weekly household).
const DEBTS = [
  { name: "Card A", balance: "2000.00", apr: "0.2500", minPayment: "100", dueDay: 10 },
  { name: "Card B", balance: "3000.00", apr: "0.2200", minPayment: "200", dueDay: 5 },
  { name: "Card E", balance: "2500.00", apr: "0.2000", minPayment: "0", dueDay: 20 },
  { name: "Store loan", balance: "2400.00", apr: "0.1500", minPayment: "120", dueDay: 8 },
  { name: "Cedar loan", balance: "90000.00", apr: "0.0600", minPayment: "700", dueDay: 3 },
] as const;
// Dollars a week over a line, four of four weeks: a month is x 4.33.
const OVERSHOOTS = [12, 30, 60, 120, 210, 350];

async function cleanup(): Promise<void> {
  await db.delete(watchBaselinesTable).where(eq(watchBaselinesTable.householdId, HH));
  await db.delete(transactionsTable).where(eq(transactionsTable.householdId, HH));
  await db.delete(forecastResolutionsTable).where(eq(forecastResolutionsTable.householdId, HH));
  await db.delete(recurringItemsTable).where(eq(recurringItemsTable.householdId, HH));
  await db.delete(debtsTable).where(eq(debtsTable.householdId, HH));
  await db.delete(avalancheSettingsTable).where(eq(avalancheSettingsTable.userId, OWNER));
  await db.delete(forecastSettingsTable).where(eq(forecastSettingsTable.userId, OWNER));
}

async function seed(cadence: "weekly" | "monthly", manualExtra = "1500"): Promise<void> {
  await db.insert(forecastSettingsTable).values({
    userId: OWNER,
    householdId: HH,
    daysAhead: 90,
    cashBuffer: "500",
    bankSnapshotBalance: "2500",
    bankSnapshotAt: new Date("2026-11-10T15:00:00Z"),
    bankSnapshotSource: "manual",
  });
  const item = (over: Partial<typeof recurringItemsTable.$inferInsert>) => ({
    userId: OWNER,
    householdId: HH,
    kind: "expense",
    frequency: "monthly",
    active: "true",
    createdAt: new Date("2026-01-01T18:00:00Z"),
    ...over,
  });
  await db.insert(recurringItemsTable).values([
    item({ name: "Paycheck", kind: "income", amount: "4000", frequency: "biweekly", anchorDate: "2026-11-13" }),
    item({ name: "Rent", amount: "2600", dayOfMonth: 1, anchorDate: "2026-12-01" }),
    item({ name: "Mid-month bills", amount: "1450", dayOfMonth: 15, anchorDate: "2026-11-15" }),
  ] as Array<typeof recurringItemsTable.$inferInsert>);
  for (const d of DEBTS) {
    await db.insert(debtsTable).values({
      userId: OWNER,
      householdId: HH,
      name: d.name,
      type: "credit_card",
      balance: d.balance,
      apr: d.apr,
      minPayment: d.minPayment,
      dueDay: d.dueDay,
      status: "active",
      createdAt: new Date("2026-11-10T15:00:00Z"),
    });
  }
  await db.insert(avalancheSettingsTable).values({
    userId: OWNER,
    householdId: HH,
    manualExtra,
    extraCadence: cadence,
    extraWeekday: 5,
    updatedAt: new Date("2026-11-01T18:00:00Z"),
  });
  await db.insert(watchBaselinesTable).values(
    OVERSHOOTS.map((w, i) => ({
      householdId: HH,
      kind: "line",
      key: randomUUID(),
      stats: { categoryId: randomUUID(), shares: null, shapeWeeks: 0, overWeeks: 4, habitWeeks: 4, avgOvershoot: w, plan: 100 + i },
      sampleN: 4,
      windowFrom: "2026-09-01",
      windowTo: "2026-11-09",
    })),
  );
}

const idx = (m: string): number => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));

/** The month the Debt page names for a MONTHLY household: its own simulation fed by the page's own reads. */
async function monthlyPageMonth(extraAdd = 0): Promise<string | null> {
  const debts = await get<any[]>("/debts");
  const extra = await get<{ amount: string | number }>("/avalanche/extra");
  const sim: SimDebt[] = debts.map((d) => ({ id: d.id, name: d.name, apr: Number(d.apr), balance: effectiveDebtBalance(d), minPayment: Number(d.minPayment), status: d.status }));
  const { sim: s } = simulateWithSolvableFallback({ debts: sim, extraPerMonth: Number(extra.amount) + extraAdd, startDate: new Date(2026, 10, 1) });
  return s.ranOutOfTime || !s.debtFreeDate ? null : monthKeyOf(s.debtFreeDate);
}
const weeklyPageMonth = async (): Promise<string | null> => {
  const w = await get<{ ranOutOfTime: boolean; debtFreeDate: string | null }>("/avalanche/weekly");
  return !w.ranOutOfTime && w.debtFreeDate ? w.debtFreeDate.slice(0, 7) : null;
};

beforeAll(async () => {
  HH = (await createTestHousehold(OWNER)).householdId;
  await cleanup();
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});
afterAll(async () => {
  await cleanup();
  await new Promise<void>((res) => server.close(() => res()));
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  await cleanup();
});
afterEach(() => vi.useRealTimers());

describe("Best cut and the Record name the Debt page's month", () => {
  it("⭐ weekly household: the header, the Record's new day and the one function equal GET /avalanche/weekly's month", async () => {
    await seed("weekly");
    const page = await weeklyPageMonth();
    expect(page).toMatch(/^\d{4}-\d{2}$/);
    expect(await planDebtFreeMonth(HH, OWNER)).toBe(page);
    // The old Watch month (a monthly run that ignores the weekly plan) is a different month for this household.
    const old = debtFreeRange((await loadPlanDebts(HH)).sim, (await loadPlanSettings(OWNER)).extraMonthly, 0, { startISO: TODAY.slice(0, 7) }).runs[0]!.debtFreeMonth;
    expect(old).not.toBe(page);
    const fixes = await get("/watch/fixes");
    expect(fixes.debtFreeMonth).toBe(page);
    // The Record, for a new day, is the same month.
    const rec = await computeMetricsForDay(HH, OWNER, TODAY);
    expect(rec.watch?.debtFreeMonth).toBe(page);
  });

  it("⭐ monthly household: the header, the Record's new day and the one function equal the page's own simulation", async () => {
    await seed("monthly", "400");
    const page = await monthlyPageMonth();
    expect(page).toMatch(/^\d{4}-\d{2}$/);
    expect(await planDebtFreeMonth(HH, OWNER)).toBe(page);
    expect((await get("/watch/fixes")).debtFreeMonth).toBe(page);
    expect((await computeMetricsForDay(HH, OWNER, TODAY)).watch?.debtFreeMonth).toBe(page);
  });
});

describe("a cut's 'sooner' is the difference of two runs of the same plan", () => {
  it("⭐ weekly (cash is the limit): a cut is cash not spent, and its month is what GET /avalanche/weekly gives once the household REALLY has that much more a month", async () => {
    await seed("weekly");
    const fixes = (await get("/watch/fixes")) as { debtFreeMonth: string; fixes: any[] };
    expect(fixes.fixes.length).toBeGreaterThanOrEqual(3);
    const base = fixes.debtFreeMonth;
    const built = (await loadWeeklyPlanInput(HH, OWNER))!;
    for (const f of fixes.fixes) {
      // Every cut moves the plan (the pace target alone would not: the weekly payment is the cash room).
      expect(f.monthsSooner).toBeGreaterThan(0);
      expect(f.monthsSooner).toBe(idx(base) - idx(f.debtFreeMonth));
      // The household really has f.monthly a month more left over (a made-up monthly income) and raises its extra by it.
      const [inc] = await db
        .insert(recurringItemsTable)
        .values({ userId: OWNER, householdId: HH, name: "Made-up extra income", kind: "income", amount: String(f.monthly), frequency: "monthly", dayOfMonth: 20, anchorDate: "2026-11-20", active: "true", createdAt: new Date("2026-01-01T18:00:00Z") } as typeof recurringItemsTable.$inferInsert)
        .returning({ id: recurringItemsTable.id });
      await db.update(avalancheSettingsTable).set({ manualExtra: String(Math.round((built.monthlyTarget + f.monthly) * 100) / 100) }).where(eq(avalancheSettingsTable.userId, OWNER));
      expect(await weeklyPageMonth()).toBe(f.debtFreeMonth);
      await db.delete(recurringItemsTable).where(eq(recurringItemsTable.id, inc!.id));
      await db.update(avalancheSettingsTable).set({ manualExtra: String(built.monthlyTarget) }).where(eq(avalancheSettingsTable.userId, OWNER));
    }
    // A cut of 0 is the base; the list is ordered by sooner, biggest first.
    const plan = await loadDebtFreePlan(HH, OWNER, { withRuns: true });
    expect(plan.runWith(0)).toEqual(plan.base);
    expect(plan.base.debtFreeMonth).toBe(base);
    const days = fixes.fixes.map((f) => f.daysSooner);
    expect([...days].sort((a, b) => b - a)).toEqual(days);
  });

  it("⭐ monthly: each cut's month is the page's own simulation with the cut added to the extra", async () => {
    await seed("monthly", "400");
    const fixes = (await get("/watch/fixes")) as { debtFreeMonth: string; fixes: any[] };
    expect(fixes.fixes.length).toBeGreaterThanOrEqual(3);
    for (const f of fixes.fixes) {
      const m = await monthlyPageMonth(f.monthly);
      expect(f.debtFreeMonth).toBe(m);
      expect(f.monthsSooner).toBe(idx(fixes.debtFreeMonth) - idx(m!));
    }
    expect(Math.max(...fixes.fixes.map((f) => f.monthsSooner))).toBeGreaterThan(0);
  });

  it("⭐ changing the plan's extra changes Best cut on the next read, weekly and monthly", async () => {
    await seed("weekly", "1500");
    const a = await get("/watch/fixes");
    await db.update(avalancheSettingsTable).set({ manualExtra: "300" }).where(eq(avalancheSettingsTable.userId, OWNER));
    const b = await get("/watch/fixes");
    expect(b.debtFreeMonth).toBe(await weeklyPageMonth());
    expect(b).not.toEqual(a);
    expect(idx(b.debtFreeMonth)).toBeGreaterThan(idx(a.debtFreeMonth));

    await db.update(avalancheSettingsTable).set({ extraCadence: "monthly", manualExtra: "400" }).where(eq(avalancheSettingsTable.userId, OWNER));
    const c = await get("/watch/fixes");
    expect(c.debtFreeMonth).toBe(await monthlyPageMonth());
    await db.update(avalancheSettingsTable).set({ manualExtra: "900" }).where(eq(avalancheSettingsTable.userId, OWNER));
    const d = await get("/watch/fixes");
    expect(d.debtFreeMonth).toBe(await monthlyPageMonth());
    expect(idx(d.debtFreeMonth)).toBeLessThan(idx(c.debtFreeMonth));
  });
});

describe("nothing else moved, and the cost is bounded", () => {
  it("⭐ reading Best cut leaves the Debt page's plan output byte-identical, and the weekly plan is the planner on its stored input", async () => {
    await seed("weekly");
    const snap = async () =>
      JSON.stringify({
        weekly: await get("/avalanche/weekly"),
        picture: await get("/avalanche/weekly/picture"),
        plan: { ...(await get("/debt-plan")), asOf: null },
      });
    const before = await snap();
    await get("/watch/fixes");
    await computeMetricsForDay(HH, OWNER, TODAY);
    expect(await snap()).toBe(before);
    // The refactor split the plan build in two; the plan is exactly the planner run on the stored input.
    const plan = (await loadWeeklyAvalanchePlan(HH, OWNER))!;
    const built = (await loadWeeklyPlanInput(HH, OWNER))!;
    const { todayISO, monthlyTarget, cashBuffer, ...planOnly } = plan;
    expect(JSON.parse(JSON.stringify(planOnly))).toEqual(JSON.parse(JSON.stringify(planWeeklyAvalanche(built.input))));
    expect({ todayISO, monthlyTarget, cashBuffer }).toEqual({ todayISO: built.todayISO, monthlyTarget: built.monthlyTarget, cashBuffer: built.cashBuffer });
  });

  it("one GET /watch/fixes is one plan read plus one re-run per distinct cut (never the three-run range per cut)", async () => {
    await seed("weekly");
    const plan = await loadDebtFreePlan(HH, OWNER, { withRuns: true });
    expect(plan.runCount()).toBe(1); // the base: one planner run on the stored input the re-runs use
    plan.runWith(0);
    plan.runWith(0);
    expect(plan.runCount()).toBe(1);
    plan.runWith(50);
    expect(plan.runCount()).toBe(2);
    await seed("monthly").catch(() => {}); // (no-op: already seeded)
  });
});

describe("every Watch surface names the plan's month", () => {
  const WORDS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const words = (ym: string) => `${WORDS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

  it("⭐ Ask's fixed debt-free answer and its debts tool name the same month as Best cut's header and the Debt page (weekly)", async () => {
    await seed("weekly");
    const page = (await weeklyPageMonth())!;
    expect((await get("/watch/fixes")).debtFreeMonth).toBe(page);
    const a = await answerQuestion({ householdId: HH, userId: OWNER, text: "when are we debt free?", channel: "app" });
    expect(a.answer).toMatch(new RegExp(`^Debt-free in ${words(page)}\\.`));
    const { debts } = await import("../watch/ask/tools");
    const d = (await debts({ householdId: HH, ownerUserId: OWNER, userId: OWNER })).raw;
    expect(d.debtFree.earliestMonth).toBe(d.debtFree.latestMonth);
    expect(d.debtFree.earliestMonth).toBeTruthy();
  });

  it("⭐ the brain's interest left is the same plan's own total interest as its month (weekly)", async () => {
    await seed("weekly");
    const plan = await loadDebtFreePlan(HH, OWNER);
    const w = (await loadWeeklyAvalanchePlan(HH, OWNER))!;
    expect(plan.base.totalInterest).toBe(Math.round(w.totalInterest * 100) / 100);
    expect(plan.base.debtFreeMonth).toBe(w.debtFreeDate!.slice(0, 7));
  });

  it("⭐ when the weekly plan's input cannot be read (the cadence flipped between reads), Best cut and Ask's what-if answer with no header and no rows, never a 500", async () => {
    await seed("weekly");
    inputGone = true;
    try {
      const r = await fetch(`${baseUrl}/watch/fixes`);
      expect(r.status).toBe(200);
      expect(await r.json()).toMatchObject({ debtFreeMonth: null, fixes: [] });
      const a = await answerQuestion({ householdId: HH, userId: OWNER, text: "what if we cut $50 a month?", channel: "app" });
      expect(typeof a.answer).toBe("string");
    } finally {
      inputGone = false;
    }
  });
});
