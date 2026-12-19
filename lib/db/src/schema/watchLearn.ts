import { pgTable, integer, numeric, text, timestamp, uuid, jsonb, date, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { householdsTable } from "./index";
import { agentFindingsTable } from "./agent";

// (Watch W3) What the Watch has learned about one household. SQL twin: lib/db/migrations/0259_watch_learn.sql
// (watchLearnSchemaParity.integration.test.ts).
//
// watch_baselines  what is normal, recomputed nightly from stored transactions. One row per household + kind + key.
//                  `key` is a category id, a short hash of a merchant signature (never the merchant string), or a
//                  weekly line's category id. `stats` is plain numbers.
// watch_expected   "this is expected": a member's answer on a finding, kept as a rule so the same thing is not
//                  raised again. `removed_at` set = forgotten.
export const watchBaselinesTable = pgTable(
  "watch_baselines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => householdsTable.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    key: text("key").notNull(),
    stats: jsonb("stats").notNull().default(sql`'{}'::jsonb`),
    sampleN: integer("sample_n").notNull().default(0),
    windowFrom: date("window_from").notNull(),
    windowTo: date("window_to").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    keyUq: uniqueIndex("watch_baselines_household_kind_key_uq").on(t.householdId, t.kind, t.key),
  }),
);

export const watchExpectedTable = pgTable(
  "watch_expected",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => householdsTable.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    key: text("key").notNull(),
    // Whole cents of the charge the answer covered (charge kinds); null for a rule on a kind + line alone.
    amountCents: integer("amount_cents"),
    // How far a later amount may be from `amountCents` and still count as the same thing (a fraction, 0.10 = 10%).
    tolerance: numeric("tolerance", { precision: 5, scale: 4 }).notNull().default("0.1000"),
    createdFromFindingId: uuid("created_from_finding_id").references(() => agentFindingsTable.id, { onDelete: "set null" }),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    // A line that says what the rule is, in plain words, written when it was made (never a merchant string).
    label: text("label").notNull().default(""),
  },
  (t) => ({
    householdIdx: index("watch_expected_household_idx").on(t.householdId, t.kind, t.key),
  }),
);

export type WatchBaseline = typeof watchBaselinesTable.$inferSelect;
export type WatchExpected = typeof watchExpectedTable.$inferSelect;
