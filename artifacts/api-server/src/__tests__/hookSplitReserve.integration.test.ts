// A SPLIT charge counts by its PARTS in the monthly everyday hook's reserve, the
// way the Budget month files it. Made-up household. Oct 2026, now = Wed 10/7.
// Monthly Spend stored 500, filed under "Dining". Reserve (open month) =
// max(0, 500 − Dining's purchases that month); the Budget month's Dining actual
// is the same number.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";

const TEST_USER = `hook-split-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
let HH: string;
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: async (
    req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string },
    _res: unknown,
    next: () => void,
  ) => {
    req.userId = TEST_USER;
    req.actualUserId = TEST_USER;
    req.householdId = HH;
    req.householdOwnerId = TEST_USER;
    await (await import("./_helpers/budgetPassesOnRead")).runBudgetPassesOnRead(req);
    next();
  },
}));

import {
  db,
  allowancePlansTable,
  budgetCategoriesTable,
  budgetLinesTable,
  budgetMonthsTable,
  forecastSettingsTable,
  forecastResolutionsTable,
  plaidAccountsTable,
  plaidItemsTable,
  recurringItemsTable,
  settingsTable,
  transactionSplitsTable,
  transactionsTable,
} from "@workspace/db";
import budgetRouter from "../routes/budget";
import { computeCashSignal } from "../lib/cashSignal";
import { createTestHousehold } from "./_helpers/testHousehold";
import { createdAtStartOfHouseholdDay } from "./_helpers/ledgerCreatedAt";

const NOW = new Date("2026-10-07T17:00:00Z");
const CHASE = `split-chase-${randomUUID().slice(0, 6)}`;
const CARD = `split-card-${randomUUID().slice(0, 6)}`;
let DINE = "";
let GROC = "";
let monthlyId = "";
const MONTH = "2026-10-01";

const app = express();
app.use(express.json());
app.use(budgetRouter);
let server: Server;
let baseUrl: string;

async function cleanup(): Promise<void> {
  await db.delete(forecastResolutionsTable).where(eq(forecastResolutionsTable.userId, TEST_USER));
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, TEST_USER)); // splits cascade
  await db.delete(recurringItemsTable).where(eq(recurringItemsTable.userId, TEST_USER));
  await db.delete(budgetLinesTable).where(eq(budgetLinesTable.userId, TEST_USER));
  await db.delete(budgetMonthsTable).where(eq(budgetMonthsTable.userId, TEST_USER));
  await db.delete(budgetCategoriesTable).where(eq(budgetCategoriesTable.userId, TEST_USER));
  await db.delete(forecastSettingsTable).where(eq(forecastSettingsTable.userId, TEST_USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, TEST_USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, TEST_USER));
  await db.delete(settingsTable).where(eq(settingsTable.userId, TEST_USER));
}

beforeAll(async () => {
  HH = (await createTestHousehold(TEST_USER)).householdId;
  await new Promise<void>((resolve) => {
    server = createServer(app).listen(0, () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
      resolve();
    });
  });
});
afterAll(async () => {
  await cleanup();
  if (HH) await db.delete(allowancePlansTable).where(eq(allowancePlansTable.householdId, HH));
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
afterEach(() => vi.useRealTimers());

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  await cleanup();
  await db.delete(allowancePlansTable).where(eq(allowancePlansTable.householdId, HH));
  const [chaseItem] = await db.insert(plaidItemsTable).values({ userId: TEST_USER, householdId: HH, itemId: `item-${randomUUID()}`, accessToken: "t", institutionSlug: "chase" }).returning();
  const [cardItem] = await db.insert(plaidItemsTable).values({ userId: TEST_USER, householdId: HH, itemId: `item-${randomUUID()}`, accessToken: "t", institutionSlug: "amex" }).returning();
  const [chase] = await db
    .insert(plaidAccountsTable)
    .values({ userId: TEST_USER, householdId: HH, itemId: chaseItem!.id, accountId: CHASE, name: "Checking", mask: "1111", type: "depository", subtype: "checking" })
    .returning();
  await db.insert(plaidAccountsTable).values({ userId: TEST_USER, householdId: HH, itemId: cardItem!.id, accountId: CARD, name: "Card", mask: "2222", type: "credit", subtype: "credit card" });
  await db.insert(forecastSettingsTable).values({
    userId: TEST_USER, householdId: HH, daysAhead: 30, startingBalance: "0", cashBuffer: "0",
    bankSnapshotBalance: "5000", bankSnapshotAt: new Date("2026-10-04T13:00:00Z"), bankSnapshotSource: "plaid", bankSnapshotAccountId: chase!.id,
  });
  const cat = async (name: string) =>
    (await db.insert(budgetCategoriesTable).values({ userId: TEST_USER, householdId: HH, name, kind: "expense", sourceKind: "manual" }).returning())[0]!.id;
  DINE = await cat("Dining");
  GROC = await cat("Groceries");
  await db.insert(budgetMonthsTable).values({ userId: TEST_USER, householdId: HH, monthStart: MONTH }).onConflictDoNothing();
  for (const c of [DINE, GROC]) {
    await db.insert(budgetLinesTable).values({ userId: TEST_USER, householdId: HH, monthStart: MONTH, categoryId: c, plannedAmount: "100" }).onConflictDoNothing();
  }
  const [m] = await db
    .insert(recurringItemsTable)
    .values({ userId: TEST_USER, householdId: HH, name: "Monthly Spend", kind: "bill", amount: "500", frequency: "monthly", anchorDate: "2026-10-28", active: "true", categoryId: DINE })
    .returning();
  monthlyId = m!.id;
  await db
    .insert(settingsTable)
    .values({ userId: TEST_USER, householdId: HH, preferences: { everydayHooks: { weekly: null, monthly: { recurringItemId: monthlyId } } } })
    .onConflictDoUpdate({ target: settingsTable.userId, set: { preferences: { everydayHooks: { weekly: null, monthly: { recurringItemId: monthlyId } } } } });
});

async function charge(amount: string, cat: string, on = "2026-10-05"): Promise<string> {
  const [r] = await db
    .insert(transactionsTable)
    .values({ userId: TEST_USER, householdId: HH, occurredOn: on, description: "SPLIT SHOP", amount, plaidAccountId: CARD, source: "plaid:amex", categoryId: cat, forecastFlag: false, createdAt: createdAtStartOfHouseholdDay(on) })
    .returning({ id: transactionsTable.id });
  return r!.id;
}
async function parts(id: string, ps: [string, string][]): Promise<void> {
  await db.insert(transactionSplitsTable).values(ps.map(([categoryId, amount]) => ({ userId: TEST_USER, householdId: HH, transactionId: id, categoryId, amount })));
}

async function reserve(): Promise<string> {
  const sig = await computeCashSignal(HH, TEST_USER, { horizonDays: 30 });
  const r = (sig.hookReserves ?? []).filter((x) => x.occurrenceDate >= "2026-10-01" && x.occurrenceDate <= "2026-10-31");
  expect(r.length).toBe(1);
  return r[0]!.amount;
}
async function budgetDining(): Promise<string> {
  const res = await fetch(`${baseUrl}/budget/months/${MONTH}`);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { groups: { lines: { categoryId?: string; categoryName: string; actualAmount: string }[] }[] };
  const line = body.groups.flatMap((g) => g.lines).find((l) => l.categoryName === "Dining");
  expect(line).toBeTruthy();
  return line!.actualAmount;
}
const tie = (stored: number, actual: string) => (Math.max(0, stored - Number(actual))).toFixed(2);

describe("the monthly hook's reserve counts a split charge by its parts, as the Budget month does", () => {
  it("no split: unchanged (stored 500 − 100 Dining)", async () => {
    await charge("-100.00", DINE);
    expect(await reserve()).toBe("400.00");
    expect(await reserve()).toBe(tie(500, await budgetDining()));
  });
  it("parent in Dining, 100 = 60 Groceries + 40 Dining: takes off 40, not 100", async () => {
    const id = await charge("-100.00", DINE);
    await parts(id, [[GROC, "-60.00"], [DINE, "-40.00"]]);
    expect(await budgetDining()).toBe("40.00");
    expect(await reserve()).toBe("460.00");
    expect(await reserve()).toBe(tie(500, await budgetDining()));
  });
  it("parent in Groceries, 100 with a 40 part in Dining: takes off 40, not 0", async () => {
    const id = await charge("-100.00", GROC);
    await parts(id, [[GROC, "-60.00"], [DINE, "-40.00"]]);
    expect(await budgetDining()).toBe("40.00");
    expect(await reserve()).toBe("460.00");
    expect(await reserve()).toBe(tie(500, await budgetDining()));
  });
  it("parts that do not add up: the parent counts whole, as the Budget counts it", async () => {
    const id = await charge("-100.00", DINE);
    await parts(id, [[GROC, "-60.00"], [DINE, "-30.00"]]);
    expect(await budgetDining()).toBe("100.00");
    expect(await reserve()).toBe("400.00");
  });
});
