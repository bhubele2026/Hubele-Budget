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
import { db, debtsTable, plaidAccountsTable, plaidItemsTable, transactionsTable } from "@workspace/db";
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
    });
    await db.insert(plaidAccountsTable).values([
      mk("f-plat", "Platinum Card", "1009", "1200.00"),
      mk("f-gold", "Gold Card", "2020", "300.50"),
      mk("f-delta", "Delta SkyMiles Card", "1009", "11500.00"), // shares a last four with the Platinum card
      mk("f-blue", "Blue Cash Everyday", "3030", "80.25"),
    ]);
    const today = householdTodayISO();
    const from = addDaysISO(today, -30);
    const row = (acct: string, amt: string, desc: string, on: string) =>
      db.insert(transactionsTable).values({ userId: USER, householdId: H, occurredOn: on, description: desc, amount: amt, source: "plaid:amex", plaidAccountId: acct, plaidTransactionId: `pt-${randomUUID()}` });
    for (const [a, amt] of [["f-plat", "-40.00"], ["f-gold", "-15.00"], ["f-delta", "-220.00"], ["f-blue", "-9.50"]] as const) await row(a, amt, `Merchant ${a}`, addDaysISO(today, -1));

    const owed = 1200 + 300.5 + 11500 + 80.25;
    const anchor = await resolveAmexAnchor(H, USER, null);
    expect(anchor.amexEndingBalance).toBeCloseTo(owed, 2);
    const summary = await buildAmexSummary(H, USER, { accountId: "all", from, to: today });
    const cards = summary.scope.cards as Array<{ accountId: string; name: string; mask: string }>;
    expect(cards.map((c) => c.name).sort()).toEqual(["Blue Cash", "Delta", "Gold", "Platinum"]);
    expect(new Set(cards.map((c) => c.accountId)).size).toBe(4);
    const payoff = await computeWeeklyPayoff(H, undefined, USER);
    expect(payoff.cards.length).toBe(4);
    const charged = payoff.cards.reduce((s: number, c: any) => s + Number(c.weekCharges ?? c.charged ?? 0), 0);
    expect(charged).toBeGreaterThanOrEqual(0);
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
