import { and, eq, inArray, isNull } from "drizzle-orm";
import { agentFindingsTable, db, householdsTable, recapsTable, watchTextQueueTable, type AgentFinding, type RecapSettings } from "@workspace/db";
import { addDaysISO, householdDayOf } from "../householdClock";
import { weekEndFor, weekStartFor } from "../cashSignal";
import { logger, scrubbedErr } from "../logger";
import { phoneRef } from "../sms/phone";
import { sendSms } from "../sms/send";
import { inQuietHours, localMinutes, minutesOf } from "./clock";
import { loadNames } from "./names";
import { ensureHouseholdTextSettings, isTextable } from "./settings";
import { OVER_FLOOR_DOLLARS } from "../../monitor/detectors/weeklyLine";
import { smsName } from "../sms/sanitize";
import { latestLookWeek, type LookWeek } from "./weekLines";
import { morningTextDrafted } from "./morningDraft";
import { CLEAN_DAY_JAB, SERIOUS_KINDS, alertLines, bySeverity, composeText, dollars, findingStep, hasOverKind, isQuietFinding, overDollars, toTone, todoLine, type LineFinding, type LineNames, type Tone } from "./words";
import { SEVERITY_RANK, type FindingSeverity } from "../../monitor/types";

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
  /**
   * The weekly lines of the latest look (what the Watch page's "This week" strip shows), when that look's week is
   * this one or the one that ended yesterday. Absent or null before a look, or with no weekly split.
   */
  weekLines?: LookWeek | null;
}

const asFinding = (f: AgentFinding): MorningFinding => ({
  id: f.id,
  kind: f.kind,
  severity: f.severity,
  payload: f.payload,
  firstSeen: f.firstSeen.toISOString(),
});

/**
 * Everything the morning text says, from the same figures the pages use: the week total is the latest look's own
 * weekly lines (the Watch page's "This week" strip and the Sunday review), on the spine's week bounds.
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
  const look = await latestLookWeek(householdId);
  // A look from an older week says nothing about today or yesterday.
  const weekLines = look && look.end >= yesterday ? look : null;
  // One week total, and it is the Watch page's "This week" strip: the latest look's OWN weekly lines, summed (spent,
  // and their amounts). Never the household's whole spend (rent, bills and the rest are not the weekly amount's).
  // Only a look of THIS week counts; before the week's first look there is no week figure and no week line.
  const strip = look && look.start === start && look.lines.length > 0 ? look : null;
  const spent = strip ? strip.lines.reduce((t, l) => t + Math.round(l.spent * 100), 0) / 100 : 0;
  const cap = strip ? strip.lines.reduce((t, l) => t + Math.round(l.amount * 100), 0) / 100 : null;
  return {
    date: today,
    yesterday,
    weekLines,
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

export interface MorningSettings {
  greeting: string | null;
  senderName: string | null;
  /** How the bot talks to this member; absent reads as blunt. */
  tone?: string | null;
}

export interface Problem {
  finding: LineFinding;
  over: number;
  serious: boolean;
  /** Made from the look's weekly lines, not a finding: it speaks of this week, not of yesterday. */
  fromWeek: boolean;
  order: number;
}

const rank = (s: string | null | undefined) => SEVERITY_RANK[(s ?? "info") as FindingSeverity] ?? 0;

/** The weekly line a finding speaks of, when it is a weekly_line finding. */
function weeklyLineCategory(f: MorningFinding): string | null {
  const p = f.payload as { facts?: { categoryId?: unknown } } | null;
  return f.kind === "weekly_line" && typeof p?.facts?.categoryId === "string" ? p.facts.categoryId : null;
}

/**
 * What goes wrong, in the order it is told: serious alerts first (a late bill, cash under the cushion, a missed plan
 * payment cannot be measured in dollars over, and they come first), then the biggest dollars over, then severity.
 * Every weekly line that is over joins from the look's lines (the Watch page's strip); its own finding is not told twice.
 */
export function morningProblems(facts: MorningFacts): Problem[] {
  // Only a look whose week contains today speaks of lines to hold: a finished week's result is the win sentence's.
  const wl = facts.weekLines;
  const current = !!wl && wl.start <= facts.date && facts.date <= wl.end;
  const over = (current ? wl!.lines : []).filter((l) => l.over >= OVER_FLOOR_DOLLARS);
  const overIds = new Set(over.map((l) => l.categoryId));
  const fromFindings: Problem[] = facts.went
    .filter((f) => {
      const cat = weeklyLineCategory(f);
      return cat === null || !overIds.has(cat);
    })
    .map((f, i) => ({ finding: f, over: overDollars(f), serious: SERIOUS_KINDS.has(f.kind), fromWeek: false, order: i }));
  const fromLines: Problem[] = over.map((l, i) => ({
    finding: { kind: "weekly_line", severity: "high", payload: { facts: { categoryId: l.categoryId, line: l.name, spent: l.spent, amount: l.amount, over: l.over, step: 1 } } },
    over: l.over,
    serious: false,
    fromWeek: true,
    order: fromFindings.length + i,
  }));
  return [...fromFindings, ...fromLines].sort(
    (a, b) => Number(b.serious) - Number(a.serious) || b.over - a.over || rank(b.finding.severity) - rank(a.finding.severity) || a.order - b.order,
  );
}

/**
 * A win that happened, from the figures: the week that ended yesterday finishing under (its total, or the line with the
 * most room left), or this week's total under its amount once the week is under way. Null when nothing like that is true.
 */
export function morningWin(facts: MorningFacts, tone: Tone): string | null {
  const wl = facts.weekLines;
  if (wl && wl.end === facts.yesterday) {
    const lines = wl.lines.filter((l) => l.amount > 0);
    const spent = lines.reduce((t, l) => t + Math.round(l.spent * 100), 0);
    const cap = lines.reduce((t, l) => t + Math.round(l.amount * 100), 0);
    if (lines.length && spent < cap && (cap - spent) / 100 >= OVER_FLOOR_DOLLARS) {
      return `Last week finished ${dollars((cap - spent) / 100)} under.`;
    }
    const best = lines.filter((l) => l.over === 0 && l.amount - l.spent >= OVER_FLOOR_DOLLARS).sort((a, b) => b.amount - b.spent - (a.amount - a.spent))[0];
    if (best) return `${smsName(best.name)} finished the week ${dollars(best.amount - best.spent)} under.`;
    return null;
  }
  const { week } = facts;
  // The first morning of a week has spent nothing yet: that is not a win.
  if (week.cap !== null && week.start !== facts.date && !(week.over && week.over > 0) && week.spent > 0) {
    return tone === "plain"
      ? `This week is ${dollars(week.spent)} of ${dollars(week.cap)}, ${dollars(week.left ?? 0)} left.`
      : `Week: ${dollars(week.spent)} of ${dollars(week.cap)}. ${dollars(week.left ?? 0)} left.`;
  }
  return null;
}

/** The fixed wording around the day's facts. Pure: the same facts and settings always give the same text. */
export function morningText(facts: MorningFacts, settings: MorningSettings, ctx: { names?: LineNames; jab?: string } = {}): string {
  const { week } = facts;
  const tone: Tone = toTone(settings.tone);
  const problemList = morningProblems(facts);
  const ordered = problemList.map((p) => p.finding);
  const lines = alertLines(ordered, { names: ctx.names, todayISO: facts.date, tone });
  const weekOver = week.cap !== null && week.over !== null && week.over > 0;
  const weekLine =
    week.cap === null
      ? null
      : weekOver
        ? tone === "plain"
          ? `This week is ${dollars(week.spent)} of ${dollars(week.cap)}, ${dollars(week.over!)} over.`
          : `Week: ${dollars(week.spent)} of ${dollars(week.cap)}. ${dollars(week.over!)} over.`
        : tone === "plain"
          ? `This week is ${dollars(week.spent)} of ${dollars(week.cap)}, ${dollars(week.left ?? 0)} left.`
          : `Week: ${dollars(week.spent)} of ${dollars(week.cap)}. ${dollars(week.left ?? 0)} left.`;
  const open = facts.stillOpen > 0 ? `${facts.stillOpen} still open from earlier.` : null;

  if (lines.length === 0) {
    // "Clean" is only true when the week and every weekly line are at or under: a day with nothing new in a week that is
    // already over says "Nothing new yesterday." (every tone, no jab) and goes straight to the week.
    const anyOver = weekOver || (facts.weekLines?.start === week.start ? facts.weekLines.lines : []).some((l) => l.over > 0);
    const head = anyOver ? "Nothing new yesterday." : tone === "plain" ? "No problems yesterday." : "Clean day yesterday.";
    const base =
      week.cap !== null && !weekOver
        ? `${head} ${dollars(week.left ?? 0)} of ${dollars(week.cap)} left this week.`
        : `${head}${weekLine ? ` ${weekLine}` : ""}`;
    // (W4) A drafted jab (only ever passed with the blunt wording) takes the place of the fixed one; never after "Nothing new".
    const clean = anyOver ? base : ctx.jab ? `${base} ${ctx.jab}` : tone === "snarky" ? `${base} ${CLEAN_DAY_JAB}` : base;
    return composeText({ greeting: settings.greeting, lines: [clean], tail: open ? [open] : [], senderName: settings.senderName });
  }
  // Order, every tone: greeting, ONE win when there is one, what went wrong (at most 3, biggest first), ONE thing to do.
  // Nothing over anywhere (no over finding, no weekly line over, the week not over) is itself true, and was the win before.
  const nothingOver = !hasOverKind(facts.went) && !problemList.some((p) => p.fromWeek) && !weekOver;
  const win = morningWin(facts, tone) ?? (nothingOver ? "Nothing went over yesterday." : null);
  // (W4) The drafted jab goes on the worst problem line that is not serious.
  const jabAt = ctx.jab ? problemList.slice(0, MORNING_MAX_LINES).findIndex((p) => !p.serious) : -1;
  const problems = lines
    .slice(0, MORNING_MAX_LINES)
    .map((l, i) => (i === 0 && !problemList[0]!.fromWeek ? `Yesterday: ${l}` : l))
    .map((l, i) => (i === jabAt ? `${l} ${ctx.jab}` : l));
  const extra = lines.length - problems.length;
  const shown = ordered.slice(0, MORNING_MAX_LINES);
  const todo = todoLine(ordered, tone, { turnDay: weekdayAfter(week.end), lines: shown.filter((f) => f.kind === "weekly_line").length });
  // When the week total is over (and it is not already one of the problem lines) it follows the to-do.
  const tail = [todo, weekOver ? weekLine : null, open].filter((x): x is string => !!x);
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

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** The weekday name of the day after `iso`: the day the household's week turns. */
export function weekdayAfter(iso: string): string {
  return DAY_NAMES[new Date(`${addDaysISO(iso, 1)}T00:00:00Z`).getUTCDay()]!;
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

/**
 * One household's pass, safe to run every 15 minutes:
 *
 *   - ⭐ THE MORNING READ (the app's "This morning") is written ONCE per member per household day, at the first pass on or
 *     after that member's morning time (`recap_settings.morning_at`, household clock), and kept: the row's
 *     (member, day) key is unique, so a later pass or a later look never rewrites its words or its `generated_at`.
 *     A morning the server missed is written by the next pass and stamped with the real time it was written. It is
 *     written for every member, whether or not they can be texted (the page reads it).
 *   - The text goes out only to a member who can be texted, has the morning text on, and is outside quiet hours.
 */
export async function runMorning(householdId: string, now: Date = new Date()): Promise<MorningRunResult> {
  const today = householdDayOf(now);
  const result: MorningRunResult = { members: 0, drafted: 0, sent: 0 };
  const members = await ensureHouseholdTextSettings(householdId);
  for (const m of members) {
    if (!isMorningRead(now, m)) continue;
    const toText = isTextable(m) && isMorningDue(now, m);
    if (toText) result.members += 1;
    try {
      const out = await morningForMember(householdId, m, today, now, toText);
      if (out.drafted) result.drafted += 1;
      if (out.sent) result.sent += 1;
    } catch (err) {
      logger.error({ err: scrubbedErr(err), userRef: phoneRef(m.phoneE164 ?? m.userId) }, "watch morning text failed for a member");
    }
  }
  return result;
}

/** The household clock has reached this member's morning time: today's read may be written (quiet hours and texting do not matter). */
export function isMorningRead(now: Date, s: Pick<RecapSettings, "morningAt">): boolean {
  return localMinutes(now) >= minutesOf(s.morningAt);
}

async function morningForMember(
  householdId: string,
  m: RecapSettings,
  today: string,
  now: Date,
  toText: boolean,
): Promise<{ drafted: boolean; sent: boolean }> {
  let [row] = await db
    .select()
    .from(recapsTable)
    .where(and(eq(recapsTable.userId, m.userId), eq(recapsTable.forDate, today), eq(recapsTable.householdId, householdId)));
  if (row && (row.status === "sent" || !toText)) return { drafted: false, sent: false };

  let drafted = false;
  if (!row) {
    const facts = await morningFacts(householdId, today, m.userId);
    const names = await loadNames(householdId, facts.went);
    // (W4) The one place a drafted jab may join the text: AI off, capped, slow or refused = the fixed text, unchanged.
    // ⭐ (F2 item 5) Only a member who is going to be texted today gets the model call: anyone else's read for the app is
    // the fixed text, so writing the read for everyone adds no model spend.
    const body =
      isTextable(m) && m.morningOn
        ? await morningTextDrafted(facts, m, { names }, { householdId, userId: m.userId })
        : { text: morningText(facts, m, { names }), source: "fixed" as const, reason: undefined, promptVersion: undefined, model: undefined };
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
        // The real moment it was written (the page shows it), never the database's clock for a pass that ran late.
        generatedAt: now,
      })
      .onConflictDoNothing({ target: [recapsTable.userId, recapsTable.forDate] })
      .returning();
    if (!row) {
      [row] = await db.select().from(recapsTable).where(and(eq(recapsTable.userId, m.userId), eq(recapsTable.forDate, today)));
    } else {
      drafted = true;
    }
  }
  if (!row || !toText) return { drafted, sent: false };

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

