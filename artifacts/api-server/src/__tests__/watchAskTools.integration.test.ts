// (W5) PARITY: every Ask tool equals the endpoint that owns the figure, to the cent, on the invented
// household "Cedar Hollow" — in the style of spineParity. If a tool drifts from its page, this fails.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";

const OWNER = `watch-ask-tools-${process.pid}-${randomUUID().slice(0, 8)}`;
let HH: string;
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: async (req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string }, _res: unknown, next: () => void) => {
    req.userId = OWNER;
    req.actualUserId = OWNER;
    req.householdId = HH;
    req.householdOwnerId = OWNER;
    next();
  },
}));

import { db, debtsTable, householdMetricsDailyTable } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { effectiveDebtBalance, wholePercent } from "@workspace/avalanche-core";
import spineRouter from "../routes/spine";
import budgetRouter, { prepareBudgetCategories, prepareBudgetMonth } from "../routes/budget";
import reportsRouter from "../routes/reports";
import billsRouter from "../routes/bills";
import forecastRouter from "../routes/forecast";
import debtsRouter from "../routes/debts";
import debtPlanRouter from "../routes/debtPlan";
import metricsRouter from "../routes/metrics";
import { computeCashSignalDetailed } from "../lib/cashSignal";
import { computePlannedMonth } from "../lib/plannedMonth";
import {
  bills,
  budgetMonth,
  cash,
  dailyRecord,
  debts,
  repeatCharges,
  spendBy,
  storeSpend,
  weekStanding,
  askToolDefs,
  type AskContext,
} from "../watch/ask/tools";
import { seedCedarHollow, wipeSeed, type Seeded } from "./_helpers/watchAskSeed";
import { addDaysISO } from "../lib/householdClock";

const app = express();
app.use(express.json());
for (const r of [spineRouter, budgetRouter, reportsRouter, billsRouter, forecastRouter, debtsRouter, debtPlanRouter, metricsRouter]) app.use(r);
let server: Server;
let base: string;
let S: Seeded;
let ctx: AskContext;

const get = async <T,>(path: string): Promise<T> => {
  const r = await fetch(`${base}${path}`);
  if (!r.ok) throw new Error(`GET ${path} -> ${r.status} ${await r.text()}`);
  return (await r.json()) as T;
};
const c = (v: string | number | null | undefined): number => Math.round(Number(v ?? 0) * 100);

beforeAll(async () => {
  S = await seedCedarHollow(OWNER);
  HH = S.householdId;
  ctx = { householdId: HH, ownerUserId: OWNER, userId: OWNER };
  await prepareBudgetCategories(HH, OWNER, OWNER);
  await prepareBudgetMonth(HH, OWNER, OWNER, S.monthStart);
  await new Promise<void>((resolve) => {
    server = createServer(app).listen(0, () => {
      base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      resolve();
    });
  });
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await wipeSeed(S);
});

describe("week_standing", () => {
  it("all spending = the spine's spentWeek; the weekly amount and lines = the weekly split; spent per line is the week's", async () => {
    const w = (await weekStanding(ctx)).raw;
    const spine = await get<{ spentWeek: number }>("/spine");
    expect(w.allSpendingThisWeek.cents).toBe(c(spine.spentWeek));
    const split = await get<{ weeklyAmount: string; lines: Array<{ categoryName: string; amount: string }>; valid: boolean }>("/budget/weekly-split");
    expect(split.valid).toBe(true);
    expect(w.weekly!.amount.cents).toBe(c(split.weeklyAmount));
    expect(w.weekly!.lines.map((l) => [l.name, l.amount.cents]).sort()).toEqual(split.lines.map((l) => [l.categoryName, c(l.amount)]).sort());
    // Seeded this week: Dining 22.40 of 60, Groceries 48.15 of 90.
    const dining = w.weekly!.lines.find((l) => l.name === "Dining")!;
    expect([dining.spent.cents, dining.left.cents, dining.over.cents]).toEqual([2240, 3760, 0]);
    const groc = w.weekly!.lines.find((l) => l.name === "Groceries")!;
    expect([groc.spent.cents, groc.left.cents]).toEqual([4815, 4185]);
    expect(w.weekly!.spent.cents).toBe(2240 + 4815);
    expect(w.weekly!.left.cents).toBe(15000 - 2240 - 4815);
  });
});

describe("budget_month", () => {
  it("plan and spent = the Budget month's summary; over follows the page's rule", async () => {
    const m = (await budgetMonth(ctx, {})).raw;
    const view = await get<{
      summary: { expenses: { budget: string; actual: string } };
      lines: Array<{ categoryName: string; plannedAmount: string; actualAmount: string; kind: string; planSource: string }>;
    }>(`/budget/months/${S.monthStart}`);
    expect(m.plan.cents).toBe(c(view.summary.expenses.budget));
    expect(m.spent.cents).toBe(c(view.summary.expenses.actual));
    const rows = view.lines.filter((l) => l.kind !== "income" && l.planSource !== "income").map((l) => ({ n: l.categoryName, p: c(l.plannedAmount), s: c(l.actualAmount) }));
    const over = (r: { n: string; p: number; s: number }) => (r.n === "Avalanche payment" ? 0 : r.p <= 0 && r.s > 0 ? r.s : Math.max(0, r.s - r.p));
    expect(m.overCount).toBe(rows.filter((r) => over(r) > 0).length);
    expect(m.overTotal.cents).toBe(rows.reduce((t, r) => t + over(r), 0));
    for (const l of m.lines) {
      const r = rows.find((x) => x.n === l.name)!;
      expect([l.plan.cents, l.spent.cents, l.over.cents]).toEqual([r.p, r.s, over(r)]);
    }
    // A named line.
    const one = (await budgetMonth(ctx, { category: "dining" })).raw;
    expect(one.lines.map((l) => l.name)).toEqual(["Dining"]);
  });
});

describe("spend_by and store_spend", () => {
  const from = () => addDaysISO(S.today, -120);
  it("spend_by = the spending facts, by category and by merchant", async () => {
    const facts = await get<{ householdSpend: { total: number }; byCategory: Array<{ name: string; total: number }>; byMerchant: Array<{ name: string; total: number }> }>(
      `/reports/spending-facts?from=${from()}&to=${S.today}`,
    );
    const r = (await spendBy(ctx, { from: from(), to: S.today }) as { raw: { total: { cents: number }; rows: Array<{ name: string; total: { cents: number } }> } }).raw;
    expect(r.total.cents).toBe(c(facts.householdSpend.total));
    expect(r.rows.map((x) => [x.name, x.total.cents])).toEqual(facts.byCategory.map((x) => [x.name, c(x.total)]));
    const m = (await spendBy(ctx, { from: from(), to: S.today, groupBy: "merchant" }) as { raw: { rows: Array<{ name: string; total: { cents: number } }> } }).raw;
    expect(m.rows.map((x) => [x.name, x.total.cents])).toEqual(facts.byMerchant.map((x) => [x.name, c(x.total)]));
  });
  it("refuses a range over 366 days and a bad date", async () => {
    expect(await spendBy(ctx, { from: addDaysISO(S.today, -400), to: S.today })).toContain("range_too_long");
    expect(await spendBy(ctx, { from: "2026-02-31", to: S.today })).toContain("bad_date");
  });
  it("store_spend: this month so far, and a wide range, equal what was seeded and the facts' merchant line", async () => {
    const wide = (await storeSpend(ctx, { store: "harbor market", from: addDaysISO(S.today, -60), to: S.today }) as { raw: { total: { cents: number }; count: number; recent: Array<{ date: string; amount: { cents: number } }> } }).raw;
    const priorMonth = addDaysISO(S.monthStart, -8) >= addDaysISO(S.today, -60);
    expect(wide.total.cents).toBe(4815 + (priorMonth ? 3000 : 0));
    expect(wide.recent[0]).toMatchObject({ date: S.today, amount: { cents: 4815 } });
    const facts = await get<{ byMerchant: Array<{ name: string; total: number }> }>(`/reports/spending-facts?from=${addDaysISO(S.today, -60)}&to=${S.today}`);
    expect(c(facts.byMerchant.find((x) => x.name === "Harbor Market")!.total)).toBe(wide.total.cents);
    const thisMonth = (await storeSpend(ctx, { store: "Harbor Market" }) as { raw: { total: { cents: number }; count: number } }).raw;
    expect(thisMonth.total.cents).toBe(4815);
    expect(thisMonth.count).toBe(1);
    const none = (await storeSpend(ctx, { store: "Nowhere Hardware" }) as { raw: { total: { cents: number }; count: number } }).raw;
    expect([none.total.cents, none.count]).toEqual([0, 0]);
  });
});

describe("repeat_charges", () => {
  it("planned total = GET /bills/summary; the three-month charge is found", async () => {
    const r = (await repeatCharges(ctx)).raw;
    const sum = await get<{ monthly: { bills: string } }>("/bills/summary");
    expect(r.plannedMonthly.cents).toBe(c(sum.monthly.bills));
    expect(r.planned.map((p) => p.name)).toContain("Streamly");
    const s = r.repeats.find((x) => x.merchant === "Streamly")!;
    expect([s.amount.cents, s.charges, s.months]).toEqual([1549, 3, 3]);
  });
});

describe("bills", () => {
  it("next bill and the count due = the spine; late = the plan's own late items", async () => {
    const b = (await bills(ctx)).raw;
    const spine = await get<{ nextBill: { name: string; amount: string; dueDate: string } | null; billsDueCount: number }>("/spine");
    expect(b.nextBill && { name: b.nextBill.name, amount: b.nextBill.amount.cents, dueDate: b.nextBill.dueDate }).toEqual(
      spine.nextBill && { name: spine.nextBill.name, amount: c(spine.nextBill.amount), dueDate: spine.nextBill.dueDate },
    );
    expect(b.dueThisMonth).toBe(spine.billsDueCount);
    const cashD = await computeCashSignalDetailed(HH, OWNER, { horizonDays: 90 });
    const pm = computePlannedMonth(cashD.ledger.planOccurrences, S.today, S.today);
    expect(b.month).toEqual({ done: pm.done, late: pm.late, upcoming: pm.upcoming, total: pm.total });
    const expense = new Set(cashD.ledger.planOccurrences.filter((o) => o.eventKind === "expense").map((o) => o.planKey));
    expect(b.late.map((l) => [l.name, l.dueDate])).toEqual(pm.lateItems.filter((l) => expense.has(l.key)).map((l) => [l.label, l.dueDate]));
    // The rent is due on the 2nd; from the 3rd on it is late.
    if (Number(S.today.slice(8)) >= 3) expect(b.late.map((l) => l.name)).toContain("Cedar Rent");
  });
});

describe("cash", () => {
  it("balance, low point and buffer = the spine; the cushion = the cash signal's", async () => {
    const k = (await cash(ctx)).raw;
    const spine = await get<{ bank: { balance: string | null }; forecast: { lowPoint: string; lowPointDate: string | null; cashBuffer: string } }>("/spine");
    expect(k.bankBalance?.cents ?? null).toBe(spine.bank.balance === null ? null : c(spine.bank.balance));
    expect(k.lowPoint.cents).toBe(c(spine.forecast.lowPoint));
    expect(k.lowPointDate).toBe(spine.forecast.lowPointDate);
    expect(k.buffer.cents).toBe(c(spine.forecast.cashBuffer));
    const sig = await get<{ maxSafeExtra: string }>("/forecast/cash-signal?horizonDays=90");
    expect(k.cushion.cents).toBe(c(sig.maxSafeExtra));
  });
});

describe("debts", () => {
  it("balances as the Debt page nets them; total and % paid = the spine; the plan's range and payments = /debt-plan", async () => {
    const d = (await debts(ctx)).raw;
    const list = await get<Array<{ name: string; status: string; balance: string; pendingPaymentTotal: string | null }>>("/debts");
    const active = list.filter((x) => x.status === "active");
    expect(d.debts.map((x) => [x.name, x.balance.cents]).sort()).toEqual(active.map((x) => [x.name, Math.round(effectiveDebtBalance(x) * 100)]).sort());
    expect(d.total.cents).toBe(active.reduce((t, x) => t + Math.round(effectiveDebtBalance(x) * 100), 0));
    expect(d.total.cents).toBe(320000 + 840000);
    const spine = await get<{ debt: { payoffPct: number | null } }>("/spine");
    expect(d.payoffPct).toBe(spine.debt.payoffPct === null ? null : wholePercent(spine.debt.payoffPct));
    const plan = await get<{ range: { earliestMonth: string | null; latestMonth: string | null }; confirmedMtd: number; paidDownGenuineMtd: number; extraMonthly: number }>("/debt-plan");
    expect(d.debtFree).toEqual({ earliestMonth: plan.range.earliestMonth, latestMonth: plan.range.latestMonth });
    expect([d.paidThisMonth.cents, d.paidDownThisMonth.cents, d.extraMonthlyPlan.cents]).toEqual([c(plan.confirmedMtd), c(plan.paidDownGenuineMtd), c(plan.extraMonthly)]);
  });
  it("an archived debt is not in the total", async () => {
    await db.update(debtsTable).set({ status: "archived" }).where(eq(debtsTable.name, "Cedar Auto Loan"));
    try {
      const d = (await debts(ctx)).raw;
      expect(d.total.cents).toBe(320000);
    } finally {
      await db.update(debtsTable).set({ status: "active" }).where(eq(debtsTable.name, "Cedar Auto Loan"));
    }
  });
});

describe("daily_record", () => {
  it("counts only full record days; first and last = GET /metrics; a change is stated across one basis only", async () => {
    const from = addDaysISO(S.today, -10);
    const api = await get<{ rows: Array<{ asOf: string; metrics: { totalDebtEffective: number; debtPaidDownGenuineMtd: number } }> }>(`/metrics?from=${from}&to=${S.today}`);
    // ⭐ (fix pass 3) The seeded rows are nightly snapshots with no Watch part: not record days, so none is counted.
    const none = (await dailyRecord(ctx, { from, to: S.today }) as { raw: { days: number; first: unknown; debtDown: unknown } }).raw;
    expect([none.days, none.first, none.debtDown]).toEqual([0, null, null]);
    const stamp = async (date: string, watch: Record<string, unknown>) => {
      const [row] = await db.select().from(householdMetricsDailyTable).where(and(eq(householdMetricsDailyTable.householdId, S.householdId), eq(householdMetricsDailyTable.asOf, date)));
      const m = row!.metrics as Record<string, unknown>;
      await db.update(householdMetricsDailyTable).set({ metrics: { ...m, watch: { bankBalance: 1000, ...watch } } }).where(eq(householdMetricsDailyTable.id, row!.id));
    };
    const firstRow = api.rows[0]!;
    const last = api.rows[api.rows.length - 1]!;
    await stamp(firstRow.asOf, { debtIds: ["a", "b"], debtOwing: ["a", "b"] });
    await stamp(last.asOf, { debtIds: ["a", "b"], debtOwing: ["a", "b"] });
    const same = (await dailyRecord(ctx, { from, to: S.today }) as { raw: { days: number; first: { date: string; totalDebt: { cents: number } }; last: { date: string; totalDebt: { cents: number }; paidDownMtd: { cents: number } }; debtDown: { cents: number } } }).raw;
    expect(same.days).toBe(2);
    expect([same.first.date, same.first.totalDebt.cents]).toEqual([firstRow.asOf, c(firstRow.metrics.totalDebtEffective)]);
    expect([same.last.date, same.last.totalDebt.cents, same.last.paidDownMtd.cents]).toEqual([last.asOf, c(last.metrics.totalDebtEffective), c(last.metrics.debtPaidDownGenuineMtd)]);
    expect(same.debtDown.cents).toBe(c(firstRow.metrics.totalDebtEffective) - c(last.metrics.totalDebtEffective));
    await stamp(last.asOf, { debtIds: ["a", "b", "new"], debtOwing: ["a", "b", "new"] }); // a loan was added: a different basis
    expect((await dailyRecord(ctx, { from, to: S.today }) as { raw: { debtDown: unknown } }).raw.debtDown).toBeNull();
    // b was paid off between the two days: as production writes it, b owes on day 1 and is archived (noted as paid off) on the last day
    await stamp(firstRow.asOf, { debtIds: ["a", "b"], debtOwing: ["a", "b"], debtPaidOff: [] });
    await stamp(last.asOf, { debtIds: ["a"], debtOwing: ["a"], debtPaidOff: ["b"] });
    expect((await dailyRecord(ctx, { from, to: S.today }) as { raw: { debtDown: { cents: number } } }).raw.debtDown.cents).toBe(c(firstRow.metrics.totalDebtEffective) - c(last.metrics.totalDebtEffective));
    await stamp(last.asOf, { debtIds: ["a"], debtOwing: ["a"], debtPaidOff: [] }); // b left while it still owed, and is not paid off: not a win
    expect((await dailyRecord(ctx, { from, to: S.today }) as { raw: { debtDown: unknown } }).raw.debtDown).toBeNull();
    expect(await dailyRecord(ctx, { from: addDaysISO(S.today, -200), to: S.today })).toContain("range_too_long");
  });
});

describe("scope", () => {
  it("another household's names and figures are unreachable, and a tool refuses a household or user id", async () => {
    const defs = askToolDefs(ctx);
    const everything = JSON.stringify([
      (await weekStanding(ctx)).out,
      (await budgetMonth(ctx, {})).out,
      (await spendBy(ctx, { from: addDaysISO(S.today, -300), to: S.today })),
      (await storeSpend(ctx, { store: "Foreign Gym", from: addDaysISO(S.today, -300), to: S.today })),
      (await repeatCharges(ctx)).out,
      (await bills(ctx)).out,
      (await debts(ctx)).out,
    ]);
    expect(everything).not.toMatch(/Club|777|99,?999|Foreign Card/);
    for (const d of defs) {
      expect(d.inputSchema.safeParse({ householdId: S.foreign.householdId }).success).toBe(false);
      expect(d.inputSchema.safeParse({ userId: S.foreign.ownerId }).success).toBe(false);
    }
  });
});
