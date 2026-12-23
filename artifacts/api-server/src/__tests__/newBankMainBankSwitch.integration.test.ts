// The main bank is one pointer. Moving it moves every reader: Banking, the
// Forecast's start, the spine's bank fields, the Friday plan's start and the
// Watch's cash, to the cent. With two bank accounts and no valid pointer the
// app does not guess: it says "pick". Invented institutions and amounts.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";

const TEST_USER = `newbank-main-${process.pid}-${Date.now()}-${randomUUID().slice(0, 6)}`;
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

// What the bank reports per account (available balance), by external id.
const BANK_BALANCE: Record<string, number> = {};
vi.mock("../lib/plaid", async () => {
  const actual = await vi.importActual<typeof import("../lib/plaid")>("../lib/plaid");
  return {
    ...actual,
    plaid: () => ({
      accountsBalanceGet: async (req: { options?: { account_ids?: string[] } }) => ({
        data: {
          accounts: (req.options?.account_ids ?? []).map((id) => ({
            account_id: id,
            balances: { available: BANK_BALANCE[id], current: BANK_BALANCE[id] },
          })),
        },
      }),
    }),
  };
});

import {
  db,
  forecastSettingsTable,
  plaidAccountsTable,
  plaidItemsTable,
  transactionsTable,
} from "@workspace/db";
import spineRouter from "../routes/spine";
import forecastRouter from "../routes/forecast";
import bankingRouter from "../routes/banking";
import { computeCashSignalDetailed } from "../lib/cashSignal";
import { buildForecastLedger } from "../lib/forecastLedger";
import { loadWatchFacts } from "../monitor/watchFacts";
import { addDaysISO, householdTodayISO } from "../lib/householdClock";
import { readMainBank } from "../lib/mainBank";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
app.use(spineRouter);
app.use(forecastRouter);
app.use(bankingRouter);
let server: Server;
let baseUrl: string;

let itemA: string;
let itemB: string;
let rowA: string;
let rowB: string;
const EXT_A = `ext-a-${randomUUID().slice(0, 6)}`;
const EXT_B = `ext-b-${randomUUID().slice(0, 6)}`;

async function clean() {
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, TEST_USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, TEST_USER));
  await db.delete(forecastSettingsTable).where(eq(forecastSettingsTable.userId, TEST_USER));
}

async function seed(opts: { pointer: "A" | null; mask?: string | null }) {
  await clean();
  const mkItem = async (name: string, slug: string) =>
    (
      await db
        .insert(plaidItemsTable)
        .values({
          userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, itemId: `item-${randomUUID().slice(0, 8)}`,
          accessToken: `access-sandbox-${randomUUID()}`, institutionName: name, institutionSlug: slug,
        })
        .returning()
    )[0]!.id;
  itemA = await mkItem("Cedar Hollow Bank", "cedar-hollow-bank");
  itemB = await mkItem("American Express", "amex");
  const mkAcct = async (itemId: string, accountId: string, name: string, mask: string) =>
    (
      await db
        .insert(plaidAccountsTable)
        .values({ userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, itemId, accountId, name, mask, type: "depository", subtype: "checking" })
        .returning()
    )[0]!.id;
  rowA = await mkAcct(itemA, EXT_A, "Cedar Checking", "1111");
  rowB = await mkAcct(itemB, EXT_B, "Rewards Checking", "2222");
  const today = householdTodayISO();
  const yesterday = addDaysISO(today, -1);
  await db.insert(forecastSettingsTable).values({
    userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID,
    bankSnapshotAccountId: opts.pointer === "A" ? rowA : null,
    bankSnapshotBalance: opts.pointer === "A" ? "1000.00" : null,
    bankSnapshotAt: opts.pointer === "A" ? new Date(Date.now() - 2 * 86400_000) : null,
    bankSnapshotSource: opts.pointer === "A" ? "plaid" : null,
    bankSnapshotMask: opts.mask ?? (opts.pointer === "A" ? "1111" : null),
  });
  // Each account has its own rows, today.
  const t = (acct: string, source: string, amount: string, desc: string) =>
    db.insert(transactionsTable).values({
      userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, occurredOn: yesterday, description: desc, amount, source,
      plaidAccountId: acct, plaidTransactionId: `pt-${randomUUID()}`, forecastFlag: true,
    });
  await t(EXT_A, "plaid:cedar-hollow-bank", "-30.00", "Coffee Shop");
  await t(EXT_B, "plaid:amex-bank", "-75.00", "Neighborhood Grocer");
  BANK_BALANCE[EXT_A] = 1000;
  BANK_BALANCE[EXT_B] = 4000;
}

// These cases link a second bank, which ships switched off (lib/secondBank.ts).
process.env.H2_SECOND_BANK = "on";

beforeAll(async () => {
  TEST_HOUSEHOLD_ID = (await createTestHousehold(TEST_USER)).householdId;
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no addr");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});
afterAll(async () => {
  await clean();
  await new Promise<void>((r) => server.close(() => r()));
});
beforeEach(() => seed({ pointer: "A" }));

const get = async (path: string) => (await fetch(`${baseUrl}${path}`)).json() as Promise<any>;

async function readers() {
  const today = householdTodayISO();
  const cash = await computeCashSignalDetailed(TEST_HOUSEHOLD_ID, TEST_USER, { horizonDays: 90 });
  const ledger = await buildForecastLedger(TEST_HOUSEHOLD_ID, TEST_USER, { horizonDays: 90 });
  const spine = await get("/spine");
  const review = await get(`/banking/review?from=${today}&to=${today}`);
  const watch = await loadWatchFacts({ householdId: TEST_HOUSEHOLD_ID, ownerUserId: TEST_USER, todayISO: today, cash });
  return {
    bankToday: cash.signal.bankToday,
    accountRow: cash.signal.account.rowId,
    forecastStart: ledger.startBalanceAtAnchor,
    spineBalance: spine.bank.balance,
    spineAccountRow: spine.bank.account?.rowId ?? null,
    spineCheck: spine.bankConfidence.check.status,
    reviewToday: review.balance.today,
    reviewAccountName: review.account?.name ?? null,
    watchBank: watch.bank.bankToday,
  };
}

describe("every reader follows the main bank pointer", () => {
  it("switching A to B moves Banking, Forecast start, spine, Watch to B, to the cent, and the check starts true", async () => {
    const a = await readers();
    expect(a.accountRow).toBe(rowA);
    expect(Number(a.bankToday)).toBeCloseTo(970, 2); // the 1000 anchor, then the row after it
    expect(a.spineBalance).toBe(a.bankToday);
    expect(a.watchBank).toBe(Number(a.bankToday));
    expect(a.reviewToday).toBe(a.bankToday);

    // Move the main bank to B through the existing endpoint.
    const r = await fetch(`${baseUrl}/forecast/bank-snapshot`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ plaidAccountId: rowB }),
    });
    expect(r.status).toBe(200);
    const b = await readers();
    expect(b.accountRow).toBe(rowB);
    expect(b.spineAccountRow).toBe(rowB);
    expect(b.reviewAccountName).toBe("Rewards Checking");
    // Both checking accounts count: B's fresh reading (4000, holding its own row) and A's 970. Which one is the
    // main bank moves the names, never the sum.
    expect(Number(b.bankToday)).toBeCloseTo(4970, 2);
    expect(b.spineBalance).toBe(b.bankToday);
    expect(b.reviewToday).toBe(b.bankToday);
    expect(b.watchBank).toBe(Number(b.bankToday));
    expect(b.forecastStart).not.toBe(a.forecastStart);
    // "Bank = H2" starts true on the new account: a tie, no difference carried from A.
    expect(b.spineCheck).toBe("matches");
    const [s] = await db.select().from(forecastSettingsTable).where(eq(forecastSettingsTable.userId, TEST_USER));
    expect(s!.lastBankReconciliation?.accountId).toBe(EXT_B);
    expect(s!.lastBankReconciliation?.unexplained).toBe("0.00");
    expect(s!.lastBankReconciliation?.lastDrift).toBeNull();
    // And back to A.
    await fetch(`${baseUrl}/forecast/bank-snapshot`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ plaidAccountId: rowA }),
    });
    const a2 = await readers();
    expect(a2.accountRow).toBe(rowA);
    expect(a2.spineBalance).toBe(a2.bankToday);
    // A's balance was just read afresh (1000, holding its row), B keeps its own 4000.
    expect(Number(a2.bankToday)).toBeCloseTo(5000, 2);
  });

  it("a card is never the main bank", async () => {
    const [card] = await db
      .insert(plaidAccountsTable)
      .values({ userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, itemId: itemB, accountId: "ext-card", name: "Gold Card", mask: "9999", type: "credit", subtype: "credit card" })
      .returning();
    const r = await fetch(`${baseUrl}/forecast/bank-snapshot`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ plaidAccountId: card!.id }),
    });
    expect(r.status).toBe(400);
  });
});

describe("two bank accounts and no valid pointer: the app asks, it does not guess", () => {
  it("no pointer, no mask: state pick, nothing resolved", async () => {
    await seed({ pointer: null });
    const m = await readMainBank(TEST_HOUSEHOLD_ID, TEST_USER);
    expect(m.state).toBe("pick");
    expect(m.mainBankId).toBeNull();
    expect(m.accounts.map((x) => x.isMain)).toEqual([false, false]);
    const api = await get("/forecast/main-bank");
    expect(api.state).toBe("pick");
  });

  it("a dangling pointer keeps the last good account when its mask still names exactly one bank account", async () => {
    await seed({ pointer: "A", mask: "2222" });
    await db.update(forecastSettingsTable).set({ bankSnapshotAccountId: randomUUID() }).where(eq(forecastSettingsTable.userId, TEST_USER));
    const m = await readMainBank(TEST_HOUSEHOLD_ID, TEST_USER);
    expect(m.state).toBe("ok");
    expect(m.mainBankId).toBe(rowB);
  });

  it("the mask fallback never lands on a card that shares the last four", async () => {
    await seed({ pointer: null, mask: "3333" });
    await db.insert(plaidAccountsTable).values({ userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, itemId: itemB, accountId: "ext-card3", name: "Gold Card", mask: "3333", type: "credit", subtype: "credit card" });
    const m = await readMainBank(TEST_HOUSEHOLD_ID, TEST_USER);
    expect(m.state).toBe("pick");
  });

  it("choosing one resolves it", async () => {
    await seed({ pointer: null });
    const r = await fetch(`${baseUrl}/forecast/bank-snapshot`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ plaidAccountId: rowB }),
    });
    expect(r.status).toBe(200);
    const m = await readMainBank(TEST_HOUSEHOLD_ID, TEST_USER);
    expect(m.state).toBe("ok");
    expect(m.mainBankId).toBe(rowB);
  });
});

describe("second bank switched off (H2_SECOND_BANK=off)", () => {
  const setFlag = (v: string | undefined) => { if (v === undefined) delete process.env["H2_SECOND_BANK"]; else process.env["H2_SECOND_BANK"] = v; };
  const prev = process.env["H2_SECOND_BANK"];
  afterAll(() => setFlag(prev));

  it("switching the main bank is refused (409) and the pointer and every reader stay on the first bank", async () => {
    setFlag("off");
    const before = await readers();
    const r = await fetch(`${baseUrl}/forecast/bank-snapshot`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ plaidAccountId: rowB }),
    });
    expect(r.status).toBe(409);
    expect(((await r.json()) as { code?: string }).code).toBe("second_bank_off");
    const after = await readers();
    expect(after).toEqual(before);
    expect(after.accountRow).toBe(rowA);
  });

  it("choosing the account that already is the main bank stays allowed", async () => {
    setFlag("off");
    const r = await fetch(`${baseUrl}/forecast/bank-snapshot`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ plaidAccountId: rowA }),
    });
    expect(r.status).toBe(200);
  });

  it("two bank rows and no pointer never ask to pick: one bank, no choice", async () => {
    setFlag("off");
    await seed({ pointer: null });
    const m = await readMainBank(TEST_HOUSEHOLD_ID, TEST_USER);
    expect(m.state).toBe("ok");
    expect(m.accounts).toHaveLength(1);
    expect((await get("/forecast/main-bank")).state).toBe("ok");
  });
});
