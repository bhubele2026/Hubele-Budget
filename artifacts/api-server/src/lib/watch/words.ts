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

export interface LineContext {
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
  return typeof s === "string" && s.trim() ? s.trim() : null;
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
  return key ? (m?.get(key) ?? null) : null;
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
    const line = str(f.line);
    if (!needAll(spent, amount, line)) return null;
    const over = num(f.over);
    if (over !== null && over > 0) return `${line}: ${dollars(spent!)} of ${dollars(amount!)}. ${dollars(over)} over. Nothing left until Sunday.`;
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
    const spent = num(f.spent);
    const line = str(f.line);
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
    const who = str(f.merchant) ?? str(f.name);
    return `New repeat charge: ${who ? `${who} ` : "about "}${dollars(amount)} a month. Not in the plan.`;
  },
  new_subscription: (f) => {
    const amount = num(f.amount);
    if (amount === null) return null;
    const who = str(f.merchant) ?? str(f.name);
    const day = shortDay(f.date);
    return `New subscription charge: ${who ? `${who} ` : ""}${dollars(amount)}${day ? ` on ${day}` : ""}. Not in the plan.`;
  },
  big_charge: (f) => {
    const amount = num(f.amount);
    if (amount === null) return null;
    const who = str(f.merchant) ?? str(f.name);
    const day = shortDay(f.date);
    return `Big charge: ${who ? `${who} ` : ""}${dollars(amount)}${day ? ` on ${day}` : ""}. Not in the plan.`;
  },
  bill_late: (f, c) => {
    const due = str(f.dueDate);
    if (!due) return null;
    const name = nameOf(c.names?.items, f.itemId) ?? str(f.label) ?? "A planned bill";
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
    const today = num(f.today);
    if (!needAll(rose, today)) return null;
    const name = nameOf(c.names?.debts, f.debtId) ?? "A card";
    return `${name} balance rose ${dollars(rose!)} in 7 days, to ${dollars(today!)}.`;
  },
};

/** One short line for one finding. Never empty, never throws. */
export function alertLine(finding: LineFinding, ctx: LineContext = {}): string {
  try {
    const line = MAKERS[finding.kind]?.(factsOf(finding.payload), ctx);
    if (line) return line;
  } catch {
    // fall through to the summary
  }
  return summaryOf(finding.payload) ?? FALLBACK_LINE;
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
  const name = senderName?.trim();
  return name ? `H2, for ${name}` : "H2";
}

/**
 * Greeting (verbatim) + lines + sign-off, at most 480 characters. When the lines do not fit, the most important
 * ones stay and the rest become "+N more in H2". The sign-off is always there: the reader must know the bot wrote it.
 */
export function composeText(input: ComposeInput): string {
  const greeting = input.greeting?.trim() ? input.greeting.trim() : null;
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
