import { pgTable, integer, text, timestamp, uuid, jsonb, index, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { householdsTable } from "./index";

// (Watch W1) One row per look at a household's budget: the hourly tick, a look
// after a bank sync, or the owner's "Look now". It records WHAT the look did
// (counts and per-check ran / skipped), never a money figure of its own.
// Kept 90 days (the maintenance job prunes it). The SQL twin is
// lib/db/migrations/0257_watch.sql (watchSchemaParity.integration.test.ts).
export const watchRunsTable = pgTable(
  "watch_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => householdsTable.id, { onDelete: "cascade" }),
    ranAt: timestamp("ran_at", { withTimezone: true }).defaultNow().notNull(),
    trigger: text("trigger").notNull(),
    // The newest stored bank sync the look read; null when none.
    bankDataAsOf: timestamp("bank_data_as_of", { withTimezone: true }),
    checksRun: integer("checks_run").notNull().default(0),
    findingsOpen: integer("findings_open").notNull().default(0),
    findingsNew: integer("findings_new").notNull().default(0),
    detail: jsonb("detail").notNull().default(sql`'{}'::jsonb`),
    durationMs: integer("duration_ms").notNull().default(0),
  },
  (t) => ({
    householdRanIdx: index("watch_runs_household_ran_idx").on(t.householdId, sql`${t.ranAt} desc`),
    triggerCheck: check("watch_runs_trigger_check", sql`${t.trigger} in ('hourly', 'sync', 'manual')`),
  }),
);

export type WatchRun = typeof watchRunsTable.$inferSelect;
