import { createHash } from "node:crypto";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db, householdMembersTable, recapSettingsTable, recapDeliveriesTable, smsInboundTable, type RecapSettings } from "@workspace/db";
import { emit } from "../../jobs/emit";
import { QUEUES } from "../../jobs/queues";
import { HELP_REPLY, LESS_REPLY, MORE_REPLY, START_REPLY, STOP_REPLY } from "../../recap/messages";
import { logger } from "../logger";
import { phoneRef } from "./phone";
import { sendSms } from "./send";
import { answerLastAlert, isExpectedReply } from "../watch/replies";

// (AI-4b) What happens when someone texts the H2 number, and what Twilio says
// about a message we sent. Both are called by routes/sms.ts after the
// X-Twilio-Signature check passed.

export type InboundAction = "stop" | "start" | "help" | "expected" | "volume" | "taught" | "asked" | "capped" | "ambiguous" | "duplicate" | "unhandled" | "unknown_sender";

const STOP_WORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"]);
const START_WORDS = new Set(["START", "UNSTOP", "YES"]);

/** Whole-message keyword match, case-insensitive, ignoring surrounding spaces and trailing punctuation. */
export function classifyInbound(body: string): "stop" | "start" | "help" | "other" {
  const word = body.trim().replace(/[.!\s]+$/g, "").toUpperCase();
  if (STOP_WORDS.has(word)) return "stop";
  if (START_WORDS.has(word)) return "start";
  if (word === "HELP") return "help";
  return "other";
}

export function bodyHash(body: string): string {
  return createHash("sha256").update(body.trim().toLowerCase()).digest("hex");
}

function inboundRow(input: { providerMessageId: string; fromE164: string; body: string }) {
  return {
    providerMessageId: input.providerMessageId,
    fromE164: input.fromE164,
    bodyHash: bodyHash(input.body),
    bodyPreview: process.env.NODE_ENV !== "production" ? input.body.slice(0, 160) : null,
  };
}

/**
 * (Watch) The audit row is the replay guard: it is inserted FIRST, keyed on the provider message id, before any action
 * (OK, LESS, MORE, STOP). A second delivery of the same message finds the row and does nothing. The row starts as
 * "received" and is finished with the action taken. The body itself is kept (first 160 chars) only outside production.
 */
async function claimInbound(input: { providerMessageId: string; fromE164: string; body: string }): Promise<boolean> {
  const rows = await db
    .insert(smsInboundTable)
    .values({ ...inboundRow(input), matchedUserId: null, action: "received" })
    .onConflictDoNothing({ target: smsInboundTable.providerMessageId })
    .returning({ id: smsInboundTable.id });
  return rows.length > 0;
}

async function finishInbound(providerMessageId: string, action: InboundAction, matchedUserId: string | null): Promise<void> {
  await db
    .update(smsInboundTable)
    .set({ action, matchedUserId })
    .where(and(eq(smsInboundTable.providerMessageId, providerMessageId), eq(smsInboundTable.action, "received")));
}

/** Audit row for an inbound text (the queue handler's path): finishes the claimed row, or writes it when none exists. */
export async function recordSmsInbound(input: {
  providerMessageId: string;
  fromE164: string;
  body: string;
  matchedUserId: string | null;
  action: InboundAction;
}): Promise<void> {
  await db
    .insert(smsInboundTable)
    .values({ ...inboundRow(input), matchedUserId: input.matchedUserId, action: input.action })
    .onConflictDoUpdate({
      target: smsInboundTable.providerMessageId,
      set: { action: input.action, matchedUserId: input.matchedUserId },
      setWhere: eq(smsInboundTable.action, "received"),
    });
}

/** Verified settings rows for this number, of people who are STILL members: the people a text from it can speak for. */
export async function verifiedRowsFor(fromE164: string): Promise<RecapSettings[]> {
  const rows = await db
    .select({ s: recapSettingsTable })
    .from(recapSettingsTable)
    .innerJoin(
      householdMembersTable,
      and(
        eq(householdMembersTable.userId, recapSettingsTable.userId),
        eq(householdMembersTable.householdId, recapSettingsTable.householdId),
      ),
    )
    .where(and(eq(recapSettingsTable.phoneE164, fromE164), isNotNull(recapSettingsTable.verifiedAt)));
  return rows.map((r) => r.s);
}

export async function processInbound(input: {
  providerMessageId: string;
  fromE164: string;
  body: string;
}): Promise<InboundAction> {
  // Replay guard first: the same message id never acts twice.
  if (!(await claimInbound(input))) return "duplicate";
  try {
    return await handleInbound(input);
  } catch (err) {
    // Nothing was finished: release the claim so the provider's retry can do the work.
    await db
      .delete(smsInboundTable)
      .where(and(eq(smsInboundTable.providerMessageId, input.providerMessageId), eq(smsInboundTable.action, "received")));
    throw err;
  }
}

async function handleInbound(input: { providerMessageId: string; fromE164: string; body: string }): Promise<InboundAction> {
  const { providerMessageId, fromE164, body } = input;
  const rows = await verifiedRowsFor(fromE164);
  const first = rows[0];
  if (!first) {
    logger.info({ fromRef: phoneRef(fromE164) }, "inbound sms from an unknown number dropped");
    await finishInbound(providerMessageId, "unknown_sender", null);
    return "unknown_sender";
  }

  const kind = classifyInbound(body);
  // OK, LESS and MORE change one person's settings: when two people share the number it is unclear who spoke, so
  // nothing is done and nothing is sent. STOP and START still apply to every row on the number.
  const refuseAmbiguous = async (): Promise<InboundAction> => {
    logger.warn({ fromRef: phoneRef(fromE164) }, "inbound sms refused: more than one member on the number");
    await finishInbound(providerMessageId, "ambiguous", first.userId);
    return "ambiguous";
  };
  const reply = (text: string) =>
    sendSms({
      householdId: first.householdId,
      userId: first.userId,
      kind: "reply",
      to: fromE164,
      body: text,
      idempotencyKey: `reply:${providerMessageId}`,
    });

  if (kind === "stop") {
    await db
      .update(recapSettingsTable)
      .set({ optedOutAt: sql`coalesce(${recapSettingsTable.optedOutAt}, now())`, enabled: false, updatedAt: new Date() })
      .where(and(eq(recapSettingsTable.phoneE164, fromE164), isNotNull(recapSettingsTable.verifiedAt)));
    await reply(STOP_REPLY);
    await finishInbound(providerMessageId, "stop", first.userId);
    return "stop";
  }

  if (kind === "start") {
    const changed = await db
      .update(recapSettingsTable)
      .set({ optedOutAt: null, updatedAt: new Date() })
      .where(
        and(
          eq(recapSettingsTable.phoneE164, fromE164),
          isNotNull(recapSettingsTable.verifiedAt),
          isNotNull(recapSettingsTable.optedOutAt),
        ),
      )
      .returning({ id: recapSettingsTable.id });
    // Answer only when something actually changed; a stray "yes" gets no chatter.
    if (changed.length > 0) await reply(START_REPLY);
    await finishInbound(providerMessageId, "start", first.userId);
    return "start";
  }

  if (kind === "help") {
    await reply(HELP_REPLY);
    await finishInbound(providerMessageId, "help", first.userId);
    return "help";
  }

  // (Watch W2) LESS = the morning text only; MORE = every alert again. From a member who has not stopped.
  const volumeWord = body.trim().replace(/[.!\s]+$/g, "").toUpperCase();
  if (volumeWord === "LESS" || volumeWord === "MORE") {
    const live = rows.filter((r) => r.optedOutAt === null);
    if (live.length > 1) return refuseAmbiguous();
    if (live.length) {
      const volume = volumeWord === "LESS" ? "morning" : "all";
      await db
        .update(recapSettingsTable)
        .set({ volume, updatedAt: new Date() })
        .where(and(eq(recapSettingsTable.phoneE164, fromE164), isNotNull(recapSettingsTable.verifiedAt), isNull(recapSettingsTable.optedOutAt)));
      await reply(volume === "morning" ? LESS_REPLY : MORE_REPLY);
      await finishInbound(providerMessageId, "volume", live[0]!.userId);
      return "volume";
    }
  }

  // (Watch W2) OK / K / EXPECTED / FINE from a member who has not stopped answers their last alert text.
  if (isExpectedReply(body)) {
    const liveRows = rows.filter((r) => r.optedOutAt === null);
    if (liveRows.length > 1) return refuseAmbiguous();
    const member = liveRows[0];
    if (member) {
      await answerLastAlert({ householdId: member.householdId, userId: member.userId, toE164: fromE164, providerMessageId });
      await finishInbound(providerMessageId, "expected", member.userId);
      return "expected";
    }
  }

  // Anything else from a verified number goes to the sms.inbound queue: the handler answers it ("remember ..." teaches
  // the Brain, anything else is a question for Ask H2) and finishes the audit row. Until then the row says "unhandled".
  await emit(QUEUES.smsInbound, { providerMessageId, fromE164, body }, { singletonKey: providerMessageId });
  // The audit row says so whether or not the queue is reachable.
  await finishInbound(providerMessageId, "unhandled", first.userId);
  return "unhandled";
}

// Twilio's message states, mapped to ours. `queued`, `accepted`, `sending` and
// `scheduled` change nothing: we already wrote `queued`/`sent` ourselves.
const STATUS_MAP: Record<string, "sent" | "delivered" | "undelivered" | "failed"> = {
  sent: "sent",
  delivered: "delivered",
  undelivered: "undelivered",
  failed: "failed",
};

/** Twilio error 21610: the recipient replied STOP at the carrier — treat that as an opt-out here too. */
const CARRIER_OPT_OUT_CODE = "21610";

export async function applyStatusCallback(input: {
  providerMessageId: string;
  messageStatus: string;
  errorCode?: string;
}): Promise<void> {
  const next = STATUS_MAP[input.messageStatus.toLowerCase()];
  if (!next) return;
  // Callbacks can arrive out of order: `sent` never overwrites a later state,
  // and nothing overwrites `delivered`.
  const guard =
    next === "sent"
      ? sql`${recapDeliveriesTable.status} in ('queued', 'sent')`
      : sql`${recapDeliveriesTable.status} <> 'delivered'`;
  const updated = await db
    .update(recapDeliveriesTable)
    .set({
      status: next,
      ...(input.errorCode ? { lastError: `twilio ${input.errorCode}` } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(recapDeliveriesTable.providerMessageId, input.providerMessageId), guard))
    .returning({ userId: recapDeliveriesTable.userId, householdId: recapDeliveriesTable.householdId });

  if (input.errorCode === CARRIER_OPT_OUT_CODE && updated[0]) {
    await db
      .update(recapSettingsTable)
      .set({ optedOutAt: sql`coalesce(${recapSettingsTable.optedOutAt}, now())`, enabled: false, updatedAt: new Date() })
      .where(
        and(
          eq(recapSettingsTable.userId, updated[0].userId),
          eq(recapSettingsTable.householdId, updated[0].householdId),
          isNull(recapSettingsTable.optedOutAt),
        ),
      );
  }
}
