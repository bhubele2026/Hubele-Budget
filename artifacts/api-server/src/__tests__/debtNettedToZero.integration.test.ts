import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { and, eq } from "drizzle-orm";

const TEST_USER = `test-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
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

vi.mock("../lib/plaidLiabilities", () => ({
  fetchLiabilitiesForItem: vi.fn(async () => []),
}));

import {
  db,
  debtsTable,
  debtBalanceHistoryTable,
  debtStatementsTable,
  transactionsTable,
  plaidAccountsTable,
  plaidItemsTable,
} from "@workspace/db";
import { addDaysISO } from "@workspace/avalanche-core";
import debtsRouter from "../routes/debts";
import { nettedToZeroOn } from "../lib/debtPending";
import { householdDayOf, householdTodayISO } from "../lib/householdClock";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json());
app.use(debtsRouter);

let server: Server;
let baseUrl: string;

async function cleanup(): Promise<void> {
  await db
    .delete(transactionsTable)
    .where(eq(transactionsTable.userId, TEST_USER));
  await db
    .delete(debtBalanceHistoryTable)
    .where(eq(debtBalanceHistoryTable.userId, TEST_USER));
  await db.delete(debtsTable).where(eq(debtsTable.userId, TEST_USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, TEST_USER));
}

beforeAll(async () => {
  const _h = await createTestHousehold(TEST_USER);
  TEST_HOUSEHOLD_ID = _h.householdId;
  await cleanup();
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no addr");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await cleanup();
  await new Promise<void>((res) => server.close(() => res()));
});

beforeEach(cleanup);

type DebtBody = {
  paidOffOn: string | null;
  status: string;
  id: string;
  balance: string;
  pendingPaymentTotal: string | null;
  pendingPaymentCount: number | null;
  liabilityAsOf: string | null;
  statement: { date: string; balance: string | null; minPayment: string | null; dueDate: string | null } | null;
};

/** A linked credit-card account on its own item; returns the plaid_accounts row id and external id. */
async function seedCard(opts: { mask: string; liabilityBalance?: string; liabilityLastFetchedAt?: Date | null }) {
  const [item] = await db
    .insert(plaidItemsTable)
    .values({
      userId: TEST_USER,
      householdId: TEST_HOUSEHOLD_ID,
      itemId: `item-${randomUUID()}`,
      accessToken: `access-sandbox-${randomUUID()}`,
      institutionName: "TestBank",
      institutionSlug: "testbank",
    })
    .returning();
  const externalId = `acct-${randomUUID()}`;
  const [acct] = await db
    .insert(plaidAccountsTable)
    .values({
      userId: TEST_USER,
      householdId: TEST_HOUSEHOLD_ID,
      itemId: item!.id,
      accountId: externalId,
      name: "Visa",
      mask: opts.mask,
      type: "credit",
      subtype: "credit card",
      liabilityBalance: opts.liabilityBalance ?? "1000.00",
      liabilityLastFetchedAt: opts.liabilityLastFetchedAt ?? null,
    })
    .returning();
  return { rowId: acct!.id, externalId };
}

async function getDebt(id: string): Promise<DebtBody> {
  const list = (await fetch(`${baseUrl}/debts`).then((r) => r.json())) as DebtBody[];
  const found = list.find((d) => d.id === id);
  if (!found) throw new Error(`debt ${id} not in /debts response`);
  return found;
}

// Small truths T4.3: a debt whose paid-and-not-yet-posted payments cover what the creditor reports (the netted figure is $0, or a credit) has
// "reached $0": the server names the day of the payment that took it there, from the stored payment rows. Made-up names and figures only.
const pay = (debtId: string, on: string, amount: string) => ({
  userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, occurredOn: on, description: "Payment to card", amount, debtId, source: "manual" as const,
});

describe("a debt netted to $0 (or a credit) reached $0 on the day its payment covered it", () => {
  const seedLinked = async (balance: string) => {
    const syncedAt = new Date(Date.now() - 30 * 60 * 1000);
    const card = await seedCard({ mask: "3333", liabilityBalance: balance });
    const [debt] = await db.insert(debtsTable).values({
      userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, name: "Pine Card", balance, originalBalance: balance, apr: "0.2", minPayment: "25",
      plaidAccountId: card.rowId, balanceSource: "plaid", plaidLastSyncedAt: syncedAt, status: "active",
    }).returning();
    return { debt: debt!, asOfDay: householdDayOf(syncedAt) };
  };

  it("bank-linked, payments exactly cover the balance: netted $0, paid-off day = the covering payment's day", async () => {
    const { debt, asOfDay } = await seedLinked("500.00");
    await db.insert(transactionsTable).values([pay(debt.id, addDaysISO(asOfDay, 1), "300.00"), pay(debt.id, addDaysISO(asOfDay, 2), "200.00")]);
    const b = await getDebt(debt.id);
    expect(b.status).toBe("active");
    expect(Number(b.balance)).toBeCloseTo(500, 2);
    expect(Number(b.pendingPaymentTotal)).toBeCloseTo(500, 2);
    expect(b.paidOffOn).toBe(addDaysISO(asOfDay, 2));
  });

  it("bank-linked, payments larger than the balance (a credit): the day of the payment that crossed it", async () => {
    const { debt, asOfDay } = await seedLinked("500.00");
    await db.insert(transactionsTable).values([pay(debt.id, addDaysISO(asOfDay, 1), "450.00"), pay(debt.id, addDaysISO(asOfDay, 2), "100.00"), pay(debt.id, addDaysISO(asOfDay, 3), "25.00")]);
    const b = await getDebt(debt.id);
    expect(Number(b.pendingPaymentTotal)).toBeCloseTo(575, 2);
    expect(b.paidOffOn).toBe(addDaysISO(asOfDay, 2));
  });

  it("a manual balance netted by a payment that covers it gets the day too; a manual debt at $0 (archived) and a part-paid one get none", async () => {
    const today = householdTodayISO();
    const mk = async (name: string, balance: string, status = "active") =>
      (await db.insert(debtsTable).values({ userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, name, balance, originalBalance: "400.00", apr: "0.1", minPayment: "10", status }).returning())[0]!;
    const covered = await mk("Oak Card", "400.00");
    const part = await mk("Elm Card", "400.00");
    const zero = await mk("Fir Card", "0.00", "archived");
    await db.insert(transactionsTable).values([pay(covered.id, today, "400.00"), pay(part.id, today, "150.00")]);
    const list = (await fetch(`${baseUrl}/debts`).then((r) => r.json())) as DebtBody[];
    const by = (id: string) => list.find((d) => d.id === id)!;
    expect(by(covered.id).paidOffOn).toBe(today);
    expect(by(part.id).paidOffOn).toBeNull();
    expect(by(zero.id).paidOffOn).toBeNull();
  });
});

describe("nettedToZeroOn (the pure rule)", () => {
  it("oldest payment first; null when already $0 or not covered", () => {
    const p = [{ on: "2026-12-20", cents: 20000 }, { on: "2026-12-18", cents: 30000 }];
    expect(nettedToZeroOn(500, p)).toBe("2026-12-20");
    expect(nettedToZeroOn(300, p)).toBe("2026-12-18");
    expect(nettedToZeroOn(500.01, p)).toBeNull();
    expect(nettedToZeroOn(0, p)).toBeNull();
  });
});
