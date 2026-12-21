// ⭐ The Budget line of a debt carries the debt's ONE name. A linked card is "<product> ••<mask>" on every page; its Budget line
// is stored under the debt's SAVED name ("<bank> ••<mask>") and is respelled when served, so every match that reads the stored
// name (the planned-amount match, the payment backfill, the card-plan rules) keeps working. Made-up bank, products and digits.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import express from "express";
import { and, eq } from "drizzle-orm";

const OWNER = `bcl-${process.pid}-${randomUUID().slice(0, 8)}`;
let HH = "";
let respellOff = false;
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string }, _res: unknown, next: () => void) => {
    req.userId = OWNER;
    req.actualUserId = OWNER;
    req.householdId = HH;
    req.householdOwnerId = OWNER;
    next();
  },
}));
// A switch for the before/after check only: "off" serves the stored names, as the app did before this change.
vi.mock("../lib/budgetLineNames", async (orig) => {
  const m = await orig<typeof import("../lib/budgetLineNames")>();
  return {
    ...m,
    loadBudgetLineNames: (...a: Parameters<typeof m.loadBudgetLineNames>) => (respellOff ? Promise.resolve(new Map<string, string>()) : m.loadBudgetLineNames(...a)),
    withBudgetLineNames: (...a: Parameters<typeof m.withBudgetLineNames>) => (respellOff ? Promise.resolve([...a[2]]) : m.withBudgetLineNames(...a)),
  };
});

import { db, budgetCategoriesTable, debtsTable, plaidAccountsTable, transactionsTable } from "@workspace/db";
import budgetRouter, { prepareBudgetMonth } from "../routes/budget";
import clickInRowsRouter from "../routes/clickInRows";
import budgetPictureRouter from "../routes/budgetPicture";
import { syncAutoDebtCategories } from "../lib/budgetDebtSync";
import { respellDebtLines } from "../lib/budgetLineNames";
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

describe("the Budget line of a debt carries the debt's one name", () => {
  it("the month view, the picture and the categories list name the linked card's line the same way", async () => {
    const v = await month();
    const l = v.lines.find((x: any) => x.categoryId === catOfDebt[STORED_LINKED]);
    expect(l.categoryName).toBe(SHOWN);
    const p = await get(`/budget/picture?month=${MS.slice(0, 7)}`);
    expect(p.lines.find((x: any) => x.categoryId === catOfDebt[STORED_LINKED]).name).toBe(SHOWN);
    const cats = await get("/budget/categories");
    expect(cats.find((x: any) => x.id === catOfDebt[STORED_LINKED]).name).toBe(SHOWN);
    // The rows behind the line say the same words on every row.
    const rows = await get(`/budget/months/${MS}/rows?categoryIds=${catOfDebt[STORED_LINKED]}`);
    expect(rows.rows.length).toBeGreaterThan(0);
    for (const r of rows.rows) expect(r.categoryName).toBe(SHOWN);
  });

  it("a loan and an unlinked card keep their own names", async () => {
    const v = await month();
    const nameOf = (stored: string) => v.lines.find((x: any) => x.categoryId === catOfDebt[stored]).categoryName;
    expect(nameOf(STORED_LOAN)).toBe(STORED_LOAN);
    expect(nameOf(STORED_UNLINKED)).toBe(STORED_UNLINKED);
    const cats = await get("/budget/categories");
    expect(cats.find((x: any) => x.id === catOfDebt[STORED_LOAN]).name).toBe(STORED_LOAN);
    expect(cats.find((x: any) => x.id === catOfDebt[STORED_UNLINKED]).name).toBe(STORED_UNLINKED);
  });

  it("two cards the namer would call the same keep their saved names", async () => {
    const v = await month();
    expect(v.lines.find((x: any) => x.categoryId === catOfDebt[STORED_DUP_A]).categoryName).toBe(STORED_DUP_A);
    expect(v.lines.find((x: any) => x.categoryId === catOfDebt[STORED_DUP_B]).categoryName).toBe(STORED_DUP_B);
    const names = (await get("/budget/categories")).map((x: any) => String(x.name).toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });

  it("the stored rows are never rewritten: running the sync again changes nothing, and there is still one line per debt", async () => {
    const before = await storedCats();
    expect(before.find((c) => c.id === catOfDebt[STORED_LINKED])!.name).toBe(STORED_LINKED);
    await syncAutoDebtCategories(HH, OWNER, MS);
    await syncAutoDebtCategories(HH, OWNER, MS);
    expect(await storedCats()).toEqual(before);
    for (const d of Object.values(debtId)) expect(before.filter((c) => c.debtId === d)).toHaveLength(1);
  });

  it("the payment backfill still files 'Payment — <saved debt name>' rows to the line", async () => {
    const id = randomUUID();
    await db.insert(transactionsTable).values({
      userId: OWNER, householdId: HH, id, occurredOn: "2026-12-12", createdAt: new Date("2026-12-12T15:00:00Z"), description: `Payment — ${STORED_LINKED}`,
      amount: "-60.00", source: "manual", pending: false, categoryId: null, isTransfer: false, isTransferUserOverridden: false, isExternalCardPayment: false,
    });
    await syncAutoDebtCategories(HH, OWNER, MS);
    const [t] = await db.select({ categoryId: transactionsTable.categoryId }).from(transactionsTable).where(eq(transactionsTable.id, id));
    expect(t!.categoryId).toBe(catOfDebt[STORED_LINKED]);
    await db.delete(transactionsTable).where(eq(transactionsTable.id, id));
  });

  it("the Paid chip and 'card payments are not spending' give the same amounts before and after the respelling", async () => {
    respellOff = true;
    const stored = await month();
    respellOff = false;
    const shown = await month();
    const strip = (v: any) => ({ ...v, lines: v.lines.map(({ categoryName: _n, ...rest }: any) => rest), groups: undefined });
    expect(strip(shown).lines).toEqual(strip(stored).lines);
    expect(shown.summary).toEqual(stored.summary);
    const line = (v: any, id: string) => v.lines.find((x: any) => x.categoryId === id);
    for (const l of [shown, stored]) {
      expect(line(l, catOfDebt[STORED_LINKED])).toMatchObject({ actualAmount: "48.00", cardPaidAmount: "300.00" });
      expect(line(l, catOfDebt[STORED_UNLINKED]).actualAmount).toBe("200.00");
      expect(line(l, catOfDebt[STORED_LOAN]).actualAmount).toBe("150.00");
    }
    // Only the words differ, and only on the respelled line.
    const changed = shown.lines.filter((x: any, i: number) => x.categoryName !== stored.lines[i].categoryName).map((x: any) => x.categoryId);
    expect(changed).toEqual([catOfDebt[STORED_LINKED]]);
    const pStored = (respellOff = true, await get(`/budget/picture?month=${MS.slice(0, 7)}`));
    respellOff = false;
    const pShown = await get(`/budget/picture?month=${MS.slice(0, 7)}`);
    const linkedOf = (p: any) => p.lines.find((x: any) => x.categoryId === catOfDebt[STORED_LINKED]);
    expect({ ...linkedOf(pShown), name: "" }).toEqual({ ...linkedOf(pStored), name: "" });
  });
});

describe("respellDebtLines (pure)", () => {
  const namer = (d: { name: string }) => (d.name === "Saved A" ? "Fresh Words" : d.name === "Saved B" ? "Saved C" : d.name);
  const debts = new Map([
    ["d1", { name: "Saved A", type: "credit_card", plaidAccountId: "p" }],
    ["d2", { name: "Saved B", type: "credit_card", plaidAccountId: "p" }],
  ]);
  it("respells a line to words nobody else holds, never to another line's saved name, never two alike", () => {
    const cats = [
      { id: "c1", name: "Saved A", sourceKind: "auto_debts", debtId: "d1" },
      { id: "c2", name: "Saved B", sourceKind: "auto_debts", debtId: "d2" },
      { id: "c3", name: "Saved C", sourceKind: "manual", debtId: null },
    ];
    const out = respellDebtLines(cats, debts, namer);
    expect(out.get("c1")).toBe("Fresh Words");
    expect(out.has("c2")).toBe(false); // "Saved C" is another line's saved name
  });
});
