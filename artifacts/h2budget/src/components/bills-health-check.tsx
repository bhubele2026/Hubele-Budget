import type { BillsSummary } from "@workspace/api-client-react";

// Sentinel debtId for the synthetic "Avalanche extra payment" row — it's not a
// real obligation to dedup against, so we exclude it from the checks.
const AVALANCHE_EXTRA_DEBT_ID = "avalanche-extra";

// Normalize a payee name for fuzzy comparison: lowercase, drop the
// minimum/payment filler words, strip everything non-alphanumeric. Keeps the
// distinguishing parts (e.g. "Amex Loan") so we don't over-match.
function norm(s: string | null | undefined): string {
  return (s || "")
    .toLowerCase()
    .replace(/\b(minimum|min|payment|pmt|autopay|auto pay|bill)\b/g, " ")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

export type BillsIssue = {
  kind: "duplicate" | "no-date";
  title: string;
  detail: string;
  /** The bill to open (a double-count) or the debt to open (a missing due day). */
  itemId?: string;
  debtId?: string;
};
type Issue = BillsIssue;

/** The audit itself, pure over the Bills summary (the Bills screen's Fix card reads it too). */
export function findBillsIssues(summary: BillsSummary): { issues: BillsIssue[]; obligationCount: number } {
    const out: Issue[] = [];
    const bills = summary.bills ?? [];
    const debtMins = (summary.debtMins ?? []).filter(
      (d) => d.debtId !== AVALANCHE_EXTRA_DEBT_ID,
    );

    // [1] Likely double-count — a recurring bill whose name matches a debt
    //    minimum it is NOT linked to. (Linked recurring items are already
    //    suppressed from `bills` server-side, so these are the unlinked
    //    collisions that genuinely double up in the forecast.)
    const seenDup = new Set<string>();
    for (const dm of debtMins) {
      const dmNorm = norm(dm.debtName);
      if (!dmNorm) continue;
      for (const b of bills) {
        const item = b.item;
        if (!item) continue;
        if (item.debtId && item.debtId === dm.debtId) continue; // properly linked
        if (item.id === dm.linkedRecurringId) continue;
        const bNorm = norm(item.name);
        if (!bNorm) continue;
        if (bNorm === dmNorm || bNorm.includes(dmNorm) || dmNorm.includes(bNorm)) {
          const key = `${item.id}|${dm.debtId}`;
          if (seenDup.has(key)) continue;
          seenDup.add(key);
          out.push({
            kind: "duplicate",
            title: `${item.name} + ${dm.debtName}`,
            itemId: item.id,
            debtId: dm.debtId,
            detail:
              "A recurring bill and a debt minimum look like the same obligation but aren't linked — both hit your forecast. Link the bill to the debt (on the Debts page) or delete one so it only counts once.",
          });
        }
      }
    }

    // [2] Missing due date — an unlinked debt minimum with no due day gets
    //    forecast on the 1st of each month, which can mis-time cash dips.
    for (const dm of debtMins) {
      if (dm.endsThisCycle) continue; // paid off
      if (dm.linkedRecurringId) continue; // dated by the linked bill
      if (dm.dueDay == null) {
        out.push({
          kind: "no-date",
          title: `${dm.debtName} minimum`,
          debtId: dm.debtId,
          detail:
            "Without a due day this minimum is forecast on the 1st of each month. Set its due day on the Debts page so it lands on the right date.",
        });
      }
    }

    return { issues: out, obligationCount: bills.length + debtMins.length };
}
