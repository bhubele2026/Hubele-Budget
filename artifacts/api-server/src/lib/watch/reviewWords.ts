import { smsFreeText, smsName } from "../sms/sanitize";
import { dollars, signOff, toTone, type Tone } from "./words";
import type { ReviewLine, ReviewPlan, WeekReviewFacts, Win } from "./weekReview";

// (Watch W7) THE SUNDAY TEXT'S WORDS. Fixed wording per tone, filled with the review's own figures: no model writes
// any of it and no figure is typed into a template. H2 speaks as "H2", never "I" / "me" / "my". The snarky tone
// teases the spending (the card, the line), never the person. The pages never use this file: they are calm.
//
// A win is stated only when `facts.wins` holds it, and `facts.wins` holds only what the stored data shows
// (weekReview.ts). With no win the text says so plainly and names none.

/** A review text is short: a text, not a report. */
export const REVIEW_TEXT_MAX = 300;

export interface ReviewTextSettings {
  tone?: string | null;
  greeting?: string | null;
  senderName?: string | null;
}

const d = (cents: number): string => dollars(cents / 100);
const nameOf = (l: Pick<ReviewLine, "name">): string => smsName(l.name);

function list(names: readonly string[], max = 3): string {
  const shown = names.slice(0, max).join(", ");
  return names.length > max ? `${shown} +${names.length - max} more` : shown;
}

function headLine(f: WeekReviewFacts, tone: Tone): string | null {
  if (!f.total) return null;
  // A week with no purchases at all is missing data (a bank that did not report), not a good week.
  if (f.transactionCount === 0) return tone === "plain" ? "No purchases were on record for last week." : "Last week: no purchases on record.";
  const { spentCents: s, amountCents: a } = f.total;
  const over = s > a;
  const gap = d(Math.abs(a - s));
  if (tone === "plain") return `Last week's spending was ${d(s)} of the ${d(a)} weekly amount, ${gap} ${over ? "over" : "under"}.`;
  const base = `Last week: ${d(s)} of ${d(a)}. ${gap} ${over ? "over" : "under"}.`;
  if (tone === "snarky") return over ? `${base} The card had a great week.` : `${base} The card is quite calm.`;
  return base;
}

function overLine(f: WeekReviewFacts, tone: Tone): string | null {
  const over = f.lines.filter((l) => l.spentCents > l.amountCents).sort((x, y) => y.spentCents - y.amountCents - (x.spentCents - x.amountCents) || x.name.localeCompare(y.name));
  if (over.length === 0) return null;
  const items = list(over.map((l) => `${nameOf(l)} ${d(l.spentCents - l.amountCents)}`));
  if (tone === "plain") return `Lines over their amount: ${items}.`;
  if (tone === "snarky") return `Over: ${items}. The card noticed.`;
  return `Over: ${items}.`;
}

function winWords(w: Exclude<Win, { kind: "debt_down" }>, tone: Tone): string {
  if (w.kind === "streak") return tone === "plain" ? `${w.weeks} weeks in a row under the weekly amount` : `${w.weeks} weeks in a row under`;
  if (w.kind === "week_under") return tone === "plain" ? "the week finished under the weekly amount" : "the week finished under";
  return tone === "plain" ? `${list(w.names)} at or under ${w.names.length === 1 ? "its" : "their"} amount` : `${list(w.names)} at or under`;
}

/** The win line, the debt line, or the plain "no wins" line. */
function winLines(f: WeekReviewFacts, tone: Tone): string[] {
  const out: string[] = [];
  const debtWin = f.wins.find((w): w is Extract<Win, { kind: "debt_down" }> => w.kind === "debt_down");
  const others = f.wins.filter((w): w is Exclude<Win, { kind: "debt_down" }> => w.kind !== "debt_down");
  if (others.length > 0) {
    const parts = others.map((w) => winWords(w, tone));
    out.push(tone === "plain" ? `Wins: ${parts.join("; ")}.` : `Wins: ${parts.join(". ")}.`);
  }
  if (debtWin) {
    const paid = f.debt.paidCents !== null && f.debt.paidCents > 0 ? ` ${d(f.debt.paidCents)} paid.` : "";
    out.push(
      tone === "plain"
        ? `Debt is ${d(debtWin.cents)} lower than a week ago.${paid}`
        : `${others.length === 0 ? "Win: d" : "D"}ebt is ${d(debtWin.cents)} lower than a week ago.${paid}`,
    );
  } else if (f.debt.setChanged) {
    // A debt was added or removed during the week: the total says nothing, so only what was paid is told.
    if (f.debt.paidCents !== null && f.debt.paidCents > 0) out.push(tone === "plain" ? `${d(f.debt.paidCents)} of debt was paid.` : `${d(f.debt.paidCents)} paid on debt.`);
  } else if (f.debt.changeCents !== null) {
    out.push(
      f.debt.changeCents < 0
        ? `Debt is ${d(-f.debt.changeCents)} higher than a week ago.`
        : "Debt is unchanged from a week ago.",
    );
  }
  if (f.wins.length === 0) {
    out.unshift(tone === "plain" ? "There were no wins last week." : tone === "snarky" ? "No wins last week. H2 checked twice." : "No wins last week.");
  }
  return out;
}

export function planWords(p: ReviewPlan, tone: Tone): string {
  const sooner = p.getsOutOfDebt
    ? "That gets the plan to a debt-free date."
    : p.monthsSooner != null && p.monthsSooner > 0
      ? `Debt-free ${p.monthsSooner} ${p.monthsSooner === 1 ? "month" : "months"} sooner.`
      : "";
  const what =
    p.kind === "line_overshoot"
      ? `keep ${smsName(p.name)} to its amount, ${d(p.monthlyCents)} a month`
      : `cut ${smsName(p.name)}, ${d(p.monthlyCents)} a month`;
  const head = tone === "plain" ? `Suggested for next week: ${what}.` : `Next week: ${what}.`;
  return sooner ? `${head} ${sooner}` : head;
}

/** The Sunday text for one member. At most REVIEW_TEXT_MAX characters; the least important lines go first. */
export function reviewText(f: WeekReviewFacts, s: ReviewTextSettings = {}): string {
  const tone = toTone(s.tone);
  const greeting = smsFreeText(s.greeting) || null;
  const sign = signOff(s.senderName);
  const head = headLine(f, tone);
  const wins = winLines(f, tone);
  const over = overLine(f, tone);
  const plan = f.plan ? planWords(f.plan, tone) : null;
  // Most important first; the tail is cut from the end.
  const ranked = [head, ...wins, plan, over].filter((x): x is string => !!x);
  const build = (lines: string[]): string => [greeting, ...lines, sign].filter((x): x is string => !!x).join("\n");
  for (let keep = ranked.length; keep > 0; keep--) {
    const text = build(ranked.slice(0, keep));
    if (text.length <= REVIEW_TEXT_MAX) return text;
  }
  const bare = build(ranked.slice(0, 1));
  return bare.length <= REVIEW_TEXT_MAX ? bare : `${bare.slice(0, REVIEW_TEXT_MAX - 3)}...`;
}
