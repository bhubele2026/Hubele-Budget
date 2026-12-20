// ⭐ (F2 item 4) The Bills page's "Bills" and "Weekly" chips against Budget's Bills group, on an invented household.
//
// The page's Bills chip is GET /bills/summary `monthly.billsExWeekly`; "Weekly" is `monthly.weekly`; `monthly.bills`
// still holds both (nothing downstream changed). Budget's Bills group is the month view's lines whose plan source is
// "bills", less the categories the weekly amount feeds (they sit under Everyday): `summarizeEnvelopes`' bills plan.
// Each test below makes ONE kind of line and says whether the two agree. They agree only when every bill has a budget
// category, none is linked to a debt, no line is pinned and no weekly-fed category holds a plain bill.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { and, eq } from "drizzle-orm";

const OWNER = `bcb-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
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
  budgetMonthsTable,
  debtsTable,
  recurringItemsTable,
  settingsTable,
  weeklySplitLinesTable,
} from "@workspace/db";
import { envelopesFromLines, monthBounds, summarizeEnvelopes, weeklyCategoryIdsOf } from "@workspace/avalanche-core";
import { GetBillsSummaryResponse } from "@workspace/api-zod";
import budgetRouter, { prepareBudgetMonth } from "../routes/budget";
import billsRouter from "../routes/bills";
import { householdTodayISO } from "../lib/householdClock";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
app.use(budgetRouter);
app.use(billsRouter);
let server: Server;
let baseUrl = "";

const MS = monthBounds(householdTodayISO()).start;
const cat: Record<string, string> = {};
let weeklyItemId = "";
let debtId = "";
const base = () => ({ userId: OWNER, householdId: HH });
const c100 = (n: number | string) => Math.round(Number(n) * 100);

type Summary = { monthly: { bills: string; weekly: string; billsExWeekly: string; debtMin: string } };
const chips = async () => {
  const r = await fetch(`${baseUrl}/bills/summary?month=${MS}`);
  const body = await r.json();
  expect(() => GetBillsSummaryResponse.parse(body)).not.toThrow();
  return (body as Summary).monthly;
};
/** Budget's Bills group plan, the way the Budget page reads it (cents). */
const budgetBillsPlan = async (): Promise<number> => {
  await prepareBudgetMonth(HH, OWNER, OWNER, MS);
  const view = (await (await fetch(`${baseUrl}/budget/months/${MS}`)).json()) as { lines: Parameters<typeof envelopesFromLines>[0] };
  const group = summarizeEnvelopes(envelopesFromLines(view.lines, weeklyCategoryIdsOf(view.lines, weeklyItemId))).groups.find((g) => g.group === "bills")!;
  return c100(group.plan);
};

const addBill = async (name: string, amount: string, categoryId: string | null, extra: Record<string, unknown> = {}) => {
  const [r] = await db
    .insert(recurringItemsTable)
    .values({ ...base(), name, kind: "bill", amount, frequency: "monthly", dayOfMonth: 5, categoryId, ...extra })
    .returning({ id: recurringItemsTable.id });
  return r!.id;
};
const drop = (id: string) => db.delete(recurringItemsTable).where(eq(recurringItemsTable.id, id));

beforeAll(async () => {
  HH = (await createTestHousehold(OWNER)).householdId;
  const mk = async (name: string, kind: string, sourceKind: string, groupName: string) => {
    const [row] = await db
      .insert(budgetCategoriesTable)
      .values({ ...base(), name, kind, sourceKind, groupName, sortOrder: Object.keys(cat).length + 1 })
      .returning({ id: budgetCategoriesTable.id });
    cat[name] = row!.id;
  };
  await mk("Paycheck", "income", "manual", "Income");
  await mk("Rent", "expense", "manual", "Housing");
  await mk("Power", "expense", "manual", "Housing");
  await mk("Phone", "expense", "manual", "Housing");
  await mk("Weekly pool", "expense", "manual", "Everyday");
  await mk("Groceries", "expense", "manual", "Everyday");
  const [d] = await db.insert(debtsTable).values({ ...base(), name: "Test Loan", balance: "5000.00", minPayment: "150.00" }).returning({ id: debtsTable.id });
  debtId = d!.id;
  await addBill("Rent bill", "1200.00", cat["Rent"]!);
  await addBill("Power bill", "180.00", cat["Power"]!);
  await addBill("Phone bill", "60.00", cat["Phone"]!);
  const [w] = await db
    .insert(recurringItemsTable)
    .values({ ...base(), name: "Weekly everyday", kind: "bill", amount: "100.00", frequency: "weekly", anchorDate: "2026-06-06", categoryId: cat["Weekly pool"]! })
    .returning({ id: recurringItemsTable.id });
  weeklyItemId = w!.id;
  const prefs = { budgetMay2026AmountsV1: true, everydayHooks: { weekly: { recurringItemId: weeklyItemId } } };
  await db.insert(settingsTable).values({ userId: OWNER, householdId: HH, preferences: prefs }).onConflictDoUpdate({ target: settingsTable.userId, set: { preferences: prefs } });
  await db.insert(budgetLinesTable).values({ ...base(), monthStart: MS, categoryId: cat["Paycheck"]!, plannedAmount: "3000.00" });
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});

afterAll(async () => {
  for (const t of [weeklySplitLinesTable, recurringItemsTable, budgetLinesTable, budgetMonthsTable, budgetCategoriesTable, debtsTable, settingsTable]) {
    await db.delete(t).where(eq(t.householdId, HH));
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("(F2 item 4) the Bills chip leaves the weekly withdrawals to their own chip", () => {
  it("Weekly is the weekly item's withdrawals; Bills is the rest; the old total is still their sum", async () => {
    const m = await chips();
    const weekly = c100(m.weekly);
    expect(weekly).toBeGreaterThan(0);
    expect(weekly % 10000).toBe(0); // a $100 item: whole withdrawals
    expect(c100(m.billsExWeekly)).toBe(144000); // rent + power + phone, none of the weekly item
    expect(c100(m.bills)).toBe(c100(m.billsExWeekly) + weekly); // `bills` itself is unchanged
  });

  it("with no weekly hook set, Weekly is 0 and Bills is the old figure", async () => {
    const [row] = await db.select({ p: settingsTable.preferences }).from(settingsTable).where(eq(settingsTable.userId, OWNER));
    try {
      await db.update(settingsTable).set({ preferences: {} }).where(eq(settingsTable.userId, OWNER));
      const m = await chips();
      expect(c100(m.weekly)).toBe(0);
      expect(c100(m.billsExWeekly)).toBe(c100(m.bills));
    } finally {
      await db.update(settingsTable).set({ preferences: row!.p }).where(eq(settingsTable.userId, OWNER));
    }
  });
});

describe("(F2 item 4) does Bills still differ from Budget's Bills plan? Only by these kinds of line", () => {
  it("a clean household: every bill has a budget category, no debt link, no pin: they are equal", async () => {
    const m = await chips();
    expect(c100(m.billsExWeekly)).toBe(await budgetBillsPlan());
  });

  it("a bill with no category is in the chip and not in Budget (the chip is higher by that bill)", async () => {
    const id = await addBill("Unfiled bill", "25.00", null);
    try {
      const m = await chips();
      expect(c100(m.billsExWeekly) - (await budgetBillsPlan())).toBe(2500);
    } finally {
      await drop(id);
    }
  });

  it("a bill linked to a debt is under the Debt chip, not Bills, but Budget counts it in its category (the chip is lower)", async () => {
    const id = await addBill("Loan bill", "150.00", cat["Phone"]!, { debtId });
    try {
      const m = await chips();
      expect(c100(m.billsExWeekly) - (await budgetBillsPlan())).toBe(-15000);
      expect(c100(m.debtMin)).toBeGreaterThan(0);
    } finally {
      await drop(id);
    }
  });

  it("a pinned Budget line holds its typed amount while the chip stays live", async () => {
    const power = and(eq(budgetLinesTable.householdId, HH), eq(budgetLinesTable.categoryId, cat["Power"]!), eq(budgetLinesTable.monthStart, MS));
    await db.delete(budgetLinesTable).where(power);
    await db.insert(budgetLinesTable).values({ ...base(), monthStart: MS, categoryId: cat["Power"]!, plannedAmount: "200.00", pinned: true });
    try {
      const m = await chips();
      expect(c100(m.billsExWeekly) - (await budgetBillsPlan())).toBe(18000 - 20000);
    } finally {
      await db.delete(budgetLinesTable).where(power);
    }
  });

  it("a plain bill in a category the weekly amount feeds is in the chip, but Budget moves the whole category to Everyday", async () => {
    await db.insert(weeklySplitLinesTable).values([
      { householdId: HH, categoryId: cat["Groceries"]!, amount: "60.00", effectiveFrom: "2026-06-01" },
      { householdId: HH, categoryId: cat["Weekly pool"]!, amount: "40.00", effectiveFrom: "2026-06-01" },
    ]);
    const id = await addBill("Meal kit", "30.00", cat["Groceries"]!);
    try {
      const m = await chips();
      expect(c100(m.billsExWeekly) - (await budgetBillsPlan())).toBe(3000);
    } finally {
      await drop(id);
      await db.delete(weeklySplitLinesTable).where(eq(weeklySplitLinesTable.householdId, HH));
    }
  });
});
