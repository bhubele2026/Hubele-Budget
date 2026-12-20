// ⭐ A credit card is not a budget. A bank payment filed on the debt line of a card H2 already reads (linked to Plaid)
// counts on no Budget line: the card's purchases are already rows on their own lines. A loan, and a card that is NOT
// linked, keep counting (the payment is the only record H2 has). One made-up household (clickIn2Scenario) plus three debts.
// Everything that reads the month must agree to the cent: the lines, the headline Spent, the rows behind them, the reconciliation.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import express from "express";
import { and, eq } from "drizzle-orm";

const OWNER = `bcp-${process.pid}-${randomUUID().slice(0, 8)}`;
let HH = "";
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string }, _res: unknown, next: () => void) => {
    req.userId = OWNER;
    req.actualUserId = OWNER;
    req.householdId = HH;
    req.householdOwnerId = OWNER;
    next();
  },
}));

import { db, budgetCategoriesTable, debtsTable, plaidAccountsTable, transactionsTable } from "@workspace/db";
import budgetRouter, { prepareBudgetMonth } from "../routes/budget";
import clickInRowsRouter from "../routes/clickInRows";
import budgetPictureRouter from "../routes/budgetPicture";
import { budgetExcludedCategoryIds } from "../lib/budgetActuals";
import { NOW, MS, cleanupClickIn2, seedClickIn2, type ClickIn2Scenario } from "./_helpers/clickIn2Scenario";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
for (const r of [budgetRouter, clickInRowsRouter, budgetPictureRouter]) app.use(r);
let server: Server;
let baseUrl = "";
let s: ClickIn2Scenario;

/* eslint-disable @typescript-eslint/no-explicit-any */
const get = async (path: string): Promise<any> => {
  const r = await fetch(`${baseUrl}${path}`);
  if (r.status !== 200) throw new Error(`GET ${path} -> ${r.status} ${JSON.stringify(await r.json())}`);
  return r.json();
};
const c = (v: string | number) => Math.round(Number(v) * 100);
const month = () => get(`/budget/months/${MS}`);
const line = (v: any, name: string) => v.lines.find((l: any) => l.categoryName === name);
const rowsOf = (qs: string) => get(`/budget/months/${MS}/rows?${qs}`);

let before: any;
const catOfDebt: Record<string, string> = {};

beforeAll(async () => {
  vi.setSystemTime(NOW);
  s = await seedClickIn2(OWNER);
  HH = s.householdId;
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  before = await month();

  const base = { userId: OWNER, householdId: HH };
  const [item] = await db.select({ id: plaidAccountsTable.itemId }).from(plaidAccountsTable).where(eq(plaidAccountsTable.householdId, HH)).limit(1);
  const [linkedAcct] = await db
    .insert(plaidAccountsTable)
    .values({ ...base, itemId: item!.id, accountId: `bcp-linked-${randomUUID().slice(0, 8)}`, name: "Linked card", mask: "0001", type: "credit", subtype: "credit card" })
    .returning({ id: plaidAccountsTable.id });
  const mkDebt = async (name: string, type: string, plaidAccountId: string | null) => {
    const [d] = await db.insert(debtsTable).values({ ...base, name, type, balance: "1000.00", minPayment: "25.00", plaidAccountId }).returning({ id: debtsTable.id });
    return d!.id;
  };
  const linked = await mkDebt("Linked Card", "credit_card", linkedAcct!.id);
  const unlinked = await mkDebt("Unlinked Card", "credit_card", null);
  const loan = await mkDebt("Made Up Loan", "loan", null);
  await prepareBudgetMonth(HH, OWNER, OWNER, MS);
  for (const [name, id] of [["Linked Card", linked], ["Unlinked Card", unlinked], ["Made Up Loan", loan]] as const) {
    const [cat] = await db.select({ id: budgetCategoriesTable.id }).from(budgetCategoriesTable).where(and(eq(budgetCategoriesTable.householdId, HH), eq(budgetCategoriesTable.debtId, id)));
    catOfDebt[name] = cat!.id;
  }

  const row = (on: string, description: string, amount: string, categoryId: string, extra: Record<string, unknown> = {}) => ({
    ...base,
    id: randomUUID(),
    occurredOn: on,
    createdAt: new Date(`${on}T15:00:00Z`),
    description,
    amount,
    source: "plaid:firstbank",
    plaidAccountId: s.acct.checking,
    pending: false,
    categoryId,
    isTransfer: false,
    isTransferUserOverridden: false,
    isExternalCardPayment: false,
    pfcPrimary: "LOAN_PAYMENTS",
    pfcDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT",
    ...extra,
  });
  await db.insert(transactionsTable).values([
    row("2026-12-07", "LINKED CARD PAYMENT", "-300.00", catOfDebt["Linked Card"]!),
    row("2026-12-08", "UNLINKED CARD PAYMENT", "-200.00", catOfDebt["Unlinked Card"]!),
    row("2026-12-09", "MADE UP LOAN PAYMENT", "-150.00", catOfDebt["Made Up Loan"]!, { pfcDetailed: "LOAN_PAYMENTS_PERSONAL_LOAN_PAYMENT" }),
    // A bank payment to a card, filed on an ordinary line: the spending rule reads it as a card payment, the Budget has always counted it.
    row("2026-12-10", "AMERICAN EXPRESS ACH PMT 0001", "-80.00", s.cat["Household"]!),
  ]);
});
afterAll(async () => {
  await db.delete(transactionsTable).where(eq(transactionsTable.householdId, HH));
  await db.delete(debtsTable).where(eq(debtsTable.householdId, HH));
  await cleanupClickIn2(s);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("a payment to a card H2 already reads is not spending", () => {
  it("the one predicate: linked credit card only, by its debt line", () => {
    const cats = [
      { id: "a", debtId: "d1", sourceKind: "auto_debts" },
      { id: "b", debtId: "d2", sourceKind: "auto_debts" },
      { id: "c", debtId: "d3", sourceKind: "auto_debts" },
      { id: "d", debtId: null, sourceKind: "manual" },
    ];
    const debts = [
      { id: "d1", type: "credit_card", plaidAccountId: "p1" },
      { id: "d2", type: "credit_card", plaidAccountId: null },
      { id: "d3", type: "loan", plaidAccountId: "p2" },
    ];
    expect([...budgetExcludedCategoryIds(cats, debts)]).toEqual(["a"]);
  });

  it("the linked card's line stays with actual 0 and its plan untouched; unlinked card and loan count as before", async () => {
    const v = await month();
    expect(line(v, "Linked Card").actualAmount).toBe("0.00");
    expect(line(v, "Linked Card").plannedAmount).toBe(line(before, "Linked Card")?.plannedAmount ?? "25.00");
    expect(line(v, "Unlinked Card").actualAmount).toBe("200.00");
    expect(line(v, "Made Up Loan").actualAmount).toBe("150.00");
    expect(line(v, "Household").actualAmount).toBe("155.00"); // 75 + the 80 filed on an ordinary line (still counts)
  });

  it("month spent = the base month + unlinked 200 + loan 150 + ordinary-line 80; the 300 is in no figure", async () => {
    const v = await month();
    expect(c(v.summary.expenses.actual)).toBe(c(before.summary.expenses.actual) + 43000);
    expect(c(v.summary.expenses.actual)).toBe(v.lines.filter((l: any) => l.kind !== "income").reduce((t: number, l: any) => t + c(l.actualAmount), 0));
  });

  it("the reconciliation ties: the 300 is in no term, the 80 on an ordinary line sits in cardPayments, unexplained 0.00", async () => {
    const r = (await month()).spendingReconciliation;
    expect(r.unexplained).toBe("0.00");
    expect(c(r.budgetActual)).toBe(c((await month()).summary.expenses.actual));
    expect(r.terms.cardPayments).toBe("80.00");
    expect(r.terms.debtPayments).toBe("350.00"); // unlinked 200 + loan 150; the linked 300 is gone
    const b = before.spendingReconciliation;
    expect(r.householdSpendToDate).toBe(b.householdSpendToDate);
  });

  it("the rows behind Spent, a group and a line sum to the figure clicked; the 300 is behind none", async () => {
    const v = await month();
    const spent = await rowsOf("scope=expenses");
    expect(c(spent.total)).toBe(c(v.summary.expenses.actual));
    expect(spent.rows.reduce((t: number, r: any) => t + c(r.amount), 0)).toBe(c(spent.total));
    expect(spent.rows.some((r: any) => r.amount === "300.00")).toBe(false);
    for (const g of v.groups) {
      if (g.lines.length === 0) continue;
      const r = await rowsOf(`categoryIds=${g.lines.map((l: any) => l.categoryId).join(",")}`);
      expect(c(r.total), g.groupName).toBe(c(g.actualTotal));
      expect(r.rows.reduce((t: number, x: any) => t + c(x.amount), 0)).toBe(c(r.total));
    }
    const linked = await rowsOf(`categoryIds=${catOfDebt["Linked Card"]}`);
    expect(linked).toMatchObject({ total: "0.00", count: 0 });
    const unlinked = await rowsOf(`categoryIds=${catOfDebt["Unlinked Card"]}`);
    expect(unlinked.total).toBe("200.00");
  });

  it("the Avalanche line is not touched by the rule", async () => {
    const v = await month();
    expect(line(v, "Avalanche payment")?.actualAmount ?? line(before, "Avalanche payment")?.actualAmount ?? "0.00").toBe(line(before, "Avalanche payment")?.actualAmount ?? "0.00");
  });

  it("the Budget picture follows the month: the linked line is 0, and no debt line is over or No budget (Rule A)", async () => {
    const p = await get(`/budget/picture?month=${MS.slice(0, 7)}`);
    const pl = (name: string) => p.lines.find((l: any) => l.name === name);
    expect(pl("Linked Card")).toMatchObject({ actual: "0.00", over: "0.00", noBudget: false });
    expect(pl("Unlinked Card")).toMatchObject({ actual: "200.00", over: "0.00", noBudget: false });
    expect(pl("Made Up Loan")).toMatchObject({ actual: "150.00", over: "0.00", noBudget: false });
    expect(pl("Household").over).not.toBe("0.00"); // an ordinary line still goes over
  });
});
