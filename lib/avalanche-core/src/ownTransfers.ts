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
// A PAIR NEEDS EVIDENCE ON BOTH ROWS (`evidence` below): equal cents within three
// days alone is not enough (a paycheck and a rent payment can match to the cent),
// and one side saying "transfer" is not enough either (a Zelle to a landlord and a
// Zelle from a relative can match too). The caller decides which rows may pair at all (never a row a person or a
// rule filed on an income or expense category, a card payment, a debt row).
//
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
  /**
   * What says this row is a move between the household's own accounts: "*" when
   * Plaid's detailed category is an account transfer or a savings move, or the
   * `accountKey` of the other account the row's description names.
   */
  evidence: readonly string[];
}

const saysTransferTo = (r: OwnTransferRow, other: OwnTransferRow): boolean =>
  r.evidence.includes("*") || r.evidence.includes(other.accountKey);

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
      if (!saysTransferTo(o, i) || !saysTransferTo(i, o)) continue;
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

/** One of the household's depository accounts, as a description may name it. */
export interface OwnTransferAccountName {
  key: string;
  name: string | null;
  mask: string | null;
}

/**
 * What a row says about being a move between the household's own accounts:
 *   - Plaid's DETAILED category is an account transfer or a savings move
 *     (TRANSFER_IN_ACCOUNT_TRANSFER, TRANSFER_OUT_SAVINGS, and the like): "*";
 *   - the description names another of the household's accounts, by its last
 *     four or its full name: that account's key.
 * Nothing else is evidence: not the bare word "transfer", not a TRANSFER primary
 * alone (Plaid files Zelle, Venmo, ATM withdrawals, check and cash deposits and
 * loan proceeds there), and never a row whose detailed category is a deposit, a
 * withdrawal, a cash advance or loan, or income (`ownTransferBlocked`).
 */
export function ownTransferEvidence(
  row: { accountKey: string; description: string; pfcDetailed: string | null },
  accounts: readonly OwnTransferAccountName[],
): string[] {
  const out: string[] = [];
  const detailed = (row.pfcDetailed ?? "").toUpperCase();
  const text = row.description.toLowerCase();
  if (/^TRANSFER_(IN|OUT)_(ACCOUNT_TRANSFER|SAVINGS)$/.test(detailed)) out.push("*");
  for (const a of accounts) {
    if (a.key === row.accountKey) continue;
    const mask = (a.mask ?? "").trim();
    const name = (a.name ?? "").trim().toLowerCase();
    if (
      (mask.length >= 4 && new RegExp(`(^|\\D)${mask.replace(/\W/g, "")}(\\D|$)`).test(text)) ||
      (name.length >= 6 && text.includes(name))
    ) {
      out.push(a.key);
    }
  }
  return out;
}

/** A row that never pairs: a deposit, a withdrawal, a cash advance or loan, income, or a person-to-person payment. */
export function ownTransferBlocked(row: { description: string; pfcPrimary: string | null; pfcDetailed: string | null }): boolean {
  const detailed = (row.pfcDetailed ?? "").toUpperCase();
  const primary = (row.pfcPrimary ?? "").toUpperCase();
  if (primary === "INCOME" || detailed.startsWith("INCOME_")) return true;
  if (/_(DEPOSIT|WITHDRAWAL|CASH_ADVANCES_AND_LOANS)$/.test(detailed)) return true;
  return /\b(zelle|venmo|cash\s?app|paypal)\b/i.test(row.description);
}
