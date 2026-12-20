// ⭐ STAGE 6 — THE CLOSED DEBTS (Paid off / Archived) of the one Debt page.
//
// The decisions are the old Debts page's, moved here unchanged so the one page
// and the old page cannot disagree: a debt is "Paid off" at a best-known $0.00
// (Plaid's stored figure when linked, else the row), "Archived" when it is off
// the plan but still owes or has no known balance. (WP3c) / (WP6 live check).

import { useMemo } from "react";
import {
  getListPlaidLiabilityAccountsQueryKey,
  useListDebtBalanceHistory,
  useListPlaidLiabilityAccounts,
} from "@workspace/api-client-react";
import type { Debt, DebtBalanceHistoryEntry } from "@workspace/api-client-react";
import { CARD_WORDS, archivedCardWords } from "@/lib/cardBalance";
import { effectiveDebtBalance } from "@/lib/debtBalance";
import { fmtMonth } from "@/lib/avalanche";

// Treat anything within half a cent as paid off so floating-point dust
// from rate or rounding never keeps a card stuck in the "active" layout.
const PAID_OFF_EPSILON = 0.005;

// A card paid past its balance reads a CREDIT (a negative figure, which the bank keeps and the server archives at: `<= 0.005`).
// That is paid off the same as exactly $0.00: the sign never keeps a finished card out of "Paid off" or out of its month.
export function isPaidOff(balance: number): boolean {
  return Number.isFinite(balance) && balance < PAID_OFF_EPSILON;
}

// Parse a YYYY-MM-DD snapshot date in the local calendar so the rendered
// month never shifts due to UTC offsets.
function parseRecordedOn(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!y || !mo || !d) return null;
  return new Date(y, mo - 1, d);
}

// The "kill month" is the earliest snapshot date on/after which the
// balance is $0 AND stays $0 through the end of recorded history,
// provided we have at least one earlier snapshot showing a positive
// balance (so we can prove a transition). If the debt was already $0
// the very first time we recorded it, return null and let the UI fall
// back to "Paid off" with no month.
//
// One more case, told by the caller (`openedAbove`: the debt is archived at $0 and its opening
// balance was above zero): a debt added and set to $0 on the same day has only $0 rows (the
// same-day write replaced the opening row). It was paid, so it takes the month of its FIRST $0 row.
export function killMonthForHistory(
  history: DebtBalanceHistoryEntry[],
  opts: { openedAbove?: boolean } = {},
): Date | null {
  if (history.length === 0) return null;
  const sorted = [...history].sort((a, b) =>
    a.recordedOn < b.recordedOn ? -1 : a.recordedOn > b.recordedOn ? 1 : 0,
  );
  let firstZeroIdx = -1;
  for (let i = 0; i < sorted.length; i++) {
    if (!isPaidOff(Number(sorted[i].balance))) continue;
    let allZeroAfter = true;
    for (let j = i + 1; j < sorted.length; j++) {
      if (!isPaidOff(Number(sorted[j].balance))) {
        allZeroAfter = false;
        break;
      }
    }
    if (allZeroAfter) {
      firstZeroIdx = i;
      break;
    }
  }
  if (firstZeroIdx === 0 && opts.openedAbove && sorted.every((h) => isPaidOff(Number(h.balance)))) {
    return parseRecordedOn(sorted[0].recordedOn);
  }
  if (firstZeroIdx <= 0) return null;
  const hadPositive = sorted
    .slice(0, firstZeroIdx)
    .some((h) => Number(h.balance) > PAID_OFF_EPSILON);
  if (!hadPositive) return null;
  return parseRecordedOn(sorted[firstZeroIdx].recordedOn);
}


/** The month label of a day the server names (`Debt.paidOffOn`, "2026-12-19" → "Dec 2026"); null when there is none. */
export function paidOffMonthLabel(on: string | null | undefined): string | null {
  const d = on ? parseRecordedOn(on.slice(0, 10)) : null;
  return d ? fmtMonth(d) : null;
}

export interface ClosedDebts {
  /** Paid in full: active at $0, or archived at a best-known $0.00. */
  paidOff: Debt[];
  /** Off the plan but still owing, or no balance known. */
  archived: Debt[];
  /** Plaid's figure for a linked archived debt is still on its way. */
  pending: boolean;
  /** Month a paid-off debt reached $0, from balance history (null when unproven). */
  killLabel: (id: string) => string | null;
  /** The shared words of an archived debt, or null while pending. */
  words: (d: Debt) => string | null;
}

export function useClosedDebts(debts: Debt[] | undefined): ClosedDebts {
  const { data: balanceHistory } = useListDebtBalanceHistory();
  // The dashboard's and the cards page's read of Plaid's stored figures: same key,
  // never `refresh`, asked only when an archived debt is linked to an account.
  const needLiabilities = (debts ?? []).some((d) => d.status !== "active" && !!d.plaidAccountId);
  const { data: liabs, isError: liabsFailed } = useListPlaidLiabilityAccounts(undefined, {
    query: { queryKey: getListPlaidLiabilityAccountsQueryKey(), staleTime: 30 * 60_000, enabled: needLiabilities },
  });
  const liabsPending = needLiabilities && liabs === undefined && !liabsFailed;
  const killMonthByDebtId = useMemo(() => {
    const byDebt = new Map<string, DebtBalanceHistoryEntry[]>();
    for (const h of balanceHistory ?? []) {
      const arr = byDebt.get(h.debtId) ?? [];
      arr.push(h);
      byDebt.set(h.debtId, arr);
    }
    const m = new Map<string, Date | null>();
    const byId = new Map((debts ?? []).map((d) => [d.id, d] as const));
    for (const [id, arr] of byDebt) {
      const d = byId.get(id);
      // archived at $0 with an opening balance above zero: a same-day add-and-pay has only $0 rows
      const openedAbove = !!d && d.status !== "active" && isPaidOff(Number(d.balance)) && Number(d.originalBalance) > 0;
      m.set(id, killMonthForHistory(arr, { openedAbove }));
    }
    return m;
  }, [balanceHistory, debts]);

  return useMemo(() => {
    const words = (d: Debt): string | null => {
      if (d.plaidAccountId && liabsPending) return null;
      const liability = d.plaidAccountId ? (liabs ?? []).find((l) => l.id === d.plaidAccountId) ?? null : null;
      return archivedCardWords({ debt: d, liability });
    };
    const paidOff: Debt[] = [];
    const archived: Debt[] = [];
    for (const d of debts ?? []) {
      if (d.status === "active") {
        if (isPaidOff(effectiveDebtBalance(d))) paidOff.push(d);
        continue;
      }
      const w = words(d);
      if (w === CARD_WORDS.archived) paidOff.push(d);
      else archived.push(d);
    }
    return {
      paidOff,
      archived,
      pending: liabsPending,
      killLabel: (id: string) => {
        const k = killMonthByDebtId.get(id) ?? null;
        if (k) return fmtMonth(k);
        // An ACTIVE debt netted to $0 (paid, not yet posted): the day of the payment that covered it, read from the stored rows (the server's `paidOffOn`).
        return paidOffMonthLabel((debts ?? []).find((d) => d.id === id)?.paidOffOn);
      },
      words,
    };
  }, [debts, liabs, liabsPending, killMonthByDebtId]);
}
