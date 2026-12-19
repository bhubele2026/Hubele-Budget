import type { WatchWeekReview } from "@workspace/api-client-react/features";
import { whole } from "@/ui";

// (Watch W7) The words of the "Last week" card. Calm, plain, never the Sunday text's teasing: the card is a page.
// Nothing is computed here: every figure is the server's (the stored review); this file only picks and formats.

type Win = WatchWeekReview["wins"][number];

const list = (names: readonly string[], max = 3): string => {
  const shown = names.slice(0, max).join(", ");
  return names.length > max ? `${shown} and ${names.length - max} more` : shown;
};

export function winWords(w: Win): string {
  switch (w.kind) {
    case "streak":
      return `${w.weeks ?? 0} weeks in a row under the weekly amount.`;
    case "week_under":
      return "The week finished at or under the weekly amount.";
    case "debt_down":
      return `Debt is ${whole(w.amount ?? 0)} lower than a week before.`;
    case "line_under": {
      const names = w.names ?? [];
      return `${list(names)} finished at or under ${names.length === 1 ? "its" : "their"} amount.`;
    }
  }
}

export function debtWords(r: WatchWeekReview): string | null {
  // No change to say (no record, or a debt was added or removed): only what was paid, when it is known.
  if (r.debtChange === null || r.debtChange === undefined) return r.debtPaid ? `${whole(r.debtPaid)} paid` : null;
  if (r.debtChange > 0) return `${whole(r.debtChange)} lower than a week before${r.debtPaid ? `, ${whole(r.debtPaid)} paid` : ""}`;
  if (r.debtChange < 0) return `${whole(-r.debtChange)} higher than a week before`;
  return "Unchanged from a week before";
}

export function planWords(p: NonNullable<WatchWeekReview["plan"]>): string {
  const what = p.kind === "line_overshoot" ? `Keep ${p.name} to its amount: ${whole(p.monthly)} a month.` : `Cut ${p.name}: ${whole(p.monthly)} a month.`;
  if (p.getsOutOfDebt) return `${what} That puts the plan on a debt-free date.`;
  return p.monthsSooner && p.monthsSooner > 0 ? `${what} Debt-free ${p.monthsSooner} ${p.monthsSooner === 1 ? "month" : "months"} sooner.` : what;
}
