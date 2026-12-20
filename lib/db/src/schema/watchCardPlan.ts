import { boolean, check, date, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { householdsTable } from "./index";

// (Watch: card plan) The household's own card-plan rules, as rows. The code holds no merchant, card or figure: it reads
// these. The SQL twin is lib/db/migrations/0272_card_plan.sql.
//
// `card_plan_accounts`: the accounts the plan names. `key` is the household's short name for it; the linked account is
// found by its last digits (`mask`) and, when two share them, part of its name. `retiring_after`: nothing new should
// hit the account after that day.
export const cardPlanAccountsTable = pgTable(
  "card_plan_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => householdsTable.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    label: text("label").notNull(),
    mask: text("mask"),
    nameContains: text("name_contains"),
    retiringAfter: date("retiring_after"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    householdKeyUq: uniqueIndex("card_plan_accounts_household_key_uq").on(t.householdId, t.key),
  }),
);

// `card_plan_rules`: one row per rule. kind:
//   merchant_account  terms (or category_name) -> account_key: where it should be charged.
//   credit            a periodic credit on account_key: `amount` per `period`; optional terms / category_name match.
//   cap               a yearly cap on account_key for terms / category_name: `amount` is the cap.
//   plan_recurring    a recurring charge that is on the plan (terms); optional account_key.
//   expected_posting  an expected payment to account_key: `amount` by `due_date` (looked for from `from_date`).
export const cardPlanRulesTable = pgTable(
  "card_plan_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => householdsTable.id, { onDelete: "cascade" }),
    ref: text("ref").notNull(),
    kind: text("kind").notNull(),
    label: text("label").notNull(),
    accountKey: text("account_key"),
    terms: jsonb("terms").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    categoryName: text("category_name"),
    amount: numeric("amount", { precision: 12, scale: 2 }),
    period: text("period"),
    dueDate: date("due_date"),
    fromDate: date("from_date"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    householdRefUq: uniqueIndex("card_plan_rules_household_ref_uq").on(t.householdId, t.ref),
    kindCheck: check("card_plan_rules_kind_check", sql`${t.kind} in ('merchant_account', 'credit', 'cap', 'plan_recurring', 'expected_posting')`),
    periodCheck: check("card_plan_rules_period_check", sql`${t.period} is null or ${t.period} in ('monthly', 'yearly')`),
  }),
);

export type CardPlanAccount = typeof cardPlanAccountsTable.$inferSelect;
export type CardPlanRule = typeof cardPlanRulesTable.$inferSelect;
