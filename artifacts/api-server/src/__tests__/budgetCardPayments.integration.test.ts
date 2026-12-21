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
import { budgetExclusions, isExcludedShare } from "../lib/budgetActuals";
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
// A debt line is found by its category (a linked card is served under the card's one name, not the debt's saved name).
const line = (v: any, name: string) => v.lines.find((l: any) => (catOfDebt[name] ? l.categoryId === catOfDebt[name] : l.categoryName === name));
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
  const linkedAccountId = `bcp-linked-${randomUUID().slice(0, 8)}`;
  const [linkedAcct] = await db
    .insert(plaidAccountsTable)
    .values({ ...base, itemId: item!.id, accountId: linkedAccountId, name: "Linked card", mask: "0001", type: "credit", subtype: "credit card" })
    .returning({ id: plaidAccountsTable.id });
  // A card whose feed starts AFTER the month, and a debt-like account that is not a credit card (type loan).
  const mkAcct = async (accountId: string, name: string, type: string) =>
    (await db.insert(plaidAccountsTable).values({ ...base, itemId: item!.id, accountId, name, mask: "0002", type, subtype: "x" }).returning({ id: plaidAccountsTable.id }))[0]!.id;
  const lateAcct = `bcp-late-${randomUUID().slice(0, 8)}`;
  const lateAcctRow = await mkAcct(lateAcct, "Late card", "credit");
  const lineAcct = `bcp-loc-${randomUUID().slice(0, 8)}`;
  const lineAcctRow = await mkAcct(lineAcct, "Credit line", "loan");
  const mkDebt = async (name: string, type: string, plaidAccountId: string | null) => {
    const [d] = await db.insert(debtsTable).values({ ...base, name, type, balance: "1000.00", minPayment: "25.00", plaidAccountId }).returning({ id: debtsTable.id });
    return d!.id;
  };
  const linked = await mkDebt("Linked Card", "credit_card", linkedAcct!.id);
  const unlinked = await mkDebt("Unlinked Card", "credit_card", null);
  const loan = await mkDebt("Made Up Loan", "loan", null);
  const late = await mkDebt("Late Card", "credit_card", lateAcctRow);
  const locDebt = await mkDebt("Credit Line", "credit_card", lineAcctRow);
  await prepareBudgetMonth(HH, OWNER, OWNER, MS);
  for (const [name, id] of [["Linked Card", linked], ["Unlinked Card", unlinked], ["Made Up Loan", loan], ["Late Card", late], ["Credit Line", locDebt]] as const) {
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
    // Feeds: the linked card and the credit line have rows before the month; the late card's feed starts 12/14, after the month's start.
    row("2026-11-20", "CORNER GROCER", "20.00", s.cat["Groceries"]!, { source: "amex", plaidAccountId: linkedAccountId, pfcPrimary: "GENERAL_MERCHANDISE", pfcDetailed: "GENERAL_MERCHANDISE_SUPERSTORES" }),
    row("2026-11-21", "CREDIT LINE DRAW", "10.00", s.cat["Groceries"]!, { source: "amex", plaidAccountId: lineAcct, pfcPrimary: "GENERAL_MERCHANDISE", pfcDetailed: "GENERAL_MERCHANDISE_SUPERSTORES" }),
    row("2026-12-14", "LATE CARD PURCHASE", "15.00", s.cat["Groceries"]!, { source: "amex", plaidAccountId: lateAcct, pfcPrimary: "GENERAL_MERCHANDISE", pfcDetailed: "GENERAL_MERCHANDISE_SUPERSTORES" }),
    // Interest on the linked card, ON the card's own account and filed on the card's line: never excluded.
    row("2026-12-11", "PURCHASE INTEREST CHARGE", "48.00", catOfDebt["Linked Card"]!, { source: "amex", plaidAccountId: linkedAccountId, pfcPrimary: "BANK_FEES", pfcDetailed: "BANK_FEES_INTEREST_CHARGE" }),
    row("2026-12-12", "LATE CARD PAYMENT", "-120.00", catOfDebt["Late Card"]!),
    row("2026-12-13", "CREDIT LINE PAYMENT", "-90.00", catOfDebt["Credit Line"]!),
  ]);
});
afterAll(async () => {
  await db.delete(transactionsTable).where(eq(transactionsTable.householdId, HH));
  await db.delete(debtsTable).where(eq(debtsTable.householdId, HH));
  await cleanupClickIn2(s);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("a payment to a card H2 already reads is not spending", () => {
  it("the one predicate: a linked credit card with a feed before the month, the PAYING side only", () => {
    const cats = [
      { id: "a", debtId: "d1", sourceKind: "auto_debts" },
      { id: "b", debtId: "d2", sourceKind: "auto_debts" },
      { id: "c", debtId: "d3", sourceKind: "auto_debts" },
      { id: "d", debtId: null, sourceKind: "manual" },
      { id: "e", debtId: "d4", sourceKind: "auto_debts" },
      { id: "f", debtId: "d5", sourceKind: "auto_debts" },
      { id: "g", debtId: "d1", sourceKind: "manual" },
    ];
    const card = (debtId: string, over: object = {}) => ({ debtId, debtType: "credit_card", accountType: "credit", accountId: `acct-${debtId}`, firstRowOn: "2026-06-01", ...over });
    const cards = [
      card("d1"),
      card("d3", { debtType: "loan" }), // a loan
      card("d4", { firstRowOn: "2026-12-14" }), // feed starts after the month's start
      card("d5", { accountType: "loan" }), // a debt-like account that is not a credit card
    ];
    const ex = budgetExclusions(cats, cards, "2026-12-01");
    expect([...ex.keys()]).toEqual(["a"]); // d2 is not linked at all; g is not an auto_debts line
    expect(isExcludedShare(ex, "a", "bank-checking")).toBe(true); // paying side
    expect(isExcludedShare(ex, "a", null)).toBe(true); // a hand-recorded payment
    expect(isExcludedShare(ex, "a", "acct-d1")).toBe(false); // ON the card: interest, a fee, a purchase filed there
    expect(isExcludedShare(ex, "zzz", "bank-checking")).toBe(false);
    // the same card, a month the feed has not reached: counts as today; no feed row at all: counts as today
    expect(budgetExclusions(cats, cards, "2026-05-01").size).toBe(0);
    expect(budgetExclusions(cats, [card("d1", { firstRowOn: null })], "2026-12-01").size).toBe(0);
  });

  it("the linked card's payment is out; interest ON the card still counts; unlinked card, loan, late-feed card and credit line count as before", async () => {
    const v = await month();
    expect(line(v, "Linked Card").actualAmount).toBe("48.00"); // the 300 payment is out; the 48.00 interest on the card's own account stays
    expect(line(v, "Linked Card").plannedAmount).toBe(line(before, "Linked Card")?.plannedAmount ?? "25.00");
    expect(line(v, "Unlinked Card").actualAmount).toBe("200.00");
    expect(line(v, "Made Up Loan").actualAmount).toBe("150.00");
    expect(line(v, "Late Card").actualAmount).toBe("120.00"); // the card's feed starts after the month's start
    expect(line(v, "Credit Line").actualAmount).toBe("90.00"); // a linked account that is not a credit card
    expect(line(v, "Household").actualAmount).toBe("155.00"); // 75 + the 80 filed on an ordinary line (still counts)
  });

  it("month spent = base + 200 + 150 + 80 + 48 + 120 + 90 + the 15 late-card purchase; the 300 is in no figure", async () => {
    const v = await month();
    expect(c(v.summary.expenses.actual)).toBe(c(before.summary.expenses.actual) + 70300);
    expect(c(v.summary.expenses.actual)).toBe(v.lines.filter((l: any) => l.kind !== "income").reduce((t: number, l: any) => t + c(l.actualAmount), 0));
  });

  it("the reconciliation ties: the 300 is in no term, the 80 on an ordinary line sits in cardPayments, unexplained 0.00", async () => {
    const m = await month();
    const r = m.spendingReconciliation;
    expect(r.unexplained).toBe("0.00");
    expect(c(r.budgetActual)).toBe(c(m.summary.expenses.actual));
    expect(r.terms.cardPayments).toBe("80.00");
    expect(r.terms.debtPayments).toBe("608.00"); // unlinked 200 + loan 150 + interest 48 + late card 120 + credit line 90
    expect(r.householdSpendToDate).not.toBe(undefined);
  });

  it("the rows behind Spent, a group and a line sum to the figure clicked; the 300 is behind none, the 48.00 interest is behind the card's line", async () => {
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
    expect(linked).toMatchObject({ total: "48.00", count: 1 });
  });

  it("the Budget picture follows the month: the 300 is out, and no debt line is over or No budget (Rule A)", async () => {
    const p = await get(`/budget/picture?month=${MS.slice(0, 7)}`);
    const pl = (name: string) => p.lines.find((l: any) => (catOfDebt[name] ? l.categoryId === catOfDebt[name] : l.name === name));
    expect(pl("Linked Card")).toMatchObject({ actual: "48.00", over: "0.00", noBudget: false });
    expect(pl("Unlinked Card")).toMatchObject({ actual: "200.00", over: "0.00", noBudget: false });
    expect(pl("Household").over).not.toBe("0.00");
  });
});
