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
import { envelopesFromLines, summarizeEnvelopes } from "@workspace/avalanche-core";
import { detectMonthlyLine } from "../monitor/detectors/monthlyLine";
import { budgetMonth } from "../watch/ask/tools";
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
// A debt line is found by its category: a linked card is served under the card's one name, not the debt's saved name.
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

describe("a debt line is never over: every surface agrees, no total moves", () => {
  it("totals are untouched: every payment still counts on its debt line, the reconciliation ties", async () => {
    const v = await month();
    expect(line(v, "Linked Card").actualAmount).toBe("300.00");
    expect(line(v, "Unlinked Card").actualAmount).toBe("200.00");
    expect(line(v, "Made Up Loan").actualAmount).toBe("150.00");
    expect(c(v.summary.expenses.actual)).toBe(c(before.summary.expenses.actual) + 73000);
    expect(v.spendingReconciliation.terms.debtPayments).toBe("650.00");
    expect(v.spendingReconciliation.terms.cardPayments).toBe("80.00");
    expect(v.spendingReconciliation.unexplained).toBe("0.00");
  });

  it("Budget, Overview, Watch, Ask, the Funnel layer, its layer-lines and the Boxes agree on the over count and dollars", async () => {
    const v = await month();
    const card = summarizeEnvelopes(envelopesFromLines(v.lines)); // Budget page + Overview card: one function
    expect(card.rows.filter((r) => r.group === "debt").every((r) => r.over === 0 && !r.noBudget)).toBe(true);
    const names = card.overRows.map((r) => r.name);
    for (const n of ["Linked Card", "Linked card ••0001", "Unlinked Card", "Made Up Loan"]) expect(names).not.toContain(n);
    expect(card.overCount).toBeGreaterThan(0); // an ordinary line (Household 155 on 100) is still over

    const found = detectMonthlyLine({ month: { start: MS }, watch: { monthLines: v.lines, weeklyCategoryIds: [] } } as never) as any;
    expect("skipped" in found).toBe(false);
    expect(found[0].payload.facts).toMatchObject({ count: card.overCount, total: card.overTotal });
    const ask = await budgetMonth({ householdId: HH, ownerUserId: OWNER, userId: OWNER }, { month: MS.slice(0, 7) });
    expect((ask.raw as any).overCount).toBe(card.overCount);
    expect((ask.raw as any).overTotal.cents).toBe(Math.round(card.overTotal * 100));

    const p = await get(`/budget/picture?month=${MS.slice(0, 7)}`);
    const layer = (k: string) => p.funnel.layers.find((l: any) => l.key === k);
    expect(layer("minimums").over).toBe("0.00");
    expect(Number(layer("minimums").paid)).toBeGreaterThan(Number(layer("minimums").plan)); // paid past plan, still not over
    const ll = await get(`/budget/picture/layer-lines?month=${MS.slice(0, 7)}&layer=minimums`);
    expect(ll.pieces.length).toBeGreaterThan(0);
    expect(ll.pieces.every((x: any) => x.over === "0.00" && x.noBudget === false)).toBe(true);
    const boxOver = p.lines.reduce((t: number, l: any) => t + c(l.over), 0);
    expect(boxOver).toBe(Math.round(card.overTotal * 100));
    expect(p.lines.filter((l: any) => c(l.over) > 0).length).toBe(card.overCount);
  });
});
