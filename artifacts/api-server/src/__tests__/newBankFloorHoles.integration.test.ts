// The import floor holds on the gap backfill and is enforced when an account row is created; rows of a bank account
// the second-bank-off rule skips are dropped; nothing ever holds a cursor. Invented institution and amounts only.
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
let nextCursor = "cursor-2";
vi.mock("../lib/plaid", async () => {
  const actual = await vi.importActual<typeof import("../lib/plaid")>("../lib/plaid");
  return {
    ...actual,
    plaid: () => ({
      transactionsSync: async () => ({ data: { added: syncFeed, modified: [], removed: [], next_cursor: nextCursor, has_more: false } }),
      transactionsGet: async (req: { start_date: string }) => { getStart = req.start_date; return { data: { transactions: getFeed, total_transactions: getFeed.length } }; },
      accountsGet: async () => { if (listing === "fail") throw new Error("list failed"); return { data: { accounts: listing } }; },
      accountsBalanceGet: async () => ({ data: { accounts: [] } }),
      itemGet: async () => ({ data: { item: { item_id: "x", consent_expiration_time: null } } }),
    }),
  };
});
import { db, plaidAccountsTable, plaidItemsTable, transactionsTable, settingsTable } from "@workspace/db";
import { syncPlaidItem, runGapBackfillForItem } from "../lib/plaidSync";
import { upsertPlaidAccountsFromApi } from "../lib/upsertPlaidAccount";
import { householdTodayISO } from "../lib/householdClock";

async function cleanup() {
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, USER));
  await db.delete(settingsTable).where(eq(settingsTable.userId, USER));
}
beforeAll(async () => { H = (await createTestHousehold(USER)).householdId; await cleanup(); });
afterAll(cleanup);
beforeEach(async () => { await cleanup(); syncFeed = []; getFeed = []; listing = []; getStart = ""; nextCursor = "cursor-2"; });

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

const FLOOR = `${householdTodayISO().slice(0, 7)}-01`;
const TODAY = householdTodayISO();
const cursorOf = async (id: string) => (await db.select().from(plaidItemsTable).where(eq(plaidItemsTable.id, id)))[0]!.cursor;
const card = (id: string, mask: string) => ({ account_id: id, name: `Sample ${mask}`, official_name: null, mask, type: "credit", subtype: "credit card" });
const bank = (id: string, mask: string) => ({ account_id: id, name: `Issuer Checking ${mask}`, official_name: null, mask, type: "depository", subtype: "checking" });

describe("the floor is enforced when the account row is created (no holding)", () => {
  it("a failed account list on the first sync stores the rows as ever and the cursor moves; the later row creation removes the pre-floor ones", async () => {
    const other = await mkItem();
    await db.insert(plaidAccountsTable).values({ userId: USER, householdId: H, itemId: other.id, accountId: "main-1", name: "Cedar Checking", mask: "1111", type: "depository", subtype: "checking" });
    const item = await mkItem("cursor-1");
    syncFeed = [t("h-old", "new-card", "2020-09-10", 70), t("h-now", "new-card", TODAY, 11)];
    listing = "fail"; // the account list cannot be read
    await syncPlaidItem(USER, item.id);
    expect((await rows()).length).toBe(2); // stored exactly as on main
    expect(await cursorOf(item.id)).toBe("cursor-2"); // the cursor always advances
    // The list is readable on the next sync: the row is created with its floor, and the pre-floor row goes.
    listing = [card("new-card", "4321")];
    nextCursor = "cursor-3";
    syncFeed = [t("h-next", "new-card", TODAY, 5)];
    await syncPlaidItem(USER, item.id);
    const got = await rows();
    expect(got.map((r) => r.a).sort()).toEqual(["-11.00", "-5.00"]);
    expect(got.some((r) => r.d < FLOOR)).toBe(false);
    expect(await cursorOf(item.id)).toBe("cursor-3");
    // Nothing else moved: a later sync with no new rows changes nothing.
    syncFeed = [];
    nextCursor = "cursor-4";
    await syncPlaidItem(USER, item.id);
    expect((await rows()).length).toBe(2);
  });

  it("a household with no accounts yet keeps the old behaviour", async () => {
    const item = await mkItem();
    syncFeed = [t("k-1", "first-card", "2020-09-10", 20)];
    listing = "fail";
    await syncPlaidItem(USER, item.id);
    expect((await rows()).length).toBe(1);
  });

  it("an existing connection with orphan rows for a never-listed account stores them as on main, cursor advancing", async () => {
    const other = await mkItem();
    await db.insert(plaidAccountsTable).values({ userId: USER, householdId: H, itemId: other.id, accountId: "main-1", name: "Cedar Checking", mask: "1111", type: "depository", subtype: "checking" });
    const item = await mkItem("cursor-1");
    syncFeed = [t("o-1", "orphan-x", "2020-09-10", 33)];
    listing = []; // listed, and the account is not on the list
    await syncPlaidItem(USER, item.id);
    expect((await rows()).map((r) => r.a)).toEqual(["-33.00"]);
    expect(await cursorOf(item.id)).toBe("cursor-2");
  });
});

describe("second bank off: only cards are stored, and nothing holds the cursor", () => {
  const prev = process.env["H2_SECOND_BANK"];
  beforeAll(() => { process.env["H2_SECOND_BANK"] = "off"; });
  afterAll(() => { if (prev === undefined) delete process.env["H2_SECOND_BANK"]; else process.env["H2_SECOND_BANK"] = prev; });

  it("cards and a bank account ticked at the issuer: only cards stored; three more syncs keep the cursor moving, store each card row once, never the bank rows", async () => {
    const mainItem = await mkItem();
    await db.insert(plaidAccountsTable).values({ userId: USER, householdId: H, itemId: mainItem.id, accountId: "main-1", name: "Cedar Checking", mask: "1111", type: "depository", subtype: "checking" });
    const item = await mkItem("c0");
    const all = [card("card-a", "1001"), card("card-b", "1002"), bank("bank-x", "9009")];
    await upsertPlaidAccountsFromApi({ householdId: H, userId: USER, itemRowId: item.id, institutionName: "Harbor Cards", accounts: all as never, addingAccounts: true });
    const stored = await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.itemId, item.id));
    expect(stored.map((x) => x.accountId).sort()).toEqual(["card-a", "card-b"]);
    listing = all;
    const added: number[] = [];
    for (const n of [1, 2, 3]) {
      nextCursor = `c${n}`;
      syncFeed = [t(`a${n}`, "card-a", TODAY, 10 + n), t(`b${n}`, "card-b", TODAY, 20 + n), t(`x${n}`, "bank-x", TODAY, 100 + n)];
      const r = await syncPlaidItem(USER, item.id);
      added.push((r as { added?: number }).added ?? -1);
      expect(await cursorOf(item.id)).toBe(`c${n}`);
      if (n === 1) {
        // The person deletes one card row; it must not come back on later syncs.
        await db.delete(transactionsTable).where(eq(transactionsTable.plaidTransactionId, "a1"));
      }
    }
    const got = await db.select().from(transactionsTable).where(eq(transactionsTable.userId, USER));
    expect(got.map((r) => r.plaidTransactionId).sort()).toEqual(["a2", "a3", "b1", "b2", "b3"]);
    expect(got.some((r) => r.plaidAccountId === "bank-x")).toBe(false);
    expect(added).toEqual([2, 2, 2]); // the bank rows are never counted
  });
});

describe("an account row recreated for an account the ledger already holds older rows for is an existing account", () => {
  it("no floor, counted as before the feature, not monthly by default; a never-seen card gets all three", async () => {
    const mainItem = await mkItem();
    await db.insert(plaidAccountsTable).values({ userId: USER, householdId: H, itemId: mainItem.id, accountId: "main-1", name: "Cedar Checking", mask: "1111", type: "depository", subtype: "checking" });
    const item = await mkItem();
    // Rows from before this month: the account row was deleted, the rows stayed.
    await db.insert(transactionsTable).values({ userId: USER, householdId: H, occurredOn: "2020-09-10", description: "Corner Market", amount: "-9.00", source: "plaid:harborcards", plaidAccountId: "gone-card", plaidTransactionId: `pt-${randomUUID()}`, pending: false, createdAt: new Date("2020-09-11T12:00:00Z") });
    await upsertPlaidAccountsFromApi({ householdId: H, userId: USER, itemRowId: item.id, institutionName: "Harbor Cards", accounts: [card("gone-card", "5005"), card("brand-new", "6006")] as never, addingAccounts: true });
    const r = await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.itemId, item.id));
    const pick = (id: string) => { const x = r.find((y) => y.accountId === id)!; return [x.importFloorDate, x.beforeOwnTransfers, x.monthlyByDefault]; };
    expect(pick("gone-card")).toEqual([null, true, false]);
    expect(pick("brand-new")).toEqual([FLOOR, false, true]);
    expect((await rows()).length).toBe(1); // the old row stays
  });
});
