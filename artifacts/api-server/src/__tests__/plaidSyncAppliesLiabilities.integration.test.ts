// ⭐ (WP2 review) THE AS-OF MUST NOT OUTRUN THE BALANCE.
//
// The pending rule cuts at the debt balance's as-of: the later of the card's
// liability fetch and the debt's last Plaid refresh. POST /plaid/sync fetched
// liabilities after every Sync and stamped `liability_last_fetched_at` — even
// for an account whose current balance Plaid did not send — but never put the
// cached balance on the linked debt (GET /debts re-applies only after an hour).
// So right after a Sync a same-day payment left "pending" while `debts.balance`
// still excluded it: Owed read high for up to an hour. Now:
//   - the post-Sync fetch applies the cached balance to the linked debts Plaid
//     owns (the same `applyLiabilityToDebt` GET /debts uses);
//   - only the step that caches a balance stamps the fetch time.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";

const TEST_USER = `sync-apply-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
let TEST_HOUSEHOLD_ID: string;

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string }, _res: unknown, next: () => void) => {
    req.userId = TEST_USER;
    req.actualUserId = TEST_USER;
    req.householdId = TEST_HOUSEHOLD_ID;
    req.householdOwnerId = TEST_USER;
    next();
  },
}));

// The transactions half of the Sync is not under test: every item "syncs" cleanly.
vi.mock("../lib/plaidSync", async () => {
  const actual = await vi.importActual<typeof import("../lib/plaidSync")>("../lib/plaidSync");
  const ok = async (_u: string, itemRowId: string) => ({
    itemId: itemRowId, plaidItemRowId: itemRowId, institutionName: null, added: 0, modified: 0, removed: 0,
    autoCategorized: 0, ruleAttributions: [], error: null,
  });
  return { ...actual, syncPlaidItem: ok, syncPlaidItemSerialized: ok, syncAllForUser: async () => [] };
});

// Plaid's two liability reads, answered per test.
type Acct = { account_id: string; type: string; subtype: string; balances: { current: number | null } };
let accounts: Acct[] = [];
let credit: Array<{ account_id: string; aprs: Array<{ apr_type: string; apr_percentage: number }>; minimum_payment_amount: number | null }> = [];
vi.mock("../lib/plaid", async () => {
  const actual = await vi.importActual<typeof import("../lib/plaid")>("../lib/plaid");
  return {
    ...actual,
    plaid: () => ({
      accountsGet: async () => ({ data: { accounts } }),
      liabilitiesGet: async () => ({ data: { accounts, liabilities: { credit, student: [], mortgage: [] } } }),
    }),
  };
});

import { db, debtBalanceHistoryTable, debtsTable, plaidAccountsTable, plaidItemsTable, transactionsTable } from "@workspace/db";
import plaidRouter from "../routes/plaid";
import { fetchLiabilitiesForItem } from "../lib/plaidLiabilities";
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

async function cleanup(): Promise<void> {
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, TEST_USER));
  await db.delete(debtBalanceHistoryTable).where(eq(debtBalanceHistoryTable.userId, TEST_USER));
  await db.delete(debtsTable).where(eq(debtsTable.userId, TEST_USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, TEST_USER));
}

beforeAll(async () => {
  TEST_HOUSEHOLD_ID = (await createTestHousehold(TEST_USER)).householdId;
  await cleanup();
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no addr");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});
afterAll(async () => {
  await cleanup();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
beforeEach(async () => {
  await cleanup();
  accounts = [];
  credit = [];
});

/** One card item with two card accounts. */
async function seed() {
  const suffix = randomUUID().slice(0, 8);
  const [item] = await db
    .insert(plaidItemsTable)
    .values({
      userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, itemId: `item-${suffix}`,
      // The token guards want a well-formed sandbox token (the suite forces PLAID_ENV=sandbox).
      accessToken: `access-sandbox-${randomUUID()}`, institutionName: "American Express", institutionSlug: "amex",
    })
    .returning();
  const mk = async (mask: string) => {
    const ext = `acct-${mask}-${suffix}`;
    const [a] = await db
      .insert(plaidAccountsTable)
      .values({ userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, itemId: item!.id, accountId: ext, name: `Card ${mask}`, mask, type: "credit", subtype: "credit card" })
      .returning();
    return { rowId: a!.id, ext };
  };
  return { itemRowId: item!.id, plat: await mk("1005"), blue: await mk("1001") };
}

describe("(WP2 review) POST /plaid/sync applies the balances it caches", () => {
  it("a linked debt whose balance Plaid owns takes the fresh balance and sync time; a manual-balance debt is untouched", async () => {
    const { itemRowId, plat, blue } = await seed();
    const oldSync = new Date(Date.now() - 30 * 60 * 1000);
    const [platDebt] = await db
      .insert(debtsTable)
      .values({
        userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, name: "Platinum", balance: "3842.98", apr: "0", minPayment: "85",
        plaidAccountId: plat.rowId, balanceSource: "plaid", plaidLastSyncedAt: oldSync, status: "active",
      })
      .returning();
    const [blueDebt] = await db
      .insert(debtsTable)
      .values({
        userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, name: "Blue", balance: "700.00", apr: "0.2", minPayment: "40",
        plaidAccountId: blue.rowId, balanceSource: "manual", status: "active",
      })
      .returning();
    accounts = [
      { account_id: plat.ext, type: "credit", subtype: "credit card", balances: { current: 1227.27 } },
      { account_id: blue.ext, type: "credit", subtype: "credit card", balances: { current: 650.0 } },
    ];

    const r = await fetch(`${baseUrl}/plaid/sync`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ itemId: itemRowId }),
    });
    expect(r.status).toBe(200);

    const [p] = await db.select().from(debtsTable).where(eq(debtsTable.id, platDebt!.id));
    expect(p!.balance).toBe("1227.27");
    expect(p!.plaidLastSyncedAt!.getTime()).toBeGreaterThan(oldSync.getTime());
    const [b] = await db.select().from(debtsTable).where(eq(debtsTable.id, blueDebt!.id));
    expect(b!.balance).toBe("700.00");
    expect(b!.plaidLastSyncedAt).toBeNull();
  });
});

describe("(WP2 review) the liability fetch time is stamped only with a cached balance", () => {
  it("an account Plaid sent no current balance for keeps its previous stamp; APR and minimum still refresh", async () => {
    const { itemRowId, plat, blue } = await seed();
    const earlier = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    await db.update(plaidAccountsTable).set({ liabilityLastFetchedAt: earlier }).where(eq(plaidAccountsTable.id, blue.rowId));
    accounts = [
      { account_id: plat.ext, type: "credit", subtype: "credit card", balances: { current: 1227.27 } },
      { account_id: blue.ext, type: "credit", subtype: "credit card", balances: { current: null } },
    ];
    credit = [
      { account_id: plat.ext, aprs: [{ apr_type: "purchase_apr", apr_percentage: 0 }], minimum_payment_amount: 85 },
      { account_id: blue.ext, aprs: [{ apr_type: "purchase_apr", apr_percentage: 27.99 }], minimum_payment_amount: 40 },
    ];
    await fetchLiabilitiesForItem(TEST_USER, itemRowId);

    const [p] = await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.id, plat.rowId));
    expect(p!.liabilityBalance).toBe("1227.27");
    expect(p!.liabilityLastFetchedAt).not.toBeNull();
    const [b] = await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.id, blue.rowId));
    expect(b!.liabilityBalance).toBeNull();
    // Before: stamped "now" with no balance behind it.
    expect(b!.liabilityLastFetchedAt!.getTime()).toBe(earlier.getTime());
    expect(b!.liabilityMinPayment).toBe("40.00");
  });
});

describe("⭐ (F5 round 3/4/6) the liability fetch keeps, with each balance it caches, the card's rows pending at that instant — and (round 6) whether it came right after a transactions sync", () => {
  /** One pending and one posted row on Platinum, one pending row on Blue. */
  async function rows(plat: { ext: string }, blue: { ext: string }) {
    const base = { userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, source: "plaid:amex", description: "FUEL STOP" };
    const [pending, posted, otherCard] = await db
      .insert(transactionsTable)
      .values([
        { ...base, plaidAccountId: plat.ext, occurredOn: "2026-10-13", amount: "-35.00", pending: true, plaidTransactionId: `pend-${randomUUID()}` },
        { ...base, plaidAccountId: plat.ext, occurredOn: "2026-10-12", amount: "-55.00", pending: false, plaidTransactionId: `post-${randomUUID()}` },
        { ...base, plaidAccountId: blue.ext, occurredOn: "2026-10-13", amount: "-20.00", pending: true, plaidTransactionId: `blue-${randomUUID()}` },
      ])
      .returning({ id: transactionsTable.id });
    return { pending: pending!, posted: posted!, otherCard: otherCard! };
  }
  const snapshotOf = async (rowId: string) => (await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.id, rowId)))[0]!;

  it("after a sync: the pending rows' ids beside the balance (never a posted row, never another card's); an account with no balance keeps its previous snapshot", async () => {
    const { itemRowId, plat, blue } = await seed();
    await db.update(plaidAccountsTable).set({ liabilityPendingTxnIds: ["earlier"] }).where(eq(plaidAccountsTable.id, blue.rowId));
    const { pending, posted, otherCard } = await rows(plat, blue);
    accounts = [
      { account_id: plat.ext, type: "credit", subtype: "credit card", balances: { current: 285 } },
      { account_id: blue.ext, type: "credit", subtype: "credit card", balances: { current: null } },
    ];
    await fetchLiabilitiesForItem(TEST_USER, itemRowId, { afterTxnSync: true });
    const p = await snapshotOf(plat.rowId);
    expect(p.liabilityBalance).toBe("285.00");
    expect(p.liabilityPendingTxnIds).toEqual([pending.id]);
    expect(p.liabilityPendingAfterSync).toBe(true);
    expect(p.liabilityPendingTxnIds).not.toContain(posted.id);
    expect(p.liabilityPendingTxnIds).not.toContain(otherCard.id);
    expect((await snapshotOf(blue.rowId)).liabilityPendingTxnIds).toEqual(["earlier"]);
    // Nothing pending at the next read: an empty list, not null (null = not kept).
    await db.update(transactionsTable).set({ pending: false }).where(eq(transactionsTable.id, pending.id));
    await fetchLiabilitiesForItem(TEST_USER, itemRowId, { afterTxnSync: true });
    expect((await snapshotOf(plat.rowId)).liabilityPendingTxnIds).toEqual([]);
  });

  it("⭐ (round 6, review) any other fetch keeps its pending rows too, flagged NOT after a sync (round 4: null) — the cap reads that list for payment credits and refunds only — and replaces a list kept at an earlier Sync's read", async () => {
    const { itemRowId, plat, blue } = await seed();
    await db.update(plaidAccountsTable).set({ liabilityPendingTxnIds: ["earlier"], liabilityPendingAfterSync: true }).where(eq(plaidAccountsTable.id, plat.rowId));
    const { pending } = await rows(plat, blue);
    accounts = [{ account_id: plat.ext, type: "credit", subtype: "credit card", balances: { current: 320 } }];
    await fetchLiabilitiesForItem(TEST_USER, itemRowId);
    const p = await snapshotOf(plat.rowId);
    expect(p.liabilityBalance).toBe("320.00");
    expect(p.liabilityPendingTxnIds).toEqual([pending.id]); // round 4–5: null
    expect(p.liabilityPendingAfterSync).toBe(false);
  });

  it("⭐ (round 4, review; round 6) POST /plaid/sync keeps them flagged after a sync (the fetch follows the item's transactions sync); GET /plaid/liability-accounts?refresh=true (no transactions sync) keeps them flagged not (round 4–5: null)", async () => {
    const { itemRowId, plat, blue } = await seed();
    const { pending } = await rows(plat, blue);
    accounts = [{ account_id: plat.ext, type: "credit", subtype: "credit card", balances: { current: 285 } }];
    const sync = await fetch(`${baseUrl}/plaid/sync`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ itemId: itemRowId }) });
    expect(sync.status).toBe(200);
    expect((await snapshotOf(plat.rowId)).liabilityPendingTxnIds).toEqual([pending.id]);
    expect((await snapshotOf(plat.rowId)).liabilityPendingAfterSync).toBe(true);
    accounts = [{ account_id: plat.ext, type: "credit", subtype: "credit card", balances: { current: 300 } }];
    const refresh = await fetch(`${baseUrl}/plaid/liability-accounts?refresh=true`);
    expect(refresh.status).toBe(200);
    const p = await snapshotOf(plat.rowId);
    expect(p.liabilityBalance).toBe("300.00");
    expect(p.liabilityPendingTxnIds).toEqual([pending.id]);
    expect(p.liabilityPendingAfterSync).toBe(false);
  });
});

describe("a finished (archived) debt keeps the balance it closed at, so % paid does not flip with a Sync", () => {
  it("an archived Plaid-owned debt at $0 with a starting balance is not rewritten by a Sync, and % paid is unchanged; an active Plaid debt still takes its new balance", async () => {
    const { itemRowId, plat, blue } = await seed();
    const [done] = await db
      .insert(debtsTable)
      .values({
        userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, name: "Finished card", balance: "0.00", originalBalance: "4000.00", apr: "0.2", minPayment: "0",
        plaidAccountId: plat.rowId, balanceSource: "plaid", status: "archived",
      })
      .returning();
    const [live] = await db
      .insert(debtsTable)
      .values({
        userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, name: "Open card", balance: "700.00", originalBalance: "1000.00", apr: "0.2", minPayment: "40",
        plaidAccountId: blue.rowId, balanceSource: "plaid", status: "active",
      })
      .returning();
    const pct = async () => {
      const rows = await db.select().from(debtsTable).where(eq(debtsTable.userId, TEST_USER));
      const { payoffPct } = await import("@workspace/avalanche-core");
      return payoffPct(rows);
    };
    const before = await pct();
    expect(before).toBeCloseTo(((4000 + 300) / 5000) * 100, 6);
    // the card is used again: Plaid now reports 600 on the finished card; the open card moves to 650
    accounts = [
      { account_id: plat.ext, type: "credit", subtype: "credit card", balances: { current: 600 } },
      { account_id: blue.ext, type: "credit", subtype: "credit card", balances: { current: 650 } },
    ];
    const r = await fetch(`${baseUrl}/plaid/sync`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ itemId: itemRowId }) });
    expect(r.status).toBe(200);
    const [doneAfter] = await db.select().from(debtsTable).where(eq(debtsTable.id, done!.id));
    const [liveAfter] = await db.select().from(debtsTable).where(eq(debtsTable.id, live!.id));
    expect(Number(doneAfter!.balance)).toBe(0);
    expect(doneAfter!.status).toBe("archived");
    expect(Number(liveAfter!.balance)).toBe(650);
    // only the open card moved: 4,000 + (1,000 - 650) paid of 5,000
    expect(await pct()).toBeCloseTo(((4000 + 350) / 5000) * 100, 6);
  });
});
