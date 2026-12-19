import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray, isNull, ne } from "drizzle-orm";
import { agentFindingsTable, db, recapDeliveriesTable, watchTextQueueTable, type AgentFinding, type RecapSettings } from "@workspace/db";
import { logger, scrubbedErr } from "../logger";
import { householdDayOf, householdTodayISO } from "../householdClock";
import { phoneRef } from "../sms/phone";
import { sendSms } from "../sms/send";
import { inQuietHours } from "./clock";
import { loadNames } from "./names";
import { textableMembers } from "./settings";
import { alertLines, bySeverity, composeText, findingStep, isQuietFinding, toTone, toVolume } from "./words";

// (Watch W2) Alert texts: when the Watch finds something new, each member who typed and confirmed their own number
// (and has alerts on, and has not stopped) gets ONE text bundling this run's new findings, most severe first.
//
//   quiet hours         hold: the finding waits for the morning text (status `held`)
//   6 alert texts today hold for the morning text (a calendar day on the household clock)
//   a finding already texted (or folded into a morning text) to a member is never texted to them again:
//                       `watch_text_queue` is unique on (finding, member), and the row is CLAIMED before the send,
//                       so two runs at once cannot both send it.
//
// Everything leaves through `sendSms` (kind "alert"), the one door: delivery row first, idempotency key, daily cap.
// On the live site the provider is the console until Twilio is connected, so nothing leaves; the delivery rows and
// the in-app list still show what WOULD have been sent.

export const ALERT_TEXTS_PER_DAY = 6;
/** A finding first seen longer ago than this is "old news" to the sweep: the morning text covers it. */
export const SWEEP_WINDOW_MS = 3 * 3600 * 1000;

export interface DeliverResult {
  /** Alert texts handed to the door (sent, or previewed by the console provider). */
  sent: number;
  held: number;
  skipped: number;
}

function keyOf(userId: string, ids: readonly string[]): string {
  const hash = createHash("sha256").update([...ids].sort().join(",")).digest("hex").slice(0, 24);
  return `alert:${userId}:${hash}`;
}

/** Alert texts handed out to this member today (household day), failed ones not counted. */
export async function alertTextsToday(userId: string, now: Date): Promise<number> {
  const since = new Date(now.getTime() - 36 * 3600 * 1000);
  const rows = await db
    .select({ createdAt: recapDeliveriesTable.createdAt })
    .from(recapDeliveriesTable)
    .where(
      and(
        eq(recapDeliveriesTable.userId, userId),
        eq(recapDeliveriesTable.kind, "alert"),
        ne(recapDeliveriesTable.status, "failed"),
        gte(recapDeliveriesTable.createdAt, since),
      ),
    );
  const today = householdTodayISO(now);
  return rows.filter((r) => householdDayOf(r.createdAt) === today).length;
}

/** A finding is texted once per member per step (finding + step + member): a further step is a new text. */
async function claim(householdId: string, userId: string, findings: readonly AgentFinding[], status: "held" | "skipped"): Promise<string[]> {
  if (!findings.length) return [];
  const rows = await db
    .insert(watchTextQueueTable)
    .values(findings.map((f) => ({ householdId, findingId: f.id, userId, step: findingStep(f.payload), status })))
    .onConflictDoNothing({ target: [watchTextQueueTable.findingId, watchTextQueueTable.userId, watchTextQueueTable.step] })
    .returning({ findingId: watchTextQueueTable.findingId });
  return rows.map((r) => r.findingId);
}

export async function deliverNewFindings(householdId: string, findingIds: readonly string[], now: Date = new Date()): Promise<DeliverResult> {
  const result: DeliverResult = { sent: 0, held: 0, skipped: 0 };
  if (!findingIds.length) return result;
  const members = await textableMembers(householdId);
  if (!members.length) return result;

  const found = await db
    .select()
    .from(agentFindingsTable)
    .where(
      and(
        eq(agentFindingsTable.householdId, householdId),
        inArray(agentFindingsTable.id, [...findingIds]),
        isNull(agentFindingsTable.resolvedAt),
        isNull(agentFindingsTable.dismissedAt),
      ),
    );
  // The Watch marks some findings quiet (`facts.quiet`): never texted, not even in the morning text.
  const findings = found.filter((f) => !isQuietFinding(f.payload));
  if (!findings.length) return result;
  const names = await loadNames(householdId, findings);
  const todayISO = householdTodayISO(now);

  for (const member of members) {
    try {
      await deliverToMember(householdId, member, findings, names, todayISO, now, result);
    } catch (err) {
      // One member's trouble never stops the next member's text, nor the monitor run that called us.
      logger.error({ err: scrubbedErr(err), userRef: phoneRef(member.phoneE164 ?? member.userId) }, "watch alert delivery failed for a member");
    }
  }
  return result;
}

async function deliverToMember(
  householdId: string,
  member: RecapSettings,
  findings: AgentFinding[],
  names: Awaited<ReturnType<typeof loadNames>>,
  todayISO: string,
  now: Date,
  result: DeliverResult,
): Promise<void> {
  if (!member.alertsOn) {
    result.skipped += (await claim(householdId, member.userId, findings, "skipped")).length;
    return;
  }
  // "Morning only": every alert, serious ones too, waits for the morning text like it does in quiet hours.
  if (toVolume(member.volume) === "morning") {
    result.held += (await claim(householdId, member.userId, findings, "held")).length;
    return;
  }
  if (inQuietHours(now, member.quietStart, member.quietEnd)) {
    result.held += (await claim(householdId, member.userId, findings, "held")).length;
    return;
  }
  if ((await alertTextsToday(member.userId, now)) >= ALERT_TEXTS_PER_DAY) {
    result.held += (await claim(householdId, member.userId, findings, "held")).length;
    return;
  }

  // Claim first: only the findings THIS call inserted are this call's to text.
  const mine = new Set(await claim(householdId, member.userId, findings, "held"));
  const batch = bySeverity(findings.filter((f) => mine.has(f.id)));
  if (!batch.length) return;

  const lines = alertLines(batch, { names, todayISO, tone: toTone(member.tone) });
  const body = composeText({ greeting: member.greeting, lines, senderName: member.senderName });
  const sent = await sendSms(
    {
      householdId,
      userId: member.userId,
      kind: "alert",
      to: member.phoneE164!,
      body,
      idempotencyKey: keyOf(member.userId, batch.map((f) => `${f.id}:${findingStep(f.payload)}`)),
    },
    now,
  );
  if (sent.outcome === "sent" || sent.outcome === "duplicate") {
    for (const f of batch) {
      await db
        .update(watchTextQueueTable)
        .set({ status: "sent", sentDeliveryId: sent.deliveryId })
        .where(
          and(
            eq(watchTextQueueTable.userId, member.userId),
            eq(watchTextQueueTable.findingId, f.id),
            eq(watchTextQueueTable.step, findingStep(f.payload)),
            eq(watchTextQueueTable.status, "held"),
          ),
        );
    }
    result.sent += 1;
  } else {
    // The door refused (cap, provider failure): the finding stays `held` and goes in the morning text.
    result.held += batch.length;
  }
}

/** The hook the monitor run calls with the findings it just created. Never throws. */
export async function onFindingsCreated(householdId: string, created: ReadonlyArray<Pick<AgentFinding, "id">>, now: Date = new Date()): Promise<void> {
  if (!created.length) return;
  try {
    await deliverNewFindings(householdId, created.map((f) => f.id), now);
  } catch (err) {
    logger.error({ err: scrubbedErr(err), householdId }, "watch alert hook failed");
  }
}

/**
 * Findings that arrived without the hook (the Watch's own run path writes its findings itself): any open finding
 * first seen in the last few hours that no member has a queue row for. Run every 15 minutes with the morning job.
 */
export async function sweepNewFindings(householdId: string, now: Date = new Date()): Promise<DeliverResult> {
  const recent = await db
    .select({ id: agentFindingsTable.id })
    .from(agentFindingsTable)
    .where(
      and(
        eq(agentFindingsTable.householdId, householdId),
        isNull(agentFindingsTable.resolvedAt),
        isNull(agentFindingsTable.dismissedAt),
        gte(agentFindingsTable.firstSeen, new Date(now.getTime() - SWEEP_WINDOW_MS)),
      ),
    );
  return deliverNewFindings(householdId, recent.map((r) => r.id), now);
}

/** The last alert text sent to a member: its delivery and the findings it carried. */
export async function lastAlertFor(householdId: string, userId: string): Promise<{ deliveryId: string; findingIds: string[] } | null> {
  const [last] = await db
    .select({ id: recapDeliveriesTable.id })
    .from(recapDeliveriesTable)
    .where(
      and(
        eq(recapDeliveriesTable.householdId, householdId),
        eq(recapDeliveriesTable.userId, userId),
        eq(recapDeliveriesTable.kind, "alert"),
        ne(recapDeliveriesTable.status, "failed"),
      ),
    )
    .orderBy(desc(recapDeliveriesTable.createdAt))
    .limit(1);
  if (!last) return null;
  const rows = await db
    .select({ findingId: watchTextQueueTable.findingId })
    .from(watchTextQueueTable)
    .where(and(eq(watchTextQueueTable.userId, userId), eq(watchTextQueueTable.sentDeliveryId, last.id)));
  return { deliveryId: last.id, findingIds: rows.map((r) => r.findingId) };
}

