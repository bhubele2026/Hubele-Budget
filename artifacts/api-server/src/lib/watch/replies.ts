import { EXPECTED_REPLY, NOTHING_TO_ANSWER_REPLY } from "../../recap/messages";
import { logger } from "../logger";
import { phoneRef } from "../sms/phone";
import { sendSms } from "../sms/send";
import { answerFindingsExpected } from "./answers";
import { lastAlertFor } from "./deliver";

// (Watch W2) A reply of OK, K, EXPECTED or FINE (the whole message, any case) from a member who is verified and
// has not stopped answers the LAST alert text sent to them: its findings are marked "expected". One short text
// goes back (kind "reply"). Every other message stays an unhandled inbound (a later stage answers questions).

const EXPECTED_WORDS = new Set(["OK", "K", "EXPECTED", "FINE"]);

export function isExpectedReply(body: string): boolean {
  return EXPECTED_WORDS.has(body.trim().replace(/[.!\s]+$/g, "").toUpperCase());
}

export async function answerLastAlert(input: {
  householdId: string;
  userId: string;
  toE164: string;
  providerMessageId: string;
  now?: Date;
}): Promise<{ answered: number }> {
  const last = await lastAlertFor(input.householdId, input.userId);
  const closed = last ? await answerFindingsExpected(input.householdId, last.findingIds, input.now ?? new Date()) : [];
  const out = await sendSms({
    householdId: input.householdId,
    userId: input.userId,
    kind: "reply",
    to: input.toE164,
    body: closed.length ? EXPECTED_REPLY : NOTHING_TO_ANSWER_REPLY,
    idempotencyKey: `reply:${input.providerMessageId}`,
  });
  if (out.outcome === "failed") logger.warn({ toRef: phoneRef(input.toE164) }, "expected reply could not be sent");
  return { answered: closed.length };
}
