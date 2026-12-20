// The import floor holds on the gap backfill, and rows of an account with no account row yet are held (not stored,
// cursor not advanced) until the row exists. Invented institution and amounts only.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createTestHousehold } from "./_helpers/testHousehold";

const USER = `nbfloor-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
let H: string;
type Txn = { transaction_id: string; account_id: string; date: string; amount: number; name: string };
let syncFeed: Txn[] = [];
let getFeed: Txn[] = [];
let listing: unknown[] | "fail" = [];
let getStart = "";
vi.mock("../lib/plaid", async () => {
  const actual = await vi.importActual<typeof import("../lib/plaid")>("../lib/plaid");
  return {
    ...actual,
    plaid: () => ({
      transactionsSync: async () => ({ data: { added: syncFeed, modified: [], removed: [], next_cursor: "cursor-2", has_more: false } }),
      transactionsGet: async (req: { start_date: string }) => { getStart = req.start_date; return { data: { transactions: getFeed, total_transactions: getFeed.length } }; },
      accountsGet: async () => { if (listing === "fail") throw new Error("list failed"); return { data: { accounts: listing } }; },
      accountsBalanceGet: async () => ({ data: { accounts: [] } }),
      itemGet: async () => ({ data: { item: { item_id: "x", consent_expiration_time: null } } }),
    }),
  };
});
import { db, plaidAccountsTable, plaidItemsTable, transactionsTable, settingsTable } from "@workspace/db";
import { syncPlaidItem, runGapBackfillForItem } from "../lib/plaidSync";

async function cleanup() {
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, USER));
  await db.delete(settingsTable).where(eq(settingsTable.userId, USER));
}
beforeAll(async () => { H = (await createTestHousehold(USER)).householdId; await cleanup(); });
afterAll(cleanup);
beforeEach(async () => { await cleanup(); syncFeed = []; getFeed = []; listing = []; getStart = ""; });

const mkItem = async (cursor: string | null = null) => (await db.insert(plaidItemsTable).values({ userId: USER, householdId: H, itemId: `item-${randomUUID()}`, accessToken: `access-sandbox-${randomUUID()}`, institutionId: "ins_f", institutionName: "Harbor Cards", institutionSlug: "harborcards", cursor }).returning())[0]!;
const t = (id: string, acct: string, date: string, amt: number): Txn => ({ transaction_id: id, account_id: acct, date, amount: amt, name: "Corner Market" });
const rows = async () => (await db.select({ a: transactionsTable.amount, d: transactionsTable.occurredOn }).from(transactionsTable).where(eq(transactionsTable.userId, USER)));

describe("the floor on the gap backfill", () => {
  it("never asks for, and never stores, a row before the account's floor", async () => {
    const item = await mkItem();
    await db.insert(plaidAccountsTable).values({ userId: USER, householdId: H, itemId: item.id, accountId: "c-1", name: "Sample", mask: "1234", type: "credit", subtype: "credit card", importFloorDate: "2026-12-01", importCutoffDate: "2026-06-30" });
    getFeed = [t("g-old", "c-1", "2026-10-05", 50), t("g-now", "c-1", "2026-12-12", 9)];
    await runGapBackfillForItem(USER, item.id, { today: new Date("2026-12-15T12:00:00Z") });
    expect(getStart >= "2026-12-01").toBe(true);
    expect(await rows()).toEqual([{ a: "-9.00", d: "2026-12-12" }]);
  });
});

describe("rows of an account with no account row yet", () => {
  it("are held and the cursor stays put; once the row exists the next sync stores them under the floor", async () => {
    const other = await mkItem();
    await db.insert(plaidAccountsTable).values({ userId: USER, householdId: H, itemId: other.id, accountId: "main-1", name: "Cedar Checking", mask: "1111", type: "depository", subtype: "checking" });
    const item = await mkItem("cursor-1");
    syncFeed = [t("h-old", "new-card", "2026-09-10", 70), t("h-now", "new-card", "2026-12-10", 11)];
    listing = "fail"; // the account list cannot be read
    await syncPlaidItem(USER, item.id);
    expect(await rows()).toEqual([]);
    expect((await db.select().from(plaidItemsTable).where(eq(plaidItemsTable.id, item.id)))[0]!.cursor).toBe("cursor-1");
    // The list is readable now: the row exists (with its floor) and both rows are handed again.
    listing = [{ account_id: "new-card", name: "Sample", official_name: null, mask: "4321", type: "credit", subtype: "credit card" }];
    await syncPlaidItem(USER, item.id);
    const got = await rows();
    expect(got.map((r) => r.d)).toEqual(expect.arrayContaining(["2026-12-10"]));
    expect(got.some((r) => r.d < "2026-12-01")).toBe(false);
    expect((await db.select().from(plaidItemsTable).where(eq(plaidItemsTable.id, item.id)))[0]!.cursor).toBe("cursor-2");
  });

  it("a household with no accounts yet keeps the old behaviour", async () => {
    const item = await mkItem();
    syncFeed = [t("k-1", "first-card", "2026-09-10", 20)];
    listing = "fail";
    await syncPlaidItem(USER, item.id);
    expect((await rows()).length).toBe(1);
  });
});
