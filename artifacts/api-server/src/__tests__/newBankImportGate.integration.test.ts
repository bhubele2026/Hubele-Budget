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
vi.mock("../lib/plaid", async () => {
  const actual = await vi.importActual<typeof import("../lib/plaid")>("../lib/plaid");
  return {
    ...actual,
    plaid: () => ({
      transactionsSync: async () => ({ data: { added: feed, modified: [], removed: [], next_cursor: "c", has_more: false } }),
      accountsGet: async () => ({ data: { accounts: [] } }),
      accountsBalanceGet: async () => ({ data: { accounts: [] } }),
      itemGet: async () => ({ data: { item: { item_id: "x", consent_expiration_time: null } } }),
    }),
  };
});
import { db, plaidAccountsTable, plaidItemsTable, transactionsTable, settingsTable, forecastSettingsTable } from "@workspace/db";
import { syncPlaidItem } from "../lib/plaidSync";
import { autoDetectCutoffsForItem } from "../lib/plaidImportCutoff";
import { householdTodayISO, addDaysISO } from "../lib/householdClock";

async function cleanup() {
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, USER));
  await db.delete(settingsTable).where(eq(settingsTable.userId, USER));
  await db.delete(forecastSettingsTable).where(eq(forecastSettingsTable.userId, USER));
}
beforeAll(async () => { H = (await createTestHousehold(USER)).householdId; await cleanup(); });
afterAll(cleanup);
beforeEach(cleanup);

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
const t = (id: string, acct: string, date: string, amt: number): Txn => ({ transaction_id: id, account_id: acct, date, amount: amt, name: "Corner Market" });

describe("import gate for an account the owner links", () => {
  it("a new card: a past month's totals are identical before and after; this month's rows arrive", async () => {
    const bank = await mkItem("Harbor Bank", "harbor");
    await mkAcct(bank.id, "main-1", "depository", "checking", "1111", true);
    const before = await sum("2000-01-01", addDaysISO(today, -40));
    const item = await mkItem("Harbor Cards", "harborcards");
    await mkAcct(item.id, "card-1", "credit", "credit card", "2222", false);
    await autoDetectCutoffsForItem(USER, item.id, "harborcards");
    feed = [t("p-old", "card-1", old, 90), t("p-now", "card-1", today, 12.5)];
    await syncPlaidItem(USER, item.id);
    expect(await sum("2000-01-01", addDaysISO(today, -40))).toEqual(before);
    expect(await sum(addDaysISO(today, -1), today)).toEqual({ n: 1, sum: -12.5 });
  });

  it("a second bank that is not the main bank is gated the same way", async () => {
    const bank = await mkItem("Harbor Bank", "harbor");
    const [main] = await mkAcct(bank.id, "main-1", "depository", "checking", "1111", true).then(() => db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.accountId, "main-1")));
    await db.insert(forecastSettingsTable).values({ userId: USER, householdId: H, bankSnapshotAccountId: main!.id } as never).onConflictDoNothing();
    const item = await mkItem("Lakeside Credit Union", "lakeside");
    await mkAcct(item.id, "bank-2", "depository", "savings", "3333", false);
    await autoDetectCutoffsForItem(USER, item.id, "lakeside");
    feed = [t("q-old", "bank-2", old, 40), t("q-now", "bank-2", today, 7)];
    await syncPlaidItem(USER, item.id);
    expect(await sum("2000-01-01", addDaysISO(today, -40))).toEqual({ n: 0, sum: 0 });
    expect(await sum(addDaysISO(today, -1), today)).toEqual({ n: 1, sum: -7 });
  });

  it("the first bank linked is the main bank and keeps its history", async () => {
    const item = await mkItem("Harbor Bank", "harbor");
    await mkAcct(item.id, "main-1", "depository", "checking", "1111", false);
    await autoDetectCutoffsForItem(USER, item.id, "harbor");
    feed = [t("r-old", "main-1", old, 33)];
    await syncPlaidItem(USER, item.id);
    expect(await sum("2000-01-01", addDaysISO(today, -40))).toEqual({ n: 1, sum: -33 });
  });
});
