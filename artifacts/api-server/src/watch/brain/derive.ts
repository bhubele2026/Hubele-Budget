import { envelopeRow, wholePercent } from "@workspace/avalanche-core";
import { fit, median, monthWords, ordinal, plural, say, tidyName, WEEKDAYS } from "./format";
import type { BrainData, Fact, WeekSpend } from "./types";

// (Watch W6) THE DERIVATIONS. Each is a pure function of the loaded data and returns a fact or nothing; each states
// the least history it will speak from, and below it returns null (never a guess). A figure inside a fact is one the
// loader took from the function the owning page calls (`load.ts` names each); the sentence is composed here.
//
//   MIN_WEEKS   a "usual week" needs this many full weeks that had spending in them
//   MIN_DEPOSITS a paycheck is "usual" after this many matched deposits

export const MIN_WEEKS = 6;
export const MIN_DEPOSITS = 3;
export const MIN_STORE_DAYS = 28;
export const MIN_CARD_DAYS = 14;
export const MIN_LOW_MONTHS = 2;
export const MIN_LOW_DAYS = 20;

export type Deriver = (d: BrainData) => Fact | Fact[] | null;

const presentWeeks = (d: BrainData): WeekSpend[] => d.weeks.filter((w) => w.present);
const enoughWeeks = (d: BrainData): WeekSpend[] | null => {
  const w = presentWeeks(d);
  return w.length >= MIN_WEEKS ? w : null;
};

function joinWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

// people: the household's members. Minimum: the household itself (one member). Names are first names from Clerk (the
// one source the app uses); when the server could not read them, only the count is stored.
export const peopleFact: Deriver = (d) => {
  const n = d.members.count;
  if (n < 1) return null;
  const names = d.members.firstNames && d.members.firstNames.length === n ? d.members.firstNames : null;
  const statement = names ? `${joinWords(names)} ${n === 1 ? "uses" : "use"} this budget.` : `${plural(n, "person", "people")} use${n === 1 ? "s" : ""} this budget.`;
  return { key: "people.members", topic: "people", statement, keyFigure: null, shape: names ? names.join(",") : String(n), data: { count: n, firstNames: names } };
};

const FREQUENCY_WORDS: Record<string, string> = {
  weekly: "every week",
  biweekly: "every two weeks",
  semimonthly: "twice a month",
  monthly: "every month",
  quarterly: "every three months",
  annual: "once a year",
};

// income: one fact per planned paycheck, from the planned income items (the Bills page's list) and their matched
// deposits (forecast resolutions). Minimum: MIN_DEPOSITS matched deposits.
export const incomeFacts: Deriver = (d) => {
  if (!d.income) return null;
  const out: Fact[] = [];
  for (const it of d.income.items) {
    const say_ = FREQUENCY_WORDS[it.frequency];
    if (!say_ || it.deposits.length < MIN_DEPOSITS) continue;
    const usual = median(it.deposits.map((x) => x.cents));
    if (usual <= 0) continue;
    let when = "";
    let weekday: number | null = null;
    let dayOfMonth: number | null = null;
    if (it.frequency === "weekly" || it.frequency === "biweekly") {
      const counts = new Array<number>(7).fill(0);
      for (const x of it.deposits) counts[new Date(`${x.date}T00:00:00Z`).getUTCDay()]! += 1;
      const best = counts.indexOf(Math.max(...counts));
      if ((counts[best] ?? 0) * 2 >= it.deposits.length) {
        weekday = best;
        when = `, usually on ${WEEKDAYS[best]}`;
      }
    } else if (it.frequency === "monthly") {
      dayOfMonth = median(it.deposits.map((x) => Number(x.date.slice(8, 10))));
      when = `, usually around the ${ordinal(dayOfMonth)}`;
    }
    out.push({
      key: `income.item:${it.id}`,
      topic: "income",
      statement: fit(`${tidyName(it.name)} lands ${say_}${when}, about ${say(usual)}.`),
      keyFigure: usual,
      shape: `${it.frequency}:${weekday ?? dayOfMonth ?? "-"}`,
      data: { itemId: it.id, frequency: it.frequency, usualCents: usual, plannedCents: it.plannedCents, weekday, dayOfMonth, deposits: it.deposits.length },
    });
  }
  return out;
};

// income.monthly: what the planned paychecks add up to in a month (the Bills page's monthly income). Minimum: one.
export const monthlyIncomeFact: Deriver = (d) => {
  const c = d.income?.monthlyCents ?? 0;
  if (c <= 0) return null;
  return { key: "income.monthly", topic: "income", statement: `Planned paychecks add up to about ${say(c)} a month.`, keyFigure: c, shape: "monthly", data: { monthlyCents: c } };
};

// bills: how many, what they add up to, the three largest (the Bills page's own summary rows).
export const billsFact: Deriver = (d) => {
  const rows = d.bills?.rows ?? [];
  if (!d.bills || rows.length === 0) return null;
  const top = [...rows].sort((a, b) => b.monthlyCents - a.monthlyCents || a.name.localeCompare(b.name)).slice(0, 3);
  const largest = top.map((r) => `${tidyName(r.name, 28)} ${say(r.monthlyCents)}`).join(", ");
  return {
    key: "bills.summary",
    topic: "bills",
    statement: fit(`${plural(rows.length, "planned bill")} add up to ${say(d.bills.monthlyCents)} a month. Largest: ${largest}.`),
    keyFigure: d.bills.monthlyCents,
    shape: top[0]!.id,
    data: { count: rows.length, monthlyCents: d.bills.monthlyCents, largest: top.map((r) => ({ itemId: r.id, name: tidyName(r.name, 60), monthlyCents: r.monthlyCents })) },
  };
};

// bills.heaviest: which part of the month carries the most dated bills. Minimum: three bills with a day of the month.
export const billsHeaviestFact: Deriver = (d) => {
  const dated = (d.bills?.rows ?? []).filter((r) => r.dayOfMonth !== null && r.monthlyCents > 0);
  if (dated.length < 3) return null;
  const parts = [
    { label: "days 1 to 10", cents: 0 },
    { label: "days 11 to 20", cents: 0 },
    { label: "days 21 to 31", cents: 0 },
  ];
  for (const r of dated) parts[r.dayOfMonth! <= 10 ? 0 : r.dayOfMonth! <= 20 ? 1 : 2]!.cents += r.monthlyCents;
  const best = parts.reduce((bi, p, i) => (p.cents > parts[bi]!.cents ? i : bi), 0);
  return {
    key: "bills.heaviest",
    topic: "bills",
    statement: `The month's dated bills weigh most on ${parts[best]!.label}: ${say(parts[best]!.cents)}.`,
    keyFigure: parts[best]!.cents,
    shape: String(best),
    data: { part: best, partCents: parts.map((p) => p.cents), dated: dated.length },
  };
};

// weekly.total: the weekly budget and how many lines split it (`loadWeeklySplit`). Minimum: a valid split.
export const weeklyTotalFact: Deriver = (d) => {
  const w = d.weekly;
  if (!w || !w.valid || !w.amountCents || w.amountCents <= 0 || w.lines.length === 0) return null;
  return {
    key: "weekly.total",
    topic: "spending",
    statement: `The weekly budget is ${say(w.amountCents)}, split over ${plural(w.lines.length, "line")}.`,
    keyFigure: w.amountCents,
    shape: String(w.lines.length),
    data: { weeklyCents: w.amountCents, lines: w.lines.length },
  };
};

// weekly.line: for each line, the usual week's spend (the median of the last full weeks, spending facts by category)
// and how many of those weeks ended over (`envelopeRow`, the Overview card's rule). Minimum: MIN_WEEKS weeks.
export const weeklyLineFacts: Deriver = (d) => {
  const w = d.weekly;
  const weeks = enoughWeeks(d);
  if (!w || !w.valid || !weeks) return null;
  const out: Fact[] = [];
  for (const l of w.lines) {
    const spent = weeks.map((x) => x.byCategory[l.categoryId] ?? 0);
    const typical = median(spent);
    const over = spent.filter((c) => envelopeRow({ id: l.categoryId, name: l.name, group: "everyday", plan: l.cents / 100, spent: c / 100, weekly: true }).over > 0).length;
    const name = tidyName(l.name);
    // A line that usually spends nothing says so; the verb agrees with the name ("Groceries runs", "Gas and tolls run").
    const statement =
      typical === 0
        ? `${name}: nothing most weeks; ${over === 0 ? "not over in any" : `over in ${over}`} of the last ${weeks.length}.`
        : `${name} usually ${/(\band\b|&|\+)/i.test(name) ? "run" : "runs"} ${say(typical)} a week; ${over === 0 ? `not over in any of the last ${weeks.length} weeks.` : `over in ${over} of the last ${weeks.length} weeks.`}`;
    out.push({
      key: `weekly.line:${l.categoryId}`,
      topic: "spending",
      statement: fit(statement),
      keyFigure: typical,
      shape: "line",
      data: { categoryId: l.categoryId, lineCents: l.cents, typicalCents: typical, weeksOver: over, weeks: weeks.length },
    });
  }
  return out;
};

// habits: which weekday carries the most spending, the weekend share, the usual number of charges a week.
// All from the same full weeks (spending facts per week). Minimum: MIN_WEEKS weeks.
export const habitFacts: Deriver = (d) => {
  const weeks = enoughWeeks(d);
  if (!weeks) return null;
  const dow = new Array<number>(7).fill(0);
  for (const w of weeks) for (let i = 0; i < 7; i++) dow[i]! += w.dow[i] ?? 0;
  const total = dow.reduce((s, c) => s + c, 0);
  if (total <= 0) return null;
  const out: Fact[] = [];
  const top = dow.indexOf(Math.max(...dow));
  out.push({
    key: "habits.weekday",
    topic: "habits",
    statement: `Most spending lands on ${WEEKDAYS[top]} (last ${weeks.length} weeks).`,
    keyFigure: null,
    shape: String(top),
    data: { weekday: top, weekdayCents: dow, weeks: weeks.length },
  });
  const weekendBp = Math.round(((dow[0]! + dow[6]!) / total) * 10000);
  out.push({
    key: "habits.weekend",
    topic: "habits",
    statement: `About ${wholePercent(weekendBp / 100)}% of weekly spending lands on the weekend.`,
    keyFigure: weekendBp,
    shape: "weekend",
    data: { weekendBp, weeks: weeks.length },
  });
  const charges = median(weeks.map((w) => w.charges));
  if (charges > 0) {
    out.push({
      key: "habits.charges",
      topic: "habits",
      statement: `A usual week has about ${charges} charges.`,
      keyFigure: charges,
      shape: "charges",
      data: { chargesPerWeek: charges, weeks: weeks.length },
    });
  }
  return out;
};

// stores: the five stores with the most spending in the last 90 days (spending facts' merchants, the app's own
// merchant names). Minimum: MIN_STORE_DAYS days of history and three stores.
export const storesFact: Deriver = (d) => {
  const s = d.stores;
  if (!s || s.daysCovered < MIN_STORE_DAYS || s.rows.length < 3) return null;
  const top = s.rows.slice(0, 5);
  let parts = top.map((r) => `${tidyName(r.name, 28)} ${say(r.cents)} (${plural(r.visits, "visit")})`);
  const head = `Top stores, last ${s.daysCovered} days: `;
  while (parts.length > 1 && `${head}${parts.join(", ")}.`.length > 240) parts = parts.slice(0, -1);
  return {
    key: "stores.top",
    topic: "stores",
    statement: fit(`${head}${parts.join(", ")}.`),
    keyFigure: top.reduce((t, r) => t + r.cents, 0),
    shape: top[0]!.signature,
    data: { days: s.daysCovered, stores: top.map((r) => ({ name: tidyName(r.name, 60), signature: r.signature, cents: r.cents, visits: r.visits })) },
  };
};

// subs: the planned subscriptions (Bills page items of the subscription kind) and the repeat charges on no plan.
export const subscriptionFacts: Deriver = (d) => {
  const out: Fact[] = [];
  const subs = (d.bills?.rows ?? []).filter((r) => r.kind === "subscription" && r.monthlyCents > 0);
  if (subs.length > 0) {
    const total = subs.reduce((t, r) => t + r.monthlyCents, 0);
    const big = [...subs].sort((a, b) => b.monthlyCents - a.monthlyCents || a.name.localeCompare(b.name))[0]!;
    out.push({
      key: "subs.planned",
      topic: "bills",
      statement: fit(`${plural(subs.length, "subscription")} cost ${say(total)} a month; the largest is ${tidyName(big.name, 30)} at ${say(big.monthlyCents)}.`),
      keyFigure: total,
      shape: big.id,
      data: { count: subs.length, monthlyCents: total, largestItemId: big.id, largestCents: big.monthlyCents },
    });
  }
  const rep = d.repeats?.merchants ?? [];
  if (rep.length > 0) {
    const total = rep.reduce((t, r) => t + r.cents, 0);
    out.push({
      key: "subs.repeats",
      topic: "bills",
      statement: `${plural(rep.length, "repeat charge")} on no plan, about ${say(total)} a month.`,
      keyFigure: total,
      shape: String(rep.length),
      data: { count: rep.length, monthlyCents: total },
    });
  }
  return out;
};

// debts: how many, the total and each balance as the Debt page shows them, the debt the plan pays now, the percent
// paid, and the plan's own headline. Minimum: one active debt that owes something.
export const debtFacts: Deriver = (d) => {
  const debts = d.debts;
  if (!debts) return null;
  const live = debts.rows.filter((r) => r.active && r.balanceCents > 0);
  if (live.length === 0) return null;
  const out: Fact[] = [];
  const pct = debts.payoffPct === null ? null : wholePercent(debts.payoffPct);
  out.push({
    key: "debts.summary",
    topic: "debts",
    statement: `${plural(live.length, "debt")}, ${say(debts.totalCents)} owed${pct === null ? "" : `; ${pct}% paid off`}.`,
    keyFigure: debts.totalCents,
    shape: String(live.length),
    data: { count: live.length, totalCents: debts.totalCents, payoffPct: pct },
  });
  for (const r of live) {
    out.push({
      key: `debts.debt:${r.id}`,
      topic: "debts",
      statement: fit(`${tidyName(r.name)}: ${say(r.balanceCents)} at ${(r.apr * 100).toFixed(2)}%.`),
      keyFigure: r.balanceCents,
      shape: "debt",
      data: { debtId: r.id, balanceCents: r.balanceCents, aprBp: Math.round(r.apr * 10000) },
    });
  }
  if (debts.target) {
    out.push({
      key: "debts.target",
      topic: "debts",
      statement: fit(`The plan is paying ${tidyName(debts.target.name)} first.`),
      keyFigure: null,
      shape: debts.target.id,
      data: { debtId: debts.target.id },
    });
  }
  const plan = debts.plan;
  if (plan?.debtFreeMonth) {
    out.push({
      key: "debts.horizon",
      topic: "debts",
      statement: `At this pace the debts are gone by ${monthWords(plan.debtFreeMonth)}${plan.interestLeftCents !== null ? `, with about ${say(plan.interestLeftCents)} of interest left` : ""}.`,
      keyFigure: plan.interestLeftCents,
      shape: plan.debtFreeMonth,
      data: { debtFreeMonth: plan.debtFreeMonth, interestLeftCents: plan.interestLeftCents, extraMonthlyCents: plan.monthlyExtraCents },
    });
  }
  if (plan && plan.planMonthlyCents !== null && plan.planMonthlyCents > 0 && plan.paidMtdCents !== null) {
    out.push({
      key: "debts.month",
      topic: "debts",
      statement: `This month's plan payment is ${say(plan.planMonthlyCents)}; ${say(plan.paidMtdCents)} is paid so far.`,
      keyFigure: plan.planMonthlyCents,
      shape: "month",
      data: { planMonthlyCents: plan.planMonthlyCents, paidMtdCents: plan.paidMtdCents },
    });
  }
  return out;
};

// cash.cushion: the cash cushion the forecast keeps (the cash signal's `cashBuffer`).
export const cushionFact: Deriver = (d) => {
  const c = d.cash?.cushionCents ?? 0;
  if (c <= 0) return null;
  return { key: "cash.cushion", topic: "savings", statement: `The cash cushion is ${say(c)}.`, keyFigure: c, shape: "cushion", data: { cushionCents: c } };
};

// cash.low: where checking usually bottoms out in a month, from the daily record. Minimum: MIN_LOW_MONTHS months with
// MIN_LOW_DAYS recorded days each.
export const lowPointFact: Deriver = (d) => {
  const months = (d.cash?.lows ?? []).filter((m) => m.days >= MIN_LOW_DAYS);
  if (months.length < MIN_LOW_MONTHS) return null;
  const low = median(months.map((m) => m.lowCents));
  const day = median(months.map((m) => m.dayOfMonth));
  return {
    key: "cash.low",
    topic: "savings",
    statement: `Checking usually dips to about ${say(low)}, around the ${ordinal(day)} of the month.`,
    keyFigure: low,
    shape: "low",
    data: { lowCents: low, dayOfMonth: day, months: months.length },
  };
};

// savings: what is held and what each paycheck adds (the spine's `savings` read).
export const savingsFacts: Deriver = (d) => {
  const s = d.savings;
  if (!s) return null;
  const out: Fact[] = [];
  if (s.heldCents > 0) {
    out.push({ key: "savings.held", topic: "savings", statement: fit(`${say(s.heldCents)} is held for ${tidyName(s.name)}.`), keyFigure: s.heldCents, shape: "held", data: { heldCents: s.heldCents } });
  }
  if (s.perPaycheckCents > 0) {
    out.push({ key: "savings.rate", topic: "savings", statement: fit(`Each paycheck adds ${say(s.perPaycheckCents)} to ${tidyName(s.name)}.`), keyFigure: s.perPaycheckCents, shape: "rate", data: { perPaycheckCents: s.perPaycheckCents } });
  }
  return out;
};

// cards: the card with the most new spending in the last 30 days (the debt snapshots' own new-charges).
export const cardFact: Deriver = (d) => {
  const c = d.cards;
  if (!c || c.days < MIN_CARD_DAYS) return null;
  const top = [...c.rows].sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name))[0];
  if (!top || top.cents <= 0) return null;
  return {
    key: "cards.top",
    topic: "spending",
    statement: fit(`${tidyName(top.name)} carried the most new spending in the last 30 days: ${say(top.cents)}.`),
    keyFigure: top.cents,
    shape: top.debtId,
    data: { debtId: top.debtId, newChargesCents: top.cents },
  };
};

// trend: total spending for the last three full months (spending facts, month by month). Minimum: three months.
export const trendFact: Deriver = (d) => {
  if (d.months.length < 3) return null;
  const m = d.months.slice(-3);
  const last = m[2]!;
  return {
    key: "trend.months",
    topic: "spending",
    statement: `Spending by month: ${m.map((x) => `${monthWords(x.month).slice(0, 3)} ${say(x.totalCents)}`).join(", ")}.`,
    keyFigure: last.totalCents,
    shape: "trend",
    data: { months: m.map((x) => ({ month: x.month, totalCents: x.totalCents })) },
  };
};

export const DERIVERS: ReadonlyArray<{ name: string; derive: Deriver }> = [
  { name: "people", derive: peopleFact },
  { name: "income", derive: incomeFacts },
  { name: "income.monthly", derive: monthlyIncomeFact },
  { name: "bills", derive: billsFact },
  { name: "bills.heaviest", derive: billsHeaviestFact },
  { name: "weekly.total", derive: weeklyTotalFact },
  { name: "weekly.line", derive: weeklyLineFacts },
  { name: "habits", derive: habitFacts },
  { name: "stores", derive: storesFact },
  { name: "subscriptions", derive: subscriptionFacts },
  { name: "debts", derive: debtFacts },
  { name: "cash.cushion", derive: cushionFact },
  { name: "cash.low", derive: lowPointFact },
  { name: "savings", derive: savingsFacts },
  { name: "cards", derive: cardFact },
  { name: "trend", derive: trendFact },
];

/** Every fact the data supports, in a stable order; duplicates by key are dropped (first wins). */
export function deriveAll(d: BrainData): Fact[] {
  const seen = new Set<string>();
  const out: Fact[] = [];
  for (const { derive } of DERIVERS) {
    const r = derive(d);
    for (const f of r === null ? [] : Array.isArray(r) ? r : [r]) {
      if (seen.has(f.key)) continue;
      seen.add(f.key);
      out.push(f);
    }
  }
  return out;
}
