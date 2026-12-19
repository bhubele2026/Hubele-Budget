import { lt } from "drizzle-orm";
import { db, watchRunsTable } from "@workspace/db";

/** The Watch keeps 90 days of runs. */
export const WATCH_RUNS_KEEP_DAYS = 90;

export async function pruneWatchRuns(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - WATCH_RUNS_KEEP_DAYS * 86_400_000);
  const rows = await db.delete(watchRunsTable).where(lt(watchRunsTable.ranAt, cutoff)).returning({ id: watchRunsTable.id });
  return rows.length;
}
