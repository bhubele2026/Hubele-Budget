// A card or a second bank the owner links after the new-bank feature never rewrites a closed month: rows dated
// before this month are not imported; this month's rows are. The first (main) bank keeps the old rule.
// Invented institution and amounts only.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createTestHousehold } from "./_helpers/testHousehold";

const USER = `nbgate-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
let H: string;
type Txn = { transaction_id: string; account_id: string; date: string; amount: number; name: string };
let feed: Txn[] = [];
let fedModified: Txn[] = [];
let fedPending = false;
vi.mock("../lib/plaid", async () => {
  const actual = await vi.importActual<typeof import("../lib/plaid")>("../lib/plaid");
  return {
    ...actual,
    plaid: () => ({
      transactionsSync: async () => ({ data: { added: feed.map((x) => ({ ...x, pending: fedPending })), modified: fedModified, removed: [], next_cursor: "c", has_more: false } }),
      accountsGet: async () => ({ data: { accounts: [] } }),
      accountsBalanceGet: async () => ({ data: { accounts: [] } }),
      itemGet: async () => ({ data: { item: { item_id: "x", consent_expiration_time: null } } }),
    }),
  };
});
import { db, plaidAccountsTable, plaidItemsTable, transactionsTable, settingsTable, forecastSettingsTable } from "@workspace/db";
import { syncPlaidItem } from "../lib/plaidSync";
import { upsertPlaidAccountFromApi } from "../lib/upsertPlaidAccount";
import { householdTodayISO, addDaysISO } from "../lib/householdClock";

async function cleanup() {
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, USER));
  await db.delete(settingsTable).where(eq(settingsTable.userId, USER));
  await db.delete(forecastSettingsTable).where(eq(forecastSettingsTable.userId, USER));
}
// These cases link a second bank, which ships switched off (lib/secondBank.ts).
process.env.H2_SECOND_BANK = "on";

beforeAll(async () => { H = (await createTestHousehold(USER)).householdId; await cleanup(); });
afterAll(cleanup);
beforeEach(async () => { await cleanup(); fedModified = []; fedPending = false; });

const mkItem = async (name: string, slug: string) => (await db.insert(plaidItemsTable).values({
  userId: USER, householdId: H, itemId: `item-${randomUUID()}`, accessToken: `access-sandbox-${randomUUID()}`, institutionName: name, institutionSlug: slug,
}).returning())[0]!;
const mkAcct = async (itemId: string, accountId: string, type: string, subtype: string, mask: string, own: boolean) =>
  db.insert(plaidAccountsTable).values({ userId: USER, householdId: H, itemId, accountId, name: `Sample ${mask}`, mask, type, subtype, beforeOwnTransfers: own });
const sum = async (from: string, to: string) => {
  const rows = await db.select({ a: transactionsTable.amount, d: transactionsTable.occurredOn }).from(transactionsTable).where(eq(transactionsTable.userId, USER));
  const r = rows.filter((x) => x.d >= from && x.d <= to);
  return { n: r.length, sum: Math.round(r.reduce((s, x) => s + Number(x.a), 0) * 100) / 100 };
};
const today = householdTodayISO();
const old = addDaysISO(today, -45);
const older = addDaysISO(today, -80);
const t = (id: string, acct: string, date: string, amt: number): Txn => ({ transaction_id: id, account_id: acct, date, amount: amt, name: "Corner Market" });
const closed = () => sum("2000-01-01", addDaysISO(`${today.slice(0, 7)}-01`, -1));
const apiAcct = (id: string, type: string, subtype: string, mask: string) => ({ account_id: id, name: `Sample ${mask}`, official_name: null, mask, type, subtype });

describe("import floor for an account added after this feature", () => {
  it("a new card: over three syncs (added, pending, modified) a closed month never changes; this month's rows arrive", async () => {
    const bank = await mkItem("Harbor Bank", "harbor");
    await mkAcct(bank.id, "main-1", "depository", "checking", "1111", true);
    const item = await mkItem("Harbor Cards", "harborcards");
    // Stored through the one upsert every path uses: the household already has accounts, so the floor is set.
    await upsertPlaidAccountFromApi({ householdId: H, userId: USER, itemRowId: item.id, institutionName: "Harbor Cards", account: apiAcct("card-1", "credit", "credit card", "2222") as never });
    const [acct] = await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.accountId, "card-1"));
    expect(acct!.importFloorDate).toBe(`${today.slice(0, 7)}-01`);
    expect(acct!.beforeOwnTransfers).toBe(false);
    const before = await closed();
    feed = [t("p-now", "card-1", today, 12.5)];
    await syncPlaidItem(USER, item.id);
    expect(await closed()).toEqual(before);
    // A later sync: history from two earlier months, one of them still pending, and a modified earlier row.
    feed = [t("p-old", "card-1", old, 90), t("p-older", "card-1", older, 33)];
    fedPending = true;
    fedModified = [t("p-now", "card-1", today, 12.5), t("p-old2", "card-1", old, 5)];
    await syncPlaidItem(USER, item.id);
    expect(await closed()).toEqual(before);
    expect(await sum(addDaysISO(today, -1), today)).toEqual({ n: 1, sum: -12.5 });
  });

  it("a second bank is floored the same way; the first bank linked is the main bank and keeps its history", async () => {
    const first = await mkItem("Harbor Bank", "harbor");
    await upsertPlaidAccountFromApi({ householdId: H, userId: USER, itemRowId: first.id, institutionName: "Harbor Bank", account: apiAcct("main-1", "depository", "checking", "1111") as never });
    const second = await mkItem("Lakeside Credit Union", "lakeside");
    await upsertPlaidAccountFromApi({ householdId: H, userId: USER, itemRowId: second.id, institutionName: "Lakeside Credit Union", account: apiAcct("bank-2", "depository", "savings", "3333") as never });
    const rows = await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.userId, USER));
    expect(Object.fromEntries(rows.map((r) => [r.accountId, r.importFloorDate]))).toEqual({ "main-1": null, "bank-2": `${today.slice(0, 7)}-01` });
    feed = [t("q-old", "bank-2", old, 40), t("q-now", "bank-2", today, 7)];
    await syncPlaidItem(USER, second.id);
    expect(await closed()).toEqual({ n: 0, sum: 0 });
    feed = [t("r-old", "main-1", old, 33)];
    await syncPlaidItem(USER, first.id);
    expect(await closed()).toEqual({ n: 1, sum: -33 });
  });

  it("an account that already exists (no floor) behaves as before", async () => {
    const item = await mkItem("Harbor Cards", "harborcards");
    await mkAcct(item.id, "card-9", "credit", "credit card", "9999", true);
    feed = [t("z-old", "card-9", old, 21)];
    await syncPlaidItem(USER, item.id);
    expect(await closed()).toEqual({ n: 1, sum: -21 });
  });
});
