// ⭐ THE "PAID" CHIP ON A BUDGET CARD LINE = WHAT THE CARD ITSELF SHOWS AS PAID THAT MONTH.
//
// The chip beside a linked card's Budget line used to total the bank-side debits Rule B left out of the line
// (`aggregateBudgetMonth`'s `cardPaid`): a payment made from another bank, or a card-side payment no bank debit matched,
// never reached it, so the Budget read far less than Cards (which counts the payments on the card's own account) for
// the same card and month. The chip is now the Cards page's own figure: the rows `classifyCardRows`
// puts in the "payment" bucket (the ONE classification pass, `readClassifiedCardRows`), on the card's own account, dated
// in the calendar month of the Budget page. Nothing here classifies a row: it asks the Cards function and keeps its
// payments.
//
// It stays out of every total (the line's actual, the group and summary totals, the picture's plan/actual/over, the
// weekly figure, `spendingReconciliation`): `budgetExclusions` is untouched and decides, exactly as before, which bank-side
// debits count on no line. This only changes what the chip DISPLAYS, and which rows its click-in lists.
//
// A card that is not on the Cards page (not an Amex card H2 reads) has no figure there, so its line keeps the bank-side
// chip as before. A month Cards cannot read (before tracking began, or one that has not started) does too.
import { addDaysISO } from "./householdClock";
import { monthEndExclusive } from "./monthBounds";
import { AmexSummaryError, readClassifiedCardRows, resolveCardScope, type ClassifiedCardRow } from "./amexSummary";

/** The card-side payments in a Budget month, by the card's external account id (only the cards asked for that Cards reads). */
export type CardSidePayments = ReadonlyMap<string, readonly ClassifiedCardRow[]>;

export async function loadCardSidePayments(
  householdId: string,
  ownerUserId: string,
  monthStart: string,
  /** The linked cards' external account ids (`budgetExclusions`' values). */
  accountIds: Iterable<string>,
): Promise<CardSidePayments> {
  const wanted = [...new Set(accountIds)];
  if (wanted.length === 0) return new Map();
  let scope;
  try {
    scope = await resolveCardScope(householdId, ownerUserId, {
      accountId: "all",
      from: monthStart,
      to: addDaysISO(monthEndExclusive(monthStart), -1),
    });
  } catch (err) {
    if (err instanceof AmexSummaryError) return new Map();
    throw err;
  }
  const onCardsPage = new Set(scope.scopeIds);
  const ids = wanted.filter((id) => onCardsPage.has(id));
  if (ids.length === 0) return new Map();
  // Only the asked-for cards' rows are read; each row is classified on its own, so the scope never changes a row's bucket.
  const { classified } = await readClassifiedCardRows(householdId, ownerUserId, { ...scope, scopeIds: ids, scopeRows: scope.scopeRows.filter((r) => ids.includes(r.accountId)), inScope: new Set(ids) });
  const out = new Map<string, ClassifiedCardRow[]>(ids.map((id) => [id, []]));
  for (const row of classified) if (row.bucket === "payment") out.get(row.txn.plaidAccountId!)?.push(row);
  return out;
}

/** The chip's whole cents for one card: the sum of its payment rows. */
export const cardSidePaidCents = (rows: readonly ClassifiedCardRow[]): number => rows.reduce((t, r) => t + r.cents, 0);
