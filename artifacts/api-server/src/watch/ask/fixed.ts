import { addDaysISO, householdTodayISO } from "../../lib/householdClock";
import { weekEndFor, weekStartFor } from "../../lib/cashSignal";
import { todayDate } from "../../lib/billsSummary";
import {
  bills,
  budgetMonth,
  cash,
  debts,
  repeatCharges,
  storeSpend,
  weekStanding,
  type AskContext,
  type BudgetMonth,
  type ToolResult,
  type WeekStanding,
} from "./tools";
import { maskName, type ToolOut } from "./figures";
import { answerConsult } from "../consult/answer";

/** A name as printed: digit runs of 3 or more hidden, the same form the guard cuts names out in. */
const nm = maskName;

// (W5) THE FIXED-QUESTION ANSWERER: no model. A small keyword matcher picks one
// of a handful of questions; the answer is fixed wording filled by code from the
// same tools the model reads. Used when AI is off, capped out, or the model's
// answer failed the figure guard.

export const FIXED_FALLBACK =
  "H2 can answer that once AI is switched on. It can tell you now: what is left this week, what is over, bills, subscriptions, debt, cash.";
export const UNRELIABLE = "H2 could not answer that reliably.";

export type Intent =
  | "store"
  | "debt_free"
  | "debt_total"
  | "subscriptions"
  | "bills"
  | "cash"
  | "over"
  | "line"
  | "week"
  | "consult";

export interface FixedAnswer {
  /** Words the member typed (a store) that the answer echoes: code-written text, allowed through the guard on the fixed path only. */
  userNames?: string[];
  intent: Intent;
  answer: string;
  outs: ToolOut[];
  tools: string[];
}

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9$]+/g, " ").trim();
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Dec 28" */
const day = (iso: string): string => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
/** "Mar 2027" */
const monthYear = (ym: string): string => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

const STORE_VERB = /\b(spend|spent|spending|charge|charges|charged|much|paid|pay|bought|buy|purchases?)\b/;

/** Which period a store question names, as an inclusive range. */
function storePeriod(q: string, today: string): { from: string; to: string; label: string } {
  const n = norm(q);
  if (/\blast month\b/.test(n)) {
    const first = `${today.slice(0, 7)}-01`;
    const to = addDaysISO(first, -1);
    return { from: `${to.slice(0, 7)}-01`, to, label: "last month" };
  }
  if (/\bthis week\b/.test(n)) return { from: weekStartFor(todayDate()), to: today, label: "this week" };
  if (/\btoday\b/.test(n)) return { from: today, to: today, label: "today" };
  if (/\bthis year\b/.test(n)) return { from: `${today.slice(0, 4)}-01-01`, to: today, label: "this year" };
  return { from: `${today.slice(0, 7)}-01`, to: today, label: "this month" };
}

/** The store words after "at" (or "from"), without a trailing period word. */
export function storeFrom(question: string): string | null {
  if (!STORE_VERB.test(norm(question))) return null;
  const m = /\b(?:at|from|on)\s+(.+?)\s*\??$/i.exec(question.trim());
  if (!m) return null;
  const store = m[1]!
    .replace(/\s+(?:this|last)\s+(?:month|week|year)\b.*$/i, "")
    .replace(/\s+(?:today|so far|lately|recently|in total|all together)\b.*$/i, "")
    .replace(/^(?:the|my|our)\s+/i, "")
    .replace(/["'`]/g, "")
    .trim();
  return store.length >= 2 && store.length <= 60 ? store : null;
}

function detect(question: string): Intent | null {
  const n = norm(question);
  if (storeFrom(question)) return "store";
  if (/\bdebt free\b|\bpaid off\b|\bpay off\b|\bpayoff\b|\bout of debt\b/.test(n)) return "debt_free";
  if (/\bdebts?\b|\bowe\b|\bowed\b/.test(n)) return "debt_total";
  if (/subscriptions?|repeat charges?|recurring|every month|monthly charges?/.test(n)) return "subscriptions";
  if (/\bbills?\b|\bdue\b|\blate\b|\boverdue\b|\bupcoming\b/.test(n)) return "bills";
  if (/\bcash\b|low point|\blowest\b|\bchecking\b|bank balance|account balance|\bcushion\b|run out of money|run low|running low|short on money|enough money/.test(n)) return "cash";
  if (/\bover\b|overspen|overbudget|\bblew\b|\bbusted\b/.test(n)) return "over";
  if (/\bleft\b|remain|\bthis week\b|how are we|how we|how am i|\bdoing\b|\bstatus\b|\bbudget\b/.test(n)) return "week";
  return null;
}

function weekLines(w: WeekStanding): string[] {
  if (!w.weekly) return [];
  return [...w.weekly.lines]
    .sort((a, c) => c.over.cents - a.over.cents || a.left.cents - c.left.cents || a.name.localeCompare(c.name))
    .slice(0, 4)
    .map((l) =>
      l.over.cents > 0
        ? `${nm(l.name)}: over by ${l.over.display} of ${l.amount.display}.`
        : `${nm(l.name)}: ${l.left.display} left of ${l.amount.display}.`,
    );
}

function weekText(w: WeekStanding): string[] {
  if (!w.weekly) return [`Spent ${w.allSpendingThisWeek.display} this week. No weekly amount is set.`];
  const head =
    w.weekly.over.cents > 0
      ? `Over by ${w.weekly.over.display} this week: spent ${w.weekly.spent.display} of ${w.weekly.amount.display}.`
      : `${w.weekly.left.display} left this week of ${w.weekly.amount.display}. Spent ${w.weekly.spent.display}.`;
  return [head, ...weekLines(w)];
}

function monthOverLine(m: BudgetMonth): string {
  if (m.overCount === 0) return "Nothing is over this month.";
  return `This month: ${plural(m.overCount, "line is", "lines are")} over, ${m.overTotal.display} in all.`;
}

function monthOverList(m: BudgetMonth): string[] {
  const over = m.lines.filter((l) => l.over.cents > 0).slice(0, 5);
  if (over.length === 0) return ["Nothing is over this month."];
  return [
    `Over this month: ${over.map((l) => `${nm(l.name)} ${l.over.display}`).join(", ")}.`,
    `${m.overTotal.display} over in all, ${plural(m.overCount, "line", "lines")}. Spent ${m.spent.display} of ${m.plan.display} planned.`,
  ];
}

/** The longest household line name the question mentions. */
function namedLine(question: string, names: readonly string[]): string | null {
  const n = ` ${norm(question)} `;
  let best: string | null = null;
  for (const name of names) {
    const nn = norm(name);
    if (nn.length < 3) continue;
    if (n.includes(` ${nn} `) || n.includes(` ${nn}s `) || (nn.endsWith("s") && n.includes(` ${nn.slice(0, -1)} `))) {
      if (!best || nn.length > norm(best).length) best = name;
    }
  }
  return best;
}

export async function answerFixed(ctx: AskContext, question: string): Promise<FixedAnswer | null> {
  const today = householdTodayISO();
  const outs: ToolOut[] = [];
  const tools: string[] = [];
  const use = <T,>(r: ToolResult<T>): T => {
    outs.push(r.out);
    tools.push(r.out.tool);
    return r.raw;
  };
  const userNames: string[] = [];
  const done = (intent: Intent, lines: string[]): FixedAnswer => ({ intent, answer: lines.join("\n"), outs, tools, userNames });

  // (W7) The consultant's questions (afford, what-if, which debt first, the week review, the refusal) come first.
  const consulted = await answerConsult(ctx, question);
  if (consulted) return consulted;

  let intent = detect(question);

  // A household line named in the question ("how are we doing on dining") beats the generic week answer.
  if (intent === "week" || intent === "over" || intent === null) {
    const w = use(await weekStanding(ctx));
    const m = use(await budgetMonth(ctx, {}));
    const names = [...(w.weekly?.lines.map((l) => l.name) ?? []), ...m.lines.map((l) => l.name)];
    const hit = intent === "over" && !/\b(on|for|with)\b/.test(norm(question)) ? null : namedLine(question, names);
    if (hit) {
      const lines: string[] = [];
      const wl = w.weekly?.lines.find((l) => l.name === hit);
      if (wl) {
        lines.push(
          wl.over.cents > 0
            ? `${nm(wl.name)} this week: over by ${wl.over.display} of ${wl.amount.display}.`
            : `${nm(wl.name)} this week: ${wl.left.display} left of ${wl.amount.display}. Spent ${wl.spent.display}.`,
        );
      }
      const ml = m.lines.find((l) => l.name === hit);
      if (ml) {
        lines.push(
          ml.noBudget
            ? `${nm(ml.name)} this month: spent ${ml.spent.display}, no budget set.`
            : ml.over.cents > 0
              ? `${nm(ml.name)} this month: over by ${ml.over.display}. Spent ${ml.spent.display} of ${ml.plan.display}.`
              : `${nm(ml.name)} this month: ${ml.left.display} left. Spent ${ml.spent.display} of ${ml.plan.display}.`,
        );
      }
      return done("line", lines);
    }
    if (intent === null) return null;
    if (intent === "over") return done("over", monthOverList(m));
    return done("week", [...weekText(w), monthOverLine(m)].slice(0, 6));
  }

  switch (intent) {
    case "store": {
      const store = storeFrom(question)!;
      userNames.push(maskName(store));
      const p = storePeriod(question, today);
      const r = await storeSpend(ctx, { store, from: p.from, to: p.to });
      if (typeof r === "string") return null;
      const s = use(r);
      if (s.count === 0) return done("store", [`No charges at ${maskName(store)} ${p.label}.`]);
      return done("store", [
        `${s.total.display} at ${maskName(store)} ${p.label}, ${plural(s.count, "charge", "charges")}.`,
        ...(s.truncated ? [`Only the most recent ${s.rows} charges could be read; the total covers those.`] : []),
        ...s.recent.slice(0, 3).map((c) => `${day(c.date)}: ${c.amount.display}`),
      ]);
    }
    case "debt_free": {
      const d = use(await debts(ctx));
      const { earliestMonth: e, latestMonth: l } = d.debtFree;
      const lines: string[] = [];
      if (!e) lines.push("H2 cannot place a debt-free month yet.");
      else if (!l) lines.push(`Debt-free as early as ${monthYear(e)}. The latest case never finishes.`);
      else if (e === l) lines.push(`Debt-free in ${monthYear(e)}.`);
      else lines.push(`Debt-free between ${monthYear(e)} and ${monthYear(l)}.`);
      lines.push(`Paid this month: ${d.paidThisMonth.display}. The plan has ${d.plannedRestOfMonth.display} more by month end.`);
      return done("debt_free", lines);
    }
    case "debt_total": {
      const d = use(await debts(ctx));
      const lines = [`${d.total.display} owed across ${plural(d.debtCount, "debt", "debts")}.`];
      if (d.payoffPct !== null) lines[0] = `${d.total.display} owed across ${plural(d.debtCount, "debt", "debts")}, ${d.payoffPct}% paid off.`;
      lines.push(...d.debts.slice(0, 3).map((x) => `${nm(x.name)}: ${x.balance.display}`));
      return done("debt_total", lines);
    }
    case "subscriptions": {
      const r = use(await repeatCharges(ctx));
      const lines = [`Planned bills run ${r.plannedMonthly.display} a month.`];
      if (r.planned.length > 0) lines.push(`Biggest: ${r.planned.slice(0, 3).map((p) => `${nm(p.name)} ${p.monthly.display}`).join(", ")}.`);
      lines.push(
        r.repeats.length > 0
          ? `Repeat charges: ${r.repeats.slice(0, 4).map((x) => `${nm(x.merchant)} ${x.amount.display}`).join(", ")}.`
          : "No repeat charges found beyond the plan.",
      );
      if (r.truncated) lines.push(`Based on the most recent ${r.rows} charges; the lists are cut.`);
      return done("subscriptions", lines);
    }
    case "bills": {
      const b = use(await bills(ctx));
      const lines: string[] = [];
      lines.push(b.nextBill ? `Next bill: ${nm(b.nextBill.name)} ${b.nextBill.amount.display} on ${day(b.nextBill.dueDate)}.` : "No bill is coming up.");
      if (b.nextBill) lines.push(`${plural(b.dueThisMonth, "bill", "bills")} still due this month.`);
      lines.push(
        b.late.length > 0
          ? `Late: ${b.late.slice(0, 4).map((l) => `${nm(l.name)}${l.planned ? ` ${l.planned.display}` : ""} (due ${day(l.dueDate)})`).join(", ")}.`
          : "Nothing is late.",
      );
      return done("bills", lines);
    }
    case "cash": {
      const c = use(await cash(ctx));
      const lines: string[] = [];
      lines.push(c.bankBalance ? `Checking is ${c.bankBalance.display}${c.balanceAsOf ? ` as of ${day(c.balanceAsOf)}` : ""}.` : "No bank balance is on file.");
      lines.push(
        c.lowPointDate
          ? c.lowPoint.cents < c.buffer.cents
            ? `Lowest point ${c.lowPoint.display} on ${day(c.lowPointDate)}, under the ${c.buffer.display} buffer.`
            : c.cushion.cents === 0
              ? `Lowest point ${c.lowPoint.display} on ${day(c.lowPointDate)}, right at the ${c.buffer.display} buffer.`
              : `Lowest point ${c.lowPoint.display} on ${day(c.lowPointDate)}, ${c.cushion.display} above the ${c.buffer.display} buffer.`
          : `Lowest point ${c.lowPoint.display}. The buffer is ${c.buffer.display}.`,
      );
      return done("cash", lines);
    }
    default:
      return null;
  }
}
