// ⭐ (F1 item 4) ONE CARD, ONE BALANCE. A bank-linked card used to read two ways:
// Overview and Cards read the bank's liability figure first; Register's tile and
// the Debt page read the saved debt row, which stops following the bank once a
// payment is recorded by hand (`balance_source = 'manual'`). The owner's call:
//
//     the one balance = the bank's figure, LESS payments recorded in H2 that the
//     bank has not posted yet. When the bank posts the payment the two meet, and
//     it is never subtracted twice.
//
// THE RULE (read-time only; nothing saved is rewritten):
//   - A debt is "bank-linked" when it is active, points at a Plaid credit-card
//     account (`plaid_account_id`) and that account holds a liability figure
//     (`plaid_accounts.liability_balance`). Any other debt is untouched.
//   - Its balance is that liability figure, as of `liability_last_fetched_at`.
//   - A RECORDED PAYMENT is a claim: a row the household typed ("Payment —
//     <debt>", `source = 'manual'`, no Plaid id) tagged to the debt, negative
//     (money out of checking), `payment_state` claimed or confirmed, dated within
//     CLAIM_LOOKBACK_DAYS. (A confirmed claim has left checking; that is not the
//     card posting it.)
//   - POSTED AT THE CARD: a row on THAT card's own account that reads as a
//     payment (`classifyLiabilityRow`: the card feed's own payment credit) of the
//     SAME amount to the cent, dated no more than POSTED_GRACE_DAYS before the
//     claim's date (a person records a payment after it was made, so the card can
//     show it a little before the claim's day) and any day after, one to one (the
//     oldest claim takes the first such row). No row, or a different amount, and
//     the claim has not posted. The grace errs toward "posted": the one thing this
//     must never do is subtract a payment the bank's figure already holds.
//   - Not posted claims are subtracted from the bank's figure; posted ones never
//     are. A payment the card posted AFTER the liability was read is netted by
//     the existing rule (`lib/debtPending.ts`: a card-feed payment row dated
//     after the liability's day) and so is never also a claim here: the claim
//     matches that very row and stops counting.
//
// The card's `payment_state` and the debt row's saved columns are not read for
// anything but the claim list; the debt "refresh" route (which overwrites the
// APR) is not touched.

import { and, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import { db, plaidAccountsTable, transactionsTable } from "@workspace/db";
import { classifyLiabilityRow } from "@workspace/avalanche-core";
import type { DebtRow } from "./debtPending";
import { CLAIM_LOOKBACK_DAYS } from "./paymentPairing";
import { addDaysISO, householdDayOf, householdTodayISO } from "./householdClock";

/** A card row up to this many days before the claim's date is still that payment. */
export const POSTED_GRACE_DAYS = 5;

export type RecordedPayment = { id: string; cents: number; occurredOn: string };
export type CardPaymentRow = { id: string; cents: number; occurredOn: string };

/**
 * ⭐ The pure rule: which recorded payments the card has NOT posted yet. Oldest
 * claim first, each takes the earliest unused card payment of the same cents
 * dated no earlier than the grace window before it. Returns the unposted claims.
 */
export function unpostedPayments(
  recorded: readonly RecordedPayment[],
  cardPayments: readonly CardPaymentRow[],
  /** The household day the bank's figure was read (null when unknown): see "READ AFTER IT POSTED". */
  readDay: string | null = null,
): RecordedPayment[] {
  const claims = [...recorded].sort((a, b) => (a.occurredOn < b.occurredOn ? -1 : a.occurredOn > b.occurredOn ? 1 : a.id.localeCompare(b.id)));
  const rows = [...cardPayments].sort((a, b) => (a.occurredOn < b.occurredOn ? -1 : a.occurredOn > b.occurredOn ? 1 : a.id.localeCompare(b.id)));
  const used = new Set<string>();
  const out: RecordedPayment[] = [];
  for (const c of claims) {
    const hit = rows.find((r) => !used.has(r.id) && r.cents === c.cents && r.occurredOn >= addDaysISO(c.occurredOn, -POSTED_GRACE_DAYS));
    if (hit) used.add(hit.id);
    // ⭐ (F1 review fix 5) READ AFTER IT POSTED: a figure read more than POSTED_GRACE_DAYS after the claim's
    // date already holds the payment (a card posts within days), whether or not its row has synced yet.
    // ONE CASE THE DATA CANNOT TELL APART, a known and bounded behaviour: the figure read EARLIER THE SAME DAY the
    // payment posts. Its card row is dated that day, so it matches the claim (posted) and the claim is subtracted
    // ZERO times, though that earlier read does not hold it, until the next liability read. The error is the one
    // payment, for under a day, in the safe direction (the figure never drops below what the bank reported).
    else if (readDay == null || readDay <= addDaysISO(c.occurredOn, POSTED_GRACE_DAYS)) out.push(c);
  }
  return out;
}

export interface LinkedCard {
  debtId: string;
  /** The bank's liability figure for the card. */
  bank: number;
  /** When the bank's figure was read. */
  fetchedAt: Date | null;
  /** Recorded payments the card has not posted yet. */
  unposted: { total: number; count: number; latestOn?: string };
  /** The recorded payments behind `unposted`, with their days. */
  unpostedPayments: RecordedPayment[];
  /** `bank − unposted`, never below 0: the one balance. */
  balance: number;
}

const toCents = (n: number | string): number => Math.round(Math.abs(Number(n) || 0) * 100);

/** The household's bank-linked card debts, resolved. Debts that are not bank-linked are absent from the map. */
export async function loadLinkedCards(
  householdId: string,
  debts: readonly Pick<DebtRow, "id" | "status" | "plaidAccountId">[],
): Promise<Map<string, LinkedCard>> {
  const linkedDebts = debts.filter((d) => d.status === "active" && !!d.plaidAccountId);
  const out = new Map<string, LinkedCard>();
  if (linkedDebts.length === 0) return out;
  const accts = await db
    .select({
      id: plaidAccountsTable.id,
      externalId: plaidAccountsTable.accountId,
      type: plaidAccountsTable.type,
      kind: plaidAccountsTable.liabilityKind,
      balance: plaidAccountsTable.liabilityBalance,
      fetchedAt: plaidAccountsTable.liabilityLastFetchedAt,
    })
    .from(plaidAccountsTable)
    .where(
      and(
        eq(plaidAccountsTable.householdId, householdId),
        inArray(plaidAccountsTable.id, [...new Set(linkedDebts.map((d) => d.plaidAccountId!))]),
      ),
    );
  const acctById = new Map(
    accts
      .filter((a) => a.type === "credit" && (a.kind == null || a.kind === "credit") && a.balance != null && Number.isFinite(Number(a.balance)))
      .map((a) => [a.id, a] as const),
  );
  const cards = linkedDebts.filter((d) => acctById.has(d.plaidAccountId!));
  if (cards.length === 0) return out;

  const t = transactionsTable;
  const since = addDaysISO(householdTodayISO(), -CLAIM_LOOKBACK_DAYS);
  const claims = await db
    .select({ id: t.id, debtId: t.debtId, amount: t.amount, occurredOn: t.occurredOn, state: t.paymentState })
    .from(t)
    .where(
      and(
        eq(t.householdId, householdId),
        inArray(t.debtId, cards.map((d) => d.id)),
        isNull(t.plaidTransactionId),
        eq(t.source, "manual"),
        lt(t.amount, "0"),
        gte(t.occurredOn, since),
      ),
    );
  const recorded = claims.filter((c) => c.state === "claimed" || c.state === "confirmed");
  const minDay = recorded.reduce((m, c) => (c.occurredOn < m ? c.occurredOn : m), "9999-12-31");
  const feed =
    recorded.length === 0
      ? []
      : await db
          .select({
            id: t.id,
            accountId: t.plaidAccountId,
            source: t.source,
            amount: t.amount,
            occurredOn: t.occurredOn,
            description: t.description,
            pfcPrimary: t.pfcPrimary,
            pfcDetailed: t.pfcDetailed,
            isExternalCardPayment: t.isExternalCardPayment,
          })
          .from(t)
          .where(
            and(
              eq(t.householdId, householdId),
              inArray(t.plaidAccountId, cards.map((d) => acctById.get(d.plaidAccountId!)!.externalId)),
              // (F1 review fix 2) A card row may be dated up to POSTED_GRACE_DAYS BEFORE the claim and still be it.
              gte(t.occurredOn, addDaysISO(minDay, -POSTED_GRACE_DAYS)),
            ),
          );

  for (const d of cards) {
    const a = acctById.get(d.plaidAccountId!)!;
    const bank = Number(a.balance);
    const mine: RecordedPayment[] = recorded
      .filter((c) => c.debtId === d.id)
      .map((c) => ({ id: c.id, cents: toCents(c.amount), occurredOn: c.occurredOn }));
    const cardPayments: CardPaymentRow[] = feed
      .filter((r) => r.accountId === a.externalId)
      .flatMap((r) => {
        const k = classifyLiabilityRow(r);
        return k?.kind === "payment" ? [{ id: r.id, cents: toCents(k.amount), occurredOn: r.occurredOn }] : [];
      });
    const unposted = unpostedPayments(mine, cardPayments, a.fetchedAt ? householdDayOf(a.fetchedAt) : null);
    const total = unposted.reduce((s, c) => s + c.cents, 0) / 100;
    out.set(d.id, {
      debtId: d.id,
      bank,
      fetchedAt: a.fetchedAt ?? null,
      unposted: { total, count: unposted.length, ...(unposted.length > 0 ? { latestOn: unposted.reduce((m, c) => (c.occurredOn > m ? c.occurredOn : m), "") } : {}) },
      unpostedPayments: unposted,
      balance: Math.max(0, Math.round((bank - total) * 100) / 100),
    });
  }
  return out;
}
