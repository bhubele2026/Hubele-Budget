// ⭐ (Fix pass F1, item 5) THE NEXT PAYDAY NAMES A PAYCHECK, NEVER A ONE-TIME DEPOSIT.
//
// Two one-time deposits (sold items) land before the next biweekly paycheck. The cash signal's `payday`
// (the one `selectPayday` answer both chips read) skips them and carries the paycheck's own amount; the
// deposits still count as money in on the curve and are flagged `oneTime` on `dayItems`.
// Today is pinned to Thu 2026-05-14 (made-up household). Only Date is mocked.

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";

const TEST_USER = `payday-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
let TEST_HOUSEHOLD_ID: string;

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    req: {
      userId?: string;
      actualUserId?: string;
      householdId?: string;
      householdOwnerId?: string;
    },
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

import {
  db,
  debtsTable,
  forecastResolutionsTable,
  forecastSettingsTable,
  plaidAccountsTable,
  plaidItemsTable,
  recurringItemsTable,
  transactionsTable,
} from "@workspace/db";
import { computeCashSignal, type CashSignal } from "../lib/cashSignal";
import { buildBillsSummary } from "../lib/billsSummary";
import forecastRouter from "../routes/forecast";
import { createTestHousehold } from "./_helpers/testHousehold";
import { createdAtStartOfHouseholdDay } from "./_helpers/ledgerCreatedAt";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
app.use(forecastRouter);

let server: Server;
let baseUrl: string;

const PINNED_NOW = new Date("2026-05-14T12:00:00Z");
const CHASE = "chase-overdue";

async function cleanup(): Promise<void> {
  await db.delete(forecastResolutionsTable).where(eq(forecastResolutionsTable.userId, TEST_USER));
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, TEST_USER));
  await db.delete(recurringItemsTable).where(eq(recurringItemsTable.userId, TEST_USER));
  await db.delete(debtsTable).where(eq(debtsTable.userId, TEST_USER));
  await db.delete(forecastSettingsTable).where(eq(forecastSettingsTable.userId, TEST_USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, TEST_USER));
}

beforeAll(async () => {
  TEST_HOUSEHOLD_ID = (await createTestHousehold(TEST_USER)).householdId;
  await cleanup();
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((res) => server.close(() => res()));
  await cleanup();
});

beforeEach(async () => {
  vi.setSystemTime(PINNED_NOW);
  await cleanup();
});

afterEach(() => {
  vi.useRealTimers();
});

async function snapshot(at = new Date("2026-05-14T15:00:00Z")): Promise<void> {
  const [item] = await db
    .insert(plaidItemsTable)
    .values({
      userId: TEST_USER,
      householdId: TEST_HOUSEHOLD_ID,
      itemId: `item-${randomUUID()}`,
      accessToken: "test-token",
      institutionSlug: "chase",
    })
    .returning();
  const [acct] = await db
    .insert(plaidAccountsTable)
    .values({ userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, itemId: item!.id, accountId: CHASE, name: "Chase Checking" })
    .returning();
  await db.insert(forecastSettingsTable).values({
    userId: TEST_USER,
    householdId: TEST_HOUSEHOLD_ID,
    daysAhead: 90,
    startingBalance: "0",
    cashBuffer: "0",
    bankSnapshotBalance: "1000",
    bankSnapshotAt: at,
    bankSnapshotSource: "plaid",
    bankSnapshotAccountId: acct!.id,
  });
}

async function bill(over: Partial<typeof recurringItemsTable.$inferInsert>): Promise<string> {
  const [r] = await db
    .insert(recurringItemsTable)
    .values({
      userId: TEST_USER,
      householdId: TEST_HOUSEHOLD_ID,
      name: "Bill",
      kind: "expense",
      amount: "100",
      frequency: "monthly",
      dayOfMonth: 15,
      anchorDate: "2026-01-15",
      active: "true",
      ...over,
    })
    .returning();
  return r!.id;
}

async function bankRow(occurredOn: string, amount: string, description: string): Promise<string> {
  const [t] = await db
    .insert(transactionsTable)
    .values({
      userId: TEST_USER,
      householdId: TEST_HOUSEHOLD_ID,
      occurredOn,
      description,
      amount,
      plaidAccountId: CHASE,
      source: "plaid:chase",
      createdAt: createdAtStartOfHouseholdDay(occurredOn),
    })
    .returning({ id: transactionsTable.id });
  return t!.id;
}

async function resolve(
  status: string,
  itemId: string,
  occurrenceDate: string,
  extra: { txnId?: string; rescheduledTo?: string } = {},
): Promise<void> {
  await db.insert(forecastResolutionsTable).values({
    userId: TEST_USER,
    householdId: TEST_HOUSEHOLD_ID,
    recurringItemId: itemId,
    occurrenceDate,
    status,
    matchedTxnId: extra.txnId ?? null,
    rescheduledTo: extra.rescheduledTo ?? null,
  });
}

const signal = (horizonDays = 30) => computeCashSignal(TEST_HOUSEHOLD_ID, TEST_USER, { horizonDays });
const balanceOn = (sig: CashSignal, date: string) => sig.daily?.find((d) => d.date === date)?.balance;


describe("the payday the chips name", () => {
  it("skips two one-time deposits and names the next repeating paycheck with its own amount", async () => {
    await snapshot();
    const a = await bill({ name: "Sold item A", kind: "income", frequency: "onetime", anchorDate: "2026-05-18", amount: "900" });
    const b = await bill({ name: "Sold item B", kind: "income", frequency: "onetime", anchorDate: "2026-05-18", amount: "372" });
    const pay = await bill({ name: "Paycheck", kind: "income", frequency: "biweekly", dayOfMonth: null, anchorDate: "2026-05-22", amount: "1500" });
    const sig = await signal();
    expect(sig.payday).toEqual({ date: "2026-05-22", itemId: pay, label: "Paycheck", amount: "1500.00" });
    // The deposits are still money in on the curve.
    expect(balanceOn(sig, "2026-05-17")).toBe("1000.00");
    expect(balanceOn(sig, "2026-05-18")).toBe("2272.00");
    const planItems = (sig.dayItems ?? []).flatMap((i) => (i.kind === "bank_row" ? [] : [i]));
    const flagged = planItems.filter((i) => i.kind === "income" && i.oneTime).map((i) => i.itemId).sort();
    expect(flagged).toEqual([a, b].sort());
    const payItem = planItems.find((i) => i.itemId === pay);
    expect(payItem && "oneTime" in payItem).toBe(false);
  });

  it("with only one-time income ahead there is no payday", async () => {
    await snapshot();
    await bill({ name: "Sold item", kind: "income", frequency: "onetime", anchorDate: "2026-05-18", amount: "900" });
    const sig = await signal();
    expect(sig.payday).toBeNull();
    expect(balanceOn(sig, "2026-05-18")).toBe("1900.00");
  });

  it("a paycheck due today and not posted is the payday; once matched to a bank row the next one is", async () => {
    await snapshot();
    const pay = await bill({ name: "Paycheck", kind: "income", frequency: "biweekly", dayOfMonth: null, anchorDate: "2026-05-14", amount: "1500" });
    const open = await signal();
    expect(open.payday).toEqual({ date: "2026-05-14", itemId: pay, label: "Paycheck", amount: "1500.00" });
    const txn = await bankRow("2026-05-14", "1500", "PAYROLL DEPOSIT");
    await resolve("matched", pay, "2026-05-14", { txnId: txn });
    const posted = await signal();
    expect(posted.payday).toEqual({ date: "2026-05-28", itemId: pay, label: "Paycheck", amount: "1500.00" });
  });

  it("a one-time deposit due today is ignored", async () => {
    await snapshot();
    await bill({ name: "Sold item", kind: "income", frequency: "onetime", anchorDate: "2026-05-14", amount: "900" });
    const pay = await bill({ name: "Paycheck", kind: "income", frequency: "biweekly", dayOfMonth: null, anchorDate: "2026-05-22", amount: "1500" });
    const sig = await signal();
    expect(sig.payday?.itemId).toBe(pay);
    expect(sig.payday?.date).toBe("2026-05-22");
  });
});
