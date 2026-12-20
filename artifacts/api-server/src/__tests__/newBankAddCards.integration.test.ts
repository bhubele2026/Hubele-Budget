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
import { dedupePlaidAccountsForUser, splitByKind } from "../lib/dedupePlaidAccounts";
import { readMainBank } from "../lib/mainBank";
import { listCheckingAccounts } from "../routes/forecast";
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
    const a = await seedAccount(old.id, card("old-a", "Platinum Card", "7741"));
    const b = await seedAccount(old.id, card("old-b", "Gold Card", "7741")); // shares the last four
    await seedTxn("old-a", 3);
    await seedTxn("old-b", 5);
    await db.insert(settingsTable).values({ userId: TEST_USER, preferences: { amexCardNames: { "old-a": "Everyday" } } });

    nextExchangeItemId = `fresh-${randomUUID().slice(0, 8)}`;
    nextAccounts = [
      card("new-a", "Platinum Card", "7741"),
      card("new-b", "Gold Card", "7741"),
      card("new-c", "Blue Cash Everyday", "4455"),
      card("new-d", "Delta Sample Card", "7741"),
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

describe("two alike cards whose ids both change at once", () => {
  it("is not guessed: each is added as its own account and the older rows keep their history", async () => {
    const it = await seedItem();
    await seedAccount(it.id, card("old-1", "Platinum Card", "9911"));
    await seedAccount(it.id, card("old-2", "Platinum Card", "9911"));
    await seedTxn("old-1", 3);
    await seedTxn("old-2", 5);
    await db.insert(settingsTable).values({
      userId: TEST_USER,
      preferences: { amexCardNames: { "old-1": "Everyday" }, amexCardPayoffMode: { "old-2": "in_full" } },
    });
    const res = await upsertPlaidAccountsFromApi({
      householdId: TEST_HOUSEHOLD_ID, userId: TEST_USER, itemRowId: it.id, institutionName: "American Express",
      accounts: [card("new-2", "Platinum Card", "9911"), card("new-1", "Platinum Card", "9911")],
    });
    expect(res.map((r) => r.outcome)).toEqual(["inserted", "inserted"]);
    // History stays on the rows it was on; nothing swapped.
    expect(await count("old-1")).toBe(3);
    expect(await count("old-2")).toBe(5);
    expect(await count("new-1")).toBe(0);
    expect(await count("new-2")).toBe(0);
    const [s] = await db.select().from(settingsTable).where(eq(settingsTable.userId, TEST_USER));
    const prefs = s!.preferences as { amexCardNames: Record<string, string>; amexCardPayoffMode: Record<string, string> };
    expect(Object.keys(prefs.amexCardNames)).toEqual(["old-1"]);
    expect(Object.keys(prefs.amexCardPayoffMode)).toEqual(["old-2"]);
  });

  it("a single card whose id changes keeps its history, name and payoff choice", async () => {
    const it = await seedItem();
    await seedAccount(it.id, card("solo-old", "Gold Card", "9922"));
    await seedTxn("solo-old", 4);
    await db.insert(settingsTable).values({
      userId: TEST_USER,
      preferences: { amexCardNames: { "solo-old": "Travel" }, amexCardPayoffMode: { "solo-old": "debt_plan" } },
    });
    const res = await upsertPlaidAccountsFromApi({
      householdId: TEST_HOUSEHOLD_ID, userId: TEST_USER, itemRowId: it.id, institutionName: "American Express",
      accounts: [card("solo-new", "Gold Card", "9922")],
    });
    expect(res[0]!.outcome).toBe("updated-same-item");
    expect(await count("solo-new")).toBe(4);
    const [s] = await db.select().from(settingsTable).where(eq(settingsTable.userId, TEST_USER));
    const prefs = s!.preferences as { amexCardNames: Record<string, string>; amexCardPayoffMode: Record<string, string> };
    expect(prefs.amexCardNames).toEqual({ "solo-new": "Travel" });
    expect(prefs.amexCardPayoffMode).toEqual({ "solo-new": "debt_plan" });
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

describe("an older link that stored no type is the typed account it twins", () => {
  const bank = (id: string, extra: Partial<Acct> = {}) =>
    ({ account_id: id, name: "Cedar Checking", mask: "6161", type: "depository", subtype: "checking", ...extra }) as Acct;

  it("splitByKind: no kind joins the one kind present, and stays alone when there are two", () => {
    const k = (v: string | null) => ({ v });
    const key = (r: { v: string | null }) => r.v;
    expect(splitByKind([k("depository"), k(null)], key)).toHaveLength(1);
    expect(splitByKind([k(null), k(null)], key)).toHaveLength(1);
    expect(splitByKind([k("depository"), k("credit"), k(null)], key)).toHaveLength(3);
  });

  it("the duplicate merge folds a no-type twin of another item into its typed row", async () => {
    const i1 = await seedItem("cedar-hollow-bank", "Cedar Hollow Bank");
    const i2 = await seedItem("cedar-hollow-bank", "Cedar Hollow Bank");
    await seedAccount(i1.id, bank("w1"));
    await seedAccount(i2.id, bank("w2", { type: null as unknown as string, subtype: null as unknown as string }));
    const report = await dedupePlaidAccountsForUser(TEST_USER);
    expect(report.duplicatesRemoved).toBe(1);
    expect(await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER))).toHaveLength(1);
  });

  it("the main bank list names one bank, not two, for a typed row and its no-subtype twin", async () => {
    const i1 = await seedItem("cedar-hollow-bank", "Cedar Hollow Bank");
    const i2 = await seedItem("cedar-hollow-bank", "Cedar Hollow Bank");
    await seedAccount(i1.id, bank("w1"));
    await seedAccount(i2.id, bank("w2", { subtype: null as unknown as string }));
    const list = await readMainBank(TEST_HOUSEHOLD_ID, TEST_USER);
    expect(list.accounts).toHaveLength(1);
    // The bank picker collapses the same twins.
    expect(await listCheckingAccounts(TEST_USER, TEST_HOUSEHOLD_ID, TEST_USER)).toHaveLength(1);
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
