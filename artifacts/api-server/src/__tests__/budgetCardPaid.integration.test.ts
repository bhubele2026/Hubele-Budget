// ⭐ A payment to a linked card counts on no Budget line (Rule B), so the line says it was PAID beside it: `cardPaidAmount`
// (posted + pending, the rows Rule B left out, spend sign). It is in NO total. One made-up household (clickIn2Scenario) plus
// a linked card, an unlinked card and a loan. The identity test holds every other figure to the answer `origin/main` gave
// for this same fixture (fixtures/budgetCardPaidMonth.main.json, taken before the field existed).
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import { and, eq } from "drizzle-orm";

const OWNER = `bcpd-${process.pid}-${randomUUID().slice(0, 8)}`;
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

import { db, budgetCategoriesTable, debtsTable, plaidAccountsTable, transactionsTable } from "@workspace/db";
import budgetRouter, { prepareBudgetMonth } from "../routes/budget";
import clickInRowsRouter from "../routes/clickInRows";
import budgetPictureRouter from "../routes/budgetPicture";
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
const line = (v: any, name: string) => v.lines.find((l: any) => (catOf[name] ? l.categoryId === catOf[name] : l.categoryName === name));
const catOf: Record<string, string> = {};
const GOLDEN = fileURLToPath(new URL("./fixtures/budgetCardPaidMonth.main.json", import.meta.url));

/** The month answer with the new field removed and every uuid replaced by its order of first appearance (ids are new each run). */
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
  const [item] = await db.select({ id: plaidAccountsTable.itemId }).from(plaidAccountsTable).where(eq(plaidAccountsTable.householdId, HH)).limit(1);
  const linkedAccountId = `bcpd-linked-${randomUUID().slice(0, 8)}`;
  const [linkedAcct] = await db
    .insert(plaidAccountsTable)
    .values({ ...base, itemId: item!.id, accountId: linkedAccountId, name: "Linked card", mask: "0001", type: "credit", subtype: "credit card" })
    .returning({ id: plaidAccountsTable.id });
  const mkDebt = async (name: string, type: string, plaidAccountId: string | null) => {
    const [d] = await db.insert(debtsTable).values({ ...base, name, type, balance: "1000.00", minPayment: "25.00", plaidAccountId }).returning({ id: debtsTable.id });
    return d!.id;
  };
  const linked = await mkDebt("Linked Card", "credit_card", linkedAcct!.id);
  const unlinked = await mkDebt("Unlinked Card", "credit_card", null);
  await prepareBudgetMonth(HH, OWNER, OWNER, MS);
  for (const [name, id] of [["Linked Card", linked], ["Unlinked Card", unlinked]] as const) {
    const [cat] = await db.select({ id: budgetCategoriesTable.id }).from(budgetCategoriesTable).where(and(eq(budgetCategoriesTable.householdId, HH), eq(budgetCategoriesTable.debtId, id)));
    catOf[name] = cat!.id;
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
    row("2026-12-07", "LINKED CARD PAYMENT", "-120.00", catOf["Linked Card"]!),
    row("2026-12-15", "LINKED CARD PAYMENT PENDING", "-30.00", catOf["Linked Card"]!, { pending: true }),
    row("2026-12-08", "UNLINKED CARD PAYMENT", "-200.00", catOf["Unlinked Card"]!),
    // The card's feed starts before the month; interest ON the card's own account, filed on its line, still counts as spending.
    row("2026-11-20", "CORNER GROCER", "20.00", s.cat["Groceries"]!, { source: "amex", plaidAccountId: linkedAccountId, pfcPrimary: "GENERAL_MERCHANDISE", pfcDetailed: "GENERAL_MERCHANDISE_SUPERSTORES" }),
    row("2026-12-11", "PURCHASE INTEREST CHARGE", "48.00", catOf["Linked Card"]!, { source: "amex", plaidAccountId: linkedAccountId, pfcPrimary: "BANK_FEES", pfcDetailed: "BANK_FEES_INTEREST_CHARGE" }),
  ]);
});
afterAll(async () => {
  await db.delete(transactionsTable).where(eq(transactionsTable.householdId, HH));
  await db.delete(debtsTable).where(eq(debtsTable.householdId, HH));
  await cleanupClickIn2(s);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("a payment to a linked card shows as paid on its line and adds nothing to spent", () => {
  it("a linked card paid 120.00 posted + 30.00 pending: cardPaidAmount 150.00; the line's spent is only the interest on the card", async () => {
    const l = line(await month(), "Linked Card");
    expect(l.cardPaidAmount).toBe("150.00");
    expect(l.actualAmount).toBe("48.00"); // the interest row on the card's own account counts; it is NOT in cardPaidAmount
    expect(l.combinedAmount).toBe("48.00");
    expect(c(l.postedAmount) + c(l.pendingAmount)).toBe(c(l.actualAmount));
  });

  it("the payment adds nothing to any total: the summary and the group are the sum of the lines' actuals, with no paid amount in them", async () => {
    const v = await month();
    const spentLines = v.lines.filter((x: any) => x.kind !== "income").reduce((t: number, x: any) => t + c(x.actualAmount), 0);
    expect(c(v.summary.expenses.actual)).toBe(spentLines);
    const g = v.groups.find((x: any) => x.lines.some((y: any) => y.categoryId === catOf["Linked Card"]));
    expect(c(g.actualTotal)).toBe(g.lines.reduce((t: number, x: any) => t + c(x.actualAmount), 0));
    expect(v.spendingReconciliation.unexplained).toBe("0.00");
  });

  it("an unlinked card's payment counts on its line as before and is not in cardPaidAmount", async () => {
    const l = line(await month(), "Unlinked Card");
    expect(l.actualAmount).toBe("200.00");
    expect(l.cardPaidAmount).toBe("0.00");
  });

  it("a line with no payment reads 0.00", async () => {
    expect(line(await month(), "Groceries").cardPaidAmount).toBe("0.00");
  });

  it("the rows behind the paid figure are the left-out payments (cardPaid=1); without it the rows are the counted ones", async () => {
    const paid = await get(`/budget/months/${MS}/rows?categoryIds=${catOf["Linked Card"]}&cardPaid=1`);
    expect(paid.total).toBe("150.00");
    expect(paid.count).toBe(2);
    expect(paid.rows.map((r: any) => r.amount).sort()).toEqual(["120.00", "30.00"]);
    const counted = await get(`/budget/months/${MS}/rows?categoryIds=${catOf["Linked Card"]}`);
    expect(counted).toMatchObject({ total: "48.00", count: 1 });
  });

  it("the picture's line and its layer piece carry the payment but not in plan, actual, paid or over", async () => {
    const p = await get(`/budget/picture?month=${MS.slice(0, 7)}`);
    const pl = p.lines.find((x: any) => x.categoryId === catOf["Linked Card"]);
    expect(pl).toMatchObject({ actual: "48.00", cardPaid: "150.00", over: "0.00", noBudget: false });
    const layer = await get(`/budget/picture/layer-lines?month=${MS.slice(0, 7)}&layer=minimums`);
    const piece = layer.pieces.find((x: any) => x.categoryId === catOf["Linked Card"]);
    expect(piece).toMatchObject({ paid: "48.00", cardPaid: "150.00" });
    expect(c(layer.paid)).toBe(layer.pieces.reduce((t: number, x: any) => t + c(x.paid), 0));
  });

  it("IDENTITY: with the new field removed, the month answer (summary, groups, lines, planBySource, reconciliation) equals what origin/main answered for this fixture", async () => {
    respell.off = true;
    const got = normal(await month());
    respell.off = false;
    if (process.env.WRITE_CARD_PAID_GOLDEN === "1") writeFileSync(GOLDEN, got + "\n");
    expect(got + "\n").toBe(readFileSync(GOLDEN, "utf8"));
  });

  it("IDENTITY, names only: with the one-name respelling on, the answer is that same record but for the words of a card line", async () => {
    const noNames = (s: string) => s.replace(/"categoryName": ".*"/g, '"categoryName": ""');
    expect(noNames(normal(await month())) + "\n").toBe(noNames(readFileSync(GOLDEN, "utf8")));
  });
});
