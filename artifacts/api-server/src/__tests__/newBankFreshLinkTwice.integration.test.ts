// A fresh Link to an issuer that is already linked moves the cards onto the new connection under new ids.
// The older connection keeps reporting the same purchases under the old ids: none of them may be stored,
// so every total equals the single-connection total. Invented institution and amounts only.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createTestHousehold } from "./_helpers/testHousehold";

const TEST_USER = `nbtwice-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
let H: string;

type Txn = { transaction_id: string; account_id: string; date: string; amount: number; name: string };
let feed: Record<string, Txn[]> = {};
let modifiedFeed: Record<string, Txn[]> = {};
let current = "";
let listing: Record<string, unknown> = {};
let removedIds: string[] = [];

vi.mock("../lib/plaid", async () => {
  const actual = await vi.importActual<typeof import("../lib/plaid")>("../lib/plaid");
  return {
    ...actual,
    plaid: () => ({
      transactionsSync: async () => ({ data: { added: feed[current] ?? [], modified: modifiedFeed[current] ?? [], removed: removedIds.map((id) => ({ transaction_id: id })), next_cursor: "c", has_more: false } }),
      accountsGet: async () => { const l = listing[current]; if (l === "fail") throw new Error("list failed"); return { data: { accounts: (l as unknown[]) ?? [] } }; },
      accountsBalanceGet: async () => ({ data: { accounts: [] } }),
      itemGet: async () => ({ data: { item: { item_id: "x", consent_expiration_time: null } } }),
    }),
  };
});

import { db, plaidAccountsTable, plaidItemsTable, transactionsTable, settingsTable } from "@workspace/db";
import { syncPlaidItem } from "../lib/plaidSync";

async function cleanup() {
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, TEST_USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, TEST_USER));
  await db.delete(settingsTable).where(eq(settingsTable.userId, TEST_USER));
}
beforeAll(async () => { H = (await createTestHousehold(TEST_USER)).householdId; await cleanup(); });
afterAll(cleanup);
beforeEach(async () => { await cleanup(); modifiedFeed = {}; listing = {}; removedIds = []; });

const mkItem = async (extra: Record<string, unknown> = {}) => (await db.insert(plaidItemsTable).values({
  userId: TEST_USER, householdId: H, itemId: `item-${randomUUID()}`, accessToken: `access-sandbox-${randomUUID()}`,
  institutionId: "ins_sample_1", institutionName: "Harbor Cards", institutionSlug: "harborcards", ...extra,
}).returning())[0]!;
const total = async () => {
  const rows = await db.select({ a: transactionsTable.amount }).from(transactionsTable).where(eq(transactionsTable.userId, TEST_USER));
  return { n: rows.length, sum: Math.round(rows.reduce((s, r) => s + Number(r.a), 0) * 100) / 100 };
};
const OLD_ACCT = { account_id: "old-1", name: "Sample Card", official_name: null, mask: "1234", type: "credit", subtype: "credit card" };
const t = (id: string, acct: string, amt: number) => ({ transaction_id: id, account_id: acct, date: "2026-12-10", amount: amt, name: "Corner Market" });

describe("a fresh Link to an already-linked issuer", () => {
  it("both connections synced: every total equals the single-connection total", async () => {
    // Single-connection total: the new connection alone.
    const solo = await mkItem();
    await db.insert(plaidAccountsTable).values({ userId: TEST_USER, householdId: H, itemId: solo.id, accountId: "new-1", name: "Sample Card", mask: "1234", type: "credit", subtype: "credit card", firstSyncCompletedAt: new Date("2026-01-01") });
    current = "solo";
    feed = { solo: [t("n-1", "new-1", 40), t("n-2", "new-1", 25.5)] };
    await syncPlaidItem(TEST_USER, solo.id);
    const single = await total();
    expect(single).toEqual({ n: 2, sum: -65.5 });

    // The older connection, still healthy, reports under the old account id, which no row carries now.
    const old = await mkItem();
    current = "old";
    listing = { old: [OLD_ACCT] };
    // What the older connection reports after the cards moved: its own new purchases, under the old ids.
    feed = { old: [t("o-1", "old-1", 11.11), t("o-2", "old-1", 22.22)] };
    await db.update(plaidItemsTable).set({ cursor: null }).where(eq(plaidItemsTable.id, old.id));
    await syncPlaidItem(TEST_USER, old.id);
    expect(await total()).toEqual(single);
    // The connection that owns the card still stores its own new purchases.
    current = "solo"; feed = { solo: [t("n-3", "new-1", 10)] };
    await syncPlaidItem(TEST_USER, solo.id);
    expect(await total()).toEqual({ n: 3, sum: -75.5 });
  });

  it("a replay of history under the same Plaid transaction ids, on a changed account id, is stored once", async () => {
    const it1 = await mkItem();
    await db.insert(plaidAccountsTable).values({ userId: TEST_USER, householdId: H, itemId: it1.id, accountId: "rot-new", name: "Sample Card", mask: "9876", type: "credit", subtype: "credit card", firstSyncCompletedAt: new Date("2026-01-01") });
    // History already on file, re-keyed to the new account id when the id changed.
    await db.insert(transactionsTable).values({ userId: TEST_USER, householdId: H, occurredOn: "2026-12-10", description: "Corner Market", amount: "-40.00", source: "plaid:harborcards", plaidAccountId: "rot-new", plaidTransactionId: "same-1" });
    current = "rot";
    feed = { rot: [t("same-1", "rot-new", 40), t("same-2", "rot-new", 15)] };
    await syncPlaidItem(TEST_USER, it1.id);
    expect(await total()).toEqual({ n: 2, sum: -55 });
  });

  async function seedSolo(): Promise<{ id: string }> {
    const solo = await mkItem();
    await db.insert(plaidAccountsTable).values({ userId: TEST_USER, householdId: H, itemId: solo.id, accountId: "new-1", name: "Sample Card", mask: "1234", type: "credit", subtype: "credit card", firstSyncCompletedAt: new Date("2026-01-01") });
    return solo;
  }

  it("a FAILED account list drops nothing", async () => {
    await seedSolo();
    const other = await mkItem();
    current = "other"; listing = { other: "fail" }; feed = { other: [t("f-1", "old-1", 30)] };
    await syncPlaidItem(TEST_USER, other.id);
    // Nothing is dropped: with no account row to hold them the rows are held back and the cursor stays, so the next
    // sync that can read the list stores them (newBankFloorHoles covers that second step).
    expect(await total()).toEqual({ n: 0, sum: 0 });
    const [after] = await db.select().from(plaidItemsTable).where(eq(plaidItemsTable.id, other.id));
    expect(after!.cursor ?? null).toBeNull();
  });

  it("with NO live sibling holding the account nothing is dropped", async () => {
    const dead = await mkItem({ lastSyncErrorCode: "ITEM_LOGIN_REQUIRED" });
    await db.insert(plaidAccountsTable).values({ userId: TEST_USER, householdId: H, itemId: dead.id, accountId: "dead-1", name: "Sample Card", mask: "1234", type: "credit", subtype: "credit card", firstSyncCompletedAt: new Date("2026-01-01") });
    const other = await mkItem();
    current = "other"; listing = { other: [OLD_ACCT] }; feed = { other: [t("k-1", "old-1", 45)] };
    await syncPlaidItem(TEST_USER, other.id);
    // Not dropped, held: no account row holds old-1 on a household that already has accounts, so nothing is stored
    // and the cursor stays where it was.
    expect(await total()).toEqual({ n: 0, sum: 0 });
    const [after] = await db.select().from(plaidItemsTable).where(eq(plaidItemsTable.id, other.id));
    expect(after!.cursor ?? null).toBeNull();
  });

  it("live sibling holding the account: over three syncs (add, pending to posted, removal) totals equal the single-connection totals", async () => {
    const solo = await seedSolo();
    current = "solo"; feed = { solo: [t("s-1", "new-1", 40), t("s-2", "new-1", 15)] };
    await syncPlaidItem(TEST_USER, solo.id);
    const single = await total();
    const old = await mkItem();
    current = "old"; listing = { old: [OLD_ACCT] };
    feed = { old: [{ ...t("w-1", "old-1", 12), pending: true } as never, t("w-2", "old-1", 8)] };
    await syncPlaidItem(TEST_USER, old.id);
    expect(await total()).toEqual(single);
    feed = {}; modifiedFeed = { old: [t("w-1", "old-1", 12.5)] };
    await syncPlaidItem(TEST_USER, old.id);
    expect(await total()).toEqual(single);
    modifiedFeed = {}; removedIds = ["w-2"];
    await syncPlaidItem(TEST_USER, old.id);
    expect(await total()).toEqual(single);
  });
});
