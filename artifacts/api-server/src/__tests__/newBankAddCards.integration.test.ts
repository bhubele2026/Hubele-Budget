// Adding cards at an already-linked institution, and two cards that share a last four.
// Invented institution, masks and amounts.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { and, eq } from "drizzle-orm";

const TEST_USER = `newbank-add-${process.pid}-${Date.now()}-${randomUUID().slice(0, 6)}`;
let TEST_HOUSEHOLD_ID: string;

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string },
    _res: unknown,
    next: () => void,
  ) => {
    req.userId = TEST_USER;
    req.actualUserId = TEST_USER;
    req.householdId = TEST_HOUSEHOLD_ID;
    req.householdOwnerId = TEST_USER;
    next();
  },
}));

type Acct = { account_id: string; name: string; official_name?: string; type: string; subtype: string; mask: string };
let nextExchangeItemId = "item-x";
let nextAccounts: Acct[] = [];
let lastLinkTokenRequest: Record<string, unknown> | null = null;

vi.mock("../lib/plaid", async () => {
  const actual = await vi.importActual<typeof import("../lib/plaid")>("../lib/plaid");
  return {
    ...actual,
    plaid: () => ({
      itemPublicTokenExchange: async () => ({ data: { access_token: `access-sandbox-${randomUUID()}`, item_id: nextExchangeItemId } }),
      itemGet: async () => ({ data: { item: { item_id: nextExchangeItemId, institution_id: "ins_x", consent_expiration_time: null } } }),
      institutionsGetById: async () => ({ data: { institution: { name: "American Express" } } }),
      accountsGet: async () => ({ data: { accounts: nextAccounts } }),
      linkTokenCreate: async (req: Record<string, unknown>) => {
        lastLinkTokenRequest = req;
        return { data: { link_token: "link-sandbox-test", expiration: "2026-12-31T00:00:00Z" } };
      },
      transactionsSync: async () => ({ data: { added: [], modified: [], removed: [], next_cursor: "c1", has_more: false } }),
      transactionsGet: async () => ({ data: { transactions: [], total_transactions: 0 } }),
      accountsBalanceGet: async () => ({ data: { accounts: [] } }),
      liabilitiesGet: async () => ({ data: { liabilities: {}, accounts: [] } }),
    }),
  };
});

import { db, plaidAccountsTable, plaidItemsTable, transactionsTable, settingsTable, debtsTable } from "@workspace/db";
import plaidRouter from "../routes/plaid";
import { dedupePlaidAccountsForUser } from "../lib/dedupePlaidAccounts";
import { upsertPlaidAccountsFromApi } from "../lib/upsertPlaidAccount";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
app.use(plaidRouter);
let server: Server;
let baseUrl: string;

async function cleanup() {
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, TEST_USER));
  await db.delete(debtsTable).where(eq(debtsTable.userId, TEST_USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, TEST_USER));
  await db.delete(settingsTable).where(eq(settingsTable.userId, TEST_USER));
}
beforeAll(async () => {
  TEST_HOUSEHOLD_ID = (await createTestHousehold(TEST_USER)).householdId;
  await cleanup();
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no addr");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});
afterAll(async () => {
  await cleanup();
  await new Promise<void>((r) => server.close(() => r()));
});
beforeEach(async () => {
  await cleanup();
  lastLinkTokenRequest = null;
});

const card = (id: string, name: string, mask: string, extra: Partial<Acct> = {}): Acct => ({
  account_id: id, name, type: "credit", subtype: "credit card", mask, ...extra,
});

async function seedItem(slug = "amex", name = "American Express") {
  const [it] = await db
    .insert(plaidItemsTable)
    .values({
      userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, itemId: `item-${randomUUID().slice(0, 8)}`,
      accessToken: `access-sandbox-${randomUUID()}`, institutionId: "ins_x", institutionName: name, institutionSlug: slug,
    })
    .returning();
  return it!;
}
async function seedAccount(itemId: string, a: Acct, listed = true) {
  const [r] = await db
    .insert(plaidAccountsTable)
    .values({ userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, itemId, accountId: a.account_id, name: a.name, mask: a.mask, type: a.type, subtype: a.subtype, ...(listed ? { listedAt: new Date() } : {}) })
    .returning();
  return r!;
}
async function seedTxn(accountExternal: string, n: number) {
  for (let i = 0; i < n; i++) {
    await db.insert(transactionsTable).values({
      userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, occurredOn: "2026-12-01", description: `Purchase ${i}`,
      amount: "-10.00", source: "plaid:amex", plaidAccountId: accountExternal, plaidTransactionId: `pt-${randomUUID()}`,
    });
  }
}
const count = async (ext: string) =>
  (await db.select().from(transactionsTable).where(and(eq(transactionsTable.userId, TEST_USER), eq(transactionsTable.plaidAccountId, ext)))).length;

describe("fresh link of a second item at the same institution", () => {
  it("two existing cards + a new item returning those two plus two new cards: four accounts, history attached, counts unchanged", async () => {
    const old = await seedItem();
    const a = await seedAccount(old.id, card("old-a", "Platinum Card", "1009"));
    const b = await seedAccount(old.id, card("old-b", "Platinum Card", "1009")); // same name AND last four
    await seedTxn("old-a", 3);
    await seedTxn("old-b", 5);
    await db.insert(settingsTable).values({ userId: TEST_USER, preferences: { amexCardNames: { "old-a": "Everyday" } } });

    nextExchangeItemId = `fresh-${randomUUID().slice(0, 8)}`;
    nextAccounts = [
      card("new-a", "Platinum Card", "1009"),
      card("new-b", "Platinum Card", "1009"),
      card("new-c", "Gold Card", "4455"),
      card("new-d", "Delta Card", "1009"),
    ];
    const r = await fetch(`${baseUrl}/plaid/exchange`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ publicToken: "public-sandbox-x" }),
    });
    expect(r.status).toBe(200);
    const accts = await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
    expect(accts).toHaveLength(4);
    expect(new Set(accts.map((x) => x.accountId))).toEqual(new Set(["new-a", "new-b", "new-c", "new-d"]));
    // The two existing rows kept their row ids.
    const ids = new Set(accts.map((x) => x.id));
    expect(ids.has(a.id) && ids.has(b.id)).toBe(true);
    // Their history followed them: 3 and 5 rows, nothing pruned, none orphaned.
    const rowA = accts.find((x) => x.id === a.id)!;
    const rowB = accts.find((x) => x.id === b.id)!;
    expect((await count(rowA.accountId)) + (await count(rowB.accountId))).toBe(8);
    expect(new Set([await count(rowA.accountId), await count(rowB.accountId)])).toEqual(new Set([3, 5]));
    expect(await count("old-a")).toBe(0);
    // The owner's name for the card followed its new id.
    const [s] = await db.select().from(settingsTable).where(eq(settingsTable.userId, TEST_USER));
    const names = (s!.preferences as { amexCardNames: Record<string, string> }).amexCardNames;
    expect(Object.values(names)).toEqual(["Everyday"]);
    expect(Object.keys(names)[0]).toBe(rowA.accountId);
  });
});

describe("two accounts in one Plaid response are two accounts", () => {
  it("same mask and same name: two rows, on a first link and on every refresh", async () => {
    const it = await seedItem();
    const resp = [card("p1", "Platinum Card", "2020"), card("p2", "Platinum Card", "2020")];
    for (let i = 0; i < 3; i++) {
      await upsertPlaidAccountsFromApi({ householdId: TEST_HOUSEHOLD_ID, userId: TEST_USER, itemRowId: it.id, institutionName: "American Express", accounts: resp });
    }
    const rows = await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
    expect(rows.map((r) => r.accountId).sort()).toEqual(["p1", "p2"]);
    // A response listing the second one first still keeps each row on its own id.
    await upsertPlaidAccountsFromApi({ householdId: TEST_HOUSEHOLD_ID, userId: TEST_USER, itemRowId: it.id, institutionName: "American Express", accounts: [...resp].reverse() });
    expect((await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER)))).toHaveLength(2);
  });

  it("the dedupe never merges two cards of one item, however alike", async () => {
    const it = await seedItem();
    await seedAccount(it.id, card("q1", "Platinum Card", "3030"));
    await seedAccount(it.id, card("q2", "Platinum Card", "3030"));
    await seedTxn("q1", 2);
    await seedTxn("q2", 2);
    const report = await dedupePlaidAccountsForUser(TEST_USER);
    expect(report.duplicatesRemoved).toBe(0);
    expect(await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER))).toHaveLength(2);
    expect(await count("q1")).toBe(2);
    expect(await count("q2")).toBe(2);
  });

  it("a re-link twin on another item still merges, one per card", async () => {
    const i1 = await seedItem();
    const i2 = await seedItem();
    await seedAccount(i1.id, card("r1", "Platinum Card", "4040"));
    await seedAccount(i1.id, card("r2", "Platinum Card", "4040"));
    await seedAccount(i2.id, card("r3", "Platinum Card", "4040"));
    await seedAccount(i2.id, card("r4", "Platinum Card", "4040"));
    const report = await dedupePlaidAccountsForUser(TEST_USER);
    expect(report.duplicatesRemoved).toBe(2);
    expect(await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER))).toHaveLength(2);
  });

  it("a stale twin the latest list no longer names folds into the live card; the live sibling stays", async () => {
    const it = await seedItem();
    await seedAccount(it.id, card("t1", "Platinum Card", "6061"));
    await seedAccount(it.id, card("t2", "Platinum Card", "6061"));
    await seedAccount(it.id, card("t3-old", "Platinum Card", "6061"), false);
    await seedTxn("t3-old", 2);
    const report = await dedupePlaidAccountsForUser(TEST_USER);
    expect(report.duplicatesRemoved).toBe(1);
    const rows = await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
    expect(rows.map((r) => r.accountId).sort()).toEqual(["t1", "t2"]);
    expect((await count("t1")) + (await count("t2"))).toBe(2);
  });

  it("a card and a checking account that share a last four are never twins", async () => {
    const it = await seedItem();
    await seedAccount(it.id, card("s1", "Rewards", "5050"));
    await seedAccount(it.id, { account_id: "s2", name: "Rewards", type: "depository", subtype: "checking", mask: "5050" });
    const report = await dedupePlaidAccountsForUser(TEST_USER);
    expect(report.duplicatesRemoved).toBe(0);
  });
});

describe("a second bank is not the synthetic Chase seed", () => {
  it("a bank that is not Chase never absorbs or drops accounts", async () => {
    const it = await seedItem("cedar-hollow-bank", "Cedar Hollow Bank");
    await seedAccount(it.id, { account_id: "c1", name: "Checking", type: "depository", subtype: "checking", mask: "6060" });
    const report = await dedupePlaidAccountsForUser(TEST_USER);
    expect(report.syntheticDropped).toBe(false);
    expect(report.duplicatesRemoved).toBe(0);
  });
});

describe("Add another account from this bank", () => {
  it("opens Link in update mode with account selection, and pulls the item's accounts after", async () => {
    const it = await seedItem();
    await seedAccount(it.id, card("e1", "Platinum Card", "7070"));
    await seedTxn("e1", 4);
    const tok = await fetch(`${baseUrl}/plaid/link-token/update`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ itemId: it.id, addAccounts: true }),
    });
    expect(tok.status).toBe(200);
    expect((lastLinkTokenRequest as { update?: { account_selection_enabled?: boolean } }).update).toEqual({ account_selection_enabled: true });
    // Plain re-auth does not ask for selection.
    await fetch(`${baseUrl}/plaid/link-token/update`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ itemId: it.id }),
    });
    expect((lastLinkTokenRequest as { update?: unknown }).update).toBeUndefined();

    nextAccounts = [card("e1", "Platinum Card", "7070"), card("e2", "Platinum Card", "7070"), card("e3", "Gold Card", "8080")];
    const r = await fetch(`${baseUrl}/plaid/accounts-added`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ itemId: it.id }),
    });
    expect(r.status).toBe(200);
    const rows = await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
    expect(rows.map((x) => x.accountId).sort()).toEqual(["e1", "e2", "e3"]);
    expect(rows.every((x) => x.itemId === it.id)).toBe(true);
    expect(await count("e1")).toBe(4);
    expect(await db.select().from(plaidItemsTable).where(eq(plaidItemsTable.userId, TEST_USER))).toHaveLength(1);
  });
});
