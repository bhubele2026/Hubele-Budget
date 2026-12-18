// ⭐ (Stage 9) THE CATEGORY-ONLY FIXTURE HOUSEHOLD — invented names and numbers,
// shaped like the real household (the shape, not the figures):
//
//   - a weekly everyday hook item ("Weekly Spend", $350, Saturdays) with a
//     five-line weekly split and NO weekly plan;
//   - a monthly everyday hook item ("Monthly Spend", $450, the 28th) with a
//     monthly allowance plan in effect ($500 in "mixed", = the stored amount in
//     "agreeing");
//   - card charges and bank rows in December 2026, tagged Weekly / Monthly /
//     Unplanned / untagged, across the split categories and others;
//   - three cards: Platinum (weekly, paid in full), Gold (weekly, on its debt
//     plan), Blue Cash (monthly, paid in full);
//   - an avalanche plan paid weekly on Fridays with a manual monthly extra.
//
// Clock: Thu 2026-12-17 12:00 Central. Weeks run Sun–Sat; this week is
// Sun 12/13 – Sat 12/19.
//
// "agreeing" mode: every charge is tagged by the household exactly as its
// category says (weekly-split categories → Weekly, the monthly item's
// category → Monthly, anything else → Unplanned) and every cap equals the
// stored amount. There the old (tag + plan) rule and the new (category) rule
// must produce the same forecast and the same payoff amounts.
//
// "none" mode: the same rows with NO tag on any of them (the tag columns are
// what Stage 9 stops reading, so the figures must equal "mixed").

import { createHash } from "node:crypto";
import { inArray } from "drizzle-orm";
import {
  db,
  allowancePlansTable,
  avalancheSettingsTable,
  budgetCategoriesTable,
  budgetLinesTable,
  budgetMonthsTable,
  debtsTable,
  forecastResolutionsTable,
  forecastSettingsTable,
  plaidAccountsTable,
  plaidItemsTable,
  recurringItemsTable,
  settingsTable,
  transactionsTable,
  weeklySplitLinesTable,
} from "@workspace/db";
import { createTestHousehold } from "../_helpers/testHousehold";
import { createdAtStartOfHouseholdDay } from "../_helpers/ledgerCreatedAt";

/** A fixed v4-shaped id per name: the fixture is byte-for-byte the same on every run (ties sort the same). */
export function s9Id(name: string): string {
  const h = createHash("sha1").update(`stage9:${name}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export const S9_NOW = new Date("2026-12-17T18:00:00Z"); // Thu 12:00 Central

export type S9Mode = "mixed" | "agreeing" | "none" | "liveShape";
type Tag = "W" | "M" | "U" | "R" | null;
type Acct = "checking" | "platinum" | "gold" | "blue";

export const S9_SPLIT = [
  { name: "Groceries", amount: "150.00" },
  { name: "Dining", amount: "60.00" },
  { name: "Fuel", amount: "60.00" },
  { name: "Household", amount: "50.00" },
  { name: "Fun", amount: "30.00" },
] as const;
export const S9_OTHER_CATEGORIES = ["Monthly Extras", "Gifts", "Health", "Subscriptions", "Misc"] as const;
export const S9_MONTHLY_CATEGORY = "Monthly Extras";

export interface S9Row {
  key: string;
  on: string;
  desc: string;
  amt: string;
  acct: Acct;
  cat: string | null;
  tag: Tag;
  reviewed?: boolean;
  transfer?: boolean;
  pending?: boolean;
}

export const S9_ROWS: S9Row[] = [
  // Platinum (weekly, paid in full)
  { key: "p1", on: "2026-12-01", desc: "MARKET ONE", amt: "-82.00", acct: "platinum", cat: "Groceries", tag: "W", reviewed: true },
  { key: "p2", on: "2026-12-03", desc: "FUEL DEPOT", amt: "-41.00", acct: "platinum", cat: "Fuel", tag: "W", reviewed: true },
  { key: "p3", on: "2026-12-05", desc: "BISTRO NINE", amt: "-57.00", acct: "platinum", cat: "Dining", tag: null, reviewed: true },
  { key: "p4", on: "2026-12-07", desc: "MARKET ONE", amt: "-96.00", acct: "platinum", cat: "Groceries", tag: "W", reviewed: true },
  { key: "p5", on: "2026-12-09", desc: "HOME MART", amt: "-64.00", acct: "platinum", cat: "Household", tag: "U", reviewed: true },
  { key: "p6", on: "2026-12-11", desc: "CINEMA TWO", amt: "-35.00", acct: "platinum", cat: "Fun", tag: "W", reviewed: true },
  { key: "p7", on: "2026-12-12", desc: "MARKET ONE REFUND", amt: "20.00", acct: "platinum", cat: "Groceries", tag: "W", reviewed: true },
  { key: "p8", on: "2026-12-14", desc: "MARKET ONE", amt: "-110.00", acct: "platinum", cat: "Groceries", tag: "W", reviewed: true },
  { key: "p9", on: "2026-12-15", desc: "FUEL DEPOT", amt: "-48.00", acct: "platinum", cat: "Fuel", tag: null },
  { key: "p10", on: "2026-12-16", desc: "BOOK SHOP", amt: "-29.00", acct: "platinum", cat: "Gifts", tag: "W" },
  { key: "p11", on: "2026-12-16", desc: "CLINIC PHARMACY", amt: "-22.00", acct: "platinum", cat: "Health", tag: "R" },
  // Gold (weekly, debt plan)
  { key: "g1", on: "2026-12-15", desc: "MARKET TWO", amt: "-45.00", acct: "gold", cat: "Groceries", tag: "W", reviewed: true },
  { key: "g2", on: "2026-12-16", desc: "DINER THREE", amt: "-33.00", acct: "gold", cat: "Dining", tag: null },
  // Blue Cash (monthly, paid in full)
  { key: "b1", on: "2026-12-02", desc: "STREAM CO", amt: "-15.00", acct: "blue", cat: "Monthly Extras", tag: "M", reviewed: true },
  { key: "b2", on: "2026-12-09", desc: "CLOUD STORE", amt: "-30.00", acct: "blue", cat: "Monthly Extras", tag: "M", reviewed: true },
  { key: "b3", on: "2026-12-12", desc: "GADGETS FOUR", amt: "-60.00", acct: "blue", cat: "Monthly Extras", tag: null },
  { key: "b4", on: "2026-12-14", desc: "APP SUBSCRIPTION", amt: "-12.00", acct: "blue", cat: "Subscriptions", tag: "M", reviewed: true },
  // Checking (bank)
  { key: "c1", on: "2026-12-04", desc: "DEBIT MARKET", amt: "-38.00", acct: "checking", cat: "Groceries", tag: "W", reviewed: true },
  { key: "c2", on: "2026-12-16", desc: "DEBIT FUEL", amt: "-27.00", acct: "checking", cat: "Fuel", tag: null },
  { key: "c3", on: "2026-12-10", desc: "CASH WITHDRAWAL", amt: "-40.00", acct: "checking", cat: "Misc", tag: "M", reviewed: true },
  { key: "c4", on: "2026-12-04", desc: "PAYROLL DEPOSIT", amt: "2000.00", acct: "checking", cat: null, tag: null, reviewed: true },
  { key: "c5", on: "2026-12-11", desc: "AMEX EPAYMENT ACH PMT", amt: "-300.00", acct: "checking", cat: null, tag: null, reviewed: true },
  { key: "c6", on: "2026-12-08", desc: "ONLINE TRANSFER 4410", amt: "-500.00", acct: "checking", cat: null, tag: null, reviewed: true, transfer: true },
  { key: "c7", on: "2026-12-17", desc: "DEBIT MARKET", amt: "-36.00", acct: "checking", cat: "Groceries", tag: null },
];

// "liveShape" mode: the shape of the real household, for the IDENTITY proof. NO weekly
// plan, a weekly split present, a monthly plan equal to the monthly item's stored
// $450, every monthly-tagged row in the monthly item's own category and nothing
// else in that category untagged EXCEPT a transfer and a card payment (which carry
// the category but are not spending), an in-full card with purchases in the open
// week and month, a refund inside each open period, and one pending row.
const LIVE_EDITS: Record<string, Partial<S9Row>> = {
  p5: { tag: null },
  p7: { on: "2026-12-15" }, // refund inside the OPEN week
  p10: { tag: null },
  p11: { tag: null },
  b3: { tag: "M", reviewed: true },
  b4: { tag: null },
  c3: { tag: null },
  c5: { cat: "Monthly Extras" }, // a card payment carrying the monthly category
  c6: { cat: "Monthly Extras" }, // a transfer carrying the monthly category
};
export const S9_LIVE_ROWS: S9Row[] = [
  ...S9_ROWS.map((r) => ({ ...r, ...(LIVE_EDITS[r.key] ?? {}) })),
  { key: "b5", on: "2026-12-15", desc: "GADGETS FOUR REFUND", amt: "20.00", acct: "blue", cat: "Monthly Extras", tag: "M", reviewed: true }, // a refund inside the OPEN month
  { key: "d1", on: "2026-12-17", desc: "MARKET ONE", amt: "-18.00", acct: "platinum", cat: "Groceries", tag: "W", pending: true },
];

export interface S9Household {
  ownerUserId: string;
  householdId: string;
  categories: Record<string, string>;
  weeklySpendId: string;
  monthlySpendId: string;
  accounts: Record<Acct, string>;
  txn: Record<string, string>;
}

/** The tag the household would have put on a row, by its category (the "agreeing" household). */
export function agreeingTag(cat: string | null): Tag {
  if (!cat) return null;
  if (S9_SPLIT.some((s) => s.name === cat)) return "W";
  if (cat === S9_MONTHLY_CATEGORY) return "M";
  return "U";
}

export async function seedStage9Household(ownerUserId: string, mode: S9Mode): Promise<S9Household> {
  const tag = "fx";
  const { householdId } = await createTestHousehold(ownerUserId);
  const base = { userId: ownerUserId, householdId };
  const ext: Record<Acct, string> = {
    checking: `s9-chk-${tag}`,
    platinum: `s9-plat-${tag}`,
    gold: `s9-gold-${tag}`,
    blue: `s9-blue-${tag}`,
  };
  const [bank, amex] = await db
    .insert(plaidItemsTable)
    .values([
      { id: s9Id("item:bank"), ...base, itemId: `s9-bank-${tag}`, accessToken: "t", institutionName: "Lakeside Bank", institutionSlug: "lakeside" },
      { id: s9Id("item:amex"), ...base, itemId: `s9-amex-${tag}`, accessToken: "t", institutionName: "American Express", institutionSlug: "amex" },
    ])
    .returning();
  const accts = await db
    .insert(plaidAccountsTable)
    .values([
      { id: s9Id("acct:checking"), ...base, itemId: bank!.id, accountId: ext.checking, name: "Everyday Checking", mask: "0001", type: "depository", subtype: "checking" },
      { id: s9Id("acct:platinum"), ...base, itemId: amex!.id, accountId: ext.platinum, name: "Amex Platinum", mask: "2207", type: "credit", subtype: "credit card" },
      { id: s9Id("acct:gold"), ...base, itemId: amex!.id, accountId: ext.gold, name: "Amex Gold", mask: "3307", type: "credit", subtype: "credit card" },
      { id: s9Id("acct:blue"), ...base, itemId: amex!.id, accountId: ext.blue, name: "Amex Blue Cash", mask: "1106", type: "credit", subtype: "credit card" },
    ])
    .returning();
  const internal = (e: string) => accts.find((a) => a.accountId === e)!.id;
  await db.insert(forecastSettingsTable).values({
    ...base,
    daysAhead: 90,
    startingBalance: "0",
    cashBuffer: "500",
    bankSnapshotBalance: "6000.00",
    bankSnapshotAt: new Date("2026-12-17T14:00:00Z"),
    bankSnapshotSource: "plaid",
    bankSnapshotAccountId: internal(ext.checking),
    bankSnapshotMask: "0001",
  });

  // Categories: the split five, the monthly item's, and a few others.
  const catNames = [...S9_SPLIT.map((s) => s.name), ...S9_OTHER_CATEGORIES];
  const cats = await db
    .insert(budgetCategoriesTable)
    .values(catNames.map((name, i) => ({ id: s9Id(`cat:${name}`), ...base, name, kind: "expense", groupName: "Everyday", sourceKind: "manual", sortOrder: i })))
    .returning();
  const categories: Record<string, string> = {};
  for (const c of cats) categories[c.name] = c.id;

  const [ws, ms] = await db
    .insert(recurringItemsTable)
    .values([
      { id: s9Id("item:ws"), ...base, name: "Weekly Spend", kind: "bill", amount: "350", frequency: "weekly", anchorDate: "2026-12-19", categoryId: categories["Groceries"], active: "true", createdAt: new Date("2026-08-01T12:00:00-05:00") },
      { id: s9Id("item:ms"), ...base, name: "Monthly Spend", kind: "bill", amount: "450", frequency: "monthly", dayOfMonth: 28, anchorDate: "2026-12-28", categoryId: categories[S9_MONTHLY_CATEGORY], active: "true", createdAt: new Date("2026-08-01T12:00:00-05:00") },
      { id: s9Id("item:pay"), ...base, name: "Paycheck", kind: "income", amount: "3200", frequency: "biweekly", anchorDate: "2026-12-18", active: "true", createdAt: new Date("2026-08-01T12:00:00-05:00") },
      { id: s9Id("item:rent"), ...base, name: "Rent", kind: "bill", amount: "1400", frequency: "monthly", dayOfMonth: 1, anchorDate: "2027-01-01", active: "true", createdAt: new Date("2026-08-01T12:00:00-05:00") },
      { id: s9Id("item:util"), ...base, name: "Utilities", kind: "bill", amount: "260", frequency: "monthly", dayOfMonth: 20, anchorDate: "2026-12-20", active: "true", createdAt: new Date("2026-08-01T12:00:00-05:00") },
    ] as Array<typeof recurringItemsTable.$inferInsert>)
    .returning();
  await db.insert(settingsTable).values({
    ...base,
    preferences: { everydayHooks: { weekly: { recurringItemId: ws!.id }, monthly: { recurringItemId: ms!.id } } },
  });
  // The five-line weekly split (sums to the item's $350), in force since the start of the year.
  await db.insert(weeklySplitLinesTable).values(S9_SPLIT.map((s) => ({ householdId, categoryId: categories[s.name]!, amount: s.amount, effectiveFrom: "2026-01-01" })));
  // NO weekly plan. A monthly plan in effect: $500 (mixed) or the stored $450 (agreeing).
  await db.insert(allowancePlansTable).values([
    { householdId, memberUserId: null, period: "monthly", amount: mode === "agreeing" || mode === "liveShape" ? "450.00" : "500.00", effectiveFrom: "2026-05-01", source: "owner" },
    ...(mode === "agreeing"
      ? [{ householdId, memberUserId: null, period: "weekly", amount: "350.00", effectiveFrom: "2026-05-01", source: "owner" }]
      : []),
  ]);

  await db
    .insert(debtsTable)
    .values([
      { id: s9Id("debt:platdebt"), ...base, name: "Amex Platinum", balance: "600.00", originalBalance: "1500.00", apr: "0.2499", minPayment: "35.00", payment: "35.00", type: "credit_card", status: "archived", sortOrder: 9, dueDay: 17, plaidAccountId: internal(ext.platinum), createdAt: new Date("2026-08-01T12:00:00-05:00") },
      { id: s9Id("debt:golddebt"), ...base, name: "Amex Gold", balance: "1800.00", originalBalance: "2500.00", apr: "0.2299", minPayment: "70.00", payment: "70.00", type: "credit_card", status: "active", sortOrder: 1, dueDay: 20, plaidAccountId: internal(ext.gold), createdAt: new Date("2026-08-01T12:00:00-05:00") },
      { id: s9Id("debt:alpha"), ...base, name: "Card Alpha", balance: "2400.00", originalBalance: "3000.00", apr: "0.2599", minPayment: "90.00", payment: "90.00", type: "credit_card", status: "active", sortOrder: 0, dueDay: 5, createdAt: new Date("2026-08-01T12:00:00-05:00") },
      { id: s9Id("debt:beta"), ...base, name: "Loan Beta", balance: "8000.00", originalBalance: "10000.00", apr: "0.1799", minPayment: "260.00", payment: "260.00", type: "loan", status: "active", sortOrder: 2, dueDay: 12, createdAt: new Date("2026-08-01T12:00:00-05:00") },
      { id: s9Id("debt:gamma"), ...base, name: "Loan Gamma", balance: "15000.00", originalBalance: "18000.00", apr: "0.0899", minPayment: "400.00", payment: "400.00", type: "loan", status: "active", sortOrder: 3, dueDay: 3, createdAt: new Date("2026-08-01T12:00:00-05:00") },
    ])
    .returning();
  await db.insert(avalancheSettingsTable).values({
    userId: ownerUserId,
    householdId,
    manualExtra: "3000",
    extraCadence: "weekly",
    extraWeekday: 5,
    updatedAt: new Date("2026-11-01T18:00:00Z"),
  });

  const out = await db
    .insert(transactionsTable)
    .values(
      (mode === "liveShape" ? S9_LIVE_ROWS : S9_ROWS).map((r, i) => {
        const t: Tag = mode === "none" ? null : mode === "agreeing" ? (r.cat && !r.transfer ? agreeingTag(r.cat) : null) : r.tag;
        return {
          id: s9Id(`txn:${r.key}`),
          ...base,
          occurredOn: r.on,
          description: r.desc,
          amount: r.amt,
          plaidAccountId: ext[r.acct],
          source: r.acct === "checking" ? "plaid:lakeside" : "plaid:amex",
          plaidTransactionId: `s9-${tag}-${i}`,
          pending: r.pending === true,
          forecastFlag: r.acct === "checking",
          categoryId: r.cat ? categories[r.cat]! : null,
          isTransfer: r.transfer === true,
          reviewed: r.reviewed === true,
          weeklyAllowance: t === "W",
          monthlyAllowance: t === "M",
          unplannedAllowance: t === "U",
          reimbursable: t === "R",
          createdAt: createdAtStartOfHouseholdDay(r.on),
        };
      }),
    )
    .returning({ id: transactionsTable.id });
  const txn: Record<string, string> = {};
  (mode === "liveShape" ? S9_LIVE_ROWS : S9_ROWS).forEach((r, i) => (txn[r.key] = out[i]!.id));
  return { ownerUserId, householdId, categories, weeklySpendId: ws!.id, monthlySpendId: ms!.id, accounts: ext, txn };
}

export async function cleanupStage9Households(owners: string[], householdIds: string[]): Promise<void> {
  if (owners.length === 0) return;
  await db.delete(forecastResolutionsTable).where(inArray(forecastResolutionsTable.userId, owners));
  await db.delete(transactionsTable).where(inArray(transactionsTable.userId, owners));
  await db.delete(debtsTable).where(inArray(debtsTable.userId, owners));
  await db.delete(recurringItemsTable).where(inArray(recurringItemsTable.userId, owners));
  await db.delete(forecastSettingsTable).where(inArray(forecastSettingsTable.userId, owners));
  await db.delete(avalancheSettingsTable).where(inArray(avalancheSettingsTable.userId, owners));
  await db.delete(settingsTable).where(inArray(settingsTable.userId, owners));
  await db.delete(plaidAccountsTable).where(inArray(plaidAccountsTable.userId, owners));
  await db.delete(plaidItemsTable).where(inArray(plaidItemsTable.userId, owners));
  if (householdIds.length > 0) {
    await db.delete(weeklySplitLinesTable).where(inArray(weeklySplitLinesTable.householdId, householdIds));
    await db.delete(allowancePlansTable).where(inArray(allowancePlansTable.householdId, householdIds));
    await db.delete(budgetLinesTable).where(inArray(budgetLinesTable.householdId, householdIds));
    await db.delete(budgetMonthsTable).where(inArray(budgetMonthsTable.householdId, householdIds));
    await db.delete(budgetCategoriesTable).where(inArray(budgetCategoriesTable.householdId, householdIds));
  }
}
