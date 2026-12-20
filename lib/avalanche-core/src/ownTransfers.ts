// OWN-ACCOUNT TRANSFERS: money the household moves between two of its own bank
// accounts. Pure, deterministic, no model.
//
// An outflow from one depository account that pairs with an inflow of the SAME
// amount into a DIFFERENT depository account of the household, dated within
// `OWN_TRANSFER_DAYS` calendar days, is a transfer: not spending, not income,
// not a refund. Callers mark both rows with the app's existing transfer flag
// (`transactions.is_transfer`), so every reader (weekly and monthly figures,
// the budget, the Watch, the funnel) already treats them as one.
//
// THE PAIRING IS STABLE. Same rows in, same pairs out:
//   - every candidate pair is an (outflow, inflow) of equal cents on two
//     different accounts, at most OWN_TRANSFER_DAYS days apart;
//   - candidates are taken closest-in-date first, then by the outflow's date,
//     the outflow's id, the inflow's date, the inflow's id;
//   - a row pairs at most once, so two same-amount transfers pair one to one.
// A one-sided case (the other account is not linked, or its row has not
// arrived) has no pair and stays exactly as it was.

export const OWN_TRANSFER_DAYS = 3;

export interface OwnTransferRow {
  id: string;
  /** The household's depository account the row sits on (any stable key). */
  accountKey: string;
  /** Signed cents on the bank sign: money out is negative, money in is positive. */
  cents: number;
  /** The row's household calendar day, YYYY-MM-DD. */
  date: string;
}

function dayNumber(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Math.floor(Date.UTC(y!, (m ?? 1) - 1, d ?? 1) / 86_400_000);
}

const cmp = (a: string | number, b: string | number): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The pairs, as a map from each paired row id to its partner's id (both
 * directions). Rows with a zero amount, and a pair on the same account, never pair.
 */
export function pairOwnAccountTransfers(
  rows: readonly OwnTransferRow[],
  days: number = OWN_TRANSFER_DAYS,
): Map<string, string> {
  const outs = rows.filter((r) => r.cents < 0);
  const ins = rows.filter((r) => r.cents > 0);
  const insByCents = new Map<number, OwnTransferRow[]>();
  for (const i of ins) {
    const arr = insByCents.get(i.cents);
    if (arr) arr.push(i);
    else insByCents.set(i.cents, [i]);
  }
  type Edge = { o: OwnTransferRow; i: OwnTransferRow; gap: number };
  const edges: Edge[] = [];
  for (const o of outs) {
    const dn = dayNumber(o.date);
    for (const i of insByCents.get(-o.cents) ?? []) {
      if (i.accountKey === o.accountKey) continue;
      const gap = Math.abs(dayNumber(i.date) - dn);
      if (gap <= days) edges.push({ o, i, gap });
    }
  }
  edges.sort(
    (a, b) =>
      cmp(a.gap, b.gap) ||
      cmp(a.o.date, b.o.date) ||
      cmp(a.o.id, b.o.id) ||
      cmp(a.i.date, b.i.date) ||
      cmp(a.i.id, b.i.id),
  );
  const pairs = new Map<string, string>();
  for (const e of edges) {
    if (pairs.has(e.o.id) || pairs.has(e.i.id)) continue;
    pairs.set(e.o.id, e.i.id);
    pairs.set(e.i.id, e.o.id);
  }
  return pairs;
}
