// Click-in stage 2: ONE seeded, made-up household for the Budget rows, the calendar day rows and their snapshots.
// Clock pinned by the caller to NOW (Wed 2026-12-16 noon Central): the month is Dec 2026, the week Sun 12/13 to Sat 12/19.
//
// What it has on purpose: an over-plan line (Rent), a refund on a card (nets in spending, never in a Budget line),
// a split row, a pending row, a pending row its posted row replaced, an empty line (Hobbies), income below plan.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  db,
  avalancheSettingsTable,
  budgetCategoriesTable,
  budgetLinesTable,
  budgetMonthsTable,
  plaidAccountsTable,
  plaidItemsTable,
  recurringItemsTable,
  settingsTable,
  transactionSplitsTable,
  transactionsTable,
  weeklySplitLinesTable,
} from "@workspace/db";
import { prepareBudgetMonth } from "../../routes/budget";
import { createTestHousehold } from "./testHousehold";

export const NOW = new Date("2026-12-16T12:00:00-06:00");
export const MS = "2026-12-01";
export const WEEK_START = "2026-12-13";

export interface ClickIn2Scenario {
  householdId: string;
  owner: string;
  cat: Record<string, string>;
  tx: Record<string, string>;
  acct: { checking: string; card: string };
}

const tag = () => `${process.pid}-${randomUUID().slice(0, 8)}`;

export async function seedClickIn2(owner: string): Promise<ClickIn2Scenario> {
  const householdId = (await createTestHousehold(owner)).householdId;
  const base = { userId: owner, householdId };
  const cat: Record<string, string> = {};
  const mk = async (name: string, kind: string, sourceKind: string, groupName: string, extra: Record<string, unknown> = {}) => {
    const [row] = await db
      .insert(budgetCategoriesTable)
      .values({ ...base, name, kind, sourceKind, groupName, sortOrder: Object.keys(cat).length + 1, ...extra })
      .returning({ id: budgetCategoriesTable.id });
    cat[name] = row!.id;
  };
  await mk("Paycheck A", "income", "manual", "Income");
  await mk("Rent", "expense", "manual", "Housing & Utilities");
  await mk("Groceries", "expense", "manual", "Everyday");
  await mk("Dining", "expense", "manual", "Everyday");
  await mk("Weekly pool", "expense", "manual", "Everyday");
  await mk("Household", "expense", "manual", "Housing & Utilities");
  await mk("Hobbies", "expense", "manual", "Everyday");
  await mk("Uncategorized", "expense", "manual", "Uncategorized", { excludeFromBudget: true });

  await db.insert(recurringItemsTable).values({ ...base, name: "Rent bill", kind: "bill", amount: "1200.00", frequency: "monthly", dayOfMonth: 5, categoryId: cat["Rent"]! });
  const [item] = await db
    .insert(recurringItemsTable)
    .values({ ...base, name: "Weekly everyday", kind: "bill", amount: "100.00", frequency: "weekly", anchorDate: "2026-06-06", categoryId: cat["Weekly pool"]! })
    .returning({ id: recurringItemsTable.id });
  const prefs = { budgetMay2026AmountsV1: true, everydayHooks: { weekly: { recurringItemId: item!.id } } };
  await db.insert(settingsTable).values({ userId: owner, householdId, preferences: prefs }).onConflictDoUpdate({ target: settingsTable.userId, set: { preferences: prefs } });
  await db.insert(weeklySplitLinesTable).values([
    { householdId, categoryId: cat["Groceries"]!, amount: "60.00", effectiveFrom: "2026-06-01" },
    { householdId, categoryId: cat["Dining"]!, amount: "40.00", effectiveFrom: "2026-06-01" },
  ]);
  await db.insert(budgetLinesTable).values({ ...base, monthStart: MS, categoryId: cat["Paycheck A"]!, plannedAmount: "3500.00" });
  await db.insert(budgetLinesTable).values({ ...base, monthStart: MS, categoryId: cat["Household"]!, plannedAmount: "100.00" });
  await db.insert(budgetLinesTable).values({ ...base, monthStart: MS, categoryId: cat["Hobbies"]!, plannedAmount: "40.00" });
  await db.insert(avalancheSettingsTable).values({ userId: owner, householdId, manualExtra: "0.00" });
  await prepareBudgetMonth(householdId, owner, owner, MS);

  // Two accounts: a checking account (bank-style signs: spend is negative) and a credit card (card signs: spend is positive).
  const [it] = await db
    .insert(plaidItemsTable)
    .values({ ...base, itemId: `ci2-item-${tag()}`, accessToken: "t", institutionSlug: "firstbank", institutionName: "First Bank" })
    .returning();
  const acct = { checking: `ci2-chk-${tag()}`, card: `ci2-card-${tag()}` };
  await db.insert(plaidAccountsTable).values([
    { ...base, itemId: it!.id, accountId: acct.checking, name: "Everyday checking", mask: "4471", type: "depository", subtype: "checking" },
    { ...base, itemId: it!.id, accountId: acct.card, name: "Sky card", mask: "8830", type: "credit", subtype: "credit card" },
  ]);

  const mkTx = (key: string, on: string, description: string, amount: string, categoryId: string | null, kind: "checking" | "card", extra: Record<string, unknown> = {}) => ({
    ...base,
    id: randomUUID(),
    _key: key,
    occurredOn: on,
    createdAt: new Date(`${on}T15:00:00Z`),
    description,
    amount,
    source: kind === "card" ? "amex" : "plaid:firstbank",
    plaidAccountId: kind === "card" ? acct.card : acct.checking,
    pending: false,
    categoryId,
    isTransfer: false,
    isTransferUserOverridden: false,
    isExternalCardPayment: false,
    pfcPrimary: "GENERAL_MERCHANDISE",
    pfcDetailed: "GENERAL_MERCHANDISE_SUPERSTORES",
    ...extra,
  });
  const rows = [
    mkTx("pay", "2026-12-01", "EMPLOYER PAYROLL", "2500.00", cat["Paycheck A"]!, "checking", { pfcPrimary: "INCOME", pfcDetailed: "INCOME_WAGES" }),
    mkTx("rent", "2026-12-05", "RENT PAYMENT", "-1200.00", cat["Rent"]!, "checking", { pfcPrimary: "RENT_AND_UTILITIES", pfcDetailed: "RENT_AND_UTILITIES_RENT" }),
    mkTx("fee", "2026-12-09", "LATE FEE", "-60.00", cat["Rent"]!, "checking", { pfcPrimary: "RENT_AND_UTILITIES", pfcDetailed: "RENT_AND_UTILITIES_RENT" }),
    mkTx("home", "2026-12-10", "HOMESTORE 18", "-75.00", cat["Household"]!, "checking"),
    mkTx("g1", "2026-12-13", "CORNER GROCER", "42.18", cat["Groceries"]!, "card"),
    mkTx("g2", "2026-12-14", "FARM MARKET", "31.07", cat["Groceries"]!, "card"),
    mkTx("refund", "2026-12-15", "CORNER GROCER REFUND", "-12.50", cat["Groceries"]!, "card"),
    mkTx("noodlePending", "2026-12-14", "NOODLE HOUSE 1", "-40.00", cat["Dining"]!, "checking", { pending: true, pfcPrimary: "FOOD_AND_DRINK", pfcDetailed: "FOOD_AND_DRINK_RESTAURANT" }),
    mkTx("noodle", "2026-12-15", "NOODLE HOUSE 1", "-48.00", cat["Dining"]!, "checking", { pfcPrimary: "FOOD_AND_DRINK", pfcDetailed: "FOOD_AND_DRINK_RESTAURANT" }),
    mkTx("bistro", "2026-12-16", "BISTRO TWO", "-18.40", cat["Dining"]!, "checking", { pending: true, pfcPrimary: "FOOD_AND_DRINK", pfcDetailed: "FOOD_AND_DRINK_RESTAURANT" }),
    mkTx("split", "2026-12-16", "BIGSTORE 22", "-70.00", cat["Uncategorized"]!, "checking"),
  ];
  const tx: Record<string, string> = {};
  for (const r of rows) {
    const { _key, ...values } = r;
    tx[_key] = values.id;
    await db.insert(transactionsTable).values(values);
  }
  await db.insert(transactionSplitsTable).values([
    { householdId, transactionId: tx["split"]!, categoryId: cat["Groceries"]!, amount: "-45.00" },
    { householdId, transactionId: tx["split"]!, categoryId: cat["Dining"]!, amount: "-25.00" },
  ]);
  return { householdId, owner, cat, tx, acct };
}

export async function cleanupClickIn2(s: ClickIn2Scenario): Promise<void> {
  const hh = s.householdId;
  await db.delete(transactionsTable).where(eq(transactionsTable.householdId, hh)); // splits cascade
  for (const t of [weeklySplitLinesTable, recurringItemsTable, budgetLinesTable, budgetMonthsTable, budgetCategoriesTable, plaidAccountsTable, plaidItemsTable, settingsTable, avalancheSettingsTable]) {
    await db.delete(t).where(eq(t.householdId, hh));
  }
}

/** Replaces every id in a JSON answer by its label (a category name, a transaction key), the rest by <uuid>: a stable snapshot. */
export function labelled(value: unknown, s: ClickIn2Scenario): string {
  const names = new Map<string, string>([
    ...Object.entries(s.cat).map(([k, v]) => [v, `cat:${k}`] as const),
    ...Object.entries(s.tx).map(([k, v]) => [v, `tx:${k}`] as const),
  ]);
  return JSON.stringify(value, null, 2)
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (m) => names.get(m) ?? "<uuid>")
    .replaceAll(s.acct.checking, "acct:checking")
    .replaceAll(s.acct.card, "acct:card");
}
