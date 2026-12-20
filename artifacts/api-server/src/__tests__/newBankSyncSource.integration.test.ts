// A bank account at a card issuer never lands on the card ledger for good: not
// when its rows arrive before the account is listed, and not when it was filed
// there before its type was known. Invented institutions and amounts only.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createTestHousehold } from "./_helpers/testHousehold";

const TEST_USER = `nbsync-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
let TEST_HOUSEHOLD_ID: string;

type Txn = { transaction_id: string; account_id: string; date: string; amount: number; name: string; pending?: boolean };
let next: { added: Txn[]; modified: Txn[] } = { added: [], modified: [] };
let listed: Array<Record<string, unknown>> = [];
let accountsGetCalls = 0;

vi.mock("../lib/plaid", async () => {
  const actual = await vi.importActual<typeof import("../lib/plaid")>("../lib/plaid");
  return {
    ...actual,
    plaid: () => ({
      transactionsSync: async () => ({
        data: { added: next.added, modified: next.modified, removed: [], next_cursor: "cursor-x", has_more: false },
      }),
      accountsGet: async () => {
        accountsGetCalls += 1;
        return { data: { accounts: listed } };
      },
      accountsBalanceGet: async () => ({ data: { accounts: [] } }),
      itemGet: async () => ({ data: { item: { item_id: "item-default", consent_expiration_time: null } } }),
    }),
  };
});

import { db, plaidAccountsTable, plaidItemsTable, transactionsTable } from "@workspace/db";
import { syncPlaidItem } from "../lib/plaidSync";

async function cleanup() {
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, TEST_USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, TEST_USER));
}
beforeAll(async () => {
  TEST_HOUSEHOLD_ID = (await createTestHousehold(TEST_USER)).householdId;
  await cleanup();
});
afterAll(cleanup);
beforeEach(async () => {
  await cleanup();
  next = { added: [], modified: [] };
  accountsGetCalls = 0;
});

const CARD = "card-1";
const CHK = "chk-1";
const apiCard = { account_id: CARD, name: "Gold Card", official_name: null, mask: "8821", type: "credit", subtype: "credit card" };
const apiChk = { account_id: CHK, name: "Rewards Checking", official_name: null, mask: "5530", type: "depository", subtype: "checking" };

async function seedItem(slug: string, name: string, withChecking: boolean) {
  const [item] = await db
    .insert(plaidItemsTable)
    .values({ userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, itemId: `item-${randomUUID()}`, accessToken: `access-sandbox-${randomUUID()}`, institutionName: name, institutionSlug: slug })
    .returning();
  const base = { userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, itemId: item!.id, firstSyncCompletedAt: new Date("2026-01-01T00:00:00Z") };
  await db.insert(plaidAccountsTable).values({ ...base, accountId: CARD, name: "Gold Card", mask: "8821", type: "credit", subtype: "credit card" });
  if (withChecking) await db.insert(plaidAccountsTable).values({ ...base, accountId: CHK, name: "Rewards Checking", mask: "5530", type: "depository", subtype: "checking" });
  return item!;
}
const txn = (id: string, account: string, amount: number, name: string): Txn => ({ transaction_id: id, account_id: account, date: "2026-12-10", amount, name });
const bySource = async (ptid: string) =>
  (await db.select({ source: transactionsTable.source }).from(transactionsTable).where(eq(transactionsTable.plaidTransactionId, ptid)))[0]?.source;

describe("rows that arrive before their account is listed", () => {
  it("the item's accounts are listed first, so a checking account at the issuer lands on the bank source", async () => {
    const item = await seedItem("amex", "American Express", false); // the checking account is not on file yet
    listed = [apiCard, apiChk];
    next.added = [txn("pt-chk", CHK, 18, "Neighborhood Grocer"), txn("pt-card", CARD, 40, "Corner Market")];
    await syncPlaidItem(TEST_USER, item.id);
    expect(accountsGetCalls).toBe(1);
    expect(await bySource("pt-chk")).toBe("plaid:amex-bank");
    expect(await bySource("pt-card")).toBe("plaid:amex");
    const accts = await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
    expect(accts.map((a) => a.accountId).sort()).toEqual([CARD, CHK]);
  });

  it("when every row's account is already listed, no account call is made", async () => {
    const item = await seedItem("amex", "American Express", true);
    next.added = [txn("pt-card", CARD, 40, "Corner Market")];
    await syncPlaidItem(TEST_USER, item.id);
    expect(accountsGetCalls).toBe(0);
  });
});

describe("a row filed on the card ledger before its account's type was known", () => {
  it("moves to the bank source once the account is known: on a re-send, and for rows not re-sent", async () => {
    const item = await seedItem("amex", "American Express", true);
    const mk = (ptid: string, account: string, source: string) =>
      db.insert(transactionsTable).values({ userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, occurredOn: "2026-12-09", description: ptid, amount: "-10.00", source, plaidAccountId: account, plaidTransactionId: ptid });
    await mk("pt-old-chk", CHK, "plaid:amex"); // stored with the card source, not re-sent
    await mk("pt-mod-chk", CHK, "plaid:amex"); // stored with the card source, re-sent
    await mk("pt-card-old", CARD, "plaid:amex");
    await mk("pt-manual", CARD, "manual"); // never touched
    next.modified = [txn("pt-mod-chk", CHK, 10, "pt-mod-chk")];
    await syncPlaidItem(TEST_USER, item.id);
    expect(await bySource("pt-old-chk")).toBe("plaid:amex-bank");
    expect(await bySource("pt-mod-chk")).toBe("plaid:amex-bank");
    expect(await bySource("pt-card-old")).toBe("plaid:amex");
    expect(await bySource("pt-manual")).toBe("manual");
  });

  it("another bank's rows keep their source, whatever the account type", async () => {
    const item = await seedItem("cedar-hollow-bank", "Cedar Hollow Bank", true);
    await db.insert(transactionsTable).values({ userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, occurredOn: "2026-12-09", description: "x", amount: "-10.00", source: "plaid:cedar-hollow-bank", plaidAccountId: CHK, plaidTransactionId: "pt-other" });
    next.modified = [txn("pt-other", CHK, 10, "x")];
    await syncPlaidItem(TEST_USER, item.id);
    expect(await bySource("pt-other")).toBe("plaid:cedar-hollow-bank");
  });
});
