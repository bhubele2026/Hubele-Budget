// ⭐ The Budget page's Picture card (funnel, river, boxes, calendar): GET /budget/picture must read the very
// figures the Budget month view and the spending facts hold, to the cent. Invented household, invented figures.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";

const OWNER = `pic-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
let HH = "";
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: async (req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string }, _res: unknown, next: () => void) => {
    req.userId = OWNER;
    req.actualUserId = OWNER;
    req.householdId = HH;
    req.householdOwnerId = OWNER;
    next();
  },
}));

import {
  db,
  budgetCategoriesTable,
  budgetLinesTable,
  avalancheSettingsTable,
  budgetMonthsTable,
  debtsTable,
  recurringItemsTable,
  settingsTable,
  transactionsTable,
  weeklySplitLinesTable,
} from "@workspace/db";
import { addDaysISO, budgetGroupsOf, categoryGroupOf, envelopesFromLines, monthBounds, weekBounds, weeklyCategoryIdsOf } from "@workspace/avalanche-core";
import budgetRouter, { prepareBudgetMonth } from "../routes/budget";
import budgetPictureRouter from "../routes/budgetPicture";
import clickInRowsRouter from "../routes/clickInRows";
import { buildSpendingFacts } from "../lib/spendingFacts";
import { householdTodayISO } from "../lib/householdClock";
import { createTestHousehold } from "./_helpers/testHousehold";
import { createdAtStartOfHouseholdDay } from "./_helpers/ledgerCreatedAt";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
app.use(budgetRouter);
app.use(budgetPictureRouter);
app.use(clickInRowsRouter);
let server: Server;
let baseUrl = "";

const TODAY = householdTodayISO();
const MONTH = monthBounds(TODAY);
const MS = MONTH.start;
const cat: Record<string, string> = {};
let weeklyItemId = "";

type Picture = {
  monthStart: string;
  monthEnd: string;
  takeHome: { amount: string; paychecks: Array<{ name: string; amount: string }> };
  funnel: {
    takeHome: string;
    planTotal: string;
    leftOver: string;
    toCardsAndLoans: string;
    layers: Array<{ key: string; lineCount: number; plan: string; paid: string; over: string; leftAfter: string }>;
  };
  lines: Array<{ categoryId: string; name: string; plan: string; actual: string; over: string; weekly: boolean; extraToDebt: boolean; inPlan: boolean; planSource: string; group: string }>;
  calendar: {
    weeklyAmount: string | null;
    weeks: Array<{ start: string; end: string; started: boolean; total: string | null; target: string | null; diff: string | null; days: Array<{ date: string; inMonth: boolean; spend: string | null }> }>;
  };
};
type MonthView = {
  lines: Array<{ categoryId: string; categoryName: string; kind: string; planSource: string; plannedAmount: string; actualAmount: string; plannedSource: { bills: Array<{ id: string }> } }>;
  summary: { expenses: { budget: string; actual: string } };
  planBySource: Record<"income" | "bills" | "debts" | "unbacked", { planned: string; actual: string }> & { plannedTotal: string; actualTotal: string };
};
const picture = async (): Promise<Picture> => {
  const r = await fetch(`${baseUrl}/budget/picture?month=${MS.slice(0, 7)}`);
  expect(r.status).toBe(200);
  return (await r.json()) as Picture;
};
const monthView = async (): Promise<MonthView> => (await (await fetch(`${baseUrl}/budget/months/${MS}`)).json()) as MonthView;
const c100 = (s: string) => Math.round(Number(s) * 100);
const sumC = (xs: string[]) => xs.reduce((t, x) => t + c100(x), 0);

beforeAll(async () => {
  HH = (await createTestHousehold(OWNER)).householdId;
  const base = { userId: OWNER, householdId: HH };
  const mk = async (name: string, kind: string, sourceKind: string, groupName: string, extra: Record<string, unknown> = {}) => {
    const [row] = await db
      .insert(budgetCategoriesTable)
      .values({ ...base, name, kind, sourceKind, groupName, sortOrder: Object.keys(cat).length + 1, ...extra })
      .returning({ id: budgetCategoriesTable.id });
    cat[name] = row!.id;
  };
  await mk("Paycheck A", "income", "manual", "Income");
  await mk("Paycheck B", "income", "manual", "Income");
  await mk("Rent", "expense", "manual", "Housing & Utilities");
  await mk("Power", "expense", "manual", "Housing & Utilities");
  await mk("Phone", "expense", "manual", "Housing & Utilities");
  await mk("Groceries", "expense", "manual", "Everyday");
  await mk("Dining", "expense", "manual", "Everyday");
  await mk("Weekly pool", "expense", "manual", "Everyday");
  await mk("Hobby", "expense", "manual", "Everyday");
  await mk("Rainy day", "expense", "manual", "Savings & Debt Payoff");
  await mk("Avalanche payment", "expense", "manual", "Avalanche — Extra to Highest APR");
  await mk("Transfer", "expense", "manual", "System", { excludeFromBudget: true });
  const [debt] = await db.insert(debtsTable).values({ ...base, name: "Test Loan", balance: "5000.00", minPayment: "150.00" }).returning({ id: debtsTable.id });
  await mk("Test Loan", "expense", "auto_debts", "Debts", { debtId: debt!.id });

  const bill = (name: string, amount: string, categoryId: string) =>
    db.insert(recurringItemsTable).values({ ...base, name, kind: "bill", amount, frequency: "monthly", dayOfMonth: 5, categoryId });
  await bill("Rent bill", "1200.00", cat["Rent"]!);
  await bill("Power bill", "180.00", cat["Power"]!);
  await bill("Phone bill", "60.00", cat["Phone"]!);
  const [item] = await db
    .insert(recurringItemsTable)
    .values({ ...base, name: "Weekly everyday", kind: "bill", amount: "100.00", frequency: "weekly", anchorDate: "2026-06-06", categoryId: cat["Weekly pool"]! })
    .returning({ id: recurringItemsTable.id });
  weeklyItemId = item!.id;
  const prefs = { budgetMay2026AmountsV1: true, everydayHooks: { weekly: { recurringItemId: weeklyItemId } } };
  await db.insert(settingsTable).values({ userId: OWNER, householdId: HH, preferences: prefs }).onConflictDoUpdate({ target: settingsTable.userId, set: { preferences: prefs } });
  await db.insert(weeklySplitLinesTable).values([
    { householdId: HH, categoryId: cat["Groceries"]!, amount: "60.00", effectiveFrom: "2026-06-01" },
    { householdId: HH, categoryId: cat["Dining"]!, amount: "40.00", effectiveFrom: "2026-06-01" },
  ]);
  // Plans that are typed lines: the paychecks, the extra payment and the hand-made envelopes.
  const planLine = (name: string, plannedAmount: string) =>
    db.insert(budgetLinesTable).values({ ...base, monthStart: MS, categoryId: cat[name]!, plannedAmount });
  await planLine("Paycheck A", "3500.00");
  await planLine("Paycheck B", "2100.00");
  // The extra payment is system-managed: it mirrors the Avalanche slider (monthly extra).
  await db.insert(avalancheSettingsTable).values({ userId: OWNER, householdId: HH, manualExtra: "200.00" });
  await planLine("Hobby", "40.00");
  await planLine("Rainy day", "100.00");
  await prepareBudgetMonth(HH, OWNER, OWNER, MS);

  // Spending on the 1st and on today (both always inside the month and not in the future).
  const tx = (occurredOn: string, description: string, amount: string, categoryId: string | null) => ({
    ...base,
    id: randomUUID(),
    occurredOn,
    createdAt: createdAtStartOfHouseholdDay(occurredOn),
    description,
    amount,
    source: "manual",
    plaidAccountId: null,
    pending: false,
    categoryId,
    weeklyAllowance: false,
    monthlyAllowance: false,
    unplannedAllowance: false,
    weeklyBucket: null,
    reimbursable: false,
    debtId: null,
    isTransfer: false,
    isTransferUserOverridden: false,
    isExternalCardPayment: false,
    pfcDetailed: null,
  });
  await db.insert(transactionsTable).values([
    tx(MS, "CORNER GROCER", "-120.50", cat["Groceries"]!),
    tx(MS, "BISTRO ONE", "-45.25", cat["Dining"]!),
    tx(MS, "WAREHOUSE CLUB", "-600.00", cat["Groceries"]!),
    tx(MS, "POWER CO", "-190.00", cat["Power"]!),
    tx(MS, "LANDLORD", "-1200.00", cat["Rent"]!),
    tx(MS, "HOBBY SHOP", "-75.00", cat["Hobby"]!),
    tx(MS, "AUTO LOAN PAY", "-150.00", cat["Test Loan"]!),
    tx(MS, "EXTRA TO LOAN", "-250.00", cat["Avalanche payment"]!),
    tx(MS, "TO SAVINGS", "-500.00", cat["Transfer"]!),
    tx(MS, "PAYROLL A", "3500.00", cat["Paycheck A"]!),
    tx(TODAY, "CORNER GROCER", "-33.10", cat["Groceries"]!),
    tx(TODAY, "BISTRO TWO", "-18.40", cat["Dining"]!),
    // A refund inside the week: a credit in Groceries with a refund word; it nets the week and the day it lands.
    tx(TODAY, "REFUND CORNER GROCER", "20.00", cat["Groceries"]!),
  ]);
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});

afterAll(async () => {
  await db.delete(transactionsTable).where(eq(transactionsTable.householdId, HH));
  for (const t of [weeklySplitLinesTable, recurringItemsTable, budgetLinesTable, budgetMonthsTable, budgetCategoriesTable, debtsTable, settingsTable, avalancheSettingsTable]) {
    await db.delete(t).where(eq(t.householdId, HH));
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("GET /budget/picture", () => {
  it("refuses a month that is not YYYY-MM", async () => {
    expect((await fetch(`${baseUrl}/budget/picture?month=2026-13`)).status).toBe(400);
    expect((await fetch(`${baseUrl}/budget/picture?month=nope`)).status).toBe(400);
  });

  it("⭐ funnel: take-home, layer plans and paid-so-far are the Budget month's own figures", async () => {
    const [p, v] = [await picture(), await monthView()];
    expect(p.funnel.takeHome).toBe(v.planBySource.income.planned);
    expect(p.takeHome.amount).toBe(v.planBySource.income.planned);
    expect(p.takeHome.amount).toBe("5600.00");
    const L = Object.fromEntries(p.funnel.layers.map((l) => [l.key, l]));
    // ⭐ The layers ARE the Budget page's groups: their plans add up to the header's plan (summary.expenses.budget, every
    // expense line, hand-made envelopes included), their paid to its spent, and left over is take-home less what the month takes (max(plan, paid) per line).
    const hdr = v.summary.expenses;
    expect(p.funnel.layers.map((l) => l.key)).toEqual(["bills", "minimums", "everyday", "extra"]);
    expect(sumC(p.funnel.layers.map((l) => l.plan))).toBe(c100(hdr.budget));
    expect(p.funnel.planTotal).toBe(hdr.budget);
    expect(sumC(p.funnel.layers.map((l) => l.paid))).toBe(c100(hdr.actual));
    const takeC = p.lines.reduce((t, l) => t + Math.max(c100(l.plan), c100(l.actual)), 0);
    expect(c100(p.funnel.leftOver)).toBe(c100(v.planBySource.income.planned) - takeC);
    // Everyday = Budget's Everyday group: the weekly lines AND the hand-made, non-weekly ones (Hobby, Rainy day).
    const budgetEveryday = envelopesFromLines(v.lines, weeklyCategoryIdsOf(v.lines, weeklyItemId)).filter((e) => e.group === "everyday");
    expect(c100(L.everyday!.plan)).toBe(sumC(budgetEveryday.map((e) => e.plan as string)));
    expect(c100(L.everyday!.paid)).toBe(sumC(budgetEveryday.map((e) => e.spent as string)));
    // A non-weekly Everyday line with a plan and a spend is in the layer (Hobby: 40 planned, 75 spent).
    expect(p.lines.find((l) => l.name === "Hobby")!.group).toBe("everyday");
    expect(c100(L.everyday!.plan)).toBeGreaterThanOrEqual(c100("140.00"));
    // The debt group is the two debt layers together.
    expect(c100(L.minimums!.plan) + c100(L.extra!.plan)).toBe(c100(v.planBySource.debts.planned));
    expect(c100(L.minimums!.paid) + c100(L.extra!.paid)).toBe(c100(v.planBySource.debts.actual));
    // ⭐ The layer pop-up lists exactly the layer's lines: pieces add up to the layer, plan and paid.
    for (const layer of p.funnel.layers) {
      const r = await fetch(`${baseUrl}/budget/picture/layer-lines?month=${MS.slice(0, 7)}&layer=${layer.key}`);
      expect(r.status).toBe(200);
      const body = (await r.json()) as { plan: string; paid: string; count: number; pieces: Array<{ plan: string; paid: string }> };
      expect(body.plan, layer.key).toBe(layer.plan);
      expect(body.paid, layer.key).toBe(layer.paid);
      expect(sumC(body.pieces.map((x) => x.plan)), layer.key).toBe(c100(layer.plan));
      expect(sumC(body.pieces.map((x) => x.paid)), layer.key).toBe(c100(layer.paid));
      expect(body.count).toBe(layer.lineCount);
    }
    // Known figures of the seeded month.
    expect(L.bills!.plan).toBe("1440.00");
    expect(L.minimums!.plan).toBe("150.00");
    expect(L.extra!.plan).toBe("200.00");
    expect(L.bills!.paid).toBe("1390.00");
    expect(L.extra!.paid).toBe("250.00");
    // Over is line by line: Power alone is over (190 against 180), so the bills layer is over by 10 even though the layer as a whole
    // is under its plan (1390 of 1440). The layers' overs add up to the Boxes' own total (the lines that are over, by the lines' own over).
    expect(L.bills!.over).toBe("10.00");
    expect(L.minimums!.over).toBe("0.00");
    expect(L.extra!.over).toBe("0.00");
    const boxesOver = p.lines.filter((l) => c100(l.actual) > 0 && c100(l.over) > 0).reduce((t, l) => t + c100(l.over), 0);
    expect(sumC(p.funnel.layers.map((l) => l.over))).toBe(boxesOver);
    // Left after each layer is take-home less the takes so far (each line: the larger of its plan and paid); the last is the left over.
    const takeOf = (key: string) => p.lines.filter((l) => l.group === (key === "bills" ? "bills" : key === "everyday" ? "everyday" : "cards") && (key === "extra" ? l.extraToDebt : key === "minimums" ? !l.extraToDebt : true)).reduce((t, l) => t + Math.max(c100(l.plan), c100(l.actual)), 0);
    expect(c100(L.bills!.leftAfter)).toBe(c100(p.funnel.takeHome) - takeOf("bills"));
    expect(c100(L.extra!.leftAfter)).toBe(c100(p.funnel.takeHome) - takeOf("bills") - takeOf("minimums") - takeOf("everyday") - takeOf("extra"));
    expect(L.extra!.leftAfter).toBe(p.funnel.leftOver);
    expect(c100(p.funnel.leftOver)).toBe(c100(p.funnel.takeHome) - takeC);
    expect(p.funnel.toCardsAndLoans).toBe("350.00");
  });

  it("⭐ take-home leaves out what the Budget leaves out: transfers and excluded categories never appear", async () => {
    const p = await picture();
    expect(p.lines.find((l) => l.name === "Transfer")).toBeUndefined();
    expect(p.takeHome.paychecks.map((x) => [x.name, x.amount])).toEqual([
      ["Paycheck A", "3500.00"],
      ["Paycheck B", "2100.00"],
    ]);
    expect(sumC(p.takeHome.paychecks.map((x) => x.amount))).toBe(c100(p.takeHome.amount));
  });

  it("⭐ boxes: the lines are the month view's lines, plan and spent, with the one over rule", async () => {
    const [p, v] = [await picture(), await monthView()];
    const spendLines = v.lines.filter((l) => l.kind !== "income" && l.planSource !== "income");
    expect(p.lines.map((l) => l.categoryId).sort()).toEqual(spendLines.map((l) => l.categoryId).sort());
    for (const l of p.lines) {
      const src = spendLines.find((x) => x.categoryId === l.categoryId)!;
      expect(l.plan).toBe(Number(src.plannedAmount).toFixed(2));
      expect(l.actual).toBe(Number(src.actualAmount).toFixed(2));
    }
    const over = Object.fromEntries(p.lines.map((l) => [l.name, l.over]));
    expect(over["Power"]).toBe("10.00");
    expect(over["Hobby"]).toBe("35.00");
    expect(over["Avalanche payment"]).toBe("0.00");
    expect(over["Rent"]).toBe("0.00");
    // Every expense line is in the plan, a hand-made envelope included (the Budget header counts it).
    expect(p.lines.find((l) => l.name === "Hobby")!.inPlan).toBe(true);
    expect(p.lines.find((l) => l.name === "Rent")!.inPlan).toBe(true);
  });

  it("⭐ calendar: Sun to Sat weeks, week totals are the spine's week for the weekly lines, days add up", async () => {
    const p = await picture();
    expect(p.calendar.weeklyAmount).toBe("100.00");
    const first = weekBounds(MONTH.start).start;
    const last = weekBounds(MONTH.end).end;
    expect(p.calendar.weeks[0]!.start).toBe(first);
    expect(p.calendar.weeks[p.calendar.weeks.length - 1]!.end).toBe(last);
    expect(new Date(`${first}T00:00:00Z`).getUTCDay()).toBe(0);
    for (const w of p.calendar.weeks) {
      expect(w.days.length).toBe(7);
      expect(w.days[0]!.date).toBe(w.start);
      expect(w.days[6]!.date).toBe(w.end);
      if (w.start > TODAY) {
        expect(w.total).toBeNull();
        continue;
      }
      const facts = await buildSpendingFacts(HH, w.start, w.end);
      const wk = facts.byCategory.filter((c) => c.categoryId === cat["Groceries"] || c.categoryId === cat["Dining"] || c.categoryId === cat["Weekly pool"]);
      expect(w.total).toBe((wk.reduce((t, c) => t + Math.round(c.total * 100), 0) / 100).toFixed(2));
      expect(sumC(w.days.map((d) => d.spend ?? "0"))).toBe(c100(w.total!));
      expect(w.diff).toBe(((c100(w.total!) - 10000) / 100).toFixed(2));
      for (const d of w.days) if (d.date > TODAY) expect(d.spend).toBeNull();
    }
    // The seeded spending: 120.50 + 45.25 + 600.00 on the 1st, 33.10 + 18.40 less a 20.00 refund today; other categories never count.
    const all = p.calendar.weeks.flatMap((w) => w.days);
    const dayOf = (d: string) => all.find((x) => x.date === d)!.spend;
    if (MS === TODAY) expect(dayOf(MS)).toBe("797.25");
    else {
      expect(dayOf(MS)).toBe("765.75");
      expect(dayOf(TODAY)).toBe("31.50");
    }
    expect(all.filter((d) => d.inMonth).length).toBe(Number(MONTH.end.slice(8)));
    expect(addDaysISO(MS, 0)).toBe(MS);
  });

  it("⭐ calendar foots with a refund in the week: the days add up to the week total, which is the weekly figure net of refunds", async () => {
    const p = await picture();
    const wk = p.calendar.weeks.find((w) => w.start <= TODAY && TODAY <= w.end)!;
    const facts = await buildSpendingFacts(HH, wk.start, wk.end);
    const weeklyIds = new Set([cat["Groceries"], cat["Dining"], cat["Weekly pool"]]);
    const budgetWeekC = facts.byCategory.filter((c) => weeklyIds.has(c.categoryId)).reduce((t, c) => t + Math.round(c.total * 100), 0);
    // The refund is netted in (without it the week would be 20.00 higher).
    expect(facts.refunds.total).toBeGreaterThanOrEqual(20);
    expect(sumC(wk.days.map((d) => d.spend ?? "0"))).toBe(c100(wk.total!));
    expect(c100(wk.total!)).toBe(budgetWeekC);
    // And so for every started week.
    for (const w of p.calendar.weeks.filter((x) => x.started)) expect(sumC(w.days.map((d) => d.spend ?? "0"))).toBe(c100(w.total!));
  });

  it("⭐ groups: every funnel layer's plan is the River's group of the same name, line by line (Budget's own groups)", async () => {
    const p = await picture();
    const inPlan = p.lines.filter((l) => l.inPlan);
    const planOf = (pred: (l: (typeof inPlan)[number]) => boolean) => sumC(inPlan.filter(pred).map((l) => l.plan));
    const L = Object.fromEntries(p.funnel.layers.map((l) => [l.key, l]));
    expect(p.funnel.layers.map((l) => l.key)).toEqual(["bills", "minimums", "everyday", "extra"]);
    expect(c100(L.bills!.plan)).toBe(planOf((l) => !l.extraToDebt && l.group === "bills"));
    expect(c100(L.minimums!.plan)).toBe(planOf((l) => !l.extraToDebt && l.group === "cards"));
    expect(c100(L.everyday!.plan)).toBe(planOf((l) => !l.extraToDebt && l.group === "everyday"));
    expect(c100(L.extra!.plan)).toBe(planOf((l) => l.extraToDebt));
    // The picker's rule: housing lines are Bills, the weekly pool's lines are Weekly, debts are Cards and loans.
    const g = Object.fromEntries(p.lines.map((l) => [l.name, l.group]));
    expect(g["Rent"]).toBe("bills");
    expect(g["Groceries"]).toBe("everyday");
    expect(g["Test Loan"]).toBe("cards");
    expect(g["Avalanche payment"]).toBe("cards");
    expect(g["Hobby"]).toBe("everyday");
    // Budget's own grouping puts a savings line with its backing (no bill behind it: Everyday): the card reads the same.
    expect(g["Rainy day"]).toBe("everyday");
  });

  it("⭐ one grouping: every line's group in the picture is its group on the Budget page and in the picker", async () => {
    const p = await picture();
    const view = await monthView();
    const split = (await (await fetch(`${baseUrl}/budget/weekly-split`)).json()) as { itemId?: string | null };
    const cats = await db.select().from(budgetCategoriesTable).where(eq(budgetCategoriesTable.householdId, HH));
    const weekly = weeklyCategoryIdsOf(view.lines, split.itemId ?? weeklyItemId);
    // The Budget page: its envelope groups (Bills / Everyday / Debt payments), the weekly lines shown under Everyday.
    const budgetPage = new Map(envelopesFromLines(view.lines, weekly).map((e) => [e.id, e.group]));
    const budgetGroups = budgetGroupsOf(view.lines, split.itemId ?? weeklyItemId);
    const asPicker = { bills: "bills", everyday: "everyday", debt: "cards" } as const;
    expect(p.lines.length).toBeGreaterThan(5);
    for (const l of p.lines) {
      const c = cats.find((x) => x.id === l.categoryId)!;
      // The picker's group for the same category (the shared function the web picker calls).
      const picker = categoryGroupOf(c, weekly, budgetGroups);
      // The picker keeps the weekly lines in a group of their own; everywhere else it agrees.
      if (!weekly.has(l.categoryId)) expect(l.group, l.name).toBe(picker);
      // The picture reads Budget's own group, the weekly lines under Everyday.
      expect(l.group, l.name).toBe(asPicker[budgetPage.get(l.categoryId)!]);
    }
    for (const id of weekly) expect(p.lines.find((l) => l.categoryId === id)!.group).toBe("everyday");
  });
});
