import { pgTable, text, timestamp, uuid, jsonb, boolean, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { householdsTable } from "./index";

// (Watch W6) What H2 KNOWS about a household: one row per fact.
//
//   origin 'learned'   written by the nightly learner from a page's own function (`fact_key` is its stable key);
//   origin 'taught'    typed by a member, kept exactly as typed (untrusted text everywhere it is read);
//   origin 'decision'  a taught fact the member marked as a decision.
//
// A learned fact whose key figure moved 10% or more (or whose sentence changed in kind) is CLOSED (`superseded_at`)
// and a new row is written, so what changed and since when stays on the record. `hidden` is a member saying a learned
// fact is wrong: it stays hidden until its figures change materially (a new row). `data` holds integer cents, dates
// and keys only; for a taught fact it carries the optional subject link (`about`) and `neverFlag`.
//
// agent_memory (agent.ts) was checked first: its scope list, its one-row-per-key shape and its "no history" design do
// not fit a learned fact with a past, so this is a table of its own. The SQL twin is
// lib/db/migrations/0261_household_facts.sql (brainSchemaParity.integration.test.ts).
export const householdFactsTable = pgTable(
  "household_facts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => householdsTable.id, { onDelete: "cascade" }),
    origin: text("origin").notNull(),
    topic: text("topic").notNull(),
    factKey: text("fact_key"),
    statement: text("statement").notNull(),
    data: jsonb("data").notNull().default(sql`'{}'::jsonb`),
    authorUserId: text("author_user_id"),
    pinned: boolean("pinned").notNull().default(false),
    hidden: boolean("hidden").notNull().default(false),
    firstLearnedAt: timestamp("first_learned_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
  },
  (t) => ({
    currentKeyUq: uniqueIndex("household_facts_current_key_uq")
      .on(t.householdId, t.factKey)
      .where(sql`${t.supersededAt} is null and ${t.factKey} is not null`),
    householdIdx: index("household_facts_household_idx").on(t.householdId, t.supersededAt, t.topic),
    originCheck: check("household_facts_origin_check", sql`${t.origin} in ('learned', 'taught', 'decision')`),
    topicCheck: check(
      "household_facts_topic_check",
      sql`${t.topic} in ('people', 'income', 'bills', 'spending', 'stores', 'habits', 'debts', 'savings', 'goals', 'rules', 'other')`,
    ),
    statementCheck: check("household_facts_statement_check", sql`char_length(${t.statement}) between 1 and 240`),
  }),
);

export type HouseholdFact = typeof householdFactsTable.$inferSelect;
