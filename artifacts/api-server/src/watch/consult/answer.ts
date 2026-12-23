import {
  AFFORD_TIGHT_PERCENT,
  AffordInputError,
  evaluateAfford,
  rankFixesWith,
  simulate,
  sortDebts,
  type AffordResult,
} from "@workspace/avalanche-core";
import { buildAffordBaseline } from "../../lib/afford";
import { loadPlanDebts, loadPlanSettings } from "../../lib/debtPlan";
import { loadDebtFreePlan } from "../../lib/planDebtFree";
import { addDaysISO, householdTodayISO } from "../../lib/householdClock";
import { lastFullWeek, loadWeekReviewFacts, storedWeekReview, type Win } from "../../lib/watch/weekReview";
import { WEEKS_PER_MONTH } from "../../monitor/learn/fixes";
import { Builder, maskName, type Money, type ToolOut } from "../ask/figures";
import type { FixedAnswer } from "../ask/fixed";
import { weekStanding, type AskContext, type WeekLine } from "../ask/tools";
import { classify, NEED_AMOUNT_LINE, ONE_PAYMENT_LINE, REFUSAL_LINE, WHAT_IF_SCOPE_LINE, type Consult, type DayAsk } from "./detect";

// (Watch W7) THE CONSULTANT: answers to "can we afford", "what if", "which debt first", "how did the week go", and the
// refusal line for anything that is a product or an investment. Every answer is fixed wording filled with figures
// that code computed through the function that owns the figure:
//
//   afford       `evaluateAfford` (avalanche-core affordScenario.ts) on the baseline `buildAffordBaseline` reads (the
//                SAME money position the app shows); a weekly line's "left this week" is the `week_standing` read.
//   what-if      `rankFixesWith` (avalanche-core) on the household's real plan (`lib/planDebtFree.ts`): the call behind the "Best cut" list.
//   pay first    `simulate` / `sortDebts` (avalanche-core): the order the debt plan pays in, at the plan's own rates.
//   week review  `loadWeekReviewFacts` (lib/watch/weekReview.ts): the figures the Sunday text and the page use.
//
// The answers go through the figure guard like every fixed answer (answer.ts). They never suggest raising a budget,
// and they never answer a product or investment question.

const nm = maskName;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string): string => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "this month's" when the cut falls in the current month, else the named month ("January's"). */
export const cutMonthWords = (ym: string | null, today: string): string =>
  !ym || ym === today.slice(0, 7) ? "this month's" : `${LONG_MONTHS[Number(ym.slice(5, 7)) - 1]}'s`;
const monthYear = (ym: string): string => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const centsOf = (v: string | number): number => Math.round(Number(v) * 100);
const normWords = (s: string): string => s.toLowerCase().replace(/[^a-z0-9$]+/g, " ").trim();

const done = (outs: ToolOut[], lines: string[], userNames: string[] = []): FixedAnswer => ({
  intent: "consult",
  answer: lines.join("\n"),
  outs,
  tools: outs.map((o) => o.tool),
  userNames,
});

/** The longest line name the question mentions (a copy of the fixed answerer's matcher, kept here to avoid an import cycle). */
export function namedLine(question: string, names: readonly string[]): string | null {
  const n = ` ${normWords(question)} `;
  let best: string | null = null;
  for (const name of names) {
    const nn = normWords(name);
    if (nn.length < 3) continue;
    if (n.includes(` ${nn} `) || n.includes(` ${nn}s `) || (nn.endsWith("s") && n.includes(` ${nn.slice(0, -1)} `))) {
      if (!best || nn.length > normWords(best).length) best = name;
    }
  }
  return best;
}

/** A named day as a real date on or after the household's today (a month and day already past means next year). */
export function resolveDay(ask: DayAsk | null, today: string): string | null {
  if (!ask) return null;
  const real = (iso: string): boolean => new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso;
  switch (ask.type) {
    case "iso":
      return real(ask.iso) ? ask.iso : null;
    case "offset":
      return addDaysISO(today, ask.days);
    case "weekday": {
      const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
      return addDaysISO(today, (ask.dow - dow + 7) % 7);
    }
    case "md": {
      const mk = (y: number): string => `${y}-${String(ask.month).padStart(2, "0")}-${String(ask.day).padStart(2, "0")}`;
      const y = Number(today.slice(0, 4));
      const a = mk(y);
      if (!real(a)) return null;
      if (a >= today) return a;
      const b = mk(y + 1);
      return real(b) ? b : null;
    }
  }
}

type State = "ok" | "tight" | "no";
const RANK: Record<State, number> = { ok: 0, tight: 1, no: 2 };

// ── can we afford ────────────────────────────────────────────────────────────────────────────────────────────

async function affordAnswer(ctx: AskContext, c: Extract<Consult, { kind: "afford" }>, question: string): Promise<FixedAnswer> {
  if (c.cents === null) return done([], [NEED_AMOUNT_LINE]);
  const today = householdTodayISO();
  const asked = resolveDay(c.day, today);
  if (c.day && !asked) return done([], ["H2 could not read that day."]);

  const baseline = await buildAffordBaseline(ctx.householdId, ctx.ownerUserId);
  const status = baseline.positionInputs.status;
  // "not_yet" means the forecast is already under the buffer: that is a real answer (No), not a missing reading.
  if (status === "no_data") return done([], ["H2 cannot read checking yet, so it cannot say."]);
  let res: AffordResult;
  try {
    res = evaluateAfford(baseline, { amount: c.cents / 100, dateISO: asked });
  } catch (err) {
    if (err instanceof AffordInputError) {
      return done([], [err.code === "date_past_window" ? "That day is past what H2 can see ahead." : err.code === "bad_amount" ? NEED_AMOUNT_LINE : "H2 could not read that day."]);
    }
    throw err;
  }

  const outs: ToolOut[] = [];
  const b = new Builder("afford", today);
  // The low the verdict was decided on, and its day (the lower of the curve's and the until-payday low).
  const lowest = centsOf(res.decidedLow.amount);
  const buffer = centsOf(baseline.positionInputs.cashBuffer);
  const cushion = lowest - buffer;
  const lowestDate = res.decidedLow.dateISO;
  const cashState: State = res.verdict === "fits" ? "ok" : res.verdict === "tight" ? "tight" : "no";

  // The weekly line the thing belongs to, if the question names one: what that line has left this week.
  const week = await weekStanding(ctx);
  outs.push(week.out);
  const lines = week.raw.weekly?.lines ?? [];
  const hitName = namedLine(question, lines.map((l) => l.name));
  const hit: WeekLine | undefined = hitName ? lines.find((l) => l.name === hitName) : undefined;
  let lineState: State = "ok";
  let leftAfter = 0;
  if (hit) {
    const left = hit.left.cents;
    leftAfter = left - c.cents;
    lineState = c.cents > left ? "no" : leftAfter * 100 < left * AFFORD_TIGHT_PERCENT ? "tight" : "ok";
  }
  const overall: State = RANK[cashState] >= RANK[lineState] ? cashState : lineState;
  const cashLimits = !hit || RANK[cashState] > RANK[lineState] || (RANK[cashState] === RANK[lineState] && cushion <= leftAfter);

  const amount = b.m(c.cents);
  const lowestM = b.m(lowest);
  const bufferM = b.m(buffer);
  const cushionM = b.m(Math.abs(cushion));
  const cutM = res.debt.affected ? b.m(centsOf(res.debt.cut)) : null;
  b.d(res.dateISO);
  if (lowestDate) b.d(lowestDate);
  const lineData = hit
    ? { name: b.name(hit.name), left: b.m(hit.left.cents), leftAfter: b.m(Math.max(0, leftAfter)), over: b.m(Math.max(0, c.cents - hit.left.cents)) }
    : null;
  outs.unshift(
    b.finish({
      today,
      meaning:
        "The purchase evaluated against checking: lowestAfter = checking's lowest point with it, on lowestDate; cushionAfter = how far that is above (or under) the buffer. line = the weekly line the question names.",
      verdict: overall,
      amount,
      lowestAfter: lowestM,
      lowestDate,
      buffer: bufferM,
      cushionAfter: cushionM,
      debtExtraCut: cutM,
      line: lineData,
    }),
  );

  const word = overall === "ok" ? "Yes" : overall === "tight" ? "Tight" : "No";
  const when = asked ? `on ${day(res.dateISO)}` : "today";
  const at = lowestDate ? ` on ${day(lowestDate)}` : "";
  const rel = cushion === 0 ? `right at the ${bufferM.display} buffer` : `${cushionM.display} ${cushion > 0 ? "above" : "under"} the ${bufferM.display} buffer`;
  const out: string[] = [`${word}. ${amount.display} ${when}: checking's lowest point goes to ${lowestM.display}${at}, ${rel}.`];
  if (lineData && hit) {
    out.push(
      c.cents > hit.left.cents
        ? `${nm(hit.name)} has ${lineData.left.display} left this week. This is ${lineData.over.display} over.`
        : `${nm(hit.name)} has ${lineData.left.display} left this week. This leaves ${lineData.leftAfter.display}.`,
    );
  }
  const limit = cashLimits ? "checking" : `the ${nm(hit!.name)} line`;
  if (c.recurring) out.push(ONE_PAYMENT_LINE);
  out.push(`The ${overall === "ok" ? "nearer " : ""}limit is ${limit}.${cutM ? ` It would also take ${cutM.display} from ${cutMonthWords(res.debt.cutMonth, today)} debt extra.` : ""}`);
  return done(outs, out);
}

// ── what if ──────────────────────────────────────────────────────────────────────────────────────────────────

async function whatIfAnswer(ctx: AskContext, c: Extract<Consult, { kind: "what_if" }>, question: string): Promise<FixedAnswer> {
  if (c.cents === null) return done([], [NEED_AMOUNT_LINE]);
  const today = householdTodayISO();
  const debts = await loadPlanDebts(ctx.householdId);
  if (debts.sim.length === 0) return done([], ["No debt is in the plan, so there is nothing to speed up."]);
  const plan = await loadDebtFreePlan(ctx.householdId, ctx.ownerUserId, { withRuns: true });
  if (!plan.available) return done([], ["No debt is in the plan, so there is nothing to speed up."]);

  const outs: ToolOut[] = [];
  const b = new Builder("what_if", today);
  let lineName: string | null = null;
  let cutCents = c.cents;
  let capNote: string | null = null;
  if (c.mode === "cut") {
    const week = await weekStanding(ctx);
    outs.push(week.out);
    const lines = week.raw.weekly?.lines ?? [];
    lineName = namedLine(question, lines.map((l) => l.name));
    const hit = lineName ? lines.find((l) => l.name === lineName) : undefined;
    if (hit) {
      // A cut cannot be more than the line holds: counted at the line's amount, and it says so.
      const room = c.perWeek ? hit.amount.cents : Math.round((hit.amount.cents / 100) * WEEKS_PER_MONTH) * 100;
      if (c.cents > room) {
        cutCents = room;
        capNote = `${nm(hit.name)} is ${b.m(room).display} a ${c.perWeek ? "week" : "month"}, so H2 counted ${b.m(room).display}.`;
      }
    }
  }
  // A weekly amount is counted as a month the way the Best cut list counts a weekly overshoot (4.33 weeks a month).
  const monthlyDollars = c.perWeek ? Math.round(((cutCents / 100) * WEEKS_PER_MONTH) * 100) / 100 : cutCents / 100;
  const ranked = rankFixesWith(plan.runWith, [{ id: "what_if", kind: "repeat_charge", monthly: monthlyDollars }]);
  const fix = ranked.fixes[0]!;
  const said = b.m(cutCents);
  const monthly = b.m(Math.round(monthlyDollars * 100));
  const base = ranked.base.debtFreeMonth ? b.mo(ranked.base.debtFreeMonth) : null;
  const after = fix.debtFreeMonth ? b.mo(fix.debtFreeMonth) : null;
  const sooner = fix.monthsSooner !== null && fix.monthsSooner > 0 ? b.n(fix.monthsSooner) : fix.monthsSooner;
  const saved = fix.interestSaved !== null && fix.interestSaved > 0 ? b.m(Math.round(fix.interestSaved * 100)) : null;
  const named = lineName ? b.name(lineName) : null;
  outs.unshift(
    b.finish({
      today,
      meaning:
        "What the debt plan does if this much a month more goes to it: the debt-free month with and without it, the whole months sooner (the difference of the two months) and the interest not paid.",
      amountAsked: said,
      perMonth: monthly,
      planDebtFreeMonth: base,
      withItDebtFreeMonth: after,
      monthsSooner: fix.monthsSooner,
      interestSaved: saved,
      line: named,
    }),
  );

  const subject =
    c.mode === "cut"
      ? `Cutting ${said.display}${c.perWeek ? " a week" : " a month"}${named ? ` from ${nm(named)}` : ""}`
      : `Paying ${said.display}${c.perWeek ? " a week" : " a month"} more`;
  const asMonthly = c.perWeek ? `, about ${monthly.display} a month,` : "";
  const lines: string[] = [];
  if (fix.getsOutOfDebt && after) {
    lines.push(`${subject}${asMonthly} gets the plan to debt-free in ${monthYear(after)}. As set, it never gets there.`);
  } else if (!base || !after) {
    lines.push(`${subject}${asMonthly} still leaves the plan with no debt-free month.`);
  } else if (typeof sooner === "number" && sooner > 0) {
    lines.push(`${subject}${asMonthly}: debt-free ${plural(sooner, "month", "months")} sooner, in ${monthYear(after)}. As set it is ${monthYear(base)}.`);
    if (saved) lines.push(`Interest saved: ${saved.display}.`);
  } else {
    lines.push(`${subject}${asMonthly} does not move the debt-free month. It stays ${monthYear(base)}.`);
    if (saved) lines.push(`Interest saved: ${saved.display}.`);
  }
  if (capNote) lines.push(capNote);
  lines.push("It counts the amount as extra paid to the debt plan every month.");
  return done(outs, lines);
}

// ── which debt first ─────────────────────────────────────────────────────────────────────────────────────────

async function payFirstAnswer(ctx: AskContext): Promise<FixedAnswer> {
  const today = householdTodayISO();
  const [debts, plan] = await Promise.all([loadPlanDebts(ctx.householdId), loadPlanSettings(ctx.ownerUserId)]);
  if (debts.sim.length === 0) return done([], ["No debt is in the plan."]);
  const b = new Builder("debt_plan", today);
  // The plan's own order: the month-one target of `simulate`; with no extra set, `sortDebts` (highest rate first).
  const ordered = sortDebts(debts.sim);
  const startDate = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, 1);
  const sim = simulate({ debts: debts.sim, extraPerMonth: plan.extraMonthly, startDate });
  const targetId = sim.months[0]?.targets[0]?.id ?? ordered[0]!.id;
  const target = debts.sim.find((d) => d.id === targetId) ?? ordered[0]!;
  const next = ordered.find((d) => d.id !== target.id) ?? null;
  const pct = (apr: number): number => Math.round(apr * 10000) / 100;
  const owed = b.m(Math.round(target.balance * 100));
  const rate = b.p(pct(target.apr));
  const nextRate = next ? b.p(pct(next.apr)) : null;
  const top = Math.max(...debts.sim.map((d) => d.apr));
  const why = target.payFirst === true ? "marked pay first" : target.apr >= top ? "the highest rate" : "the plan's pick";
  const out = b.finish({
    today,
    meaning:
      target.payFirst === true
        ? "The debt the plan pays extra to first, its rate, and the debt after it. This debt is marked pay first, so the plan pays it ahead of higher rates."
        : "The debt the plan pays extra to first, its rate, and the debt after it. The plan pays the highest rate first.",
    target: { name: b.name(target.name), rate, owed },
    next: next ? { name: b.name(next.name), rate: nextRate } : null,
    debtCount: b.n(debts.sim.length),
  });
  const lines = [`Pay ${nm(target.name)} first: ${why}, ${rate}%. It has ${owed.display} owed.`];
  if (next) lines.push(`Then ${nm(next.name)}, ${nextRate}%.`);
  if (plan.extraMonthly <= 0) lines.push("No extra is set, so this is the order the plan would use.");
  return done([out], lines);
}

// ── how did the week go ──────────────────────────────────────────────────────────────────────────────────────

function winText(w: Win, nameOf: (n: string) => string): string {
  if (w.kind === "streak") return `${w.weeks} weeks in a row under`;
  if (w.kind === "week_under") return "the week finished under";
  if (w.kind === "line_under") return `${w.names.slice(0, 3).map(nameOf).join(", ")}${w.names.length > 3 ? ` +${w.names.length - 3} more` : ""} at or under`;
  return "";
}

async function weekReviewAnswer(ctx: AskContext): Promise<FixedAnswer> {
  const today = householdTodayISO();
  const { weekStart, weekEnd } = lastFullWeek(today);
  // The Sunday text and the Watch page read the STORED review; so does Ask when one exists for this week (the three
  // never disagree). Only before the first Sunday run is it worked out live.
  const f = (await storedWeekReview(ctx.householdId, weekStart)) ?? (await loadWeekReviewFacts(ctx.householdId, ctx.ownerUserId, weekStart, today));
  const b = new Builder("week_review", today);
  b.d(weekStart);
  b.d(weekEnd);
  const total = f.total ? { spent: b.m(f.total.spentCents), amount: b.m(f.total.amountCents), left: b.m(Math.max(0, f.total.amountCents - f.total.spentCents)), over: b.m(Math.max(0, f.total.spentCents - f.total.amountCents)) } : null;
  const lines = f.lines.map((l) => ({ name: b.name(l.name), amount: b.m(l.amountCents), spent: b.m(l.spentCents), over: b.m(Math.max(0, l.spentCents - l.amountCents)) }));
  const debtDown = f.wins.find((w): w is Extract<Win, { kind: "debt_down" }> => w.kind === "debt_down");
  const debtUp = f.debt.changeCents !== null && f.debt.changeCents < 0 ? b.m(-f.debt.changeCents) : null;
  const debtDownM = debtDown ? b.m(debtDown.cents) : null;
  const paid = f.debt.paidCents !== null && f.debt.paidCents > 0 ? b.m(f.debt.paidCents) : null;
  for (const w of f.wins) if (w.kind === "streak") b.n(w.weeks);
  const plan = f.plan
    ? { name: b.name(f.plan.name), monthly: b.m(f.plan.monthlyCents), monthsSooner: f.plan.monthsSooner != null && f.plan.monthsSooner > 0 ? b.n(f.plan.monthsSooner) : null }
    : null;
  const out = b.finish({
    today,
    meaning: "The last full week (Sunday to Saturday): each weekly line's spent against its amount, the week total, the debt total against a week earlier, and the wins the data shows.",
    weekStart,
    weekEnd,
    total,
    lines,
    wins: f.wins,
    plan,
  });

  const head: string[] = [];
  if (total && f.transactionCount === 0) {
    head.push(`Last week, ${day(weekStart)} to ${day(weekEnd)}: no purchases on record.`);
  } else if (total) {
    head.push(`Last week, ${day(weekStart)} to ${day(weekEnd)}: ${total.spent.display} of ${total.amount.display}, ${f.total!.spentCents > f.total!.amountCents ? `${total.over.display} over` : `${total.left.display} under`}.`);
    const over = lines.filter((l) => l.over.cents > 0).sort((x, y) => y.over.cents - x.over.cents || x.name.localeCompare(y.name));
    head.push(over.length > 0 ? `Over: ${over.slice(0, 3).map((l) => `${nm(l.name)} ${l.over.display}`).join(", ")}.` : "No weekly line went over.");
  } else {
    head.push(`Last week, ${day(weekStart)} to ${day(weekEnd)}: no weekly amount is set.`);
  }
  const wins = f.wins.filter((w) => w.kind !== "debt_down").map((w) => winText(w, nm));
  const second: string[] = [];
  if (f.wins.length === 0) second.push("No wins last week.");
  else if (wins.length > 0) second.push(`Wins: ${wins.join(". ")}.`);
  if (debtDownM) second.push(`Debt is ${debtDownM.display} lower than a week ago.${paid ? ` ${paid.display} paid.` : ""}`);
  else if (debtUp) second.push(`Debt is ${debtUp.display} higher than a week ago.`);
  else if (f.debt.setChanged && paid) second.push(`${paid.display} paid on debt.`);
  const lastLine = plan && f.plan ? `Next week: ${f.plan.kind === "line_overshoot" ? `keep ${nm(f.plan.name)} to its amount` : `cut ${nm(f.plan.name)}`}, ${plan.monthly.display} a month.${plan.monthsSooner ? ` Debt-free ${plural(plan.monthsSooner, "month", "months")} sooner.` : ""}` : null;
  return done([out], [head.join(" "), second.join(" "), ...(lastLine ? [lastLine] : [])].filter((x) => x.trim() !== ""));
}

// ── the door ─────────────────────────────────────────────────────────────────────────────────────────────────

export async function answerConsult(ctx: AskContext, question: string): Promise<FixedAnswer | null> {
  const c = classify(question);
  if (!c) return null;
  switch (c.kind) {
    case "refuse":
      return done([], [REFUSAL_LINE]);
    case "scope":
      return done([], [WHAT_IF_SCOPE_LINE]);
    case "afford":
      return affordAnswer(ctx, c, question);
    case "what_if":
      return whatIfAnswer(ctx, c, question);
    case "pay_first":
      return payFirstAnswer(ctx);
    case "week_review":
      return weekReviewAnswer(ctx);
  }
}

export type { Money };
