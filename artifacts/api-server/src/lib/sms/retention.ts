import { and, isNotNull, lt } from "drizzle-orm";
import { db, recapDeliveriesTable, smsInboundTable } from "@workspace/db";

// (Watch) How long the words of a text are kept: the body of an outbound text is cleared after 90 days (the row, its
// status and its time stay: that is the delivery ledger), and an inbound text's audit row is deleted after 90 days.
export const TEXT_RETENTION_DAYS = 90;

export async function pruneTextRecords(now: Date = new Date()): Promise<{ bodiesCleared: number; inboundDeleted: number }> {
  const cutoff = new Date(now.getTime() - TEXT_RETENTION_DAYS * 24 * 3600 * 1000);
  const cleared = await db
    .update(recapDeliveriesTable)
    .set({ body: null })
    .where(and(isNotNull(recapDeliveriesTable.body), lt(recapDeliveriesTable.createdAt, cutoff)))
    .returning({ id: recapDeliveriesTable.id });
  const gone = await db.delete(smsInboundTable).where(lt(smsInboundTable.createdAt, cutoff)).returning({ id: smsInboundTable.id });
  return { bodiesCleared: cleared.length, inboundDeleted: gone.length };
}
