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
import { refreshPlaidAccountsForItem } from "../lib/upsertPlaidAccount";
import { settingsTable } from "@workspace/db";

async function cleanup() {
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, TEST_USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, TEST_USER));
  await db.delete(settingsTable).where(eq(settingsTable.userId, TEST_USER));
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
    // An account the background refresh adds is never the owner's own link: it cannot switch pairing on.
    expect(accts.find((a) => a.accountId === CHK)!.beforeOwnTransfers).toBe(true);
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

// ── Look-alike cards through a FULL Sync (the account refresh, then the sync with its duplicate merge) ──
const lookalike = (id: string, mask = "7001") => ({ account_id: id, name: "Gold Card", official_name: null, mask, type: "credit", subtype: "credit card" });
async function seedCard(itemId: string, accountId: string, mask = "7001", extra: Record<string, unknown> = {}) {
  await db.insert(plaidAccountsTable).values({
    userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, itemId, accountId, name: "Gold Card", mask, type: "credit", subtype: "credit card",
    firstSyncCompletedAt: new Date("2026-01-01T00:00:00Z"), ...extra,
  });
}
async function seedHistory(accountId: string, n: number) {
  for (let i = 0; i < n; i++) {
    await db.insert(transactionsTable).values({
      userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, occurredOn: "2026-12-01", description: `Purchase ${accountId} ${i}`,
      amount: "-10.00", source: "plaid:amex", plaidAccountId: accountId, plaidTransactionId: `pt-${randomUUID()}`,
    });
  }
}
const countOn = async (accountId: string) =>
  (await db.select().from(transactionsTable).where(eq(transactionsTable.plaidAccountId, accountId))).length;
async function fullSync(itemRowId: string) {
  await refreshPlaidAccountsForItem({ userId: TEST_USER, itemRowId });
  await syncPlaidItem(TEST_USER, itemRowId);
}
const rowIds = async () => (await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER))).map((r) => r.accountId).sort();

describe("two alike cards through a full Sync, the duplicate merge included", () => {
  it("both ids rotate: each history stays on its own row, nothing is swapped", async () => {
    const item = await seedItem("amex", "American Express", false);
    await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
    await seedCard(item.id, "old-1");
    await seedCard(item.id, "old-2");
    await seedHistory("old-1", 3);
    await seedHistory("old-2", 5);
    listed = [lookalike("new-2"), lookalike("new-1")];
    await fullSync(item.id);
    expect(await rowIds()).toEqual(["new-1", "new-2", "old-1", "old-2"]);
    expect(await countOn("old-1")).toBe(3);
    expect(await countOn("old-2")).toBe(5);
    expect(await countOn("new-1")).toBe(0);
    expect(await countOn("new-2")).toBe(0);
    // And again: the same answer on every later Sync.
    await fullSync(item.id);
    expect([await countOn("old-1"), await countOn("old-2"), await rowIds().then((r) => r.length)]).toEqual([3, 5, 4]);
  });

  it("three alike, two of them rotate: the one that did not rotate keeps its own history and the rest stay put", async () => {
    const item = await seedItem("amex", "American Express", false);
    await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
    for (const id of ["old-1", "old-2", "old-3"]) await seedCard(item.id, id);
    await seedHistory("old-1", 3);
    await seedHistory("old-2", 5);
    await seedHistory("old-3", 7);
    listed = [lookalike("old-3"), lookalike("new-1"), lookalike("new-2")];
    await fullSync(item.id);
    expect(await rowIds()).toEqual(["new-1", "new-2", "old-1", "old-2", "old-3"]);
    expect([await countOn("old-1"), await countOn("old-2"), await countOn("old-3"), await countOn("new-1"), await countOn("new-2")]).toEqual([3, 5, 7, 0, 0]);
  });

  it("one card whose id rotates keeps its history, name and payoff choice through the whole Sync", async () => {
    const item = await seedItem("amex", "American Express", false);
    await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
    await seedCard(item.id, "solo-old", "7002");
    await seedHistory("solo-old", 4);
    await db.insert(settingsTable).values({ userId: TEST_USER, preferences: { amexCardNames: { "solo-old": "Travel" }, amexCardPayoffMode: { "solo-old": "debt_plan" } } });
    listed = [lookalike("solo-new", "7002")];
    await fullSync(item.id);
    expect(await rowIds()).toEqual(["solo-new"]);
    expect(await countOn("solo-new")).toBe(4);
    const [s] = await db.select().from(settingsTable).where(eq(settingsTable.userId, TEST_USER));
    const prefs = s!.preferences as Record<string, Record<string, string>>;
    expect(prefs.amexCardNames).toEqual({ "solo-new": "Travel" });
    expect(prefs.amexCardPayoffMode).toEqual({ "solo-new": "debt_plan" });
  });

  it("a no-type twin on another item next to two typed alike cards is not folded into either", async () => {
    const item = await seedItem("amex", "American Express", false);
    await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
    const other = await seedItem("amex", "American Express", false);
    await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
    const now = new Date();
    await seedCard(item.id, "typed-1", "7003", { listedAt: now });
    await seedCard(item.id, "typed-2", "7003", { listedAt: now });
    await seedCard(other.id, "untyped-1", "7003", { listedAt: now, type: null, subtype: null });
    await seedHistory("typed-1", 2);
    await seedHistory("typed-2", 4);
    await seedHistory("untyped-1", 6);
    listed = [lookalike("typed-1", "7003"), lookalike("typed-2", "7003")];
    await syncPlaidItem(TEST_USER, item.id);
    expect(await rowIds()).toEqual(["typed-1", "typed-2", "untyped-1"]);
    expect([await countOn("typed-1"), await countOn("typed-2"), await countOn("untyped-1")]).toEqual([2, 4, 6]);
  });
});

describe("an account two items both list is never moved by the background refresh", () => {
  it("three alternating Syncs: no row's item and no history's account id changes after the first", async () => {
    const one = await seedItem("amex", "American Express", false);
    await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
    const two = await seedItem("amex", "American Express", false);
    await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
    await seedCard(one.id, "dup-1", "7004", { listedAt: new Date() });
    await seedHistory("dup-1", 3);
    listed = [lookalike("dup-1", "7004")];
    const snapshot = async () =>
      JSON.stringify({
        rows: (await db.select({ id: plaidAccountsTable.id, item: plaidAccountsTable.itemId, acct: plaidAccountsTable.accountId }).from(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER))),
        txns: (await db.select({ id: transactionsTable.id, acct: transactionsTable.plaidAccountId }).from(transactionsTable).where(eq(transactionsTable.userId, TEST_USER)).orderBy(transactionsTable.id)),
      });
    let first: string | null = null;
    for (const itemRow of [two.id, one.id, two.id, one.id, two.id, one.id]) {
      // Each item's own feed names the shared account, so the item that does not hold it asks for the account list.
      next.added = [txn(`pt-${randomUUID()}`, "dup-1", 5, "Corner Market")];
      await syncPlaidItem(TEST_USER, itemRow);
      // New rows arrive on the shared account; its row and the existing history never move.
      const rows = JSON.parse(await snapshot()).rows;
      expect(rows).toHaveLength(1);
      expect(rows[0].item).toBe(one.id);
      first ??= JSON.stringify(rows);
      expect(JSON.stringify(rows)).toBe(first);
      expect((await db.select().from(transactionsTable).where(eq(transactionsTable.userId, TEST_USER))).every((t) => t.plaidAccountId === "dup-1")).toBe(true);
    }
  });
});
