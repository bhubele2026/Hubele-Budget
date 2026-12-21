// ⭐ (Polish Q1, item 5) A LINKED CARD'S PAID CHIP IS WHAT THE CARD ITSELF SHOWS AS PAID THAT MONTH.
//
// The chip used to total the bank-side debits filed to the card's line. A payment made from another bank, or one no bank
// debit matched, never reached it, so Budget said one figure and Cards (the payments on the card's own account) another for
// the same card and month. One made-up household (clickIn2Scenario) plus an American Express card linked to a debt, paid
// $120 from checking but $575.50 on the card's own account (a payment from a second bank). Asserted:
//   - the chip equals the Cards summary's `payments` for that card and month, to the cent;
//   - the click-in rows (cardPaid=1) are those card-side payments and sum to the chip;
//   - the chip is in no total: the month answer with the chip removed equals what the code answered before this change
//     for this same fixture (fixtures/budgetCardPaidCardSide.before.json), so every line, group, summary, plan-by-source
//     and reconciliation figure is identical;
//   - a card the Cards page does not read keeps the bank-side chip.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import { and, eq } from "drizzle-orm";

const OWNER = `bcps-${process.pid}-${randomUUID().slice(0, 8)}`;
let HH = "";
// A switch for the IDENTITY check only: "off" serves the stored names, exactly as before the one-name respelling.
const respell = vi.hoisted(() => ({ off: false }));
vi.mock("../lib/budgetLineNames", async (orig) => {
  const m = await orig<typeof import("../lib/budgetLineNames")>();
  return {
    ...m,
    loadBudgetLineNames: (...a: Parameters<typeof m.loadBudgetLineNames>) => (respell.off ? Promise.resolve(new Map<string, string>()) : m.loadBudgetLineNames(...a)),
    withBudgetLineNames: (...a: Parameters<typeof m.withBudgetLineNames>) => (respell.off ? Promise.resolve([...a[2]]) : m.withBudgetLineNames(...a)),
  };
});
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string }, _res: unknown, next: () => void) => {
    req.userId = OWNER;
    req.actualUserId = OWNER;
    req.householdId = HH;
    req.householdOwnerId = OWNER;
    next();
  },
}));

let failCards = false;
vi.mock("../lib/amexSummary", async (orig) => {
  const actual = await orig<typeof import("../lib/amexSummary")>();
  return { ...actual, readClassifiedCardRows: (...a: Parameters<typeof actual.readClassifiedCardRows>) => (failCards ? Promise.reject(new Error("cards read broke")) : actual.readClassifiedCardRows(...a)) };
});

import { db, budgetCategoriesTable, debtsTable, plaidAccountsTable, plaidItemsTable, transactionsTable } from "@workspace/db";
import budgetRouter, { prepareBudgetMonth } from "../routes/budget";
import clickInRowsRouter from "../routes/clickInRows";
import budgetPictureRouter from "../routes/budgetPicture";
import amexRouter from "../routes/amex";
import { NOW, MS, cleanupClickIn2, seedClickIn2, type ClickIn2Scenario } from "./_helpers/clickIn2Scenario";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
for (const r of [budgetRouter, clickInRowsRouter, budgetPictureRouter, amexRouter]) app.use(r);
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
const line = (v: any, name: string) => v.lines.find((l: any) => (catOf[name] ? l.categoryId === catOf[name] : l.categoryName === name));
const catOf: Record<string, string> = {};
let amexAccountId = "";
const BEFORE = fileURLToPath(new URL("./fixtures/budgetCardPaidCardSide.before.json", import.meta.url));

/** The month answer with the chip removed and every uuid replaced by its order of first appearance (ids are new each run). */
function normal(v: any): string {
  const copy = JSON.parse(JSON.stringify(v));
  for (const l of copy.lines) delete l.cardPaidAmount;
  for (const g of copy.groups) for (const l of g.lines) delete l.cardPaidAmount;
  const seen = new Map<string, number>();
  return JSON.stringify(copy, null, 1).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (m) => {
    if (!seen.has(m)) seen.set(m, seen.size);
    return `<id${seen.get(m)}>`;
  });
}

beforeAll(async () => {
  vi.setSystemTime(NOW);
  s = await seedClickIn2(OWNER);
  HH = s.householdId;
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;

  const base = { userId: OWNER, householdId: HH };
  // An American Express login with one card (the Cards page reads Amex cards), and a card of another issuer the Cards page does not read.
  const [amexItem] = await db.insert(plaidItemsTable).values({ ...base, itemId: `bcps-amex-${randomUUID().slice(0, 8)}`, accessToken: "t", institutionSlug: "amex", institutionName: "American Express" }).returning({ id: plaidItemsTable.id });
  const [otherItem] = await db.insert(plaidItemsTable).values({ ...base, itemId: `bcps-other-${randomUUID().slice(0, 8)}`, accessToken: "t", institutionSlug: "othercard", institutionName: "Other Card Co" }).returning({ id: plaidItemsTable.id });
  amexAccountId = `bcps-amex-acct-${randomUUID().slice(0, 8)}`;
  const otherAccountId = `bcps-other-acct-${randomUUID().slice(0, 8)}`;
  const [amexAcct] = await db.insert(plaidAccountsTable).values({ ...base, itemId: amexItem!.id, accountId: amexAccountId, name: "Plat card", mask: "4001", type: "credit", subtype: "credit card" }).returning({ id: plaidAccountsTable.id });
  const [otherAcct] = await db.insert(plaidAccountsTable).values({ ...base, itemId: otherItem!.id, accountId: otherAccountId, name: "Other card", mask: "4002", type: "credit", subtype: "credit card" }).returning({ id: plaidAccountsTable.id });
  const mkDebt = async (name: string, plaidAccountId: string) => {
    const [d] = await db.insert(debtsTable).values({ ...base, name, type: "credit_card", balance: "1000.00", minPayment: "25.00", plaidAccountId }).returning({ id: debtsTable.id });
    return d!.id;
  };
  const amexDebt = await mkDebt("Plat Card", amexAcct!.id);
  const otherDebt = await mkDebt("Other Card", otherAcct!.id);
  await prepareBudgetMonth(HH, OWNER, OWNER, MS);
  for (const [name, id] of [["Plat Card", amexDebt], ["Other Card", otherDebt]] as const) {
    const [cat] = await db.select({ id: budgetCategoriesTable.id }).from(budgetCategoriesTable).where(and(eq(budgetCategoriesTable.householdId, HH), eq(budgetCategoriesTable.debtId, id)));
    catOf[name] = cat!.id;
  }
  const bankDebit = (on: string, description: string, amount: string, categoryId: string) => ({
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
  });
  const onCard = (acct: string, on: string, description: string, amount: string, extra: Record<string, unknown> = {}) => ({
    ...base,
    id: randomUUID(),
    occurredOn: on,
    createdAt: new Date(`${on}T15:00:00Z`),
    description,
    amount,
    source: "amex",
    plaidAccountId: acct,
    pending: false,
    categoryId: null,
    isTransfer: false,
    isTransferUserOverridden: false,
    isExternalCardPayment: false,
    pfcPrimary: "GENERAL_MERCHANDISE",
    pfcDetailed: "GENERAL_MERCHANDISE_SUPERSTORES",
    ...extra,
  });
  await db.insert(transactionsTable).values([
    // The bank-side debit filed on the card's line: $120 from checking.
    bankDebit("2026-12-07", "PLAT CARD PAYMENT FROM CHECKING", "-120.00", catOf["Plat Card"]!),
    // The card's own account: the feed starts before the month (so Rule B applies), a purchase, and three payments in December:
    // one matching the bank debit's day, one made from a SECOND bank (no row on checking), one pending. A November payment is not December's.
    onCard(amexAccountId, "2026-11-20", "CORNER GROCER", "20.00"),
    onCard(amexAccountId, "2026-11-25", "ONLINE PAYMENT - THANK YOU", "-310.00", { pfcPrimary: "LOAN_PAYMENTS", pfcDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT" }),
    onCard(amexAccountId, "2026-12-03", "CORNER GROCER", "60.00"),
    onCard(amexAccountId, "2026-12-07", "ONLINE PAYMENT - THANK YOU", "-120.00", { pfcPrimary: "LOAN_PAYMENTS", pfcDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT" }),
    onCard(amexAccountId, "2026-12-09", "ONLINE PAYMENT - THANK YOU", "-400.00", { pfcPrimary: "LOAN_PAYMENTS", pfcDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT" }),
    onCard(amexAccountId, "2026-12-15", "ONLINE PAYMENT - THANK YOU", "-55.50", { pending: true, pfcPrimary: "LOAN_PAYMENTS", pfcDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT" }),
    // The other issuer's card: a payment on its own account and a bank debit, both December.
    onCard(otherAccountId, "2026-11-20", "CORNER GROCER", "20.00"),
    onCard(otherAccountId, "2026-12-08", "ONLINE PAYMENT - THANK YOU", "-999.00", { pfcPrimary: "LOAN_PAYMENTS", pfcDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT" }),
    bankDebit("2026-12-08", "OTHER CARD PAYMENT FROM CHECKING", "-75.00", catOf["Other Card"]!),
  ]);
});
afterAll(async () => {
  await db.delete(transactionsTable).where(eq(transactionsTable.householdId, HH));
  await db.delete(debtsTable).where(eq(debtsTable.householdId, HH));
  await cleanupClickIn2(s);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("the Paid chip is what the card itself shows as paid in the Budget month", () => {
  it("⭐ the chip equals the Cards summary's payments for that card and month, to the cent (not the $120 bank debit)", async () => {
    const l = line(await month(), "Plat Card");
    const cards = await get(`/amex/summary?accountId=${amexAccountId}&from=${MS}&to=2026-12-31`);
    expect(cards.payments.amount).toBe("575.50"); // December's 120 + 400 + 55.50; November's 310 is not December's
    expect(c(l.cardPaidAmount)).toBe(c(cards.payments.amount));
    expect(l.cardPaidAmount).toBe("575.50");
    // The chip is not the bank-side figure it used to be.
    expect(c(l.cardPaidAmount)).not.toBe(12000);
  });

  it("⭐ the click-in rows (cardPaid=1) are those card-side payments and sum to the chip", async () => {
    const l = line(await month(), "Plat Card");
    const rows = await get(`/budget/months/${MS}/rows?categoryIds=${catOf["Plat Card"]}&cardPaid=1`);
    expect(rows.total).toBe(l.cardPaidAmount);
    expect(rows.count).toBe(3);
    expect(rows.rows.map((r: any) => r.amount).sort()).toEqual(["120.00", "400.00", "55.50"]);
    expect(rows.rows.every((r: any) => r.mask === "4001")).toBe(true); // the card's own account, not checking
    expect(rows.rows.reduce((t: number, r: any) => t + c(r.amount), 0)).toBe(c(l.cardPaidAmount));
    // Without cardPaid=1 the rows are still the counted ones: the bank debit is in no line.
    const counted = await get(`/budget/months/${MS}/rows?categoryIds=${catOf["Plat Card"]}`);
    expect(counted).toMatchObject({ total: "0.00", count: 0 });
  });

  it("a month with no payment on the card reads 0.00 even where a bank debit was filed", async () => {
    const v = await get(`/budget/months/2026-11-01`);
    expect(line(v, "Plat Card")?.cardPaidAmount ?? "0.00").toBe("0.00");
  });

  it("a card the Cards page does not read keeps the bank-side chip (today's behaviour)", async () => {
    const l = line(await month(), "Other Card");
    expect(l.cardPaidAmount).toBe("75.00");
    const rows = await get(`/budget/months/${MS}/rows?categoryIds=${catOf["Other Card"]}&cardPaid=1`);
    expect(rows).toMatchObject({ total: "75.00", count: 1 });
  });
});

describe("the chip is in no total", () => {
  it("the summary and the group are the sum of the lines' actuals, with no paid amount in them", async () => {
    const v = await month();
    const spentLines = v.lines.filter((x: any) => x.kind !== "income").reduce((t: number, x: any) => t + c(x.actualAmount), 0);
    expect(c(v.summary.expenses.actual)).toBe(spentLines);
    const g = v.groups.find((x: any) => x.lines.some((y: any) => y.categoryId === catOf["Plat Card"]));
    expect(c(g.actualTotal)).toBe(g.lines.reduce((t: number, x: any) => t + c(x.actualAmount), 0));
    expect(line(v, "Plat Card").actualAmount).toBe("0.00");
    expect(v.spendingReconciliation.unexplained).toBe("0.00");
  });

  it("the picture's line carries the chip but not in plan, actual, paid or over", async () => {
    const p = await get(`/budget/picture?month=${MS.slice(0, 7)}`);
    expect(p.lines.find((x: any) => x.categoryId === catOf["Plat Card"])).toMatchObject({ actual: "0.00", cardPaid: "575.50", over: "0.00" });
  });

  it("IDENTITY: with the chip removed, the month answer equals what the code answered before this change for this fixture", async () => {
    respell.off = true;
    const got = normal(await month());
    respell.off = false;
    if (process.env.WRITE_CARD_SIDE_BEFORE === "1") writeFileSync(BEFORE, got + "\n");
    expect(got + "\n").toBe(readFileSync(BEFORE, "utf8"));
  });

  it("IDENTITY, names only: with the one-name respelling on, the answer is that same record but for the words of a card line", async () => {
    const noNames = (s: string) => s.replace(/"categoryName": ".*"/g, '"categoryName": ""');
    expect(noNames(normal(await month())) + "\n").toBe(noNames(readFileSync(BEFORE, "utf8")));
  });
});

describe("the Cards read can never take the Budget down", () => {
  it("⭐ when the Cards read throws, the month still answers 200, the chip is the bank-side figure and every total is unchanged", async () => {
    const good = await month();
    failCards = true;
    try {
      const v = await month();
      expect(line(v, "Plat Card").cardPaidAmount).toBe("120.00"); // the bank-side debit filed on the line
      expect(normal(v)).toBe(normal(good));
      const rows = await get(`/budget/months/${MS}/rows?categoryIds=${catOf["Plat Card"]}&cardPaid=1`);
      expect(rows).toMatchObject({ total: "120.00", count: 1 });
    } finally {
      failCards = false;
    }
  });
});
