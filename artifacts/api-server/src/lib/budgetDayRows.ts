// ⭐ (click-in 2) THE ROWS BEHIND A CALENDAR DAY ON THE BUDGET PICTURE.
//
// A calendar day is "the weekly lines' spending that day": the change in the week's running figure
// (`weeklyNetCents`: `buildSpendingFacts` by category, net of refunds) from the day before to that day, the one spending rule.
// The rows are the shares of that very pass (`buildSpendingShares`) dated that day on a weekly line: purchases as they
// count, refunds netted off. A refund larger than what it nets against (netting is per account and category, never below
// zero) is only partly netted: the rest is shown as one labelled adjustment, so the rows ALWAYS add up to the day's figure
// to the cent. A different basis from a Budget line's rows (lib/budgetMonthRows.ts), by design. Read only.
import { weekBounds } from "@workspace/avalanche-core";
import { TRACKING_START, buildSpendingShares } from "./spendingFacts";
import { weeklyIdsOfMonth, weeklyNetCents } from "./budgetPicture";
import { addDaysISO, householdTodayISO } from "./householdClock";
import { answerOf, type ClickInAnswer, type ClickInItem } from "./clickInRows";

export async function buildDayRows(
  ctx: { householdId: string; householdOwnerId: string; userId: string },
  monthStart: string,
  date: string,
  limit?: number,
): Promise<ClickInAnswer & { date: string }> {
  const today = householdTodayISO();
  // A day not yet spent, or from before tracking began, has no figure in the picture (null), so no rows.
  if (date < TRACKING_START || date > today) return { date, ...(await answerOf(ctx.householdId, [], limit)) };

  const weeklyIds = await weeklyIdsOfMonth(ctx, monthStart);
  const weekStart = weekBounds(date).start;
  // The week's running figure starts at its first tracked day (the picture's own rule).
  const first = weekStart < TRACKING_START ? TRACKING_START : weekStart;
  const prev = addDaysISO(date, -1);

  // The figure through `date` and the rows are ONE read (the facts and the shares of the same pass).
  const { facts, shares } = await buildSpendingShares(ctx.householdId, first, date);
  const through = facts.byCategory.reduce((t, c) => (weeklyIds.has(c.categoryId) ? t + Math.round(Number(c.total) * 100) : t), 0);
  const before = date > first ? await weeklyNetCents(ctx.householdId, weeklyIds, first, prev) : 0;
  const figure = through - before;
  const items: ClickInItem[] = [];
  for (const s of shares) {
    if (s.date !== date || !weeklyIds.has(s.categoryId)) continue;
    items.push({
      txId: s.txId,
      key: `${s.kind}:${s.txId}:${s.categoryId}`,
      date: s.date,
      description: s.description,
      plaidAccountId: s.plaidAccountId,
      categoryId: s.categoryId,
      pending: s.pending,
      cents: s.kind === "spend" ? s.cents : -s.cents,
    });
  }
  const listed = items.reduce((t, i) => t + i.cents, 0);
  const answer = await answerOf(ctx.householdId, items, limit, ctx.householdOwnerId);
  if (listed === figure) return { date, ...answer };
  // Not every refund counted in full: say so in one row that adds the difference.
  const adjustment = {
    id: "adjustment",
    key: "adjustment",
    kind: "adjustment" as const,
    date,
    name: figure - listed > 0 ? "Refunds not netted in full" : "Refunds netted from earlier days",
    description: figure - listed > 0 ? "A refund counts only against what was spent on its card and category." : "A refund on this day took money off what was spent earlier in the week.",
    accountName: "",
    mask: null,
    categoryId: null,
    categoryName: null,
    pending: false,
    amount: ((figure - listed) / 100).toFixed(2),
  };
  return { date, ...answer, total: (figure / 100).toFixed(2), count: answer.count + 1, rows: [...answer.rows, adjustment] };
}
