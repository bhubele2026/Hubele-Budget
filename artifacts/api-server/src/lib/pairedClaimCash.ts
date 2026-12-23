// ⭐ (F1 review fix 1) A HAND-RECORDED PAYMENT THAT IS PAIRED AT READ TIME, NOT YET
// LINKED, IS ALREADY REPRESENTED BY ITS BANK ROW. Cash zeroes a claim the confirm
// pass linked (`claimConfirmed`); the read-time pairing (`paymentTwins.ts`,
// `pairManualPayments`) also pairs claims the confirm pass never linked (a loan
// named by payee). Before the person presses the "same payment" Fix, such a pair
// counted twice in cash while counting once in every spend reader. This marks the
// claim of an unlinked pair like a confirmed one, through the SAME pairing answer
// the spend readers use, only when its bank row is one of the rows the ledger reads
// AND the cash rule counts that bank row: a twin on another account, or a hold that
// expired, adds nothing to cash, so its claim must keep counting (the money is never
// dropped from both sides). Read-time only; nothing written.
import { classifyCashRows, type BankAccountIds, type CashRow } from "@workspace/avalanche-core";
import { db } from "@workspace/db";
import { loadPaymentTwins } from "./paymentTwins";
import { expiredHoldsRuleOn, type DbReader } from "./supersededPending";

export async function markPairedClaims(
  householdId: string,
  rows: CashRow[],
  cash: { accountExternalId: BankAccountIds; todayISO: string },
  reader: DbReader = db,
): Promise<CashRow[]> {
  const claims = rows.filter((r) => r.source === "manual" && r.amount < 0 && !r.claimConfirmed);
  if (claims.length === 0) return rows;
  const days = claims.map((r) => r.occurredOn.slice(0, 10)).sort();
  const { pairs } = await loadPaymentTwins(householdId, days[0]!, days[days.length - 1]!, reader);
  const present = new Set(rows.map((r) => r.id));
  const candidates = pairs.filter((p) => !p.linked && present.has(p.twinId));
  if (candidates.length === 0) return rows;
  // The twin has to be money the cash rule sees: on the checking account, not an expired hold, not a replaced
  // pending row. Judged with no snapshot, so a twin the snapshot already holds still reads as the payment.
  const outcomes = classifyCashRows(rows, { anchor: null, accountExternalId: cash.accountExternalId, todayISO: cash.todayISO, expiredHolds: expiredHoldsRuleOn() }).rows;
  const counted = new Set(outcomes.filter((o) => o.counts).map((o) => o.id));
  const paired = new Set(candidates.filter((p) => counted.has(p.twinId)).map((p) => p.claimId));
  if (paired.size === 0) return rows;
  return rows.map((r) => (paired.has(r.id) ? { ...r, claimConfirmed: true } : r));
}
