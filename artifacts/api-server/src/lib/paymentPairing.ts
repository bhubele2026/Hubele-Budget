import { addDaysISO, labelEvidence, plansPaidInFullByName, type MatchPlan, type MatchRow } from "@workspace/avalanche-core";

/** Pure payment pairing (no database, no ledger imports): shared by the confirm pass and the read-time twin pairing. */
/**
 * (PR-D) ⭐ PLANNED ≠ CONFIRMED. A payment logged in the app
 * (`POST /debts/:id/payments`) is a CLAIM — "I paid this" — written with
 * `payment_state = 'claimed'`. It becomes `confirmed` only when a BANK row
 * (a Plaid row on a depository account) pairs with it:
 *
 *   - within CONFIRM_MAX_DAYS of the claim's date, either side;
 *   - the same amount within max($1, 1%);
 *   - and evidence it is THIS debt's payment: the bank row is tagged to the
 *     same debt (`debt_tag`), or it is a card payment naming the debt
 *     (`plansPaidInFullByName`'s `card_payment` rule — the same evidence the
 *     forecast uses for a debt minimum). A row tagged to ANOTHER debt is never
 *     evidence.
 *
 * Several candidates → the closest: debt tag before name, then fewest days,
 * then smallest amount gap, then a posted row before a pending one, then id.
 * One to one: a bank row confirms at most one claim (also a unique index).
 *
 * Why it matters for cash: before PR-D the claim AND the bank row both left
 * checking on the ledger — the same payment counted twice. A confirmed claim
 * now adds 0 (`classifyCashRows` reason `claim_confirmed`); the bank row is the
 * payment. A claim whose bank row disappears (deleted by Plaid, FK SET NULL)
 * goes back to `claimed` on the next pass and counts again.
 */
export const CONFIRM_MAX_DAYS = 10;
/** Claims older than this stay claims: no bank row is looked for any more. */
export const CLAIM_LOOKBACK_DAYS = 90;
const CONFIRM_MIN_TOLERANCE_CENTS = 100;
const CONFIRM_SHARE = 0.01;

const cents = (n: number | string): number => Math.round(Math.abs(Number(n) || 0) * 100);
const dayNumber = (iso: string): number => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return Math.round(Date.UTC(y!, m! - 1, d!) / 86_400_000);
};

export type ClaimConfirmation = {
  claimId: string;
  bankTxnId: string;
  /** `payee_name` only from `pairManualPayments`: the same amount, within days, naming the debt. */
  evidence: "debt_tag" | "card_payment" | "payee_name";
};

export type Claim = { id: string; debtId: string; occurredOn: string; amount: number };
export type BankRow = {
  id: string;
  occurredOn: string;
  amount: number;
  description: string | null;
  debtId: string | null;
  pending: boolean;
  isExternalCardPayment: boolean;
  pfcDetailed: string | null;
};

/**
 * The pure pairing step: which claim each bank row confirms. Exported for the
 * unit-level tests; `confirmDebtPaymentClaims` is the only writer.
 */
export function pairClaimsWithBankRows(
  claims: readonly Claim[],
  rows: readonly BankRow[],
  debtNameById: ReadonlyMap<string, string>,
  /** (F1 item 3) A tighter window and the exact amount, for `pairManualPayments`. Default: the confirm pass's own. */
  opts: { maxDays?: number; exactCents?: boolean; payeeName?: boolean } = {},
): ClaimConfirmation[] {
  const maxDays = opts.maxDays ?? CONFIRM_MAX_DAYS;
  type Cand = { claim: Claim; row: BankRow; evidence: ClaimConfirmation["evidence"]; days: number; gap: number };
  const cands: Cand[] = [];
  for (const claim of claims) {
    const claimCents = cents(claim.amount);
    const tolerance = opts.exactCents ? 0 : Math.max(CONFIRM_MIN_TOLERANCE_CENTS, Math.round(claimCents * CONFIRM_SHARE));
    for (const row of rows) {
      if (row.amount >= 0) continue;
      const days = Math.abs(dayNumber(row.occurredOn) - dayNumber(claim.occurredOn));
      if (days > maxDays) continue;
      const gap = Math.abs(cents(row.amount) - claimCents);
      if (gap > tolerance) continue;
      let evidence: ClaimConfirmation["evidence"] | null = null;
      if (row.debtId) {
        if (row.debtId === claim.debtId) evidence = "debt_tag";
      } else {
        // The forecast's own card-payment evidence, asked about this one pair:
        // the plan is dated on the row and sized at the smaller of the two, so
        // the window and the amount above are this module's, and only the
        // "is this a payment naming the debt" judgement is planMatch's.
        const plan: MatchPlan = {
          key: claim.id,
          itemId: `debt:${claim.debtId}`,
          occurrenceDate: row.occurredOn,
          date: row.occurredOn,
          amount: -Math.min(claimCents, cents(row.amount)) / 100,
          label: debtNameById.get(claim.debtId) ?? "",
          debtId: claim.debtId,
        };
        const matchRow: MatchRow = {
          txnId: row.id,
          occurredOn: row.occurredOn,
          amount: row.amount,
          description: row.description,
          isExternalCardPayment: row.isExternalCardPayment,
          pfcDetailed: row.pfcDetailed,
          debtId: null,
          onChecking: true,
          plaidChecking: true,
        };
        if (plansPaidInFullByName([plan], [matchRow]).length > 0) evidence = "card_payment";
        // (F1 item 3) A loan or a bank-to-bank payment is no "card payment": the same exact amount, within days,
        // to the same payee (a distinctive word of the debt's name in the row's words) is the same payment.
        else if (opts.payeeName && labelEvidence(debtNameById.get(claim.debtId) ?? "", row.description)) evidence = "payee_name";
      }
      if (evidence) cands.push({ claim, row, evidence, days, gap });
    }
  }
  const rank = (e: ClaimConfirmation["evidence"]) => (e === "debt_tag" ? 0 : e === "card_payment" ? 1 : 2);
  cands.sort(
    (a, b) =>
      rank(a.evidence) - rank(b.evidence) ||
      a.days - b.days ||
      a.gap - b.gap ||
      Number(a.row.pending) - Number(b.row.pending) ||
      a.claim.id.localeCompare(b.claim.id) ||
      a.row.id.localeCompare(b.row.id),
  );
  const usedClaims = new Set<string>();
  const usedRows = new Set<string>();
  const out: ClaimConfirmation[] = [];
  for (const c of cands) {
    if (usedClaims.has(c.claim.id) || usedRows.has(c.row.id)) continue;
    usedClaims.add(c.claim.id);
    usedRows.add(c.row.id);
    out.push({ claimId: c.claim.id, bankTxnId: c.row.id, evidence: c.evidence });
  }
  return out;
}

/** (F1 item 3) Days either side within which a hand-recorded payment and a bank row are one payment. */
export const SAME_PAYMENT_MAX_DAYS = 3;

/**
 * ⭐ (F1 item 3) A HAND-RECORDED PAYMENT AND THE BANK'S ROW FOR IT ARE ONE
 * PAYMENT. The pure pairing for payments NOT yet linked by the confirm pass:
 * the same card or debt (the bank row is tagged to it, or reads as a payment
 * naming it: the confirm pass's own evidence), the same amount to the cent,
 * dates within SAME_PAYMENT_MAX_DAYS, one to one, the closest first (debt tag
 * before name, then fewest days, then a posted row before a pending one, then
 * id). Read-time: it counts the pair once before anyone merges it, and the
 * "same payment" fix writes the same link the confirm pass would
 * (`payment_state = 'confirmed'`, `confirmed_by_txn_id`).
 */
export function pairManualPayments(
  claims: readonly Claim[],
  rows: readonly BankRow[],
  debtNameById: ReadonlyMap<string, string>,
): ClaimConfirmation[] {
  return pairClaimsWithBankRows(claims, rows, debtNameById, { maxDays: SAME_PAYMENT_MAX_DAYS, exactCents: true, payeeName: true });
}

