// ⭐ (2026-12-19) A row FILED on a spending line counts as spending, whatever its raw bank string says.
// Rule 9b (bank noise) now judges only a row that is not filed on a spending line. One seeded household with
// invented merchants and figures; every page that shows a spending figure must agree to the cent:
//   - the Budget month's expense actual and its Groceries line,
//   - household spending to date (and the month reconciliation, which must still close with unexplained 0),
//   - the weekly figure: spending facts by category, the Budget picture's calendar week, the Watch week lines.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";

const OWNER = `filed-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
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
  avalancheSettingsTable,
  budgetCategoriesTable,
  budgetLinesTable,
  budgetMonthsTable,
  debtsTable,
  recurringItemsTable,
  settingsTable,
  transactionsTable,
  weeklySplitLinesTable,
} from "@workspace/db";
import { monthBounds, weekBounds } from "@workspace/avalanche-core";
import budgetRouter, { prepareBudgetMonth } from "../routes/budget";
import budgetPictureRouter from "../routes/budgetPicture";
import { buildSpendingFacts } from "../lib/spendingFacts";
import { computeCashSignalDetailed } from "../lib/cashSignal";
import { loadWatchFacts } from "../monitor/watchFacts";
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
let server: Server;
let baseUrl = "";

const TODAY = householdTodayISO();
const MONTH = monthBounds(TODAY);
const MS = MONTH.start;
const WEEK = weekBounds(TODAY);
const cat: Record<string, string> = {};

const c100 = (s: string | number) => Math.round(Number(s) * 100);
const sumC = (xs: string[]) => xs.reduce((t, x) => t + c100(x), 0);

type Recon = { budgetActual: string; householdSpendToDate: string; terms: Record<string, string>; unexplained: string };
type MonthView = {
  summary: { expenses: { actual: string } };
  lines: Array<{ categoryId: string; actualAmount: string }>;
  spendingReconciliation: Recon;
};
type Picture = { calendar: { weeks: Array<{ start: string; end: string; started: boolean; total: string | null; days: Array<{ date: string; spend: string | null }> }> } };

// The seeded rows, all dated today (inside the month and the week, never in the future).
//   plain, on weekly lines ............ 33.10 Groceries + 18.40 Dining
//   FILED noise, on a weekly line ..... 64.25 Groceries  "WALLET PURCHASE BIGSTORE WEB ID: X1"
//   FILED noise, on a monthly line .... 80.00 Rent       "ONLINE TRANSFER HOMESTORE"
//   noise, no category ................ 500.00           bank noise: still not spending
//   debt payment, card payment ........ 150.00 / 200.00  still not spending
const FILED_NOISE_WEEKLY = 6425;
const FILED_NOISE_MONTHLY = 8000;
const FILED_NOISE = FILED_NOISE_WEEKLY + FILED_NOISE_MONTHLY;
const PLAIN = 3310 + 1840;
// What the figures were BEFORE this change: the filed noise rows were left out of every spending figure.
const LEGACY_HOUSEHOLD_SPEND = PLAIN;
const BUDGET_ACTUAL = 3310 + 1840 + FILED_NOISE + 15000 + 20000; // every row on an expense line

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
  await mk("Rent", "expense", "manual", "Housing & Utilities");
  await mk("Groceries", "expense", "manual", "Everyday");
  await mk("Dining", "expense", "manual", "Everyday");
  await mk("Weekly pool", "expense", "manual", "Everyday");
  await mk("Uncategorized", "expense", "manual", "Uncategorized", { excludeFromBudget: true });
  const [debt] = await db.insert(debtsTable).values({ ...base, name: "Test Loan", balance: "5000.00", minPayment: "150.00" }).returning({ id: debtsTable.id });
  await mk("Test Loan", "expense", "auto_debts", "Debts", { debtId: debt!.id });

  await db.insert(recurringItemsTable).values({ ...base, name: "Rent bill", kind: "bill", amount: "1200.00", frequency: "monthly", dayOfMonth: 5, categoryId: cat["Rent"]! });
  const [item] = await db
    .insert(recurringItemsTable)
    .values({ ...base, name: "Weekly everyday", kind: "bill", amount: "100.00", frequency: "weekly", anchorDate: "2026-06-06", categoryId: cat["Weekly pool"]! })
    .returning({ id: recurringItemsTable.id });
  const prefs = { budgetMay2026AmountsV1: true, everydayHooks: { weekly: { recurringItemId: item!.id } } };
  await db.insert(settingsTable).values({ userId: OWNER, householdId: HH, preferences: prefs }).onConflictDoUpdate({ target: settingsTable.userId, set: { preferences: prefs } });
  await db.insert(weeklySplitLinesTable).values([
    { householdId: HH, categoryId: cat["Groceries"]!, amount: "60.00", effectiveFrom: "2026-06-01" },
    { householdId: HH, categoryId: cat["Dining"]!, amount: "40.00", effectiveFrom: "2026-06-01" },
  ]);
  await db.insert(budgetLinesTable).values({ ...base, monthStart: MS, categoryId: cat["Paycheck A"]!, plannedAmount: "3500.00" });
  await db.insert(avalancheSettingsTable).values({ userId: OWNER, householdId: HH, manualExtra: "0.00" });
  await prepareBudgetMonth(HH, OWNER, OWNER, MS);

  const tx = (description: string, amount: string, categoryId: string | null, extra: Record<string, unknown> = {}) => ({
    ...base,
    id: randomUUID(),
    occurredOn: TODAY,
    createdAt: createdAtStartOfHouseholdDay(TODAY),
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
    ...extra,
  });
  await db.insert(transactionsTable).values([
    tx("CORNER GROCER", "-33.10", cat["Groceries"]!),
    tx("BISTRO TWO", "-18.40", cat["Dining"]!),
    tx("WALLET PURCHASE BIGSTORE WEB ID: X1", "-64.25", cat["Groceries"]!),
    tx("ONLINE TRANSFER HOMESTORE", "-80.00", cat["Rent"]!),
    tx("ONLINE TRANSFER TO SAV 9", "-500.00", null),
    tx("ACH PMT TEST LOAN WEB ID: 77", "-150.00", cat["Test Loan"]!, { debtId: debt!.id }),
    tx("AMEX EPAYMENT ACH PMT", "-200.00", cat["Rent"]!, { isExternalCardPayment: true }),
    tx("TO SAVINGS WEB ID: 5", "-300.00", cat["Rent"]!, { isTransfer: true }),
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

const monthView = async (): Promise<MonthView> => (await (await fetch(`${baseUrl}/budget/months/${MS}`)).json()) as MonthView;

describe("a row filed on a spending line counts, whatever its bank string says", () => {
  it("⭐ the month reconciliation: budget actual unchanged, household spend rises by the filed noise rows, bankNoise 0, unexplained 0", async () => {
    const v = await monthView();
    const r = v.spendingReconciliation;
    // The Budget counts every row on an expense line, noise or not: the same figure as before the change.
    expect(c100(v.summary.expenses.actual)).toBe(BUDGET_ACTUAL);
    expect(c100(r.budgetActual)).toBe(BUDGET_ACTUAL);
    // Household spend = the old figure + exactly the filed noise rows.
    expect(c100(r.householdSpendToDate)).toBe(LEGACY_HOUSEHOLD_SPEND + FILED_NOISE);
    // The old bankNoise term held those rows; now nothing on an expense line is bank noise.
    expect(c100(r.terms.bankNoise!)).toBe(0);
    expect(c100(r.terms.debtPayments!)).toBe(15000);
    expect(c100(r.terms.cardPayments!)).toBe(20000);
    expect(r.unexplained).toBe("0.00");
    const t = r.terms;
    const explained =
      c100(t.futureDated!) + c100(t.cardPayments!) + c100(t.debtPayments!) + c100(t.excludedNames!) + c100(t.bankNoise!) +
      c100(t.splitsOutsideLines!) - c100(t.uncategorized!) - c100(t.parkedUncategorized!) + c100(t.refundsNetted!);
    expect(explained).toBe(c100(r.budgetActual) - c100(r.householdSpendToDate));
    // The facts the spine reads agree.
    const facts = await buildSpendingFacts(HH, MS, TODAY);
    expect(c100(facts.householdSpend.total)).toBe(c100(r.householdSpendToDate));
  });

  it("⭐ the weekly figure: spending facts, Budget line, Budget picture calendar and Watch all include it, and the days foot", async () => {
    const weekly = [cat["Groceries"], cat["Dining"], cat["Weekly pool"]];
    const facts = await buildSpendingFacts(HH, WEEK.start, WEEK.end);
    const byCat = Object.fromEntries(facts.byCategory.map((c) => [c.categoryId, Math.round(c.total * 100)]));
    expect(byCat[cat["Groceries"]!]).toBe(3310 + FILED_NOISE_WEEKLY);
    expect(byCat[cat["Dining"]!]).toBe(1840);
    const weekTotal = weekly.reduce((t, id) => t + (byCat[id!] ?? 0), 0);
    expect(weekTotal).toBe(3310 + 1840 + FILED_NOISE_WEEKLY);

    // The Budget page's Groceries line counts the same dollars.
    const v = await monthView();
    expect(c100(v.lines.find((l) => l.categoryId === cat["Groceries"])!.actualAmount)).toBe(byCat[cat["Groceries"]!]);

    // The Budget picture's calendar week for today.
    const p = (await (await fetch(`${baseUrl}/budget/picture?month=${MS.slice(0, 7)}`)).json()) as Picture;
    const wk = p.calendar.weeks.find((w) => w.start <= TODAY && TODAY <= w.end)!;
    expect(c100(wk.total!)).toBe(weekTotal);
    // The days foot to the week total to the cent.
    expect(sumC(wk.days.map((d) => d.spend ?? "0"))).toBe(c100(wk.total!));
    expect(c100(wk.days.find((d) => d.date === TODAY)!.spend!)).toBe(weekTotal);

    // Watch: the week's lines (what the weekly detectors read) add up to the same total.
    const cash = await computeCashSignalDetailed(HH, OWNER, { horizonDays: 30 });
    const watch = await loadWatchFacts({ householdId: HH, ownerUserId: OWNER, todayISO: TODAY, cash });
    expect(watch.week.lines).not.toBeNull();
    const watchWeek = watch.week.lines!.reduce((t, l) => t + Math.round(l.spent * 100), 0);
    expect(watchWeek).toBe(weekTotal);
    expect(Math.round(watch.week.lines!.find((l) => l.categoryId === cat["Groceries"])!.spent * 100)).toBe(3310 + FILED_NOISE_WEEKLY);
  });
});
