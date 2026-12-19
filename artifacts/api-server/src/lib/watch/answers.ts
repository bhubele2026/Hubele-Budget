import { and, eq, inArray, isNull } from "drizzle-orm";
import { agentFindingsTable, db } from "@workspace/db";

/**
 * (Watch W2) Mark open findings answered "expected" (it was fine). Same shape the Watch's own answer route writes:
 * closed as resolved, with `answer = 'expected'` so H2 can tell a fine thing from a dismissed one. Only this
 * household's, only ones still open. Returns the ids it closed.
 */
export async function answerFindingsExpected(householdId: string, ids: readonly string[], now: Date = new Date()): Promise<string[]> {
  if (!ids.length) return [];
  const rows = await db
    .update(agentFindingsTable)
    .set({ resolvedAt: now, answer: "expected" })
    .where(
      and(
        eq(agentFindingsTable.householdId, householdId),
        inArray(agentFindingsTable.id, [...ids]),
        isNull(agentFindingsTable.resolvedAt),
        isNull(agentFindingsTable.dismissedAt),
      ),
    )
    .returning({ id: agentFindingsTable.id });
  return rows.map((r) => r.id);
}
