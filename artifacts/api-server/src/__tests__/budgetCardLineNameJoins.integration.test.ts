// ⭐ (joins) Every page that joins a debt line's name reads the one name; searches find it by either name; the stored row is untouched.
// (Fixture shared with budgetCardLineName.integration.test.ts.) The Budget line of a debt carries the debt's ONE name. A linked card is "<product> ••<mask>" on every page; its Budget line
// is stored under the debt's SAVED name ("<bank> ••<mask>") and is respelled when served, so every match that reads the stored
// name (the planned-amount match, the payment backfill, the card-plan rules) keeps working. Made-up bank, products and digits.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import express from "express";
import { and, eq } from "drizzle-orm";

const OWNER = `bcl-${process.pid}-${randomUUID().slice(0, 8)}`;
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
import dashboardRouter from "../routes/dashboard";
import ledgerRouter from "../routes/transactionsLedger";
import watchCardPlanRouter from "../routes/watchCardPlan";
import { budgetMonth } from "../watch/ask/tools";
import { NOW, MS, cleanupClickIn2, seedClickIn2, type ClickIn2Scenario } from "./_helpers/clickIn2Scenario";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
for (const r of [budgetRouter, clickInRowsRouter, budgetPictureRouter, dashboardRouter, ledgerRouter, watchCardPlanRouter]) app.use(r);
let server: Server;
let baseUrl = "";
let s: ClickIn2Scenario;

/* eslint-disable @typescript-eslint/no-explicit-any */
const get = async (path: string): Promise<any> => {
  const r = await fetch(`${baseUrl}${path}`);
  if (r.status !== 200) throw new Error(`GET ${path} -> ${r.status} ${JSON.stringify(await r.json())}`);
  return r.json();
};
const month = () => get(`/budget/months/${MS}`);
const SHOWN = "Maple Rewards ••4411";
const STORED_LINKED = "First Bank ••4411";
const STORED_UNLINKED = "Orchard Card ••9922";
const STORED_LOAN = "Made Up Loan";
const STORED_DUP_A = "Twin Card A";
const STORED_DUP_B = "Twin Card B";
const catOfDebt: Record<string, string> = {};
const debtId: Record<string, string> = {};

const storedCats = async () =>
  (await db.select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name, debtId: budgetCategoriesTable.debtId }).from(budgetCategoriesTable).where(eq(budgetCategoriesTable.householdId, HH))).sort((a, b) => a.id.localeCompare(b.id));

beforeAll(async () => {
  vi.setSystemTime(NOW);
  s = await seedClickIn2(OWNER);
  HH = s.householdId;
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;

  const base = { userId: OWNER, householdId: HH };
  const [item] = await db.select({ id: plaidAccountsTable.itemId }).from(plaidAccountsTable).where(eq(plaidAccountsTable.householdId, HH)).limit(1);
  const mkAcct = async (accountId: string, name: string, mask: string) =>
    (await db.insert(plaidAccountsTable).values({ ...base, itemId: item!.id, accountId, name, mask, type: "credit", subtype: "credit card" }).returning({ id: plaidAccountsTable.id }))[0]!;
  const linkedAccountId = `bcl-linked-${randomUUID().slice(0, 8)}`;
  const linkedAcct = await mkAcct(linkedAccountId, "Maple Rewards", "4411");
  const twinA = await mkAcct(`bcl-twa-${randomUUID().slice(0, 8)}`, "Twin Rewards", "7000");
  const twinB = await mkAcct(`bcl-twb-${randomUUID().slice(0, 8)}`, "Twin Rewards", "7000");
  const mkDebt = async (name: string, type: string, plaidAccountId: string | null) => {
    const [d] = await db.insert(debtsTable).values({ ...base, name, type, balance: "1000.00", minPayment: "25.00", plaidAccountId }).returning({ id: debtsTable.id });
    debtId[name] = d!.id;
  };
  await mkDebt(STORED_LINKED, "credit_card", linkedAcct.id);
  await mkDebt(STORED_UNLINKED, "credit_card", null);
  await mkDebt(STORED_LOAN, "loan", null);
  await mkDebt(STORED_DUP_A, "credit_card", twinA.id);
  await mkDebt(STORED_DUP_B, "credit_card", twinB.id);
  await prepareBudgetMonth(HH, OWNER, OWNER, MS);
  for (const name of Object.keys(debtId)) {
    const [cat] = await db.select({ id: budgetCategoriesTable.id }).from(budgetCategoriesTable).where(and(eq(budgetCategoriesTable.householdId, HH), eq(budgetCategoriesTable.debtId, debtId[name]!)));
    catOfDebt[name] = cat!.id;
  }

  const row = (on: string, description: string, amount: string, categoryId: string | null, extra: Record<string, unknown> = {}) => ({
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
    // The linked card: a payment from the bank (Rule B takes it out of spending), interest on the card itself, and a feed row before the month.
    row("2026-12-07", "MAPLE CARD PAYMENT", "-300.00", catOfDebt[STORED_LINKED]!),
    row("2026-12-11", "PURCHASE INTEREST CHARGE", "48.00", catOfDebt[STORED_LINKED]!, { source: "amex", plaidAccountId: linkedAccountId, pfcPrimary: "BANK_FEES", pfcDetailed: "BANK_FEES_INTEREST_CHARGE" }),
    row("2026-11-20", "CORNER GROCER", "20.00", s.cat["Groceries"]!, { source: "amex", plaidAccountId: linkedAccountId, pfcPrimary: "GENERAL_MERCHANDISE", pfcDetailed: "GENERAL_MERCHANDISE_SUPERSTORES" }),
    row("2026-12-08", "ORCHARD PAYMENT", "-200.00", catOfDebt[STORED_UNLINKED]!),
    row("2026-12-09", "LOAN PAYMENT", "-150.00", catOfDebt[STORED_LOAN]!, { pfcDetailed: "LOAN_PAYMENTS_PERSONAL_LOAN_PAYMENT" }),
  ]);
});
afterAll(async () => {
  await db.delete(transactionsTable).where(eq(transactionsTable.householdId, HH));
  await db.delete(debtsTable).where(eq(debtsTable.householdId, HH));
  await cleanupClickIn2(s);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});


let payTxId = "";
describe("the pages that join a card line's name", () => {
  beforeAll(async () => {
    const [t] = await db.select({ id: transactionsTable.id }).from(transactionsTable).where(and(eq(transactionsTable.householdId, HH), eq(transactionsTable.description, "MAPLE CARD PAYMENT")));
    payTxId = t!.id;
  });

  it("Banking flow rows name the line the one way", async () => {
    const r = await get(`/banking/flow-rows?from=2026-12-01&to=2026-12-31&dir=out`);
    const row = r.rows.find((x: any) => x.id === payTxId);
    expect(row.categoryName).toBe(SHOWN);
  });

  it("the Watch card-plan rows name it the one way", async () => {
    const r = await get(`/watch/card-plan/rows?ids=${payTxId}`);
    expect(r.rows[0].categoryName).toBe(SHOWN);
  });

  it("the Dashboard's top categories name it the one way", async () => {
    const d = await get("/dashboard");
    const names = d.topCategories.map((x: any) => x.categoryName);
    expect(names).toContain(SHOWN);
    expect(names).not.toContain(STORED_LINKED);
  });

  it("the register's search finds the line's rows by the name the page shows AND by the saved name; the rows are the same", async () => {
    const byShown = await get(`/transactions/ledger?search=${encodeURIComponent("maple rewards")}`);
    const bySaved = await get(`/transactions/ledger?search=${encodeURIComponent("first bank ••4411")}`);
    const none = await get(`/transactions/ledger?search=${encodeURIComponent("no such words")}`);
    const ids = (p: any) => (p.rows ?? p.items ?? []).map((x: any) => x.id).sort();
    expect(ids(byShown)).toContain(payTxId);
    expect(ids(bySaved)).toContain(payTxId);
    expect(ids(byShown)).toEqual(ids(bySaved));
    expect(ids(none)).toEqual([]);
  });

  it("Ask's budget_month finds the line by the saved name or the shown one, and prints the shown one", async () => {
    const ctx = { householdId: HH, ownerUserId: OWNER, userId: OWNER };
    for (const q of ["first bank", "maple rewards"]) {
      const r: any = await budgetMonth(ctx, { month: "2026-12", category: q });
      const names = JSON.stringify(r.out ?? r);
      expect(names).toContain(SHOWN);
    }
  });
});
