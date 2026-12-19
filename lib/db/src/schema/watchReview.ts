import { pgTable, date, jsonb, timestamp, uuid, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { householdsTable } from "./index";

// (Watch W7) The Sunday week review: one row per household per week, written by the review job.
//
// `facts` holds the figures as code computed them (integer cents, names, dates, wins): the page reads this row and
// the text is composed from it, so the page and the text never disagree. `week_start` is the Sunday the reviewed week
// began. The SQL twin is lib/db/migrations/0262_watch_week_review.sql (watchWeekReviewSchemaParity.integration.test.ts).
export const watchWeekReviewsTable = pgTable(
  "watch_week_reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => householdsTable.id, { onDelete: "cascade" }),
    weekStart: date("week_start").notNull(),
    weekEnd: date("week_end").notNull(),
    facts: jsonb("facts").notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    householdWeekUq: uniqueIndex("watch_week_reviews_household_week_uq").on(t.householdId, t.weekStart),
  }),
);
