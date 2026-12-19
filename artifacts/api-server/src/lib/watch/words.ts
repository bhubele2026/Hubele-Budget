import { smsFreeText, smsName, smsSummary } from "../sms/sanitize";
import { SEVERITY_RANK, type FindingSeverity } from "../../monitor/types";

// (Watch W2) The Watch's texts: fixed, blunt wording, filled in by code.
//
// ⭐ No model writes any of this and no figure is typed into a template: every number comes from the finding's own
// stored facts (the same figure the Watch page shows), in whole dollars. A missing fact never breaks a line: it falls
// back to the finding's own summary, and past that to a plain "open H2" line, so a new kind can never send nothing.
//
// Voice (owner's choice, 2026-12-18): direct, plain, no jokes, no profanity, no exclamation marks, no "please".
// Pages stay calm; only the texts are blunt.

/** A finding as these lines read it: only what the store keeps. */
export interface LineFinding {
  kind: string;
  severity?: string | null;
  /** `{ summary, facts }` (the Watch's checks) or the flat figures the six monitor detectors store. */
  payload: unknown;
}

/** Names the finding rows only carry as ids, looked up from the household's own tables by `loadNames`. */
export interface LineNames {
  categories?: ReadonlyMap<string, string>;
  items?: ReadonlyMap<string, string>;
  goals?: ReadonlyMap<string, string>;
  debts?: ReadonlyMap<string, string>;
}

/** How the bot talks to one member: blunt (the default), snarky (light teasing about spending), plain (neutral). */
export type Tone = "blunt" | "snarky" | "plain";
export const TONES: readonly Tone[] = ["blunt", "snarky", "plain"];
export function toTone(v: unknown): Tone {
  return v === "snarky" || v === "plain" ? v : "blunt";
}

/** How often a member is texted: every alert plus the morning text, or the morning text only. */
export type Volume = "all" | "morning";
export function toVolume(v: unknown): Volume {
  return v === "morning" ? "morning" : "all";
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

/** The finding's escalation step (0 heads-up, 1 over, 2+ each further $20). Read defensively: absent is 0. */
export function findingStep(payload: unknown): number {
  const p = asRecord(payload);
  const raw = asRecord(p.facts).step ?? p.step;
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 0 ? raw : 0;
}

/** `facts.quiet === true` means the Watch never wants this one texted. Read defensively: absent is false. */
export function isQuietFinding(payload: unknown): boolean {
  const p = asRecord(payload);
  return (asRecord(p.facts).quiet ?? p.quiet) === true;
}

/**
 * Kinds that are never teased, whatever the tone: a late bill, cash under the cushion, a shortfall, a missed debt
 * payment, a possible double charge, a stale bank feed. `snarky` uses the blunt wording for them.
 */
export const SERIOUS_KINDS: ReadonlySet<string> = new Set([
  "bill_late",
  "cash_under_cushion",
  "shortfall_before_income",
  "debt_pace",
  "duplicate_charge",
  "bank_stale",
]);

export interface LineContext {
  tone?: Tone;
  names?: LineNames;
  /** The household's today, YYYY-MM-DD: lets a late bill say how many days late. */
  todayISO?: string;
}

export const MAX_TEXT_LENGTH = 480;
export const FALLBACK_LINE = "H2 found something to look at. Open H2.";

type Facts = Record<string, unknown>;

const isObj = (v: unknown): v is Facts => typeof v === "object" && v !== null && !Array.isArray(v);

function factsOf(payload: unknown): Facts {
  if (!isObj(payload)) return {};
  return isObj(payload.facts) ? payload.facts : payload;
}

function summaryOf(payload: unknown): string | null {
  if (!isObj(payload)) return null;
  const s = payload.summary;
  const clean = typeof s === "string" ? smsSummary(s) : "";
  return clean === "" ? null : clean;
}

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** "$1,240", "-$40": whole dollars. */
export function dollars(n: number): string {
  const r = Math.round(Math.abs(n));
  return `${n < 0 && r > 0 ? "-" : ""}$${r.toLocaleString("en-US")}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 22" from "2026-12-22"; null for anything else. */
export function shortDay(iso: unknown): string | null {
  const s = str(iso);
  const m = s ? /^(\d{4})-(\d{2})-(\d{2})/.exec(s) : null;
  if (!m) return null;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${month} ${Number(m[3])}` : null;
}

function daysBetween(fromISO: string, toISO: string): number | null {
  const a = Date.parse(`${fromISO}T00:00:00Z`);
  const b = Date.parse(`${toISO}T00:00:00Z`);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86_400_000) : null;
}

/** Every figure the line needs, or null: one missing fact sends the line to its fallback. */
function needAll(...vals: Array<number | string | null>): boolean {
  return vals.every((v) => v !== null);
}

type Maker = (f: Facts, ctx: LineContext) => string | null;

const nameOf = (m: ReadonlyMap<string, string> | undefined, id: unknown): string | null => {
  const key = str(id);
  const name = key ? m?.get(key) : undefined;
  return name === undefined ? null : smsName(name);
};
/** A name read from a finding's own facts (a line, a merchant, a label): the same sanitizer as the id-resolved names. */
const nm = (v: unknown): string | null => {
  const s = str(v);
  return s ? smsName(s) : null;
};

const MAKERS: Record<string, Maker> = {
  // ── the six checks the monitor already ran ────────────────────────────────────────────────
  bill_increase: (f, c) => {
    const latest = num(f.latest);
    const median = num(f.median);
    const up = num(f.increase);
    if (!needAll(latest, median, up)) return null;
    const name = nameOf(c.names?.items, f.itemId) ?? "A bill";
    return `${name}: ${dollars(latest!)}, up ${dollars(up!)} from the usual ${dollars(median!)}.`;
  },
  category_acceleration: (f, c) => {
    const spent = num(f.spentMtd);
    const planned = num(f.planned);
    const projected = num(f.projected);
    const over = num(f.overBy);
    if (!needAll(spent, planned, projected, over)) return null;
    const name = nameOf(c.names?.categories, f.categoryId) ?? "A category";
    return `${name}: ${dollars(spent!)} so far, on pace for ${dollars(projected!)} of ${dollars(planned!)} this month. ${dollars(over!)} over.`;
  },
  shortfall_before_income: (f) => {
    const lowest = num(f.lowestUntilPayday);
    const buffer = num(f.cashBuffer);
    const short = num(f.shortBy);
    if (!needAll(lowest, buffer, short)) return null;
    const day = shortDay(f.lowestDate);
    return `Cash drops to ${dollars(lowest!)}${day ? ` on ${day}` : " before payday"}. That is ${dollars(short!)} under the ${dollars(buffer!)} cushion.`;
  },
  duplicate_charge: (f) => {
    const amount = num(f.amount);
    if (amount === null) return null;
    const dates = Array.isArray(f.dates) ? f.dates.map(shortDay).filter((d): d is string => d !== null) : [];
    const when = dates.length >= 2 ? (dates[0] === dates[1] ? ` on ${dates[0]}` : ` on ${dates[0]} and ${dates[1]}`) : "";
    return `Possible double charge: ${dollars(amount)} twice${when}.`;
  },
  goal_behind: (f, c) => {
    const remaining = num(f.remaining);
    if (remaining === null) return null;
    const name = nameOf(c.names?.goals, f.goalId) ?? "A goal";
    if (f.overdue === true) return `${name}: past its date, ${dollars(remaining)} still to go.`;
    const need = num(f.requiredMonthly);
    const have = num(f.monthlyContribution);
    if (need === null || have === null) return `${name}: behind. ${dollars(remaining)} to go.`;
    return `${name}: ${dollars(remaining)} to go. Needs ${dollars(need)} a month, now ${dollars(have)}.`;
  },
  bank_stale: (f) => {
    const hours = num(f.quietHours);
    if (hours === null) return "Bank has not updated lately. Numbers may be old.";
    const span = hours >= 48 ? `${Math.floor(hours / 24)} days` : `${Math.max(1, Math.round(hours))} hours`;
    return `Bank has not updated in ${span}. Numbers may be old.`;
  },

  // ── the Watch's checks ────────────────────────────────────────────────────────────────────
  weekly_line: (f) => {
    const spent = num(f.spent);
    const amount = num(f.amount);
    const line = nm(f.line);
    if (!needAll(spent, amount, line)) return null;
    const over = num(f.over);
    if (over !== null && over > 0) return `${line}: ${dollars(spent!)} of ${dollars(amount!)}. ${dollars(over)} over.`;
    return `${line}: ${dollars(spent!)} of ${dollars(amount!)} this week. ${dollars(Math.max(0, amount! - spent!))} left.`;
  },
  weekly_total: (f) => {
    const spent = num(f.spent);
    const cap = num(f.cap);
    if (!needAll(spent, cap)) return null;
    const over = num(f.over);
    if (over !== null && over > 0) return `Everyday spending: ${dollars(spent!)} of ${dollars(cap!)} this week. ${dollars(over)} over.`;
    return `Everyday spending: ${dollars(spent!)} of ${dollars(cap!)} this week. ${dollars(Math.max(0, cap! - spent!))} left.`;
  },
  monthly_line: (f) => {
    // (Fix pass 3) The ONE over-lines finding: the count and the dollars Budget shows.
    if (f.kind === "over_lines") {
      const count = num(f.count);
      const total = num(f.total);
      if (!needAll(count, total)) return null;
      return `${count} ${count === 1 ? "line" : "lines"} over, ${dollars(total!)}.`;
    }
    const spent = num(f.spent);
    const line = nm(f.line);
    if (!needAll(spent, line)) return null;
    if (f.noBudget === true) return `${line}: ${dollars(spent!)} this month, no budget set.`;
    const plan = num(f.plan);
    const over = num(f.over);
    if (!needAll(plan, over)) return null;
    return `${line}: ${dollars(spent!)} of ${dollars(plan!)} this month. ${dollars(over!)} over.`;
  },
  repeat_unplanned: (f) => {
    const amounts = Array.isArray(f.amounts) ? f.amounts.map(num).filter((n): n is number => n !== null) : [];
    const amount = amounts.length ? amounts[amounts.length - 1]! : num(f.amount);
    if (amount === null) return null;
    const who = nm(f.merchant) ?? nm(f.name);
    return `New repeat charge: ${who ? `${who} ` : "about "}${dollars(amount)} a month. Not in the plan.`;
  },
  new_subscription: (f) => {
    const amount = num(f.amount);
    if (amount === null) return null;
    const who = nm(f.merchant) ?? nm(f.name);
    const day = shortDay(f.date);
    return `New subscription charge: ${who ? `${who} ` : ""}${dollars(amount)}${day ? ` on ${day}` : ""}. Not in the plan.`;
  },
  big_charge: (f) => {
    const amount = num(f.amount);
    if (amount === null) return null;
    const who = nm(f.merchant) ?? nm(f.name);
    const day = shortDay(f.date);
    return `Big charge: ${who ? `${who} ` : ""}${dollars(amount)}${day ? ` on ${day}` : ""}. Not in the plan.`;
  },
  bill_late: (f, c) => {
    const due = str(f.dueDate);
    if (!due) return null;
    const name = nameOf(c.names?.items, f.itemId) ?? nm(f.label) ?? "A planned bill";
    const late = c.todayISO ? daysBetween(due, c.todayISO) : null;
    if (late !== null && late >= 1) return `${name} is ${late} ${late === 1 ? "day" : "days"} late.`;
    const day = shortDay(due);
    return `${name} was due ${day ?? due} and has not shown up.`;
  },
  cash_under_cushion: (f) => {
    const low = num(f.lowestProjected);
    const buffer = num(f.cashBuffer);
    const short = num(f.shortBy);
    if (!needAll(low, buffer, short)) return null;
    const day = shortDay(f.lowestDate);
    return `Checking dips to ${dollars(low!)}${day ? ` on ${day}` : ""}. That is ${dollars(short!)} under the ${dollars(buffer!)} cushion.`;
  },
  debt_pace: (f) => {
    if (f.kind === "week_unpaid") return "This week's debt payment is not marked paid.";
    const paid = num(f.paid);
    const plan = num(f.planMonthly);
    const behind = num(f.behind);
    if (!needAll(paid, plan, behind)) return null;
    return `Debt payments: ${dollars(paid!)} of ${dollars(plan!)} this month. ${dollars(behind!)} behind pace.`;
  },
  card_creep: (f, c) => {
    const rose = num(f.rose);
    if (!needAll(rose)) return null;
    const name = nameOf(c.names?.debts, f.debtId) ?? "A card";
    return `${name} balance rose ${dollars(rose!)} in ${spanDays(f.days)}.`;
  },
};

/** "8 days" from the two readings' real gap (6 to 8); a finding stored before the gap was kept says "7 days". */
const spanDays = (v: unknown): string => {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.round(v) : 7;
  return `${n} days`;
};

// ── plain: the same figures in neutral words (every kind, serious ones too) ───────────────────────
const PLAIN: Record<string, Maker> = {
  bill_increase: (f, c) => {
    const latest = num(f.latest);
    const median = num(f.median);
    const up = num(f.increase);
    if (!needAll(latest, median, up)) return null;
    const name = nameOf(c.names?.items, f.itemId) ?? "A bill";
    return `${name} was ${dollars(latest!)}, up ${dollars(up!)} from the usual ${dollars(median!)}.`;
  },
  category_acceleration: (f, c) => {
    const spent = num(f.spentMtd);
    const planned = num(f.planned);
    const projected = num(f.projected);
    const over = num(f.overBy);
    if (!needAll(spent, planned, projected, over)) return null;
    const name = nameOf(c.names?.categories, f.categoryId) ?? "A category";
    return `${name} is on pace for ${dollars(projected!)} against its ${dollars(planned!)} this month, ${dollars(over!)} over. ${dollars(spent!)} is spent so far.`;
  },
  shortfall_before_income: (f) => {
    const lowest = num(f.lowestUntilPayday);
    const buffer = num(f.cashBuffer);
    const short = num(f.shortBy);
    if (!needAll(lowest, buffer, short)) return null;
    const day = shortDay(f.lowestDate);
    return `Cash is projected to reach ${dollars(lowest!)}${day ? ` on ${day}` : " before payday"}, which is ${dollars(short!)} under the ${dollars(buffer!)} cushion.`;
  },
  duplicate_charge: (f) => {
    const amount = num(f.amount);
    if (amount === null) return null;
    const dates = Array.isArray(f.dates) ? f.dates.map(shortDay).filter((d): d is string => d !== null) : [];
    const when = dates.length >= 2 ? (dates[0] === dates[1] ? ` on ${dates[0]}` : ` on ${dates[0]} and ${dates[1]}`) : "";
    return `A charge of ${dollars(amount)} appears twice${when}.`;
  },
  goal_behind: (f, c) => {
    const remaining = num(f.remaining);
    if (remaining === null) return null;
    const name = nameOf(c.names?.goals, f.goalId) ?? "A goal";
    if (f.overdue === true) return `${name} is past its date with ${dollars(remaining)} to go.`;
    const need = num(f.requiredMonthly);
    const have = num(f.monthlyContribution);
    if (need === null || have === null) return `${name} is behind, with ${dollars(remaining)} to go.`;
    return `${name} has ${dollars(remaining)} to go and needs ${dollars(need)} a month. It is getting ${dollars(have)}.`;
  },
  bank_stale: (f) => {
    const hours = num(f.quietHours);
    if (hours === null) return "The bank has not updated lately, so numbers may be out of date.";
    const span = hours >= 48 ? `${Math.floor(hours / 24)} days` : `${Math.max(1, Math.round(hours))} hours`;
    return `The bank has not updated in ${span}, so numbers may be out of date.`;
  },
  weekly_line: (f) => {
    const spent = num(f.spent);
    const amount = num(f.amount);
    const line = nm(f.line);
    if (!needAll(spent, amount, line)) return null;
    const over = num(f.over);
    if (over !== null && over > 0) return `${line} is ${dollars(over)} over its ${dollars(amount!)} for this week (${dollars(spent!)} spent).`;
    return `${line} is at ${dollars(spent!)} of its ${dollars(amount!)} this week, with ${dollars(Math.max(0, amount! - spent!))} left.`;
  },
  weekly_total: (f) => {
    const spent = num(f.spent);
    const cap = num(f.cap);
    if (!needAll(spent, cap)) return null;
    const over = num(f.over);
    if (over !== null && over > 0) return `Everyday spending is ${dollars(over)} over its ${dollars(cap!)} this week (${dollars(spent!)} spent).`;
    return `Everyday spending is ${dollars(spent!)} of ${dollars(cap!)} this week, with ${dollars(Math.max(0, cap! - spent!))} left.`;
  },
  monthly_line: (f) => {
    if (f.kind === "over_lines") {
      const count = num(f.count);
      const total = num(f.total);
      if (!needAll(count, total)) return null;
      return `Budget has ${count} ${count === 1 ? "line" : "lines"} over, ${dollars(total!)} in all.`;
    }
    const spent = num(f.spent);
    const line = nm(f.line);
    if (!needAll(spent, line)) return null;
    if (f.noBudget === true) return `${line} has ${dollars(spent!)} spent this month and no budget.`;
    const plan = num(f.plan);
    const over = num(f.over);
    if (!needAll(plan, over)) return null;
    return `${line} is ${dollars(over!)} over its ${dollars(plan!)} this month (${dollars(spent!)} spent).`;
  },
  repeat_unplanned: (f) => {
    const amounts = Array.isArray(f.amounts) ? f.amounts.map(num).filter((n): n is number => n !== null) : [];
    const amount = amounts.length ? amounts[amounts.length - 1]! : num(f.amount);
    if (amount === null) return null;
    const who = nm(f.merchant) ?? nm(f.name);
    return `${who ? `A charge from ${who} of` : "A charge of about"} ${dollars(amount)} has repeated monthly and is not in the plan.`;
  },
  new_subscription: (f) => {
    const amount = num(f.amount);
    if (amount === null) return null;
    const who = nm(f.merchant) ?? nm(f.name);
    const day = shortDay(f.date);
    return `A new subscription charge of ${dollars(amount)}${who ? ` from ${who}` : ""}${day ? ` appeared on ${day}` : " appeared"} and is not in the plan.`;
  },
  big_charge: (f) => {
    const amount = num(f.amount);
    if (amount === null) return null;
    const who = nm(f.merchant) ?? nm(f.name);
    const day = shortDay(f.date);
    return `A charge of ${dollars(amount)}${who ? ` from ${who}` : ""}${day ? ` on ${day}` : ""} is not in the plan.`;
  },
  bill_late: (f, c) => {
    const due = str(f.dueDate);
    if (!due) return null;
    const name = nameOf(c.names?.items, f.itemId) ?? nm(f.label) ?? "A planned bill";
    const late = c.todayISO ? daysBetween(due, c.todayISO) : null;
    if (late !== null && late >= 1) return `${name} is ${late} ${late === 1 ? "day" : "days"} past due.`;
    return `${name} was due ${shortDay(due) ?? due} and has not shown up.`;
  },
  cash_under_cushion: (f) => {
    const low = num(f.lowestProjected);
    const buffer = num(f.cashBuffer);
    const short = num(f.shortBy);
    if (!needAll(low, buffer, short)) return null;
    const day = shortDay(f.lowestDate);
    return `Checking is projected to reach ${dollars(low!)}${day ? ` on ${day}` : ""}, ${dollars(short!)} under the ${dollars(buffer!)} cushion.`;
  },
  debt_pace: (f) => {
    if (f.kind === "week_unpaid") return "This week's debt payment is not marked paid.";
    const paid = num(f.paid);
    const plan = num(f.planMonthly);
    const behind = num(f.behind);
    if (!needAll(paid, plan, behind)) return null;
    return `Debt payments are ${dollars(paid!)} of ${dollars(plan!)} this month, ${dollars(behind!)} behind pace.`;
  },
  card_creep: (f, c) => {
    const rose = num(f.rose);
    if (!needAll(rose)) return null;
    const name = nameOf(c.names?.debts, f.debtId) ?? "A card";
    return `${name}'s balance rose ${dollars(rose!)} in ${spanDays(f.days)}.`;
  },
};

// ── snarky: the blunt line (figures first, untouched) plus one light jab about the SPENDING. ──────
// Never about the person, never for a serious kind. A jab is a suffix, so every figure is the blunt line's.
const JABS: Record<string, (f: Facts) => string> = {
  bill_increase: () => "That number is feeling bold.",
  category_acceleration: () => "That line is sprinting.",
  goal_behind: () => "The wallet is very quiet about this.",
  weekly_line: (f) => ((num(f.over) ?? 0) > 0 ? "That line is quite loud." : "That line is very calm."),
  weekly_total: (f) => ((num(f.over) ?? 0) > 0 ? "That number is quite loud." : "That number is very calm."),
  monthly_line: (f) => (f.kind === "over_lines" ? "That list is quite long." : f.noBudget === true ? "That line is feeling restless." : "That line is quite dramatic."),
  repeat_unplanned: () => "That card is quite busy.",
  new_subscription: () => "That button was very persuasive.",
  big_charge: () => "That receipt is quite dramatic.",
  card_creep: () => "The card is feeling restless.",
};

/** The fixed jabs: every one must pass the drafted-jab validator. */
export const FIXED_JAB_SAMPLES: readonly string[] = (() => {
  const facts = [{}, { over: 5 }, { noBudget: true }] as unknown as Facts[];
  const out = new Set<string>();
  for (const fn of Object.values(JABS)) {
    for (const f of facts) out.add(fn(f));
  }
  return [...out];
})();

export const CLEAN_DAY_JAB = "The card is quite calm.";

function jabFor(finding: LineFinding): string | null {
  if (SERIOUS_KINDS.has(finding.kind)) return null;
  const jab = JABS[finding.kind];
  return jab ? jab(factsOf(finding.payload)) : null;
}

/** One short line for one finding, in the member's tone. Never empty, never throws. */
export function alertLine(finding: LineFinding, ctx: LineContext = {}): string {
  const tone = ctx.tone ?? "blunt";
  try {
    if (tone === "plain") {
      const plain = PLAIN[finding.kind]?.(factsOf(finding.payload), ctx);
      if (plain) return plain;
    }
    const line = MAKERS[finding.kind]?.(factsOf(finding.payload), ctx);
    if (line) {
      const jab = tone === "snarky" ? jabFor(finding) : null;
      return jab ? `${line} ${jab}` : line;
    }
  } catch {
    // fall through to the summary
  }
  return summaryOf(finding.payload) ?? FALLBACK_LINE;
}

/**
 * The lines of ONE text. Snarky allows one light jab per text: the first line that can take one gets it, the rest
 * stay blunt. The figures are the same in every tone.
 */
export function alertLines(findings: readonly LineFinding[], ctx: LineContext = {}): string[] {
  const tone = ctx.tone ?? "blunt";
  let jabbed = false;
  return findings.map((f) => {
    if (tone !== "snarky") return alertLine(f, ctx);
    const base = alertLine(f, { ...ctx, tone: "blunt" });
    if (jabbed) return base;
    const jab = base === summaryOf(f.payload) || base === FALLBACK_LINE ? null : jabFor(f);
    if (!jab) return base;
    jabbed = true;
    return `${base} ${jab}`;
  });
}

/** Most severe first; ties keep their given order. */
export function bySeverity<T extends { severity?: string | null }>(items: readonly T[]): T[] {
  const rank = (s: string | null | undefined) => SEVERITY_RANK[(s ?? "info") as FindingSeverity] ?? 0;
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => rank(b.item.severity) - rank(a.item.severity) || a.i - b.i)
    .map((x) => x.item);
}

export interface ComposeInput {
  /** The member's greeting, verbatim as typed; null or blank for none. */
  greeting: string | null | undefined;
  /** Most important first. */
  lines: readonly string[];
  /** Who the bot speaks for; null signs "H2". */
  senderName: string | null | undefined;
  /** Lines that must always stay (a week line, a count), after the lines that may be dropped. */
  tail?: readonly string[];
}

export function signOff(senderName: string | null | undefined): string {
  const name = smsFreeText(senderName);
  return name ? `H2, for ${name}` : "H2";
}

/**
 * Greeting (verbatim) + lines + sign-off, at most 480 characters. When the lines do not fit, the most important
 * ones stay and the rest become "+N more in H2". The sign-off is always there: the reader must know the bot wrote it.
 */
export function composeText(input: ComposeInput): string {
  const greeting = smsFreeText(input.greeting) || null;
  const tail = [...(input.tail ?? [])];
  const sign = signOff(input.senderName);
  const build = (lines: string[], more: number): string =>
    [greeting, ...lines, ...(more > 0 ? [`+${more} more in H2`] : []), ...tail, sign].filter((x): x is string => !!x).join("\n");

  const all = [...input.lines];
  for (let keep = all.length; keep >= 0; keep--) {
    const text = build(all.slice(0, keep), all.length - keep);
    if (text.length <= MAX_TEXT_LENGTH) return text;
  }
  // Even with no lines it is too long (a very long tail): keep what is most important, cut hard.
  const bare = build([], all.length);
  return bare.length <= MAX_TEXT_LENGTH ? bare : `${bare.slice(0, MAX_TEXT_LENGTH - 3)}...`;
}

// ── the one thing to do, and the win line ───────────────────────────────────────────────────────────

/** Kinds that mean "something went over its amount". */
const OVER_KINDS = new Set(["weekly_line", "weekly_total", "monthly_line", "category_acceleration"]);

const TODO: Record<string, readonly [blunt: string, plain: string]> = {
  bill_late: ["Pay the late bill first.", "pay the late bill."],
  cash_under_cushion: ["Hold spending until the cash is back over the cushion.", "hold spending until cash is back over the cushion."],
  shortfall_before_income: ["Hold spending until payday.", "hold spending until payday."],
  debt_pace: ["Make the debt payment.", "make the debt payment."],
  duplicate_charge: ["Check the card for the double charge.", "check the card for the double charge."],
  bank_stale: ["Reconnect the bank in H2.", "reconnect the bank in H2."],
  weekly_line: ["Hold that line until the week turns.", "hold spending on that line until the week turns."],
  weekly_total: ["Hold spending until the week turns.", "hold spending until the week turns."],
  monthly_line: ["Hold that line until the month turns.", "hold spending on that line until the month turns."],
  category_acceleration: ["Slow that one down.", "slow spending on that category."],
  bill_increase: ["Check the bill.", "check the bill."],
  goal_behind: ["Look at the goal in H2.", "look at the goal in H2."],
  repeat_unplanned: ["Decide if it stays.", "decide if it stays."],
  new_subscription: ["Decide if it stays.", "decide if it stays."],
  big_charge: ["Check that charge is yours.", "check that the charge is yours."],
  card_creep: ["Look at the card in H2.", "look at the card in H2."],
};

/** The ONE thing to do, from the most important finding. Fixed wording; the same facts in every tone (none are quoted). */
export function todoLine(
  findings: ReadonlyArray<Pick<LineFinding, "kind"> & { payload?: unknown }>,
  tone: Tone = "blunt",
  opts: { turnDay?: string; lines?: number } = {},
): string | null {
  const top = findings[0];
  if (!top) return null;
  // (Fix pass 3) The one over-lines finding is about many lines, over for the month: it opens Budget, there is no one line to hold.
  if (top.kind === "monthly_line" && factsOf(top.payload).kind === "over_lines") {
    return tone === "plain" ? "Next step: open Budget and look at the lines that are over." : "Do first: open Budget and look at the lines that are over.";
  }
  // Weekly lines: said ONCE, with the day the week turns (the line texts themselves carry no instruction).
  if (top.kind === "weekly_line" && opts.turnDay) {
    const many = (opts.lines ?? 1) > 1;
    return tone === "plain"
      ? `Next step: hold spending on ${many ? "those lines" : "that line"} until ${opts.turnDay}.`
      : `Do first: Hold ${many ? "those lines" : "that line"} until ${opts.turnDay}.`;
  }
  const t = TODO[top.kind];
  if (!t) return tone === "plain" ? "Next step: open H2 and look." : "Do first: open H2 and look.";
  return tone === "plain" ? `Next step: ${t[1]}` : `Do first: ${t[0]}`;
}

/** Dollars over an amount, from the finding's own stored facts (`over` or `overBy`); 0 when it carries none. */
export function overDollars(finding: Pick<LineFinding, "payload">): number {
  const f = factsOf(finding.payload);
  // The one over-lines finding carries its dollars as `total`: it ranks by them like any other over finding.
  if (f.kind === "over_lines") return Math.max(0, num(f.total) ?? 0);
  return Math.max(0, num(f.over) ?? num(f.overBy) ?? 0);
}

/** True when the findings include something that went over an amount. */
export function hasOverKind(findings: readonly Pick<LineFinding, "kind">[]): boolean {
  return findings.some((f) => OVER_KINDS.has(f.kind));
}
