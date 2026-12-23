// Two checking accounts, the edges: a failed live balance call, a second bank gone
// quiet, one reading figure on every screen, and a hand-typed bill paid from the
// new bank. Invented institutions and amounts.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createServer, type Server } from "node:http";
import express from "express";
import {
  db,
  forecastSettingsTable,
  plaidAccountsTable,
  plaidItemsTable,
  plaidSyncAttemptsTable,
  transactionsTable,
} from "@workspace/db";
import { computeCashSignal } from "../lib/cashSignal";
import { computeBankFreshness } from "../lib/bankFreshness";
import { runGapBackfillForItem, syncPlaidItem } from "../lib/plaidSync";
import forecastRouter from "../routes/forecast";
import spineRouter from "../routes/spine";
import bankingRouter from "../routes/banking";
import transactionsLedgerRouter from "../routes/transactionsLedger";
import bankBalanceExplainRouter from "../routes/bankBalanceExplain";
import { createTestHousehold } from "./_helpers/testHousehold";

// What Plaid answers, per test.
let synced: { added: unknown[]; accounts: unknown[] } = { added: [], accounts: [] };
let fetched: unknown[] = [];
let liveFails: string | null = null;

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (req: Record<string, unknown>, _res: unknown, next: () => void) => {
    Object.assign(req, { userId: USER, actualUserId: USER, householdId: H, householdOwnerId: USER });
    next();
  },
}));
vi.mock("../lib/plaid", async () => {
  const actual = await vi.importActual<typeof import("../lib/plaid")>("../lib/plaid");
  return {
    ...actual,
    plaid: () => ({
      transactionsSync: async () => ({
        data: { added: synced.added, modified: [], removed: [], next_cursor: "c", has_more: false, accounts: synced.accounts },
      }),
      transactionsGet: async () => ({ data: { transactions: fetched, total_transactions: fetched.length, accounts: [] } }),
      transactionsRefresh: async () => ({ data: {} }),
      accountsBalanceGet: async () => {
        if (liveFails) throw new Error(liveFails);
        return { data: { accounts: [] } };
      },
      itemGet: async () => ({ data: { item: { item_id: "item", consent_expiration_time: null } } }),
      accountsGet: async () => ({ data: { accounts: [] } }),
      liabilitiesGet: async () => ({ data: { accounts: [], liabilities: {} } }),
    }),
  };
});

const USER = `twobanks-edge-${process.pid}-${Date.now()}-${randomUUID().slice(0, 6)}`;
let H: string;
const day = (back: number) => new Date(Date.now() - back * 86_400_000);
const ymd = (back: number) => day(back).toISOString().slice(0, 10);

let a: Awaited<ReturnType<typeof mkAccount>>;
let b: Awaited<ReturnType<typeof mkAccount>>;

async function clean() {
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, USER));
  await db.delete(plaidSyncAttemptsTable).where(eq(plaidSyncAttemptsTable.userId, USER));
  await db.delete(forecastSettingsTable).where(eq(forecastSettingsTable.userId, USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, USER));
}

async function mkAccount(bank: string, mask: string, created: string) {
  const [item] = await db
    .insert(plaidItemsTable)
    .values({ userId: USER, householdId: H, itemId: `item-${randomUUID()}`, accessToken: `access-sandbox-${randomUUID()}`, institutionName: bank, institutionSlug: bank.toLowerCase().replace(/\s+/g, "-"), lastSyncedAt: new Date() })
    .returning();
  const ext = `ext-${randomUUID()}`;
  const [acct] = await db
    .insert(plaidAccountsTable)
    .values({ userId: USER, householdId: H, itemId: item!.id, accountId: ext, name: `${bank} Checking`, mask, type: "depository", subtype: "checking", createdAt: new Date(created) })
    .returning();
  return { itemRowId: item!.id, rowId: acct!.id, ext };
}

async function typedRow(amount: string, on: string) {
  await db.insert(transactionsTable).values({ userId: USER, householdId: H, occurredOn: on, description: "Typed water bill", amount, source: "manual", forecastFlag: true, createdAt: day(1) });
}

const rows = () => db.select().from(transactionsTable).where(eq(transactionsTable.userId, USER));
const today = async () => Number((await computeCashSignal(H, USER, { horizonDays: 30 })).bankToday);

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
app.use(forecastRouter, spineRouter, bankingRouter, transactionsLedgerRouter, bankBalanceExplainRouter);
let server: Server;
let baseUrl = "";

beforeAll(async () => {
  H = (await createTestHousehold(USER)).householdId;
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no addr");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});
afterAll(async () => {
  server.close();
  await clean();
});

beforeEach(async () => {
  // Every case here is about two banks, whatever the suite's default.
  process.env.H2_SECOND_BANK = "on";
  await clean();
  synced = { added: [], accounts: [] };
  fetched = [];
  liveFails = null;
  a = await mkAccount("Bank A", "1111", "2026-01-01T12:00:00Z");
  b = await mkAccount("Bank B", "2222", "2026-05-01T12:00:00Z");
  await db.insert(forecastSettingsTable).values({
    userId: USER,
    householdId: H,
    bankSnapshotAccountId: a.rowId,
    bankSnapshotBalance: "1000.00",
    bankSnapshotAt: day(3),
    bankSnapshotSource: "plaid",
    bankSnapshotMask: "1111",
    accountSnapshots: { [b.rowId]: { balance: "4000.00", at: day(3).toISOString(), source: "plaid", name: null, mask: null } },
  });
});

const readingOfB = async () => {
  const [s] = await db.select().from(forecastSettingsTable).where(eq(forecastSettingsTable.userId, USER));
  return s!.accountSnapshots?.[b.rowId]?.balance;
};

describe("a failed live balance call", () => {
  it("keeps the second bank's free reading", async () => {
    synced.accounts = [{ account_id: b.ext, balances: { available: 4100, current: 4100 } }];
    liveFails = "bank unavailable";
    await syncPlaidItem(USER, b.itemRowId, { syncOrigin: "manual" });
    expect(Number(await readingOfB())).toBe(4100);
  });
});

describe("a second bank that has gone quiet", () => {
  it("is fresh while both feeds answer", async () => {
    await db.update(forecastSettingsTable).set({ bankSnapshotAt: new Date() }).where(eq(forecastSettingsTable.userId, USER));
    expect((await computeBankFreshness(H, USER)).staleReason).toBeNull();
  });

  it("flags the balance when the second feed is dead, though the main one answers", async () => {
    await db.update(plaidItemsTable).set({ lastSyncErrorCode: "ITEM_LOGIN_REQUIRED" }).where(eq(plaidItemsTable.id, b.itemRowId));
    expect(await computeBankFreshness(H, USER)).toMatchObject({ stale: true, staleReason: "refresh_failed" });
  });

  it("flags the balance when the second bank's reading is days old", async () => {
    await db.update(plaidItemsTable).set({ lastSyncedAt: day(20) }).where(eq(plaidItemsTable.id, b.itemRowId));
    await db
      .update(forecastSettingsTable)
      .set({ bankSnapshotAt: new Date(), accountSnapshots: { [b.rowId]: { balance: "4000.00", at: day(20).toISOString(), source: "plaid", name: null, mask: null } } })
      .where(eq(forecastSettingsTable.userId, USER));
    expect(await computeBankFreshness(H, USER)).toMatchObject({ stale: true, staleReason: "old" });
  });
});

describe("every reading a screen shows", () => {
  const get = async (path: string) => {
    const res = await fetch(`${baseUrl}${path}`);
    expect(res.status, path).toBe(200);
    return (await res.json()) as any;
  };

  it("is both banks together, never one bank's figure beside the total", async () => {
    const bundle = await get("/forecast");
    const shown = {
      forecast: bundle.cashSignal.opening.reading.balance,
      spine: (await get("/spine")).bank.snapshot.balance,
      review: (await get(`/banking/review?from=${ymd(6)}&to=${ymd(0)}`)).balance.reading,
      register: (await get(`/transactions/balances?dates=${ymd(0)}`)).anchor.snapshotBalance,
      why: (await get("/forecast/bank-balance-explain")).snapshot.balance,
    };
    for (const [screen, value] of Object.entries(shown)) expect(Number(value), screen).toBe(5000);

    const closed = await fetch(`${baseUrl}/forecast/closed-months`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ monthKey: "2026-01" }) });
    expect(closed.status).toBeLessThan(300);
    expect(Number((await get("/forecast")).monthSnapshots["2026-01"].balance)).toBe(5000);
  });
});

describe("a hand-typed checking bill paid from the new bank", () => {
  const plaidRow = () => ({ transaction_id: `pt-${randomUUID()}`, account_id: b.ext, date: ymd(1), amount: 250, name: "City Water", pending: false });

  it("is one row after the new account's first sync, subtracted once", async () => {
    await typedRow("-250.00", ymd(1));
    expect(await today()).toBe(4750);
    synced.added = [plaidRow()];
    await syncPlaidItem(USER, b.itemRowId);
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ plaidAccountId: b.ext, adoptedFromHousehold: true });
    expect(await today()).toBe(4750);
  });

  it("is one row when the gap backfill brings it", async () => {
    await typedRow("-250.00", ymd(1));
    await db.update(plaidAccountsTable).set({ firstSyncCompletedAt: day(5) }).where(eq(plaidAccountsTable.id, b.rowId));
    // The backfill starts after the account's newest bank row; this one is older than the reading.
    await db.insert(transactionsTable).values({ userId: USER, householdId: H, occurredOn: ymd(10), description: "Older", amount: "-5.00", source: "plaid:bank-b", plaidAccountId: b.ext, plaidTransactionId: `old-${randomUUID()}` });
    fetched = [plaidRow()];
    await runGapBackfillForItem(USER, b.itemRowId);
    expect((await rows()).filter((r) => r.amount === "-250.00")).toHaveLength(1);
    expect(await today()).toBe(4750);
  });
});
