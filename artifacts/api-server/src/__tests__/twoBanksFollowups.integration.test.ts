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
import { secondBankEnabled } from "../lib/secondBank";
import forecastRouter from "../routes/forecast";
import spineRouter from "../routes/spine";
import bankingRouter from "../routes/banking";
import bankingCheckExplainRouter from "../routes/bankingCheckExplain";
import transactionsLedgerRouter from "../routes/transactionsLedger";
import bankBalanceExplainRouter from "../routes/bankBalanceExplain";
import { createTestHousehold } from "./_helpers/testHousehold";

// What Plaid answers, per test.
let synced: { added: unknown[]; accounts: unknown[] } = { added: [], accounts: [] };
let fetched: unknown[] = [];
// The live balance call: an error, a figure for every account asked, or (null) no balance at all.
let live: Error | number | null = null;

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
      accountsBalanceGet: async (req: { options?: { account_ids?: string[] } }) => {
        if (live instanceof Error) throw live;
        const ids = live == null ? [] : (req.options?.account_ids ?? []);
        return { data: { accounts: ids.map((id) => ({ account_id: id, balances: { available: live, current: live } })) } };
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
app.use(forecastRouter, spineRouter, bankingRouter, transactionsLedgerRouter, bankBalanceExplainRouter, bankingCheckExplainRouter);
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
  live = null;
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


const entryOfB = async () => {
  const [s] = await db.select().from(forecastSettingsTable).where(eq(forecastSettingsTable.userId, USER));
  return s!.accountSnapshots?.[b.rowId] as { balance: string; at: string; source: string; name: string | null; mask: string | null } | undefined;
};
const cachedForB = () => [{ account_id: b.ext, balances: { available: 4100, current: 4100 } }];
const manualSync = () => syncPlaidItem(USER, b.itemRowId, { syncOrigin: "manual" });

describe("the second bank on a manual Sync", () => {
  it("a failed live call keeps the old reading and its time, and flags the balance", async () => {
    await db.update(forecastSettingsTable).set({ bankSnapshotAt: new Date() }).where(eq(forecastSettingsTable.userId, USER));
    const before = await entryOfB();
    synced.accounts = cachedForB();
    live = new Error("bank unavailable");
    await manualSync();
    expect(await entryOfB()).toEqual(before);
    expect(await computeBankFreshness(H, USER)).toMatchObject({ stale: true, staleReason: "refresh_failed" });
  });

  it("a live call that returns no balance is a failure too", async () => {
    synced.accounts = cachedForB();
    await manualSync();
    expect((await entryOfB())!.balance).toBe("4000.00");
    expect((await computeBankFreshness(H, USER)).staleReason).toBe("refresh_failed");
  });

  it("a live read writes the reading and clears an earlier failure, keeping the stored name and digits", async () => {
    await db
      .update(forecastSettingsTable)
      .set({ bankSnapshotAt: new Date(), accountSnapshots: { [b.rowId]: { balance: "4000.00", at: day(3).toISOString(), source: "plaid", name: "Bank B Checking", mask: "2222" } } })
      .where(eq(forecastSettingsTable.userId, USER));
    live = new Error("bank unavailable");
    await manualSync();
    live = 4200;
    await manualSync();
    expect(await entryOfB()).toMatchObject({ balance: "4200.00", name: "Bank B Checking", mask: "2222" });
    expect((await computeBankFreshness(H, USER)).staleReason).toBeNull();
  });

  it("an account with no reading yet takes its first from the balance that came with the rows", async () => {
    await db.update(forecastSettingsTable).set({ accountSnapshots: {} }).where(eq(forecastSettingsTable.userId, USER));
    synced.accounts = cachedForB();
    await manualSync();
    expect((await entryOfB())!.balance).toBe("4100.00");
  });
});

describe("a typed reading left behind by a main-bank switch", () => {
  it("is still a typed reading", async () => {
    await db.update(forecastSettingsTable).set({ bankSnapshotSource: "manual" }).where(eq(forecastSettingsTable.userId, USER));
    live = 4000;
    const res = await fetch(`${baseUrl}/forecast/bank-snapshot`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ plaidAccountId: b.rowId }) });
    expect(res.status).toBeLessThan(300);
    const [s] = await db.select().from(forecastSettingsTable).where(eq(forecastSettingsTable.userId, USER));
    expect(s!.accountSnapshots?.[a.rowId]).toMatchObject({ balance: "1000.00", source: "manual" });
  });
});

describe("a refund on the bank whose reading is much older", () => {
  it("counts: the hold it reverses is read from the earliest reading day", async () => {
    await db
      .update(forecastSettingsTable)
      .set({ bankSnapshotAt: day(1), accountSnapshots: { [b.rowId]: { balance: "4000.00", at: day(10).toISOString(), source: "plaid", name: null, mask: null } } })
      .where(eq(forecastSettingsTable.userId, USER));
    const hold = { userId: USER, householdId: H, description: "Restaurant Transaction", source: "plaid:bank-b", plaidAccountId: b.ext, pending: true, forecastFlag: true };
    // The hold is older than the rows read for bank B; its reversal arrived after B's reading.
    await db.insert(transactionsTable).values([
      { ...hold, occurredOn: ymd(22), amount: "-75.00", plaidTransactionId: `h-${randomUUID()}`, createdAt: day(22) },
      { ...hold, occurredOn: ymd(9), amount: "75.00", plaidTransactionId: `r-${randomUUID()}`, createdAt: day(9) },
    ]);
    expect(await today()).toBe(5075);
  });
});

describe("the second bank switch", () => {
  it("ships off", () => {
    delete process.env.H2_SECOND_BANK;
    expect(secondBankEnabled()).toBe(false);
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

describe("the balance check beside the total", () => {
  it("shows both banks on both sides, with the main account's difference", async () => {
    const at = new Date();
    const figure = { balance: "900.00", at: at.toISOString(), field: "available" as const };
    await db
      .update(forecastSettingsTable)
      .set({
        bankSnapshotBalance: "900.00",
        bankSnapshotAt: at,
        lastBankReconciliation: {
          checkedAt: at.toISOString(), accountId: a.ext, unexplained: "-10.00", status: "drift", reason: null,
          prevAnchor: null, bank: figure, anchor: figure, predicted: "910.00", pendingDeposits: null,
          excluded: null, added: null, fieldChanged: false, lastDrift: null,
        },
      })
      .where(eq(forecastSettingsTable.userId, USER));
    for (const path of [`/banking/review?from=${ymd(6)}&to=${ymd(0)}`, "/banking/check-explain"]) {
      const body = (await (await fetch(`${baseUrl}${path}`)).json()) as any;
      const check = body.balanceCheck ?? body.check;
      expect([check.bank.balance, check.h2.balance, check.difference], path).toEqual(["4900.00", "4910.00", "10.00"]);
    }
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
