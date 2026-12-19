import {
  addDaysISO,
  envelopeRow,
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
//   funnel       = the month's PLAN in four layers: Bills, card and loan minimums, Weekly spending, Extra debt payment.
//                  Their plans add up to the plan total (`planBySource.plannedTotal`). Paid so far = the lines' actuals.
//   calendar     = each day's spend in the weekly spending lines, and each Sun to Sat week's total (the spine's week:
//                  `buildSpendingFacts` by category) against the weekly amount.

const num = (v: string | number | null | undefined): number => (v === null || v === undefined ? 0 : Number(v) || 0);
const cents = (n: number): number => Math.round(n * 100);
const d2 = (c: number): string => (c / 100).toFixed(2);

export type PictureLine = {
  categoryId: string;
  name: string;
  kind: string;
  groupName: string;
  sourceKind: string;
  planSource: string;
  plan: string;
  actual: string;
  /** spent - plan when positive (the one over rule), "0.00" otherwise. */
  over: string;
  noBudget: boolean;
  weekly: boolean;
  extraToDebt: boolean;
  /** Part of the month's plan (bills + debt payments), as the Budget page counts it. */
  inPlan: boolean;
};

export type FunnelLayerKey = "bills" | "minimums" | "weekly" | "extra";

export async function buildBudgetPicture(
  ctx: { householdId: string; householdOwnerId: string; userId: string },
  monthStart: string,
) {
  const today = householdTodayISO();
  const month = monthBounds(monthStart);
  const [view, split] = await Promise.all([
    buildBudgetMonthView(ctx, monthStart),
    loadWeeklySplit(ctx.householdId, ctx.householdOwnerId),
  ]);

  const monthLines = (view.lines ?? []) as unknown as Array<MonthLineLike & { groupName: string; sourceKind: string }>;
  const weeklyIds = weeklyCategoryIdsOf(monthLines, split.itemId);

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
      group: "bills",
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
      plan: d2(cents(row.plan)),
      actual: d2(cents(row.spent)),
      over: d2(cents(row.over)),
      noBudget: row.noBudget,
      weekly,
      extraToDebt,
      inPlan: l.planSource === "bills" || l.planSource === "debts",
    });
  }
  paychecks.sort((a, b) => cents(Number(b.amount)) - cents(Number(a.amount)) || a.name.localeCompare(b.name));

  const takeHomeC = cents(num(view.planBySource.income.planned));

  // ── funnel: the plan in four layers ──
  const layerOf = (l: PictureLine): FunnelLayerKey | null => {
    if (!l.inPlan) return null;
    if (l.extraToDebt) return "extra";
    if (l.planSource === "debts") return "minimums";
    return l.weekly ? "weekly" : "bills";
  };
  const acc: Record<FunnelLayerKey, { planC: number; paidC: number; overC: number; n: number }> = {
    bills: { planC: 0, paidC: 0, overC: 0, n: 0 },
    minimums: { planC: 0, paidC: 0, overC: 0, n: 0 },
    weekly: { planC: 0, paidC: 0, overC: 0, n: 0 },
    extra: { planC: 0, paidC: 0, overC: 0, n: 0 },
  };
  for (const l of lines) {
    const k = layerOf(l);
    if (!k) continue;
    acc[k].planC += cents(Number(l.plan));
    acc[k].paidC += cents(Number(l.actual));
    acc[k].n += 1;
  }
  const ORDER: FunnelLayerKey[] = ["bills", "minimums", "weekly", "extra"];
  let running = takeHomeC;
  const layers = ORDER.map((key) => {
    const a = acc[key];
    running -= a.planC;
    // The extra-to-debt line is a payment the household chooses, never "over".
    const overC = key === "extra" ? 0 : Math.max(0, a.paidC - a.planC);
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

  // ── calendar: Sun to Sat weeks that touch the month ──
  const firstSunday = weekBounds(month.start).start;
  const lastSaturday = weekBounds(month.end).end;
  const weekStarts: string[] = [];
  for (let d = firstSunday; d <= lastSaturday; d = addDaysISO(d, 7)) weekStarts.push(d);
  const weeklyAmountC = split.weeklyAmountCents;
  const trackedFrom = firstSunday < TRACKING_START ? TRACKING_START : firstSunday;
  const rangeFacts = lastSaturday >= trackedFrom ? await buildSpendingFacts(ctx.householdId, trackedFrom, lastSaturday) : null;
  const byDay = new Map<string, number>();
  for (const r of rangeFacts?.spendRows ?? []) {
    if (r.categoryId && weeklyIds.has(r.categoryId) && r.spend > 0) byDay.set(r.date, (byDay.get(r.date) ?? 0) + cents(r.spend));
  }
  const weeks = await Promise.all(
    weekStarts.map(async (start) => {
      const end = addDaysISO(start, 6);
      const from = start < TRACKING_START ? TRACKING_START : start;
      const facts = end >= from && from <= today ? await buildSpendingFacts(ctx.householdId, from, end) : null;
      const totalC = facts ? facts.byCategory.reduce((t, c) => (weeklyIds.has(c.categoryId) ? t + cents(c.total) : t), 0) : 0;
      const started = start <= today;
      const days = Array.from({ length: 7 }, (_, i) => {
        const date = addDaysISO(start, i);
        const tracked = date >= TRACKING_START && date <= today;
        return {
          date,
          inMonth: date >= month.start && date <= month.end,
          // null = nothing to say (a day still to come, or before tracking began)
          spend: tracked ? d2(byDay.get(date) ?? 0) : null,
        };
      });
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
    funnel: {
      takeHome: d2(takeHomeC),
      layers,
      planTotal: d2(planTotalC),
      leftOver: d2(takeHomeC - planTotalC),
      toCardsAndLoans: d2(acc.minimums.planC + acc.extra.planC),
    },
    lines,
    calendar: {
      weeklyAmount: weeklyAmountC === null ? null : d2(weeklyAmountC),
      weeks,
    },
  };
}

export type BudgetPicture = Awaited<ReturnType<typeof buildBudgetPicture>>;
