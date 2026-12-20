/**
 * ⭐ THE ONE "OVER BUDGET" RULE (Stage 5; the Overview's "Over budget" card imports it too).
 *
 * Pure: no React, no fetch, no clock. It arranges figures the server already settled
 * (a month's lines: plan and spent per envelope). It adds nothing new to a household
 * total; money is added in whole cents so a long list never drifts.
 *
 *   over = spent - plan, when positive.
 *   An envelope with spending and no plan is over by ALL of its spending and is `noBudget`.
 *   The extra-to-debt line is never over (it is a payment we choose, not a limit).
 *   Neither is a line in the Debt payments group (a debt's minimum): a payment owed, not a spending limit.
 *   Over total = the sum of the overs; over count = the envelopes that are over.
 *   Rows sort biggest over first (ties: bigger spend, then name).
 *   Three groups: Bills, Everyday, Debt payments. Income is not an envelope here.
 *   An envelope fed by the weekly spending amount is everyday spending (`weekly: true`), whatever bill backs it.
 *
 * Usage:
 *   const m = summarizeEnvelopes(envelopesFromLines(month.lines));
 *   m.overRows      // the rows that are over, biggest first
 *   m.overTotal     // dollars
 *   m.overCount     // how many
 *   m.groups        // [{ group: "bills", label: "Bills", spent, plan, rows }, ...] in screen order
 */

export type EnvelopeGroup = "bills" | "everyday" | "debt";

export const ENVELOPE_GROUPS: ReadonlyArray<{ group: EnvelopeGroup; label: string }> = [
  { group: "bills", label: "Bills" },
  { group: "everyday", label: "Everyday" },
  { group: "debt", label: "Debt payments" },
];

/** The name the server gives the system-managed extra-to-debt envelope (`AVALANCHE_PAYMENT_NAME`). */
export const EXTRA_TO_DEBT_NAME = "Avalanche payment";

/** What the rule needs from one envelope. Dollars as numbers or decimal strings. */
export interface EnvelopeInput {
  id: string;
  name: string;
  group: EnvelopeGroup;
  plan: number | string;
  spent: number | string;
  /** The extra-to-debt line: never over, never "No budget". */
  extraToDebt?: boolean;
  /** Fed by the weekly spending amount (a split line, or the weekly item's own category). Grouping only. */
  weekly?: boolean;
}

export interface EnvelopeRow {
  id: string;
  name: string;
  group: EnvelopeGroup;
  plan: number;
  spent: number;
  /** spent - plan when positive, else 0. */
  over: number;
  /** Spending and no plan. Such a row is over by all its spending. */
  noBudget: boolean;
  extraToDebt: boolean;
  weekly: boolean;
}

export interface GroupTotals {
  group: EnvelopeGroup;
  label: string;
  spent: number;
  plan: number;
  rows: EnvelopeRow[];
}

export interface EnvelopeSummary {
  rows: EnvelopeRow[];
  /** Only the rows that are over, biggest over first. */
  overRows: EnvelopeRow[];
  overTotal: number;
  overCount: number;
  spentTotal: number;
  planTotal: number;
  /** Always the three groups, in screen order (a group with no rows has zero totals). */
  groups: GroupTotals[];
}

const toCents = (v: number | string | null | undefined): number => {
  const n = typeof v === "number" ? v : Number.parseFloat(v ?? "0");
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const toDollars = (c: number): number => c / 100;

/** One envelope's row: its over and its "No budget" mark. */
export function envelopeRow(input: EnvelopeInput): EnvelopeRow {
  const plan = toCents(input.plan);
  const spent = toCents(input.spent);
  const extra = input.extraToDebt === true;
  // A debt payment (the extra-to-debt line, or any line in the Debt payments group) is never over and never "No budget".
  const exempt = extra || input.group === "debt";
  const noBudget = !exempt && plan <= 0 && spent > 0;
  const over = exempt ? 0 : noBudget ? spent : Math.max(0, spent - plan);
  return {
    id: input.id,
    name: input.name,
    group: input.group,
    plan: toDollars(plan),
    spent: toDollars(spent),
    over: toDollars(over),
    noBudget,
    extraToDebt: extra,
    weekly: input.weekly === true,
  };
}

/** Biggest over first; then bigger spend; then name, so the order is total and stable. */
export function compareOver(a: EnvelopeRow, b: EnvelopeRow): number {
  return (
    toCents(b.over) - toCents(a.over) ||
    toCents(b.spent) - toCents(a.spent) ||
    a.name.localeCompare(b.name)
  );
}

export function summarizeEnvelopes(inputs: readonly EnvelopeInput[]): EnvelopeSummary {
  const rows = inputs.map(envelopeRow);
  const overRows = rows.filter((r) => toCents(r.over) > 0).sort(compareOver);
  const sum = (xs: readonly EnvelopeRow[], pick: (r: EnvelopeRow) => number) =>
    toDollars(xs.reduce((t, r) => t + toCents(pick(r)), 0));
  const groups = ENVELOPE_GROUPS.map(({ group, label }): GroupTotals => {
    const inGroup = rows.filter((r) => r.group === group);
    return {
      group,
      label,
      spent: sum(inGroup, (r) => r.spent),
      plan: sum(inGroup, (r) => r.plan),
      rows: [...inGroup].sort(compareGroupRows),
    };
  });
  return {
    rows,
    overRows,
    overTotal: sum(overRows, (r) => r.over),
    overCount: overRows.length,
    spentTotal: sum(rows, (r) => r.spent),
    planTotal: sum(rows, (r) => r.plan),
    groups,
  };
}

/** Inside a group on the "All" view: biggest plan first, then biggest spend, then name. */
function compareGroupRows(a: EnvelopeRow, b: EnvelopeRow): number {
  return (
    toCents(b.plan) - toCents(a.plan) ||
    toCents(b.spent) - toCents(a.spent) ||
    a.name.localeCompare(b.name)
  );
}

/** The slice of a budget-month line this file reads (`BudgetMonthDetail["lines"][number]` fits). */
export interface MonthLineLike {
  categoryId: string;
  categoryName: string;
  plannedAmount: string;
  actualAmount: string;
  kind: string;
  planSource?: string | null;
  plannedSource?: { bills: ReadonlyArray<{ id: string }> } | null;
}

/**
 * Where a month line sits: debt payments (`debts`), Bills (`bills`: backed by a bill), Everyday (an envelope with no
 * bill behind it, or one fed by the weekly spending amount: pass `weekly`), or `null` for income (not an envelope).
 */
export function groupOfLine(
  line: Pick<MonthLineLike, "kind" | "planSource">,
  weekly = false,
): EnvelopeGroup | null {
  if (line.kind === "income" || line.planSource === "income") return null;
  if (line.planSource === "debts") return "debt";
  if (line.planSource === "bills") return weekly ? "everyday" : "bills";
  return "everyday";
}

/**
 * The categories the weekly spending amount feeds this month: every line whose bills include the weekly item.
 * (With a split that is each split category and the item's own category; with none, the item's own category.)
 * Read from the month response alone; `weeklyItemId` is the weekly item's id from the weekly split.
 */
export function weeklyCategoryIdsOf(lines: readonly MonthLineLike[], weeklyItemId: string | null | undefined): Set<string> {
  const out = new Set<string>();
  if (!weeklyItemId) return out;
  for (const l of lines) {
    if (l.kind === "income" || l.planSource === "income") continue;
    if (l.plannedSource?.bills?.some((b) => b.id === weeklyItemId)) out.add(l.categoryId);
  }
  return out;
}

/**
 * A month's lines as rule inputs: income is dropped, everything else lands in one of the three groups.
 * `weeklyCategoryIds` (optional, from `weeklyCategoryIdsOf`) moves the envelopes the weekly spending amount feeds
 * from Bills to Everyday and marks them `weekly`. Grouping only: no plan or spent figure changes.
 */
export function envelopesFromLines(
  lines: readonly MonthLineLike[],
  weeklyCategoryIds?: ReadonlySet<string> | readonly string[],
): EnvelopeInput[] {
  const weeklySet = weeklyCategoryIds instanceof Set ? weeklyCategoryIds : new Set(weeklyCategoryIds ?? []);
  const out: EnvelopeInput[] = [];
  for (const l of lines) {
    const weekly = weeklySet.has(l.categoryId);
    const group = groupOfLine(l, weekly);
    if (!group) continue;
    out.push({
      id: l.categoryId,
      name: l.categoryName,
      group,
      plan: l.plannedAmount,
      spent: l.actualAmount,
      extraToDebt: l.categoryName === EXTRA_TO_DEBT_NAME,
      weekly: weekly && group === "everyday",
    });
  }
  return out;
}
