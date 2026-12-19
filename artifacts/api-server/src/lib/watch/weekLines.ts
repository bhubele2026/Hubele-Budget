import { and, desc, eq, sql } from "drizzle-orm";
import { db, watchRunsTable } from "@workspace/db";
import { weekLineRow } from "../../monitor/detectors/weeklyLine";
import type { WatchWeekLine } from "../../monitor/types";

// (Watch W2) The weekly lines the morning text names. One source, the one the Watch page's "This week" strip shows:
// the latest successful look's own `watch_runs.detail.week` (routes/watch.ts reads the same row). "Over" is the weekly
// check's own row (`weekLineRow`, the Overview card's rule), never a second calculation.

export interface WeekLineView {
  categoryId: string;
  name: string;
  amount: number;
  spent: number;
  /** Dollars over the line's amount; 0 when it is not over. */
  over: number;
}

export interface LookWeek {
  start: string;
  end: string;
  lines: WeekLineView[];
}

/** The latest successful look's week, or null before any look or when no weekly split is set. */
export async function latestLookWeek(householdId: string): Promise<LookWeek | null> {
  const [run] = await db
    .select({ detail: watchRunsTable.detail })
    .from(watchRunsTable)
    .where(and(eq(watchRunsTable.householdId, householdId), sql`${watchRunsTable.detail}->>'error' is null`, sql`${watchRunsTable.detail}->'week' is not null`))
    .orderBy(desc(watchRunsTable.ranAt))
    .limit(1);
  const w = (run?.detail as { week?: { start?: string; end?: string; lines?: WatchWeekLine[] | null } } | undefined)?.week;
  if (!w || typeof w.start !== "string" || typeof w.end !== "string" || !Array.isArray(w.lines) || w.lines.length === 0) return null;
  return {
    start: w.start,
    end: w.end,
    lines: w.lines.map((l) => {
      const row = weekLineRow(l);
      return { categoryId: l.categoryId, name: l.name, amount: row.plan, spent: row.spent, over: row.over };
    }),
  };
}
