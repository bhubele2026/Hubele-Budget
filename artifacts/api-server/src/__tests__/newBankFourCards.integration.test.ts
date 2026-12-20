// A four-card household (two cards share a last four; one is a Delta card): every card
// counts and is visible. A bank account at the issuer is never a card, never an auto-debt.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";

const USER = `newbank-four-${process.pid}-${Date.now()}-${randomUUID().slice(0, 6)}`;
let H: string;
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (req: any, _r: unknown, next: () => void) => {
    req.userId = USER; req.actualUserId = USER; req.householdId = H; req.householdOwnerId = USER; next();
  },
}));
import { db, debtsTable, plaidAccountsTable, plaidItemsTable, settingsTable, transactionsTable } from "@workspace/db";
import { resolveAmexAnchor } from "../lib/amexAnchorRead";
import { buildAmexSummary } from "../lib/amexSummary";
import { computeWeeklyPayoff } from "../lib/amexAnchor";
import { linkRevolvingAmexDebts } from "../lib/linkRevolvingAmexDebts";
import { householdTodayISO, addDaysISO } from "../lib/householdClock";
import { createTestHousehold } from "./_helpers/testHousehold";

async function clean() {
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, USER));
  await db.delete(debtsTable).where(eq(debtsTable.userId, USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, USER));
}
beforeAll(async () => { H = (await createTestHousehold(USER)).householdId; await clean(); });
afterAll(clean);

describe("four cards at one issuer", () => {
  it("owed, the per-card list, the weekly payoff and the ending balance carry all four; the bank account at the issuer changes none of it", async () => {
    const [item] = await db.insert(plaidItemsTable).values({ userId: USER, householdId: H, itemId: `i-${randomUUID().slice(0, 6)}`, accessToken: `access-sandbox-${randomUUID()}`, institutionName: "American Express", institutionSlug: "amex" }).returning();
    const FETCHED = new Date();
    const mk = (accountId: string, name: string, mask: string, bal: string) => ({
      userId: USER, householdId: H, itemId: item!.id, accountId, name, mask, type: "credit", subtype: "credit card",
      liabilityBalance: bal, liabilityLastFetchedAt: FETCHED, liabilityKind: "credit",
      // As Plaid reports any credit card: an APR and a minimum. They never make a card a debt.
      liabilityApr: "21.99", liabilityMinPayment: "35.00",
    });
    await db.insert(plaidAccountsTable).values([
      mk("f-plat", "Platinum Card", "7741", "1200.00"),
      mk("f-gold", "Gold Card", "2020", "300.50"),
      mk("f-delta", "Delta Sample Card", "7741", "6840.00"), // shares a last four with the Platinum card
      mk("f-blue", "Blue Cash Everyday", "3030", "80.25"),
    ]);
    const today = householdTodayISO();
    const from = addDaysISO(today, -30);
    const row = (acct: string, amt: string, desc: string, on: string) =>
      db.insert(transactionsTable).values({ userId: USER, householdId: H, occurredOn: on, description: desc, amount: amt, source: "plaid:amex", plaidAccountId: acct, plaidTransactionId: `pt-${randomUUID()}` });
    for (const [a, amt] of [["f-plat", "-40.00"], ["f-gold", "-15.00"], ["f-delta", "-220.00"], ["f-blue", "-9.50"]] as const) await row(a, amt, `Merchant ${a}`, addDaysISO(today, -1));

    const owed = 1200 + 300.5 + 6840 + 80.25;
    const anchor = await resolveAmexAnchor(H, USER, null);
    expect(anchor.amexEndingBalance).toBeCloseTo(owed, 2);
    const summary = await buildAmexSummary(H, USER, { accountId: "all", from, to: today });
    const cards = summary.scope.cards as Array<{ accountId: string; name: string; mask: string }>;
    expect(cards.map((c) => c.name).sort()).toEqual(["Blue Cash", "Delta", "Gold", "Platinum"]);
    expect(new Set(cards.map((c) => c.accountId)).size).toBe(4);
    const payoff = await computeWeeklyPayoff(H, undefined, USER);
    expect(payoff.cards.length).toBe(4);
    expect(payoff.cards.map((c: any) => [c.accountId, c.cadence, Number(c.statementBalance)]).sort((a: any[], b: any[]) => (a[0] < b[0] ? -1 : 1))).toEqual([
      ["f-blue", "monthly", 80.25],
      ["f-delta", "weekly", 6840],
      ["f-gold", "weekly", 300.5],
      ["f-plat", "weekly", 1200],
    ]);
    const before = JSON.stringify({ a: anchor, s: summary, p: payoff });

    // A checking account at the issuer, with revolving-looking fields and rows on the bank source.
    await db.insert(plaidAccountsTable).values({
      userId: USER, householdId: H, itemId: item!.id, accountId: "f-chk", name: "Rewards Checking", mask: "4040", type: "depository", subtype: "checking",
      liabilityBalance: "5000.00", liabilityApr: "19.99", liabilityMinPayment: "35.00", liabilityKind: "credit", liabilityLastFetchedAt: FETCHED,
    });
    await db.insert(transactionsTable).values({ userId: USER, householdId: H, occurredOn: addDaysISO(today, -1), description: "Neighborhood Grocer", amount: "-31.00", source: "plaid:amex-bank", plaidAccountId: "f-chk", plaidTransactionId: `pt-${randomUUID()}` });
    const auto = await linkRevolvingAmexDebts({ householdId: H });
    expect(auto.linked).toBe(0);
    expect(await db.select().from(debtsTable).where(eq(debtsTable.userId, USER))).toHaveLength(0);
    const after = JSON.stringify({
      a: await resolveAmexAnchor(H, USER, null),
      s: await buildAmexSummary(H, USER, { accountId: "all", from, to: today }),
      p: await computeWeeklyPayoff(H, undefined, USER),
    });
    expect(after).toBe(before);
  });
});

describe("a new card is never made a debt on its own", () => {
  async function seedCards() {
    await clean();
    await db.delete(settingsTable).where(eq(settingsTable.userId, USER));
    const [item] = await db.insert(plaidItemsTable).values({ userId: USER, householdId: H, itemId: `i-${randomUUID().slice(0, 6)}`, accessToken: `access-sandbox-${randomUUID()}`, institutionName: "American Express", institutionSlug: "amex" }).returning();
    const F = new Date();
    const mk = (accountId: string, name: string, mask: string, bal: string) => ({
      userId: USER, householdId: H, itemId: item!.id, accountId, name, mask, type: "credit", subtype: "credit card",
      liabilityBalance: bal, liabilityLastFetchedAt: F, liabilityKind: "credit", liabilityApr: "22.49", liabilityMinPayment: "40.00",
    });
    await db.insert(plaidAccountsTable).values([mk("g-plat", "Platinum Card", "6612", "1200.00"), mk("g-delta", "Delta Sample Card", "6612", "8000.00"), mk("g-blue", "Blue Cash Everyday", "7733", "80.25")]);
    const today = householdTodayISO();
    for (const [a, amt] of [["g-plat", "-40.00"], ["g-delta", "-220.00"], ["g-blue", "-9.50"]] as const)
      await db.insert(transactionsTable).values({ userId: USER, householdId: H, occurredOn: addDaysISO(today, -1), description: `M ${a}`, amount: amt, source: "plaid:amex", plaidAccountId: a, plaidTransactionId: `pt-${randomUUID()}` });
  }

  it("a card with an APR, a minimum and a big balance, no payoff choice: no debt, and the anchor equals the band", async () => {
    await seedCards();
    const auto = await linkRevolvingAmexDebts({ householdId: H });
    expect(auto.linked).toBe(0);
    expect(await db.select().from(debtsTable).where(eq(debtsTable.userId, USER))).toHaveLength(0);
    const anchor = await resolveAmexAnchor(H, USER, null);
    const payoff = await computeWeeklyPayoff(H, undefined, USER);
    const band = payoff.cards.reduce((s: number, c: any) => s + Number(c.statementBalance), 0);
    expect(payoff.cards.length).toBe(3);
    expect(anchor.amexEndingBalance).toBeCloseTo(9280.25, 2);
    expect(anchor.amexEndingBalance).toBeCloseTo(band, 2);
  });

  it("a card paid in full by choice is not linked either", async () => {
    await seedCards();
    await db.insert(settingsTable).values({ userId: USER, householdId: H, preferences: { amexCardPayoffMode: { "g-delta": "in_full" } } });
    expect((await linkRevolvingAmexDebts({ householdId: H })).linked).toBe(0);
  });

  it("a card the owner set to carry a balance is linked; the weekly payoff leaves it to Avalanche, the Cards page still lists it and owes it", async () => {
    await seedCards();
    await db.insert(settingsTable).values({ userId: USER, householdId: H, preferences: { amexCardPayoffMode: { "g-delta": "debt_plan" } } });
    const auto = await linkRevolvingAmexDebts({ householdId: H });
    expect(auto.linked).toBe(1);
    const payoff = await computeWeeklyPayoff(H, undefined, USER);
    expect(payoff.cards.map((c: any) => c.accountId).sort()).toEqual(["g-blue", "g-plat"]);
    // The Cards page (S5) lists the debt-linked card and its owed figure is the combined anchor.
    const anchor = await resolveAmexAnchor(H, USER, null);
    expect(anchor.amexEndingBalance).toBeCloseTo(9280.25, 2);
    const today = householdTodayISO();
    const summary = await buildAmexSummary(H, USER, { accountId: "all", from: addDaysISO(today, -30), to: today });
    const listed = (summary.scope.cards as Array<{ accountId: string; debtLinked: boolean }>).map((c) => [c.accountId, c.debtLinked]);
    expect(listed.find((c) => c[0] === "g-delta")?.[1]).toBe(true);
    expect(Number(summary.owed.current)).toBeCloseTo(9280.25, 2);
  });

  it("the payoff choice is read by the owner's user id, whatever household the settings row carries", async () => {
    await seedCards();
    await db.insert(settingsTable).values({ userId: USER, preferences: { amexCardPayoffMode: { "g-delta": "debt_plan" } } }); // household_id left empty
    expect((await linkRevolvingAmexDebts({ householdId: H })).linked).toBe(1);
  });

  it("after a disconnect and re-link, the owner's own debt for the same card is taken back (never a new one)", async () => {
    await seedCards();
    // The debt the owner kept when the connection was removed: same name as the card's suggested name, no Plaid link.
    const [debt] = await db.insert(debtsTable).values({
      userId: USER, householdId: H, name: "American Express ••7733", type: "credit_card", balance: "950.00", apr: "22.49", minPayment: "35.00", originalBalance: "950.00",
    } as typeof debtsTable.$inferInsert).returning();
    const auto = await linkRevolvingAmexDebts({ householdId: H });
    expect(auto.linked).toBe(1);
    const debts = await db.select().from(debtsTable).where(eq(debtsTable.userId, USER));
    expect(debts).toHaveLength(1); // adopted, nothing created
    expect(debts[0]!.id).toBe(debt!.id);
    const [blue] = await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.accountId, "g-blue"));
    expect(debts[0]!.plaidAccountId).toBe(blue!.id);
  });

  it("a card with no matching debt of the owner's gets none, and a card the owner set to pay in full is not taken back", async () => {
    await seedCards();
    await db.insert(debtsTable).values({ userId: USER, householdId: H, name: "American Express ••7733", type: "credit_card", balance: "950.00", apr: "22.49", minPayment: "35.00", originalBalance: "950.00" } as typeof debtsTable.$inferInsert);
    await db.insert(settingsTable).values({ userId: USER, householdId: H, preferences: { amexCardPayoffMode: { "g-blue": "in_full" } } });
    expect((await linkRevolvingAmexDebts({ householdId: H })).linked).toBe(0);
    expect(await db.select().from(debtsTable).where(eq(debtsTable.userId, USER))).toHaveLength(1);
  });
});

describe("a card linked after this feature stays out of the weekly payoff", () => {
  it("defaults to the statement cadence until the owner sets one; cards that existed before are unchanged", async () => {
    await clean();
    await db.delete(settingsTable).where(eq(settingsTable.userId, USER));
    const [item] = await db.insert(plaidItemsTable).values({ userId: USER, householdId: H, itemId: `i-${randomUUID().slice(0, 6)}`, accessToken: `access-sandbox-${randomUUID()}`, institutionName: "American Express", institutionSlug: "amex" }).returning();
    const F = new Date();
    const mk = (accountId: string, name: string, mask: string, bal: string, own: boolean) => ({
      userId: USER, householdId: H, itemId: item!.id, accountId, name, mask, type: "credit", subtype: "credit card",
      liabilityBalance: bal, liabilityLastFetchedAt: F, liabilityKind: "credit", beforeOwnTransfers: own, monthlyByDefault: !own,
    });
    await db.insert(plaidAccountsTable).values([mk("h-plat", "Platinum Card", "1111", "1000.00", true), mk("h-new", "Everyday Sample Card", "2222", "500.00", false)]);
    const rows = (p: any) => p.cards.map((c: any) => [c.accountId, c.cadence, Number(c.statementBalance)]).sort((a: any[], b: any[]) => (a[0] < b[0] ? -1 : 1));
    expect(rows(await computeWeeklyPayoff(H, undefined, USER))).toEqual([["h-new", "monthly", 500], ["h-plat", "weekly", 1000]]);
    // The owner's own choice wins.
    await db.insert(settingsTable).values({ userId: USER, householdId: H, preferences: { amexCardCadence: { "h-new": "weekly" } } });
    expect(rows(await computeWeeklyPayoff(H, undefined, USER))).toEqual([["h-new", "weekly", 500], ["h-plat", "weekly", 1000]]);
  });
});

describe("a re-stored existing card keeps its weekly cadence", () => {
  it("a card row inserted by a re-link (not by Add another account) stays weekly", async () => {
    await clean();
    await db.delete(settingsTable).where(eq(settingsTable.userId, USER));
    const [item] = await db.insert(plaidItemsTable).values({ userId: USER, householdId: H, itemId: `i-${randomUUID().slice(0, 6)}`, accessToken: `access-sandbox-${randomUUID()}`, institutionName: "American Express", institutionSlug: "amex" }).returning();
    const F = new Date();
    // Re-stored row: first seen after the feature (beforeOwnTransfers false) but NOT marked by "Add another account".
    await db.insert(plaidAccountsTable).values({
      userId: USER, householdId: H, itemId: item!.id, accountId: "h-relinked", name: "Platinum Card", mask: "1111", type: "credit", subtype: "credit card",
      liabilityBalance: "1000.00", liabilityLastFetchedAt: F, liabilityKind: "credit", beforeOwnTransfers: false,
    });
    const p = await computeWeeklyPayoff(H, undefined, USER);
    expect(p.cards.map((c: any) => [c.accountId, c.cadence, Number(c.statementBalance)])).toEqual([["h-relinked", "weekly", 1000]]);
  });
});
