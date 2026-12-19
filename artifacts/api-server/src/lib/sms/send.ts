import { and, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { db, recapDeliveriesTable } from "@workspace/db";
import { logger } from "../logger";
import { getDailySendCap, getSmsProvider, getStatusCallbackUrl } from "./index";
import { phoneRef, scrubError } from "./phone";
import { textsAvailable } from "../watch/gate";

// (AI-4b) The one door every outbound text goes through.
//
//  1. The delivery row is inserted FIRST (status queued). recap_deliveries'
//     unique idempotency_key is the dedupe: a second call with the same key
//     never reaches the provider, whatever the first call's fate. (Only a row
//     that FAILED may be claimed again, up to MAX_ATTEMPTS — a failed row
//     means the provider refused it, so nothing went out.)
//  2. The global daily cap (SMS_DAILY_SEND_CAP, default 50, per UTC day,
//     counting every non-failed row) is checked after the row exists, so two
//     concurrent sends cannot both squeeze under it. Compliance replies
//     (kind "reply": the STOP/START/HELP/OK/LESS/MORE keyword answers) are never capped; an answer is (`answer: true`).
//  3. The provider is called; the row records the provider message id or the
//     error. A thrown provider error is stored scrubbed of phone numbers and
//     never rethrown: callers get an outcome.

export type DeliveryKind = "scheduled" | "test" | "verification" | "alert" | "reply" | "review";
export type SendOutcome = "sent" | "duplicate" | "capped" | "failed" | "blocked";

/** Verification and test texts together may use at most this many of the global daily cap: alerts and morning texts keep the rest. */
export const SETUP_TEXTS_PER_DAY = 20;

export interface SendSmsInput {
  householdId: string;
  userId: string;
  kind: DeliveryKind;
  to: string;
  body: string;
  idempotencyKey: string;
  forDate?: string | null;
  recapId?: string | null;
  /**
   * A kind "reply" that is an ANSWER (a question's answer, a "remember" confirmation) and not a keyword reply
   * (STOP/START/HELP/OK/LESS/MORE). Only keyword replies are exempt from the owner gate and the daily cap.
   */
  answer?: boolean;
}

export interface SendSmsResult {
  outcome: SendOutcome;
  deliveryId: string | null;
  error?: string;
}

export const MAX_ATTEMPTS = 3;

function utcDayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export async function sendSms(input: SendSmsInput, now: Date = new Date()): Promise<SendSmsResult> {
  const provider = getSmsProvider();

  // When the app's owner is configured only the owner's household may send (compliance replies to a stopped number
  // are the one exception: they must always go).
  const compliance = input.kind === "reply" && !input.answer;
  if (!compliance && !(await textsAvailable(input.householdId))) {
    return { outcome: "blocked", deliveryId: null, error: "not_available" };
  }

  let [row] = await db
    .insert(recapDeliveriesTable)
    .values({
      householdId: input.householdId,
      userId: input.userId,
      recapId: input.recapId ?? null,
      forDate: input.forDate ?? null,
      kind: input.kind,
      toE164: input.to,
      provider: provider.name,
      status: "queued",
      // (Watch W2) The words are kept so the app can show them; a verification text's body is its code, so it is not.
      body: input.kind === "verification" ? null : input.body,
      idempotencyKey: input.idempotencyKey,
      // The row is stamped with the `now` the caller passed, so every daily count (the global cap here, the Watch's
      // per-member alert cap) reads one clock: the one the caller reasoned with, not the database's.
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning();

  if (!row) {
    const [existing] = await db
      .select()
      .from(recapDeliveriesTable)
      .where(eq(recapDeliveriesTable.idempotencyKey, input.idempotencyKey));
    // No row under this key: the (user, date) scheduled slot is already taken.
    if (!existing) return { outcome: "duplicate", deliveryId: null };
    if (existing.status !== "failed" || existing.attempts >= MAX_ATTEMPTS) {
      return { outcome: "duplicate", deliveryId: existing.id };
    }
    [row] = await db
      .update(recapDeliveriesTable)
      .set({ status: "queued", provider: provider.name, updatedAt: new Date() })
      .where(and(eq(recapDeliveriesTable.id, existing.id), eq(recapDeliveriesTable.status, "failed")))
      .returning();
    if (!row) return { outcome: "duplicate", deliveryId: existing.id };
  }

  if (!compliance) {
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(recapDeliveriesTable)
      .where(
        and(gte(recapDeliveriesTable.createdAt, utcDayStart(now)), ne(recapDeliveriesTable.status, "failed")),
      );
    const setup = input.kind === "verification" || input.kind === "test";
    let setupOver = false;
    if (setup) {
      const [{ s }] = await db
        .select({ s: sql<number>`count(*)::int` })
        .from(recapDeliveriesTable)
        .where(
          and(
            gte(recapDeliveriesTable.createdAt, utcDayStart(now)),
            ne(recapDeliveriesTable.status, "failed"),
            inArray(recapDeliveriesTable.kind, ["verification", "test"]),
          ),
        );
      setupOver = s > Math.min(SETUP_TEXTS_PER_DAY, getDailySendCap());
    }
    if (setupOver || n > getDailySendCap()) {
      await db
        .update(recapDeliveriesTable)
        .set({ status: "failed", lastError: "daily_cap", updatedAt: new Date() })
        .where(eq(recapDeliveriesTable.id, row.id));
      logger.warn({ kind: input.kind, cap: getDailySendCap(), setupOver }, "sms blocked by the daily send cap");
      return { outcome: "capped", deliveryId: row.id, error: "daily_cap" };
    }
  }

  try {
    const statusCallbackUrl = provider.name === "twilio" ? getStatusCallbackUrl() : null;
    const { providerId } = await provider.send({
      to: input.to,
      body: input.body,
      idempotencyKey: input.idempotencyKey,
      ...(statusCallbackUrl ? { statusCallbackUrl } : {}),
    });
    // Guarded on "queued": a status callback that already advanced the row wins.
    await db
      .update(recapDeliveriesTable)
      .set({
        status: "sent",
        providerMessageId: providerId,
        attempts: sql`${recapDeliveriesTable.attempts} + 1`,
        lastError: null,
        updatedAt: new Date(),
      })
      .where(and(eq(recapDeliveriesTable.id, row.id), eq(recapDeliveriesTable.status, "queued")));
    return { outcome: "sent", deliveryId: row.id };
  } catch (err) {
    const message = scrubError(err instanceof Error ? err.message : String(err));
    await db
      .update(recapDeliveriesTable)
      .set({
        status: "failed",
        attempts: sql`${recapDeliveriesTable.attempts} + 1`,
        lastError: message,
        updatedAt: new Date(),
      })
      .where(eq(recapDeliveriesTable.id, row.id));
    logger.error({ kind: input.kind, provider: provider.name, toRef: phoneRef(input.to), error: message }, "sms send failed");
    return { outcome: "failed", deliveryId: row.id, error: message };
  }
}
