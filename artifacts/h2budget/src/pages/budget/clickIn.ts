import type { BudgetLineWithActual } from "@workspace/api-client-react";
import type { EnvelopeRow, EnvelopeSummary, GroupTotals } from "@/lib/envelopeOver";
import type { DetailsPiece, RowsSource } from "@/components/details/types";
import { budgetRowsSource, money2, noun, piecesSource, withRemainder } from "@/components/details/clickInSources";

/**
 * ⭐ (click-in 2) THE BUDGET PAGE'S POP-UPS, AS DATA. Every figure opens what makes it: a spending figure opens the charges
 * filed on its lines this month (the server's own pass, `/budget/months/:month/rows`), a plan or over figure opens labelled
 * pieces the page already holds. Nothing here computes a household figure; sums are only of the pieces stated.
 */

const dollars = (n: number): string => n.toFixed(2);
const tc = (v: number | string): number => Math.round((Number(v) || 0) * 100);

/** The month's spending (the hero figure): every charge on every expense line. */
export const heroSource = (monthStart: string, monthLong: string): RowsSource =>
  budgetRowsSource({ monthStart, scope: "expenses", title: `Spent in ${monthLong}` });

/** One line's charges. */
export const lineSource = (monthStart: string, id: string, name: string, income = false): RowsSource =>
  budgetRowsSource({
    monthStart,
    categoryIds: [id],
    title: `${name} this month`,
    ...(income ? { rowSign: 1 as const, noun: noun("deposit"), empty: "Nothing came in on this line this month." } : {}),
  });

/** (card paid) The payments to a linked card the Budget left out of its line: what its "Paid" figure opens. */
export const paidSource = (monthStart: string, id: string, name: string): RowsSource =>
  budgetRowsSource({ monthStart, categoryIds: [id], title: `${name} this month`, cardPaid: true, noun: noun("payment") });

/** A group's spending: the charges on all the group's lines. */
export const groupSpentSource = (monthStart: string, g: Pick<GroupTotals, "group" | "label" | "rows">): RowsSource =>
  budgetRowsSource({ monthStart, categoryIds: g.rows.map((r) => r.id), title: `${g.label} spending` });

/** A group's plan: each line's plan, a line opens its charges. */
export function groupPlanSource(monthStart: string, g: Pick<GroupTotals, "group" | "label" | "plan" | "rows">): RowsSource {
  const pieces: DetailsPiece[] = g.rows
    .filter((r) => r.plan > 0)
    .sort((a, b) => b.plan - a.plan || a.name.localeCompare(b.name))
    .map((r) => ({ key: r.id, label: r.name, value: dollars(r.plan), drill: lineSource(monthStart, r.id, r.name) }));
  return piecesSource({
    id: `budget-group-plan:${monthStart}:${g.group}`,
    title: `${g.label} plan`,
    noun: noun("line"),
    empty: "No plan on these lines.",
    pieces: withRemainder(pieces, g.plan, "Other lines"),
    columns: { amount: "Plan" },
    total: dollars(g.plan),
  });
}

/** What one line's plan is made of: its bills when it has them, else one plainly named piece. */
export function linePlanSource(monthStart: string, line: BudgetLineWithActual): RowsSource {
  const plan = Number(line.plannedAmount) || 0;
  const src = line.plannedSource;
  const bills = (src?.bills ?? []).filter((b) => tc(b.amount) !== 0);
  const held: Record<string, string> = { pinned: "Held at this amount", derived: "Debt minimum", manual: "Set by hand", bills: "Set by hand" };
  const pieces: DetailsPiece[] =
    bills.length > 0
      ? bills.map((b) => ({ key: b.id, label: b.name, note: b.eventCount > 0 ? `${b.eventCount} ${b.eventCount === 1 ? "time" : "times"} this month` : undefined, value: b.amount }))
      : plan !== 0
        ? [{ key: "plan", label: held[src?.kind ?? "manual"] ?? "Set by hand", value: dollars(plan) }]
        : [];
  return piecesSource({
    id: `budget-line-plan:${monthStart}:${line.categoryId}:${line.plannedAmount}`,
    title: `${line.categoryName} plan`,
    noun: noun("part"),
    empty: "No plan on this line.",
    pieces: withRemainder(pieces, plan, src?.kind === "pinned" ? "Held at this amount" : "Other"),
    columns: { amount: "Plan" },
    total: dollars(plan),
  });
}

/** An envelope's "over by": what was spent less what was planned (a line with no plan is over by all of it). */
export function overOfSource(monthStart: string, r: EnvelopeRow): RowsSource {
  const pieces: DetailsPiece[] = [
    { key: "spent", label: "Spent so far", value: dollars(r.spent), drill: lineSource(monthStart, r.id, r.name) },
    ...(r.noBudget ? [] : [{ key: "plan", label: "Planned", value: dollars(-r.plan) }]),
  ];
  return piecesSource({
    id: `budget-over-of:${monthStart}:${r.id}:${r.spent}:${r.plan}`,
    title: `${r.name}, over by`,
    noun: noun("part"),
    pieces: withRemainder(pieces, r.over, "Other"),
    columns: { amount: "Amount" },
    total: dollars(r.over),
  });
}

/** The "over" chip: each envelope over and by how much; one opens the spent-and-plan pieces, then the charges. */
export function overChipSource(monthStart: string, s: Pick<EnvelopeSummary, "overRows" | "overTotal">): RowsSource {
  const pieces: DetailsPiece[] = s.overRows.map((r) => ({
    key: r.id,
    label: r.name,
    note: r.noBudget ? "No plan" : undefined,
    value: dollars(r.over),
    drill: overOfSource(monthStart, r),
  }));
  return piecesSource({
    id: `budget-over:${monthStart}:${s.overTotal}`,
    title: "Over plan",
    noun: noun("envelope"),
    empty: "Nothing is over.",
    pieces: withRemainder(pieces, s.overTotal, "Other"),
    columns: { amount: "Over by" },
    total: dollars(s.overTotal),
  });
}

/** The income chip: each income line with what came in (and its plan beside it); a line opens its deposits. */
export function incomeSource(monthStart: string, rows: readonly EnvelopeRow[], actual: string | number | null | undefined): RowsSource {
  const pieces: DetailsPiece[] = rows
    .filter((r) => r.spent !== 0 || r.plan !== 0)
    .map((r) => ({ key: r.id, label: r.name, value: dollars(r.spent), side: dollars(r.plan), drill: lineSource(monthStart, r.id, r.name, true) }));
  const total = money2(tc(actual ?? 0));
  const sum = pieces.reduce((t, p) => t + tc(p.value ?? 0), 0);
  const gap = tc(total) - sum;
  return piecesSource({
    id: `budget-income:${monthStart}:${total}`,
    title: "Income",
    noun: noun("line"),
    empty: "No income on the plan.",
    pieces: gap === 0 ? pieces : [...pieces, { key: "rest", label: "Other income", value: money2(gap) }],
    columns: { amount: "Came in", side: "Plan" },
    total,
  });
}
