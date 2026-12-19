import type { Job } from "pg-boss";
import { eq } from "drizzle-orm";
import { db, smsInboundTable } from "@workspace/db";
import { logger } from "../../lib/logger";
import { recordSmsInbound, verifiedRowsFor } from "../../lib/sms/inbound";
import { phoneRef } from "../../lib/sms/phone";
import { textsAvailable } from "../../lib/watch/gate";
import { answerFreeText } from "../../lib/watch/replies";

// (AI-4b, Watch W5) `sms.inbound`: a text from a verified number that was not STOP, START, HELP, LESS, MORE or OK.
// "remember ..." teaches the Brain one fact; anything else is a question for Ask H2. Only a number that belongs to
// ONE current member (who has not stopped) of a household that may text is answered; anything else is recorded as
// "unhandled" and gets nothing back. Idempotent: the audit row is unique on the provider message id and is finished
// with the action taken, so a retry of a finished message does nothing; a retry of one that failed halfway sends
// its reply under the same key, which the door never sends twice.

export interface SmsInboundJob {
  providerMessageId: string;
  fromE164: string;
  body: string;
}

const DONE = new Set(["taught", "asked", "capped"]);

export async function handleSmsInbound(jobs: Job<SmsInboundJob>[]): Promise<{ recorded: number }> {
  for (const job of jobs) {
    const { providerMessageId, fromE164, body } = job.data;
    const [prior] = await db.select({ action: smsInboundTable.action }).from(smsInboundTable).where(eq(smsInboundTable.providerMessageId, providerMessageId));
    if (prior && DONE.has(prior.action)) continue;

    const live = (await verifiedRowsFor(fromE164)).filter((r) => r.optedOutAt === null);
    const member = live.length === 1 ? live[0]! : null;
    if (!member || !(await textsAvailable(member.householdId))) {
      if (live.length > 1) logger.warn({ fromRef: phoneRef(fromE164) }, "inbound text refused: more than one member on the number");
      await recordSmsInbound({ providerMessageId, fromE164, body, matchedUserId: member?.userId ?? null, action: "unhandled" });
      continue;
    }
    const action = await answerFreeText({ householdId: member.householdId, userId: member.userId, toE164: fromE164, providerMessageId, body });
    // The row was left "unhandled" by the webhook: finish it with what was done.
    await db
      .update(smsInboundTable)
      .set({ action, matchedUserId: member.userId })
      .where(eq(smsInboundTable.providerMessageId, providerMessageId));
  }
  return { recorded: jobs.length };
}
