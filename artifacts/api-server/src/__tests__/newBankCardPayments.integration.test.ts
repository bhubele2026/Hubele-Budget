// A bank payment to a card the owner linked after this feature counts ONCE (the card's purchases are rows; the payment
// is a move between the household's own accounts). Invented institutions and amounts only.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, plaidAccountsTable, plaidItemsTable, transactionsTable, budgetCategoriesTable } from "@workspace/db";
import { syncOwnAccountTransfers } from "../lib/ownTransfers";
import { buildSpendingFacts } from "../lib/spendingFacts";
import { readBudgetMonthSpend } from "../lib/budgetMonthSpend";
import { createTestHousehold } from "./_helpers/testHousehold";

const USER = `nbcardpay-${process.pid}-${Date.now()}-${randomUUID().slice(0, 6)}`;
let H: string;
const sfx = randomUUID().slice(0, 6);
const BANK = `bk-${sfx}`;
const CARD = `cd-${sfx}`;
const OLD = `ol-${sfx}`;

async function clean() {
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, USER));
}
beforeAll(async () => { H = (await createTestHousehold(USER)).householdId; });
afterAll(async () => { await clean(); await db.delete(budgetCategoriesTable).where(eq(budgetCategoriesTable.userId, USER)); });

async function seed(fresh: boolean) {
  await clean();
  const mk = async (slug: string, name: string) =>
    (await db.insert(plaidItemsTable).values({ userId: USER, householdId: H, itemId: `i-${slug}-${randomUUID().slice(0, 6)}`, accessToken: `access-sandbox-${randomUUID()}`, institutionName: name, institutionSlug: slug }).returning())[0]!.id;
  const bank = await mk("cedar-hollow-bank", "Cedar Hollow Bank");
  const cards = await mk("harbor-cards", "Harbor Cards");
  const base = { userId: USER, householdId: H };
  await db.insert(plaidAccountsTable).values({ ...base, itemId: bank, accountId: BANK, name: "Cedar Checking", mask: "1111", type: "depository", subtype: "checking", createdAt: new Date("2026-06-01T12:00:00Z"), beforeOwnTransfers: true });
  await db.insert(plaidAccountsTable).values({ ...base, itemId: cards, accountId: CARD, name: "Harbor Sample", mask: "2222", type: "credit", subtype: "credit card", createdAt: new Date("2026-12-01T12:00:00Z"), beforeOwnTransfers: !fresh });
  await db.delete(budgetCategoriesTable).where(eq(budgetCategoriesTable.userId, USER));
  const [bills] = await db.insert(budgetCategoriesTable).values({ ...base, name: `Bills-${sfx}`, kind: "expense" }).returning();
  const row = (acct: string, source: string, amount: string, on: string, description: string, categoryId: string | null = null) =>
    db.insert(transactionsTable).values({ ...base, occurredOn: on, description, amount, source, plaidAccountId: acct, plaidTransactionId: `pt-${randomUUID()}`, pending: false, categoryId }).returning().then((r) => r[0]!);
  await row(CARD, "plaid:harbor-cards", "-40.00", "2026-12-02", "Corner Market");
  await row(BANK, "plaid:cedar-hollow-bank", "-12.25", "2026-12-04", "Coffee Shop");
  const out = await row(BANK, "plaid:cedar-hollow-bank", "-300.00", "2026-12-10", "ONLINE PMT TO ****2222", bills!.id);
  const inn = await row(CARD, "plaid:harbor-cards", "300.00", "2026-12-11", "Payment Thank You");
  return { out, inn };
}

const figures = async () => {
  const f = await buildSpendingFacts(H, "2026-12-01", "2026-12-31");
  const cats = await db.select().from(budgetCategoriesTable).where(eq(budgetCategoriesTable.householdId, H));
  const b = await readBudgetMonthSpend(H, "2026-12-01", cats.map((c) => ({ id: c.id, name: c.name, debtId: null, sourceKind: null })));
  const budget = Math.round(b.monthSpend.shares.reduce((s, x) => s + Number(x.spend), 0) * 100) / 100;
  return { spend: f.householdSpend.total, income: f.realIncome, budget };
};

const weekFigure = async () => {
  const f = await buildSpendingFacts(H, "2026-12-06", "2026-12-12"); // the week of the payment
  return JSON.stringify({ total: f.householdSpend.total, byCategory: f.byCategory, rows: f.spendRows.map((r) => [r.id, r.spend]).sort() });
};

describe("the weekly figure and its rows", () => {
  it("a 300.00 payment to a newly added card changes neither the figure nor its rows once the pair is in; unpaired it would add 300.00", async () => {
    const { out, inn } = await seed(true);
    const unpaired = JSON.parse(await weekFigure());
    await syncOwnAccountTransfers(H, { today: "2026-12-15" });
    const paired = await weekFigure();
    // The same week with neither payment row in the ledger at all.
    await db.delete(transactionsTable).where(eq(transactionsTable.id, out.id));
    await db.delete(transactionsTable).where(eq(transactionsTable.id, inn.id));
    const without = await weekFigure();
    expect(paired).toBe(without);
    expect(unpaired.total - JSON.parse(without).total).toBeCloseTo(300, 2);
  });
});

describe("a bank payment to a newly linked card", () => {
  beforeEach(async () => { await seed(true); });

  it("pairs with the card's payment credit and counts nowhere: spending is the two purchases only", async () => {
    const r = await syncOwnAccountTransfers(H, { today: "2026-12-15" });
    expect(r.paired).toBe(2);
    const f = await figures();
    expect(f.spend).toBeCloseTo(40 + 12.25, 2);
    expect(f.budget).toBe(0);
    // Idempotent.
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 0, cleared: 0 });
  });

  it("before the pairing it counts twice (the figure the rule removes)", async () => {
    const f = await figures();
    expect(f.spend).toBeCloseTo(40 + 12.25 + 300, 2);
    expect(f.budget).toBe(30000);
  });

  it("a lapsed pair counts again", async () => {
    const { inn } = await seed(true);
    await syncOwnAccountTransfers(H, { today: "2026-12-15" });
    await db.delete(transactionsTable).where(eq(transactionsTable.id, inn.id));
    expect((await syncOwnAccountTransfers(H, { today: "2026-12-15" })).cleared).toBe(1);
    const f = await figures();
    expect(f.spend).toBeCloseTo(40 + 12.25 + 300, 2);
    expect(f.budget).toBe(30000);
  });

  it("a card that existed before this feature is untouched: byte-identical figures, nothing paired", async () => {
    await seed(false);
    const before = JSON.stringify(await figures());
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 0, cleared: 0 });
    expect(JSON.stringify(await figures())).toBe(before);
  });
});
