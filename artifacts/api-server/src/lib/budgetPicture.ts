import {
  addDaysISO,
  budgetGroupsOf,
  envelopeRow,
  groupOfLine,
  monthBounds,
  weekBounds,
  weeklyCategoryIdsOf,
  type MonthLineLike,
} from "@workspace/avalanche-core";
import { buildBudgetMonthView } from "../routes/budget";
import { buildSpendingFacts, TRACKING_START } from "./spendingFacts";
import { loadWeeklySplit } from "./weeklySplitStore";
import { householdTodayISO } from "./householdClock";
import { AVALANCHE_PAYMENT_NAME } from "./avalanchePaymentCategory";

// ⭐ THE BUDGET PAGE'S "PICTURE" CARD: one read-only answer for four graphs (funnel, river, boxes, calendar).
// Nothing here is a second way to count anything. Every figure is read from the function the owning page already
// calls: the Budget month view (`buildBudgetMonthView`: lines, plan source, income), the weekly split store, and the
// spending facts the spine's week uses (`buildSpendingFacts`). This file only arranges them. No write, no Plaid call.
//
//   take-home    = the month view's own income bucket (`planBySource.income`): the lines the Budget page calls
//                  income. Income-looking deposits filed elsewhere (Savings) and anything excluded from the budget are
//                  not income lines, so they never appear.
//   funnel       = the month's PLAN in the BUDGET PAGE'S OWN groups (Bills, Everyday, Debt payments; the debt group is drawn as
//                  two layers: card and loan minimums, and the extra payment). The weekly lines are Everyday lines, exactly as
//                  the Budget page files them; every expense line is in a layer. Their plans add up to the Budget header's plan
//                  (`summary.expenses.budget`), paid adds up to its spent, and left over is take-home less what the month takes
//                  (each line: the larger of its plan and what was paid; in a month that has ENDED, what was really paid).
//   calendar     = each day's spend in the weekly spending lines, and each Sun to Sat week's total (the spine's week:
//                  `buildSpendingFacts` by category) against the weekly amount.

const num = (v: string | number | null | undefined): number => (v === null || v === undefined ? 0 : Number(v) || 0);
const cents = (n: number): number => Math.round(n * 100);
const d2 = (c: number): string => (c / 100).toFixed(2);

/**
 * A line's group is the Budget page's own (`budgetGroupsOf`, avalanche-core: Bills, Everyday with the weekly lines in it, Debt
 * payments), so the River's groups, the Funnel's layers and By group sort a line the same way. Pinned by the picture test.
 */
export type PictureGroup = "everyday" | "bills" | "cards" | "income";

export type PictureLine = {
  categoryId: string;
  name: string;
  kind: string;
  groupName: string;
  sourceKind: string;
  planSource: string;
  /** The Budget page's own group for the line (Bills, Everyday, Debt payments as "cards"): the River's group, the Funnel's layer. */
  group: PictureGroup;
  plan: string;
  actual: string;
  /** (card paid) Card payments the Budget left out of this line; in no total. */
  cardPaid: string;
  /** spent - plan when positive (the one over rule), "0.00" otherwise. */
  over: string;
  noBudget: boolean;
  weekly: boolean;
  extraToDebt: boolean;
  /** Part of the month's plan: every expense line is, as the Budget header counts it. */
  inPlan: boolean;
};

/**
 * ⭐ (click-in 2) What the weekly lines spent from `from` to `to`, net of refunds, in cents: `buildSpendingFacts` by category
 * (the spine's week). The calendar's week and day figures are built from this one function; the day rows
 * (lib/budgetDayRows.ts) read it too, so a day's rows add up to the day's figure.
 */
export async function weeklyNetCents(householdId: string, weeklyIds: ReadonlySet<string>, from: string, to: string): Promise<number> {
  const f = await buildSpendingFacts(householdId, from, to);
  return f.byCategory.reduce((t, c) => (weeklyIds.has(c.categoryId) ? t + cents(c.total) : t), 0);
}

/** The month's weekly-spending category ids, as the picture reads them (`readPictureLines`). */
export async function weeklyIdsOfMonth(ctx: { householdId: string; householdOwnerId: string; userId: string }, monthStart: string): Promise<Set<string>> {
  return (await readPictureLines(ctx, monthStart)).weeklyIds;
}

export type FunnelLayerKey = "bills" | "minimums" | "everyday" | "extra";

/**
 * The funnel layer a line is in (null: not in the plan). The ONE placing: the layers' plan and paid are added up from it,
 * and `GET /budget/picture/layer-lines` (click-in 2) lists the lines of a layer from it. A line's group is the Budget page's
 * own (weekly lines are Everyday), so a layer is a Budget group; only the debt group is split in two (minimums, extra).
 */
export const layerOf = (l: PictureLine): FunnelLayerKey | null => {
  if (!l.inPlan) return null;
  switch (l.group) {
    case "cards": return l.extraToDebt ? "extra" : "minimums";
    case "bills": return "bills";
    case "everyday": return "everyday";
    default: return null;
  }
};
/** The Budget page's group of a line, as the picture names it (`debt` is drawn as "cards"). No line is left out. */
const budgetGroupOf = (g: "bills" | "everyday" | "debt" | "income" | undefined): PictureGroup => (g === "bills" ? "bills" : g === "debt" ? "cards" : "everyday");
const ORDER: FunnelLayerKey[] = ["bills", "minimums", "everyday", "extra"];

/**
 * The month's lines as the picture reads them (and its paychecks): the Budget month view's lines, each placed by Budget's own
 * group (`budgetGroupsOf`). Shared by the picture and by `GET /budget/picture/layer-lines`, so a layer's pieces are the lines it adds up.
 */
export async function readPictureLines(
  ctx: { householdId: string; householdOwnerId: string; userId: string },
  monthStart: string,
) {
  const [view, split] = await Promise.all([
    buildBudgetMonthView(ctx, monthStart),
    loadWeeklySplit(ctx.householdId, ctx.householdOwnerId),
  ]);

  const monthLines = (view.lines ?? []) as unknown as Array<MonthLineLike & { groupName: string; sourceKind: string; cardPaidAmount: string }>;
  const weeklyIds = weeklyCategoryIdsOf(monthLines, split.itemId);
  const budgetGroups = budgetGroupsOf(monthLines, split.itemId);

  // ── lines (spending lines and plan lines; income is not an envelope) ──
  const lines: PictureLine[] = [];
  const paychecks: Array<{ categoryId: string; name: string; amount: string }> = [];
  for (const l of monthLines) {
    if (l.kind === "income" || l.planSource === "income") {
      if (cents(num(l.plannedAmount)) > 0) paychecks.push({ categoryId: l.categoryId, name: l.categoryName, amount: d2(cents(num(l.plannedAmount))) });
      continue;
    }
    const extraToDebt = l.categoryName === AVALANCHE_PAYMENT_NAME;
    const weekly = weeklyIds.has(l.categoryId);
    const row = envelopeRow({
      id: l.categoryId,
      name: l.categoryName,
      // Only the envelope rule reads this group: a debt line (planSource "debts") is never over (envelopeOver.ts).
      group: groupOfLine(l, weekly) ?? "bills",
      plan: l.plannedAmount,
      spent: l.actualAmount,
      extraToDebt,
    });
    lines.push({
      categoryId: l.categoryId,
      name: l.categoryName,
      kind: l.kind,
      groupName: l.groupName,
      sourceKind: l.sourceKind,
      planSource: l.planSource ?? "unbacked",
      group: budgetGroupOf(budgetGroups.get(l.categoryId)),
      plan: d2(cents(row.plan)),
      actual: d2(cents(row.spent)),
      cardPaid: d2(cents(num(l.cardPaidAmount))),
      over: d2(cents(row.over)),
      noBudget: row.noBudget,
      weekly,
      extraToDebt,
      inPlan: true,
    });
  }
  paychecks.sort((a, b) => cents(Number(b.amount)) - cents(Number(a.amount)) || a.name.localeCompare(b.name));

  return { view, split, lines, paychecks, weeklyIds };
}

/**
 * ⭐ The funnel: the month in layers, one per River group. Every in-plan line takes `max(plan, paid)` from the month (the plan while
 * it is at or under it, since the rest is still to be paid; what really left once it is over), on all four layers. Once the month
 * has ended (`ended`) nothing is still to be paid: a line takes `max(0, paid)`. The `leftAfter`
 * chain is take-home less each layer's take, so it foots to the spout (`leftOver`) to the cent. A layer's `over` is the Boxes'
 * line-by-line figure (never netted across the layer), so the layers' overs add up to the headline's over total.
 */
export function buildFunnel(takeHomeC: number, lines: PictureLine[], ended = false) {
  const acc = Object.fromEntries(ORDER.map((k) => [k, { planC: 0, paidC: 0, takeC: 0, overC: 0, n: 0 }])) as Record<FunnelLayerKey, { planC: number; paidC: number; takeC: number; overC: number; n: number }>;
  for (const l of lines) {
    const k = layerOf(l);
    if (!k) continue;
    const planC = cents(Number(l.plan));
    const paidC = cents(Number(l.actual));
    acc[k].planC += planC;
    acc[k].paidC += paidC;
    // ⭐ What the month takes from this line: the plan while it is at or under it (the rest is still to be paid), what was
    // really paid once it is over. Cash that left counts on the debt layers too.
    // In a month that has ended nothing more is coming: a line takes what was really paid (a refund takes nothing).
    // A card's planned minimum is met once the card itself shows payments this month that cover it (the Paid chip's figure,
    // in no total): nothing more is coming on that line, so it takes only what was filed to it.
    const metByCard = planC > 0 && cents(Number(l.cardPaid)) >= planC;
    acc[k].takeC += ended || metByCard ? Math.max(0, paidC) : Math.max(planC, paidC);
    // The Boxes' own line-by-line over (`envelopeRow`: a debt line is never over, a line with spend and no plan is over by all
    // of it), so the layers' overs add up to the headline's over total.
    acc[k].overC += cents(Number(l.over));
    acc[k].n += 1;
  }
  let running = takeHomeC;
  // The four layers always show.
  const layers = ORDER.map((key) => {
    const a = acc[key];
    running -= a.takeC;
    // A debt payment is never "over": the extra-to-debt line is a payment the household chooses, a minimum is a payment owed
    // (the one over rule, `envelopeRow`: no debt-group line is over, so neither is the minimums layer). Their take still
    // uses max(plan, paid) above.
    const overC = key === "extra" || key === "minimums" ? 0 : a.overC;
    return {
      key,
      lineCount: a.n,
      plan: d2(a.planC),
      paid: d2(a.paidC),
      over: d2(overC),
      leftAfter: d2(running),
    };
  });
  const planTotalC = ORDER.reduce((t, k) => t + acc[k].planC, 0);
  const takeTotalC = ORDER.reduce((t, k) => t + acc[k].takeC, 0);
  return {
    takeHome: d2(takeHomeC),
    layers,
    planTotal: d2(planTotalC),
    // take-home less what the month takes: the last layer's `leftAfter`, to the cent.
    leftOver: d2(takeHomeC - takeTotalC),
    toCardsAndLoans: d2(acc.minimums.planC + acc.extra.planC),
  };
}

export async function buildBudgetPicture(
  ctx: { householdId: string; householdOwnerId: string; userId: string },
  monthStart: string,
) {
  const today = householdTodayISO();
  const month = monthBounds(monthStart);
  const { view, split, lines, paychecks, weeklyIds } = await readPictureLines(ctx, monthStart);

  const takeHomeC = cents(num(view.planBySource.income.planned));

  // The month has ended when the household's today is past its last day.
  const funnel = buildFunnel(takeHomeC, lines, today > month.end);

  // ── calendar: Sun to Sat weeks that touch the month ──
  const firstSunday = weekBounds(month.start).start;
  const lastSaturday = weekBounds(month.end).end;
  const weekStarts: string[] = [];
  for (let d = firstSunday; d <= lastSaturday; d = addDaysISO(d, 7)) weekStarts.push(d);
  const weeklyAmountC = split.weeklyAmountCents;
  // Day amounts and the week total share ONE basis: the week total is what the Budget page's weekly figure uses
  // (`buildSpendingFacts` by category, net of refunds), and each day is the change in that same running figure from the
  // day before (Sunday to that day). So a refund lowers the day it lands, and the seven days add up to the week total
  // to the cent, by construction.
  const weeklyOf = (from: string, to: string): Promise<number> => weeklyNetCents(ctx.householdId, weeklyIds, from, to);
  const weeks = await Promise.all(
    weekStarts.map(async (start) => {
      const end = addDaysISO(start, 6);
      const started = start <= today;
      const dates = Array.from({ length: 7 }, (_, i) => addDaysISO(start, i));
      const tracked = dates.map((date) => date >= TRACKING_START && date <= today);
      const running = await Promise.all(dates.map((date, i) => (tracked[i] ? weeklyOf(dates.find((x) => x >= TRACKING_START) ?? date, date) : Promise.resolve(0))));
      let prev = 0;
      const dayC = running.map((r, i) => {
        if (!tracked[i]) return null;
        const v = r - prev;
        prev = r;
        return v;
      });
      const totalC = running.reduce((last, r, i) => (tracked[i] ? r : last), 0);
      const days = dates.map((date, i) => ({
        date,
        inMonth: date >= month.start && date <= month.end,
        // null = nothing to say (a day still to come, or before tracking began)
        spend: dayC[i] === null ? null : d2(dayC[i]!),
      }));
      const complete = end <= today;
      return {
        start,
        end,
        started,
        complete,
        total: started ? d2(totalC) : null,
        target: weeklyAmountC === null ? null : d2(weeklyAmountC),
        // spent - target in cents: positive = over, negative = under; null when there is no target or the week has not begun.
        diff: !started || weeklyAmountC === null ? null : d2(totalC - weeklyAmountC),
        days,
      };
    }),
  );

  return {
    monthStart: month.start,
    monthEnd: month.end,
    today,
    takeHome: {
      amount: d2(takeHomeC),
      paychecks,
    },
    funnel,
    lines,
    calendar: {
      weeklyAmount: weeklyAmountC === null ? null : d2(weeklyAmountC),
      weeks,
    },
  };
}

export type BudgetPicture = Awaited<ReturnType<typeof buildBudgetPicture>>;
