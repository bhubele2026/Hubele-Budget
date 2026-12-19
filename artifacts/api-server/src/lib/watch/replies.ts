import { and, eq, gte, sql } from "drizzle-orm";
import { agentConversationsTable, agentMessagesTable, db, householdFactsTable } from "@workspace/db";
import { EXPECTED_REPLY, NOTHING_TO_ANSWER_REPLY } from "../../recap/messages";
import { householdDayOf } from "../householdClock";
import { logger } from "../logger";
import { phoneRef } from "../sms/phone";
import { looksLikeContact } from "../sms/sanitize";
import { sendSms } from "../sms/send";
import { teachFact } from "../../watch/brain";
import { answerQuestion, smsUnsafe } from "../../watch/ask/answer";
import { ASK_TITLE } from "../../watch/ask/history";
import { UNRELIABLE } from "../../watch/ask/fixed";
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

// (Watch W5) Free text from a verified member of the household. "remember ..." teaches the Brain one fact; anything
// else is a question for Ask H2. The caller has already matched the number to ONE current member who has not stopped.

/** Questions one member may text in a household day. Past it: one fixed line, then silence until tomorrow. */
export const SMS_QUESTIONS_PER_DAY = 10;
export const TAUGHT_REPLY = "H2: got it. It will use that.";
export const TEACH_FAILED_REPLY = "H2: could not save that.";
export const TEACH_EMPTY_REPLY = "H2: remember what? Send it again with the fact.";
export const TEACH_FULL_REPLY = "H2: it already holds all it can. Remove one in H2 first.";
export const TEACH_LONG_REPLY = "H2: that is too long to remember. Shorten it.";
/** "remember ..." texts one member may send in a household day. Past it: one fixed line, then silence until tomorrow. */
export const SMS_REMEMBERS_PER_DAY = 20;
export const REMEMBER_CAP_REPLY = "H2: that is today's limit on remembering. Add more tomorrow, or open H2.";
export const QUESTION_CAP_REPLY = "H2: that is today's limit on questions. Ask again tomorrow, or open H2.";

const REMEMBER_START = /^\s*remember\s/i;

export function isRememberText(body: string): boolean {
  return REMEMBER_START.test(body);
}

/** Questions this member texted since the household day began (stored in the Ask history, channel "sms"). */
export async function smsQuestionsToday(householdId: string, userId: string, now: Date): Promise<number> {
  const since = new Date(now.getTime() - 36 * 3600 * 1000);
  const rows = await db
    .select({ createdAt: agentMessagesTable.createdAt, content: agentMessagesTable.content })
    .from(agentMessagesTable)
    .innerJoin(agentConversationsTable, eq(agentConversationsTable.id, agentMessagesTable.conversationId))
    .where(
      and(
        eq(agentConversationsTable.householdId, householdId),
        eq(agentConversationsTable.userId, userId),
        eq(agentConversationsTable.title, ASK_TITLE),
        eq(agentMessagesTable.role, "user"),
        gte(agentMessagesTable.createdAt, since),
      ),
    );
  const today = householdDayOf(now);
  return rows.filter((r) => (r.content as { channel?: string } | null)?.channel === "sms" && householdDayOf(r.createdAt) === today).length;
}

/** "remember" texts this member sent since the household day began (the facts carry the inbound message id). */
export async function smsRemembersToday(householdId: string, userId: string, now: Date): Promise<number> {
  const since = new Date(now.getTime() - 36 * 3600 * 1000);
  const rows = await db
    .select({ createdAt: householdFactsTable.firstLearnedAt, data: householdFactsTable.data })
    .from(householdFactsTable)
    .where(and(eq(householdFactsTable.householdId, householdId), eq(householdFactsTable.authorUserId, userId), gte(householdFactsTable.firstLearnedAt, since)));
  const today = householdDayOf(now);
  return rows.filter((r) => typeof (r.data as { sourceMessage?: unknown } | null)?.sourceMessage === "string" && householdDayOf(r.createdAt) === today).length;
}

/** An answer is texted only if it carries no link, address or phone number (dates and dollar figures are fine). */
export function safeSmsAnswer(answer: string): string {
  const bare = answer.replace(/\$\s?\d[\d,]*(?:\.\d+)?/g, "").replace(/\d{4}-\d{2}-\d{2}/g, "");
  if (!answer.trim() || smsUnsafe(answer) || looksLikeContact(bare)) return UNRELIABLE;
  return answer;
}

export type FreeTextAction = "taught" | "asked" | "capped";

export async function answerFreeText(input: {
  householdId: string;
  userId: string;
  toE164: string;
  providerMessageId: string;
  body: string;
  now?: Date;
}): Promise<FreeTextAction> {
  const now = input.now ?? new Date();
  const send = async (body: string, key: string) => {
    const out = await sendSms({ householdId: input.householdId, userId: input.userId, kind: "reply", answer: true, to: input.toE164, body, idempotencyKey: key }, now);
    if (out.outcome === "failed") logger.warn({ toRef: phoneRef(input.toE164) }, "text reply could not be sent");
  };

  if (isRememberText(input.body)) {
    // A fact that carries a link, address or phone number is never stored: the Brain's lines reach other texts.
    if (looksLikeContact(input.body.replace(/\d{4}-\d{2}-\d{2}/g, ""))) {
      await send(TEACH_FAILED_REPLY, `reply:${input.providerMessageId}`);
      return "taught";
    }
    if ((await smsRemembersToday(input.householdId, input.userId, now)) >= SMS_REMEMBERS_PER_DAY) {
      // A retry of a message already stored does not count against the cap and is still answered.
      const retried = await db
        .select({ id: householdFactsTable.id })
        .from(householdFactsTable)
        .where(and(eq(householdFactsTable.householdId, input.householdId), sql`${householdFactsTable.data}->>'sourceMessage' = ${input.providerMessageId}`))
        .limit(1);
      if (retried.length === 0) {
        // One cap line per member per day (the key repeats, so the door answers "duplicate" and sends nothing).
        await send(REMEMBER_CAP_REPLY, `remembercap:${input.userId}:${householdDayOf(now)}`);
        return "capped";
      }
    }
    const r = await teachFact(input.householdId, input.userId, input.body, input.providerMessageId);
    const reply = r.ok
      ? TAUGHT_REPLY
      : r.error === "empty"
        ? TEACH_EMPTY_REPLY
        : r.error === "limit"
          ? TEACH_FULL_REPLY
          : r.error === "too_long"
            ? TEACH_LONG_REPLY
            : TEACH_FAILED_REPLY;
    await send(reply, `reply:${input.providerMessageId}`);
    return "taught";
  }

  if ((await smsQuestionsToday(input.householdId, input.userId, now)) >= SMS_QUESTIONS_PER_DAY) {
    // One cap line per member per day (the key repeats, so the door answers "duplicate" and sends nothing).
    await send(QUESTION_CAP_REPLY, `askcap:${input.userId}:${householdDayOf(now)}`);
    return "capped";
  }
  const result = await answerQuestion({ householdId: input.householdId, userId: input.userId, text: input.body, channel: "sms" });
  await send(safeSmsAnswer(result.answer), `reply:${input.providerMessageId}`);
  return "asked";
}
