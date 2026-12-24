import { boolean, check, date, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { householdsTable } from "./index";

// (Watch: card plan) The household's own card-plan rules, as rows. The code holds no merchant, card or figure: it reads
// these. The SQL twins are lib/db/migrations/0272_card_plan.sql, 0278_get_it_back.sql
// and 0279_card_fees_stated_rewards.sql.
//
// `card_plan_accounts`: the accounts the plan names. `key` is the household's short name for it; the linked account is
// found by its last digits (`mask`) and, when two share them, part of its name. `retiring_after`: nothing new should
// hit the account after that day. `annual_fee` posts on `fee_month`/`fee_day`; `reward_kind` is cash or points and
// `point_value` is the dollars one point is worth. No fee date before `fee_from` is charged; `fee_terms` are words on the
// card's own fee charge rows.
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
    annualFee: numeric("annual_fee", { precision: 12, scale: 2 }),
    feeMonth: integer("fee_month"),
    feeDay: integer("fee_day"),
    rewardKind: text("reward_kind"),
    pointValue: numeric("point_value", { precision: 8, scale: 4 }),
    feeFrom: date("fee_from"),
    feeTerms: jsonb("fee_terms").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    householdKeyUq: uniqueIndex("card_plan_accounts_household_key_uq").on(t.householdId, t.key),
  }),
);

// `card_plan_rules`: one row per rule. kind:
//   merchant_account  terms (or category_name) -> account_key: where it should be charged.
//   credit            a periodic credit on account_key: `amount` per `period` (monthly | quarterly | halfyear | yearly);
//                     `credit_terms` match the money-back rows, else terms / category_name match the charge that uses it.
//   cap               a yearly cap on account_key for terms / category_name: `amount` is the cap.
//   plan_recurring    a recurring charge that is on the plan (terms); optional account_key.
//   expected_posting  an expected payment to account_key: `amount` by `due_date` (looked for from `from_date`).
//   earn              what account_key pays back: `rate` per dollar on terms / category_name (none = the base rate);
//                     `amount` is an optional yearly spend cap on that rate.
//   perk              a benefit on account_key used `count` times per `period` (also `once`), marked by hand.
//   stated_reward     the issuer's own "earned this year" figure for account_key: `amount` in the card's reward unit,
//                     `from_date` January 1 of that year. At most one active per account and year.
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
    creditTerms: jsonb("credit_terms").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    needsEnroll: boolean("needs_enroll").notNull().default(false),
    how: text("how"),
    rate: numeric("rate", { precision: 8, scale: 4 }),
    count: integer("count"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    householdRefUq: uniqueIndex("card_plan_rules_household_ref_uq").on(t.householdId, t.ref),
    kindCheck: check("card_plan_rules_kind_check", sql`${t.kind} in ('merchant_account', 'credit', 'cap', 'plan_recurring', 'expected_posting', 'earn', 'perk', 'stated_reward')`),
    periodCheck: check("card_plan_rules_period_check", sql`${t.period} is null or ${t.period} in ('monthly', 'quarterly', 'halfyear', 'yearly', 'once')`),
  }),
);

// `card_plan_marks`: one row = one use of a credit or perk, marked by a member.
export const cardPlanMarksTable = pgTable(
  "card_plan_marks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => householdsTable.id, { onDelete: "cascade" }),
    ruleRef: text("rule_ref").notNull(),
    usedOn: date("used_on").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    householdRuleIdx: index("card_plan_marks_household_rule_idx").on(t.householdId, t.ruleRef, t.usedOn),
  }),
);

export type CardPlanMark = typeof cardPlanMarksTable.$inferSelect;
export type CardPlanAccount = typeof cardPlanAccountsTable.$inferSelect;
export type CardPlanRule = typeof cardPlanRulesTable.$inferSelect;
