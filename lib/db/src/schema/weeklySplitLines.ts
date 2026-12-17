import { pgTable, numeric, date, timestamp, uuid, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { householdsTable, budgetCategoriesTable } from "./index";

// ⭐ (WSPLIT) HOW THE WEEKLY EVERYDAY AMOUNT DIVIDES ACROSS CATEGORIES. One row per
// (household, category): that category's share of ONE occurrence of the weekly
// hook item. The rows are a split only when they sum exactly to the item's
// amount (pure rule: avalanche-core `weeklySplit.ts`); the budget month reads
// them to plan each category, and nothing else does. The SQL twin is
// lib/db/migrations/0253_weekly_split_lines.sql.
export const weeklySplitLinesTable = pgTable(
  "weekly_split_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => householdsTable.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => budgetCategoriesTable.id, { onDelete: "cascade" }),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
    // The first day the split plans from (one value for the whole split): earlier
    // weeks are never re-planned.
    effectiveFrom: date("effective_from").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("weekly_split_lines_household_category_uq").on(t.householdId, t.categoryId),
    check("weekly_split_lines_amount_positive", sql`${t.amount} > 0`),
  ],
);
export type WeeklySplitLine = typeof weeklySplitLinesTable.$inferSelect;
