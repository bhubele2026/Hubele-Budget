import { and, eq, inArray, isNull } from "drizzle-orm";
import { agentFindingsTable, db, householdsTable, recapsTable, watchTextQueueTable, type AgentFinding, type RecapSettings } from "@workspace/db";
import { addDaysISO, householdDayOf } from "../householdClock";
import { weekEndFor, weekStartFor } from "../cashSignal";
import { buildSpendingFacts } from "../spendingFacts";
import { readWeeklyHookItem } from "../weeklySplitStore";
import { logger } from "../logger";
import { phoneRef } from "../sms/phone";
import { sendSms } from "../sms/send";
import { inQuietHours, localMinutes, minutesOf } from "./clock";
import { loadNames } from "./names";
import { ensureHouseholdTextSettings, isTextable } from "./settings";
import { morningTextDrafted } from "./morningDraft";
import { CLEAN_DAY_JAB, alertLines, bySeverity, composeText, dollars, findingStep, hasOverKind, isQuietFinding, toTone, todoLine, type LineNames, type Tone } from "./words";

/** The most problem lines one morning text carries; the rest are "+N more in H2". */
export const MORNING_MAX_LINES = 3;

// (Watch W2) The morning text, every day. `morningFacts` gathers the day's figures (code only), `morningText` puts
// the fixed wording around them, `runMorning` sends one per member per day through `sendSms` (kind "scheduled").
// The same text is stored in `recaps` (one row per member per day, source "template") so the app can show it.
// With Twilio not connected the console provider only previews: the stored row and the delivery row still exist.

export interface MorningFinding {
  id: string;
  kind: string;
  severity: string;
  payload: unknown;
  firstSeen: string;
}

export interface MorningFacts {
  /** The household day the text is for. */
  date: string;
  /** The day before it: what "yesterday" means. */
  yesterday: string;
  /** What went wrong: first seen yesterday, plus anything held overnight, most severe first. */
  went: MorningFinding[];
  /** Open findings not in `went`: still open from before. */
  stillOpen: number;
  /** The week so far (Sunday to Saturday). `cap` and what follows are null when the household has no weekly amount. */
  week: { start: string; end: string; spent: number; cap: number | null; left: number | null; over: number | null };
}

const asFinding = (f: AgentFinding): MorningFinding => ({
  id: f.id,
  kind: f.kind,
  severity: f.severity,
  payload: f.payload,
  firstSeen: f.firstSeen.toISOString(),
});

/**
 * Everything the morning text says, from the same functions the pages use: week spend is `buildSpendingFacts`
 * over the spine's own week bounds (`weekStartFor` / `weekEndFor`), the weekly amount is the weekly hook item the
 * Budget page's split starts from.
 *
 * `userId` limits what was already told: a finding already alert-texted to this member is not "news" again.
 */
export async function morningFacts(householdId: string, today: string, userId?: string): Promise<MorningFacts> {
  const yesterday = addDaysISO(today, -1);
  const open = await db
    .select()
    .from(agentFindingsTable)
    .where(
      and(
        eq(agentFindingsTable.householdId, householdId),
        isNull(agentFindingsTable.resolvedAt),
        isNull(agentFindingsTable.dismissedAt),
      ),
    );
  const queue = userId
    ? await db
        .select({ findingId: watchTextQueueTable.findingId, status: watchTextQueueTable.status })
        .from(watchTextQueueTable)
        .where(and(eq(watchTextQueueTable.householdId, householdId), eq(watchTextQueueTable.userId, userId)))
        .orderBy(watchTextQueueTable.step)
    : [];
  const statusOf = new Map(queue.map((q) => [q.findingId, q.status]));

  const went = open.filter((f) => {
    if (isQuietFinding(f.payload)) return false; // the Watch said: never text this one
    const s = statusOf.get(f.id);
    if (s === "sent" || s === "folded") return false; // already told
    return householdDayOf(f.firstSeen) === yesterday || s === "held";
  });
  const wentIds = new Set(went.map((f) => f.id));

  const start = weekStartFor(today);
  const end = weekEndFor(today);
  const [spend, hook] = await Promise.all([
    buildSpendingFacts(householdId, start, end),
    householdOwner(householdId).then((o) => (o ? readWeeklyHookItem(householdId, o) : null)),
  ]);
  const spent = Math.round(spend.householdSpend.total * 100) / 100;
  const cap = hook ? hook.amountCents / 100 : null;
  return {
    date: today,
    yesterday,
    went: bySeverity(went.map(asFinding)),
    stillOpen: open.filter((f) => !wentIds.has(f.id) && !isQuietFinding(f.payload)).length,
    week: {
      start,
      end,
      spent,
      cap,
      left: cap === null ? null : Math.max(0, Math.round((cap - spent) * 100) / 100),
      over: cap === null ? null : Math.max(0, Math.round((spent - cap) * 100) / 100),
    },
  };
}

async function householdOwner(householdId: string): Promise<string | null> {
  const [h] = await db.select({ owner: householdsTable.ownerUserId }).from(householdsTable).where(eq(householdsTable.id, householdId));
  return h?.owner ?? null;
}

export interface MorningSettings {
  greeting: string | null;
  senderName: string | null;
  /** How the bot talks to this member; absent reads as blunt. */
  tone?: string | null;
}

/** The fixed wording around the day's facts. Pure: the same facts and settings always give the same text. */
export function morningText(facts: MorningFacts, settings: MorningSettings, ctx: { names?: LineNames } = {}): string {
  const { week } = facts;
  const tone: Tone = toTone(settings.tone);
  const lines = alertLines(facts.went, { names: ctx.names, todayISO: facts.date, tone });
  // W1: per-line over. Once the Watch's shared weekly-line maths is on this branch, each weekly line that is
  // over joins `lines` here (its weekly_line finding already does, through `went`).
  const weekLine =
    week.cap === null
      ? null
      : week.over !== null && week.over > 0
        ? tone === "plain"
          ? `This week is ${dollars(week.spent)} of ${dollars(week.cap)}, ${dollars(week.over)} over.`
          : `Week: ${dollars(week.spent)} of ${dollars(week.cap)}. ${dollars(week.over)} over.`
        : tone === "plain"
          ? `This week is ${dollars(week.spent)} of ${dollars(week.cap)}, ${dollars(week.left ?? 0)} left.`
          : `Week: ${dollars(week.spent)} of ${dollars(week.cap)}. ${dollars(week.left ?? 0)} left.`;
  const open = facts.stillOpen > 0 ? `${facts.stillOpen} still open from earlier.` : null;

  if (lines.length === 0) {
    const head = tone === "plain" ? "No problems yesterday." : "Clean day yesterday.";
    const base =
      week.cap !== null && !(week.over && week.over > 0)
        ? `${head} ${dollars(week.left ?? 0)} of ${dollars(week.cap)} left this week.`
        : `${head}${weekLine ? ` ${weekLine}` : ""}`;
    const clean = tone === "snarky" ? `${base} ${CLEAN_DAY_JAB}` : base;
    return composeText({ greeting: settings.greeting, lines: [clean], tail: open ? [open] : [], senderName: settings.senderName });
  }
  // Order, every tone: greeting, ONE win when there is one, what went wrong (at most 3, biggest first), ONE thing to do.
  const under = week.cap !== null && !(week.over && week.over > 0);
  const win = under
    ? weekLine
    : week.cap === null || (week.over ?? 0) === 0
      ? hasOverKind(facts.went)
        ? null
        : "Nothing went over yesterday."
      : null;
  const problems = lines.slice(0, MORNING_MAX_LINES).map((l, i) => (i === 0 ? `Yesterday: ${l}` : l));
  const extra = lines.length - problems.length;
  const todo = todoLine(facts.went, tone);
  // The week line already played as the win when under; when over it follows the to-do.
  const tail = [todo, under ? null : weekLine, open].filter((x): x is string => !!x);
  const build = (withWin: boolean) =>
    composeText({
      greeting: settings.greeting,
      lines: [...(withWin && win ? [win] : []), ...problems, ...(extra > 0 ? [`+${extra} more in H2`] : [])],
      tail,
      senderName: settings.senderName,
    });
  const full = build(true);
  // Room is short: the problems matter more than the win, so the win is the first to go.
  const cut = Number(/\+(\d+) more in H2/.exec(full)?.[1] ?? 0);
  return win && cut > extra ? build(false) : full;
}

/** A member is due when the household clock has passed their morning time, outside their quiet hours. */
export function isMorningDue(now: Date, s: Pick<RecapSettings, "morningOn" | "morningAt" | "quietStart" | "quietEnd">): boolean {
  if (!s.morningOn) return false;
  if (localMinutes(now) < minutesOf(s.morningAt)) return false;
  return !inQuietHours(now, s.quietStart, s.quietEnd);
}

export interface MorningRunResult {
  members: number;
  drafted: number;
  sent: number;
}

/** One household's pass: draft and send each due member's morning text, once a day. Safe to run every 15 minutes. */
export async function runMorning(householdId: string, now: Date = new Date()): Promise<MorningRunResult> {
  const today = householdDayOf(now);
  const result: MorningRunResult = { members: 0, drafted: 0, sent: 0 };
  const members = await ensureHouseholdTextSettings(householdId);
  for (const m of members) {
    // Only people who can be texted get a morning text drafted and sent. Everyone else reads today's text in the app,
    // computed when they open it (GET /watch/morning).
    if (!isTextable(m) || !isMorningDue(now, m)) continue;
    result.members += 1;
    try {
      const out = await morningForMember(householdId, m, today, now);
      if (out.drafted) result.drafted += 1;
      if (out.sent) result.sent += 1;
    } catch (err) {
      logger.error({ err, userRef: phoneRef(m.phoneE164 ?? m.userId) }, "watch morning text failed for a member");
    }
  }
  return result;
}

async function morningForMember(
  householdId: string,
  m: RecapSettings,
  today: string,
  now: Date,
): Promise<{ drafted: boolean; sent: boolean }> {
  const textable = isTextable(m);
  let [row] = await db
    .select()
    .from(recapsTable)
    .where(and(eq(recapsTable.userId, m.userId), eq(recapsTable.forDate, today), eq(recapsTable.householdId, householdId)));
  if (row && (row.status === "sent" || !textable)) return { drafted: false, sent: false };

  let drafted = false;
  if (!row) {
    const facts = await morningFacts(householdId, today, m.userId);
    const names = await loadNames(householdId, facts.went);
    // (W4) The one place the words may be drafted: AI off, capped, slow or refused = the fixed text, unchanged.
    const body = await morningTextDrafted(facts, m, { names }, { householdId, userId: m.userId });
    [row] = await db
      .insert(recapsTable)
      .values({
        householdId,
        userId: m.userId,
        forDate: today,
        facts: { ...facts, draft: { source: body.source, ...(body.reason ? { reason: body.reason } : {}) } },
        text: body.text,
        source: body.source === "ai" ? "model" : "template",
        promptVersion: body.promptVersion ?? null,
        model: body.model ?? null,
        status: "drafted",
      })
      .onConflictDoNothing({ target: [recapsTable.userId, recapsTable.forDate] })
      .returning();
    if (!row) {
      [row] = await db.select().from(recapsTable).where(and(eq(recapsTable.userId, m.userId), eq(recapsTable.forDate, today)));
    } else {
      drafted = true;
    }
  }
  if (!row || !textable) return { drafted, sent: false };

  const sent = await sendSms(
    {
      householdId,
      userId: m.userId,
      kind: "scheduled",
      to: m.phoneE164!,
      body: row.text,
      idempotencyKey: `morning:${m.userId}:${today}`,
      forDate: today,
      recapId: row.id,
    },
    now,
  );
  if (sent.outcome === "sent" || sent.outcome === "duplicate") {
    await db.update(recapsTable).set({ status: "sent" }).where(eq(recapsTable.id, row.id));
    // Fold: what this text told them is not texted again, and what was held overnight is no longer waiting.
    const toldFindings = (row.facts as MorningFacts).went ?? [];
    const told = toldFindings.map((f) => f.id);
    if (told.length) {
      await db
        .insert(watchTextQueueTable)
        .values(toldFindings.map((f) => ({ householdId, findingId: f.id, userId: m.userId, step: findingStep(f.payload), status: "folded" })))
        .onConflictDoNothing();
      await db
        .update(watchTextQueueTable)
        .set({ status: "folded" })
        .where(and(eq(watchTextQueueTable.userId, m.userId), inArray(watchTextQueueTable.findingId, told), eq(watchTextQueueTable.status, "held")));
    }
    return { drafted, sent: sent.outcome === "sent" };
  }
  await db.update(recapsTable).set({ status: "failed" }).where(eq(recapsTable.id, row.id));
  return { drafted, sent: false };
}

