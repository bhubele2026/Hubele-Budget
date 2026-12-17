import { pgTable, text, numeric, date, timestamp, uuid, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { householdsTable, transactionsTable } from "./index";
import { goalsTable } from "./goals";

// ⭐ (SAVINGS) THE LEDGER OF A GOAL'S HELD BALANCE. One row per change to
// `goals.manual_current_amount`, written in the same transaction as the balance.
//
//   kind 'paycheck'  a paycheck landed: + goals.per_paycheck_amount for that occurrence
//   kind 'spent'     a charge that already left checking was paid from the goal: − amount (txn_id)
//   kind 'adjust'    the household's own correction (signed, with a reason)
//
// An undo stamps undone_at/undone_by and reverses the amount; the row stays, so a
// paycheck occurrence that was undone is never credited again. The SQL twin is
// lib/db/migrations/0252_savings_from_paycheck.sql.
export const goalMovesTable = pgTable(
  "goal_moves",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => householdsTable.id, { onDelete: "cascade" }),
    goalId: uuid("goal_id")
      .notNull()
      .references(() => goalsTable.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
    movedOn: date("moved_on").notNull(),
    occurrenceDate: date("occurrence_date"),
    txnId: uuid("txn_id").references(() => transactionsTable.id, { onDelete: "set null" }),
    reason: text("reason"),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
    undoneBy: text("undone_by"),
  },
  (t) => [
    index("goal_moves_goal_idx").on(t.goalId, t.createdAt),
    uniqueIndex("goal_moves_paycheck_uq").on(t.goalId, t.occurrenceDate).where(sql`${t.kind} = 'paycheck'`),
    uniqueIndex("goal_moves_spent_uq")
      .on(t.goalId, t.txnId)
      .where(sql`${t.kind} = 'spent' and ${t.undoneAt} is null`),
    check("goal_moves_kind_check", sql`${t.kind} in ('paycheck', 'spent', 'adjust')`),
  ],
);
export type GoalMove = typeof goalMovesTable.$inferSelect;
