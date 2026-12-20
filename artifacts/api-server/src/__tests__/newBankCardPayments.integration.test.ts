// A bank payment to a card the owner linked after this feature counts ONCE (the card's purchases are rows; the payment
// is a move between the household's own accounts). Invented institutions and amounts only.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, plaidAccountsTable, plaidItemsTable, transactionsTable, budgetCategoriesTable, debtsTable } from "@workspace/db";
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

describe("card-payment pairs are never a guess", () => {
  const dayRow = (acct: string, source: string, amount: string, on: string, description: string, pfc: string | null = null) =>
    db.insert(transactionsTable).values({ userId: USER, householdId: H, occurredOn: on, description, amount, source, plaidAccountId: acct, plaidTransactionId: `pt-${randomUUID()}`, pending: false, pfcDetailed: pfc }).returning().then((r) => r[0]!);
  const PFC = "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT";
  const strip = async () => {
    await db.delete(transactionsTable).where(eq(transactionsTable.userId, USER));
  };

  it("(a) the new card is paid 1,000 from an unlinked account while the main bank pays an unlinked card 1,000: no pair, spending unchanged", async () => {
    await seed(true);
    await strip();
    await dayRow(CARD, "plaid:harbor-cards", "1000.00", "2026-12-11", "Payment Thank You");
    await dayRow(BANK, "plaid:cedar-hollow-bank", "-1000.00", "2026-12-10", "ONLINE PMT TO ****9999", PFC);
    const before = await figures();
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 0, cleared: 0 });
    expect(await figures()).toEqual(before);
  });

  it("(a2) a debit that names no card, with two credits of that amount in the window across the cards: no pair", async () => {
    await seed(true);
    await strip();
    const [oldItem] = await db.select().from(plaidItemsTable).where(eq(plaidItemsTable.userId, USER));
    await db.insert(plaidAccountsTable).values({ userId: USER, householdId: H, itemId: oldItem!.id, accountId: OLD, name: "Harbor Older", mask: "3333", type: "credit", subtype: "credit card", beforeOwnTransfers: true });
    await dayRow(CARD, "plaid:harbor-cards", "1000.00", "2026-12-11", "Payment Thank You");
    await dayRow(OLD, "plaid:harbor-cards", "1000.00", "2026-12-11", "Payment Thank You");
    await dayRow(BANK, "plaid:cedar-hollow-bank", "-1000.00", "2026-12-10", "CARD PAYMENT", PFC);
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 0, cleared: 0 });
  });

  it("(b) the new card and an older card each paid 1,000 the same day: the older card's rows are untouched; the new card's pairs only because its debit names it", async () => {
    await seed(true);
    await strip();
    const [oldItem] = await db.select().from(plaidItemsTable).where(eq(plaidItemsTable.userId, USER));
    await db.insert(plaidAccountsTable).values({ userId: USER, householdId: H, itemId: oldItem!.id, accountId: OLD, name: "Harbor Older", mask: "3333", type: "credit", subtype: "credit card", beforeOwnTransfers: true });
    const newCredit = await dayRow(CARD, "plaid:harbor-cards", "1000.00", "2026-12-11", "Payment Thank You");
    const oldCredit = await dayRow(OLD, "plaid:harbor-cards", "1000.00", "2026-12-11", "Payment Thank You");
    const namedDebit = await dayRow(BANK, "plaid:cedar-hollow-bank", "-1000.00", "2026-12-10", "ONLINE PMT TO ****2222", PFC);
    const unnamedDebit = await dayRow(BANK, "plaid:cedar-hollow-bank", "-1000.00", "2026-12-10", "ONLINE PMT TO ****3333", PFC);
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 2, cleared: 0 });
    const get = async (id: string) => (await db.select().from(transactionsTable).where(eq(transactionsTable.id, id)))[0]!;
    expect((await get(namedDebit.id)).ownTransferPairId).toBe(newCredit.id);
    for (const r of [oldCredit, unnamedDebit]) {
      const g = await get(r.id);
      expect([g.isTransfer, g.ownTransferPairId]).toEqual([false, null]);
    }
  });
});

describe("an unnamed debit pairs only when its text names the card's issuer", () => {
  const dayRow = (acct: string, source: string, amount: string, on: string, description: string, pfc: string | null = null) =>
    db.insert(transactionsTable).values({ userId: USER, householdId: H, occurredOn: on, description, amount, source, plaidAccountId: acct, plaidTransactionId: `pt-${randomUUID()}`, pending: false, pfcDetailed: pfc }).returning().then((r) => r[0]!);
  const PFC = "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT";

  it("an unnamed debit paying an unlinked store card 250 while the new card got a 250 payment from elsewhere: no pair, spending unchanged", async () => {
    await seed(true);
    await db.delete(transactionsTable).where(eq(transactionsTable.userId, USER));
    await dayRow(CARD, "plaid:harbor-cards", "250.00", "2026-12-11", "Payment Thank You");
    await dayRow(BANK, "plaid:cedar-hollow-bank", "-250.00", "2026-12-10", "STORE CARD AUTOPAY", PFC);
    const before = await figures();
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 0, cleared: 0 });
    expect(await figures()).toEqual(before);
  });

  it("an unnamed debit that names the issuer and is the sole candidate pairs", async () => {
    await seed(true);
    await db.delete(transactionsTable).where(eq(transactionsTable.userId, USER));
    const credit = await dayRow(CARD, "plaid:harbor-cards", "250.00", "2026-12-11", "Payment Thank You");
    const debit = await dayRow(BANK, "plaid:cedar-hollow-bank", "-250.00", "2026-12-10", "HARBOR CARDS AUTOPAY", PFC);
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 2, cleared: 0 });
    const g = (await db.select().from(transactionsTable).where(eq(transactionsTable.id, debit.id)))[0]!;
    expect(g.ownTransferPairId).toBe(credit.id);
  });
});

describe("a new card that becomes a debt line: the Budget counts the payment once, in the link month and after", () => {
  it("exact Budget spent: the payment filed on the debt line is out in December (floor month) and in January; without a floor December would count it", async () => {
    await seed(true);
    const [card] = await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.accountId, CARD));
    await db.update(plaidAccountsTable).set({ importFloorDate: "2026-12-01" }).where(eq(plaidAccountsTable.id, card!.id));
    const [debt] = await db.insert(debtsTable).values({ userId: USER, householdId: H, name: "Harbor Sample", type: "credit_card", balance: "1000.00", minPayment: "25.00", plaidAccountId: card!.id }).returning();
    const [line] = await db.insert(budgetCategoriesTable).values({ userId: USER, householdId: H, name: `Debt-${sfx}`, kind: "expense", debtId: debt!.id, sourceKind: "auto_debts" } as never).returning();
    // The December payment (already on file) and one in January, both filed on the card's debt line.
    await db.update(transactionsTable).set({ categoryId: line!.id }).where(eq(transactionsTable.plaidAccountId, BANK));
    await db.insert(transactionsTable).values({ userId: USER, householdId: H, occurredOn: "2027-01-05", description: "ONLINE PMT TO ****2222", amount: "-300.00", source: "plaid:cedar-hollow-bank", plaidAccountId: BANK, plaidTransactionId: `pt-${randomUUID()}`, pending: false, categoryId: line!.id });
    const cats = (await db.select().from(budgetCategoriesTable).where(eq(budgetCategoriesTable.householdId, H))).map((c) => ({ id: c.id, name: c.name, debtId: c.debtId ?? null, sourceKind: c.sourceKind ?? null }));
    const spent = async (month: string) => {
      const b = await readBudgetMonthSpend(H, month, cats);
      return b.monthSpend.shares.reduce((t, x) => t + x.spend, 0);
    };
    // December holds: the 12.25 coffee (unfiled, counts on no line), the 300.00 payment (debt line, out), the card's 40.00 purchase (unfiled).
    expect(await spent("2026-12-01")).toBe(0);
    expect(await spent("2027-01-01")).toBe(0);
    // Without the floor the December payment would be spending on the debt line (the gap this closes).
    await db.update(plaidAccountsTable).set({ importFloorDate: null }).where(eq(plaidAccountsTable.id, card!.id));
    expect(await spent("2026-12-01")).toBe(30000 + 1225);
    expect(await spent("2027-01-01")).toBe(0);
  });
});
