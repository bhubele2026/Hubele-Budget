import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  db,
  budgetCategoriesTable,
  debtsTable,
  householdMetricsDailyTable,
  householdsTable,
  plaidAccountsTable,
  plaidItemsTable,
  recurringItemsTable,
  settingsTable,
  transactionsTable,
  weeklySplitLinesTable,
} from "@workspace/db";
import { addDaysISO, householdTodayISO } from "../../lib/householdClock";
import { lastFullWeek } from "../../lib/watch/weekReview";
import { createTestHousehold } from "./testHousehold";
import { createdAtStartOfHouseholdDay } from "./ledgerCreatedAt";

// (Watch W7) The invented household "Cedar Hollow" for the week review: FIVE weekly lines (270 a week in all), a full
// last week (two lines over, three under, the week $1 over), three debts and the nightly record for the week.

export interface ReviewLineSpec {
  key: string;
  name: string;
  amount: number;
  spent: number;
}

export const REVIEW_LINES: readonly ReviewLineSpec[] = [
  { key: "groceries", name: "Groceries", amount: 90, spent: 85 }, // under
  { key: "dining", name: "Dining", amount: 60, spent: 75 }, // over by 15
  { key: "fun", name: "Fun", amount: 40, spent: 40 }, // exactly at the amount: a win
  { key: "gas", name: "Gas", amount: 50, spent: 51 }, // $1 over: not a win
  { key: "home", name: "Home", amount: 30, spent: 20 }, // under
];

export interface ReviewSeed {
  householdId: string;
  ownerId: string;
  weekStart: string;
  weekEnd: string;
  today: string;
  cat: Record<string, string>;
  accountId: string;
}

export async function seedReviewHousehold(ownerId: string, opts: { lines?: readonly ReviewLineSpec[]; debtFalls?: boolean } = {}): Promise<ReviewSeed> {
  const lines = opts.lines ?? REVIEW_LINES;
  const { householdId } = await createTestHousehold(ownerId);
  const today = householdTodayISO();
  const { weekStart, weekEnd } = lastFullWeek(today);

  const [item] = await db.insert(plaidItemsTable).values({ userId: ownerId, householdId, itemId: `item-${randomUUID()}`, accessToken: "test-token", institutionSlug: "chase" }).returning();
  const accountId = `acct-${randomUUID()}`;
  await db.insert(plaidAccountsTable).values({ userId: ownerId, householdId, itemId: item!.id, accountId, name: "Cedar Checking", type: "depository" });

  const mk = async (name: string, kind: string, sortOrder: number) => {
    const [row] = await db.insert(budgetCategoriesTable).values({ userId: ownerId, householdId, name, kind, sourceKind: "manual", groupName: "Everyday", sortOrder }).returning({ id: budgetCategoriesTable.id });
    return row!.id;
  };
  const cat: Record<string, string> = { pool: await mk("Everyday pool", "expense", 1) };
  let order = 2;
  for (const l of lines) cat[l.key] = await mk(l.name, "expense", order++);

  const weeklyTotal = lines.reduce((t, l) => t + l.amount, 0);
  const [weekly] = await db
    .insert(recurringItemsTable)
    .values({ userId: ownerId, householdId, name: "Weekly everyday", kind: "bill", amount: weeklyTotal.toFixed(2), frequency: "weekly", anchorDate: "2026-06-06", categoryId: cat.pool })
    .returning({ id: recurringItemsTable.id });
  const prefs = { budgetMay2026AmountsV1: true, everydayHooks: { weekly: { recurringItemId: weekly!.id } } };
  await db.insert(settingsTable).values({ userId: ownerId, householdId, preferences: prefs }).onConflictDoUpdate({ target: settingsTable.userId, set: { preferences: prefs } });
  await db.insert(weeklySplitLinesTable).values(lines.map((l) => ({ householdId, categoryId: cat[l.key]!, amount: l.amount.toFixed(2), effectiveFrom: "2026-01-01" })));

  // The week's purchases: each line's spend on one day inside the week.
  const rows = lines
    .filter((l) => l.spent > 0)
    .map((l, i) => {
      const occurredOn = addDaysISO(weekStart, 1 + (i % 5));
      return {
        userId: ownerId,
        householdId,
        occurredOn,
        createdAt: createdAtStartOfHouseholdDay(occurredOn),
        description: `Harbor ${l.name}`,
        amount: (-l.spent).toFixed(2),
        categoryId: cat[l.key]!,
        account: "checking",
        plaidAccountId: accountId,
        source: "plaid",
      };
    });
  if (rows.length) await db.insert(transactionsTable).values(rows);

  const debtRows = await db.insert(debtsTable).values([
    { userId: ownerId, householdId, name: "Harbor Card", balance: "3200.00", originalBalance: "4000.00", apr: "0.2399", minPayment: "90.00", status: "active", dueDay: 18 },
    { userId: ownerId, householdId, name: "Cedar Auto Loan", balance: "8400.00", originalBalance: "9000.00", apr: "0.0699", minPayment: "260.00", status: "active", dueDay: 22 },
    { userId: ownerId, householdId, name: "Cedar Store Card", balance: "700.00", originalBalance: "900.00", apr: "0.2", minPayment: "35.00", status: "active", dueDay: 9 },
  ]).returning({ id: debtsTable.id });
  const debtIds = debtRows.map((r) => r.id);

  // The nightly record, the Saturday before through the week's Saturday: the debt total falls $100 a day (or rises).
  const sign = opts.debtFalls === false ? 1 : -1;
  for (let i = 0; i < 8; i++) {
    const date = addDaysISO(weekStart, i - 1);
    await db.insert(householdMetricsDailyTable).values({
      householdId,
      asOf: date,
      metrics: { totalDebtEffective: 12000 + sign * i * 100, debtPaidDownGenuineMtd: 400 + i * 50, newChargesMtd: 120, interestChargedMtd: 80, watch: { debtIds, debtOwing: debtIds } },
    });
  }
  return { householdId, ownerId, weekStart, weekEnd, today, cat, accountId };
}

export async function wipeReviewHousehold(s: ReviewSeed): Promise<void> {
  await db.delete(weeklySplitLinesTable).where(eq(weeklySplitLinesTable.householdId, s.householdId));
  await db.delete(householdsTable).where(eq(householdsTable.id, s.householdId));
}
