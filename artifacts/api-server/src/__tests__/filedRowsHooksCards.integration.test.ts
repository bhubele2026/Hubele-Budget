// ⭐ (2026-12-19) Rule 9b's purchase exception reaches the forecast's monthly everyday hook and the Cards
// page. A noise-pattern row counts only when it is filed on a spending line, the bank's own category says
// purchase, and it does not read as a payment. Made-up household, made-up merchants.
//   - the monthly hook's reserve = stored amount less the category's purchases (as the Budget month files them);
//   - a card row: a fuel "PREPAY" purchase with a fuel category is a purchase, a transfer-looking charge is not.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";

const TEST_USER = `filed-hook-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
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
import amexRouter from "../routes/amex";
import { computeCashSignal } from "../lib/cashSignal";
import { createTestHousehold } from "./_helpers/testHousehold";
import { createdAtStartOfHouseholdDay } from "./_helpers/ledgerCreatedAt";

const NOW = new Date("2026-10-07T17:00:00Z");
const CHASE = `fh-chase-${randomUUID().slice(0, 6)}`;
const CARD = `fh-card-${randomUUID().slice(0, 6)}`;
let DINE = "";
let FUEL = "";
let monthlyId = "";
const MONTH = "2026-10-01";
const PURCHASE = { pfcPrimary: "GENERAL_MERCHANDISE", pfcDetailed: "GENERAL_MERCHANDISE_SUPERSTORES" };

const app = express();
app.use(express.json());
app.use(budgetRouter);
app.use(amexRouter);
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
  const [cardItem] = await db.insert(plaidItemsTable).values({ userId: TEST_USER, householdId: HH, itemId: `item-${randomUUID()}`, accessToken: "t", institutionSlug: "amex", institutionName: "American Express" }).returning();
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
  FUEL = await cat("Fuel");
  await db.insert(budgetMonthsTable).values({ userId: TEST_USER, householdId: HH, monthStart: MONTH }).onConflictDoNothing();
  for (const c of [DINE, FUEL]) {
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

async function charge(description: string, amount: string, cat: string | null, extra: Record<string, unknown> = {}, on = "2026-10-05"): Promise<string> {
  const [r] = await db
    .insert(transactionsTable)
    .values({ userId: TEST_USER, householdId: HH, occurredOn: on, description, amount, plaidAccountId: CARD, source: "plaid:amex", categoryId: cat, forecastFlag: false, createdAt: createdAtStartOfHouseholdDay(on), ...extra })
    .returning({ id: transactionsTable.id });
  return r!.id;
}
async function reserve(): Promise<string> {
  const sig = await computeCashSignal(HH, TEST_USER, { horizonDays: 30 });
  const r = (sig.hookReserves ?? []).filter((x) => x.occurrenceDate >= "2026-10-01" && x.occurrenceDate <= "2026-10-31");
  expect(r.length).toBe(1);
  return r[0]!.amount;
}
async function budgetLine(name: string): Promise<string> {
  const res = await fetch(`${baseUrl}/budget/months/${MONTH}`);
  const body = (await res.json()) as { groups: { lines: { categoryName: string; actualAmount: string }[] }[] };
  return body.groups.flatMap((g) => g.lines).find((l) => l.categoryName === name)!.actualAmount;
}

describe("the monthly hook's reserve counts a filed noise-pattern purchase, as the Budget month does", () => {
  it("a wallet purchase filed on the hook's category with a purchase PFC takes its amount off (stored 500 − 100)", async () => {
    await charge("WALLET PURCHASE BIGSTORE WEB ID: X1", "-100.00", DINE, PURCHASE);
    expect(await budgetLine("Dining")).toBe("100.00");
    expect(await reserve()).toBe("400.00"); // was 500.00 before the change
  });
  it("a savings transfer, a loan payment, a payment-wording row and a row with no Plaid category are still left out", async () => {
    await charge("ONLINE TRANSFER TO SAV ...1234", "-100.00", DINE, { pfcPrimary: "TRANSFER_OUT", pfcDetailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" });
    await charge("CREDIT UNION LOAN PAY WEB ID: 5", "-60.00", DINE, { pfcPrimary: "LOAN_PAYMENTS", pfcDetailed: "LOAN_PAYMENTS_PERSONAL_LOAN_PAYMENT" });
    await charge("SOMEBANK CREDIT CRD AUTOPAY", "-40.00", DINE, PURCHASE);
    await charge("WALLET PURCHASE NOPFC WEB ID: X3", "-25.00", DINE);
    expect(await budgetLine("Dining")).toBe("225.00"); // the Budget counts every row on its line
    expect(await reserve()).toBe("500.00"); // the reserve counts none of them, as before
  });
});

describe("a card row", () => {
  const week = { from: "2026-10-04", to: "2026-10-10" };
  const summary = async () => {
    const r = await fetch(`${baseUrl}/amex/summary?accountId=${CARD}&from=${week.from}&to=${week.to}`);
    expect(r.status).toBe(200);
    return (await r.json()) as { purchases: { amount: string; count: number }; otherCharges: { amount: string; count: number } };
  };
  it("a wallet purchase (web id: alone, filed on a line, purchase PFC) is a purchase; a fuel PREPAY, a transfer-looking charge and a no-PFC row stay other charges; weekCharges follows the purchases", async () => {
    await charge("WALLET PURCHASE FUELCO WEB ID: X7", "-60.00", FUEL, { pfcPrimary: "TRANSPORTATION", pfcDetailed: "TRANSPORTATION_GAS" });
    await charge("MURPHY FUELCO PREPAY 7134", "-35.00", FUEL, { pfcPrimary: "TRANSPORTATION", pfcDetailed: "TRANSPORTATION_GAS" }); // unchanged: "epay"
    await charge("ONLINE TRANSFER TO CHK ...9", "-40.00", FUEL, { pfcPrimary: "TRANSFER_OUT", pfcDetailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" });
    await charge("WALLET PURCHASE NOPFC WEB ID: X8", "-20.00", FUEL);
    const s = await summary();
    expect(`${s.purchases.amount}/${s.purchases.count}`).toBe("60.00/1");
    expect(`${s.otherCharges.amount}/${s.otherCharges.count}`).toBe("95.00/3");
    const payoff = (await (await fetch(`${baseUrl}/amex/weekly-payoff?weekStart=${week.from}`)).json()) as { cards: { accountId: string; weekCharges: number }[] };
    expect(payoff.cards.find((c) => c.accountId === CARD)!.weekCharges).toBe(60);
  });
  it("a fuel PREPAY purchase with a fuel category stays an other charge: card figures do not move for it", async () => {
    await charge("MURPHY FUELCO PREPAY 7134", "-60.00", FUEL, { pfcPrimary: "TRANSPORTATION", pfcDetailed: "TRANSPORTATION_GAS" });
    const s = await summary();
    expect(`${s.purchases.amount}/${s.purchases.count}`).toBe("0.00/0");
    expect(`${s.otherCharges.amount}/${s.otherCharges.count}`).toBe("60.00/1");
  });
});
