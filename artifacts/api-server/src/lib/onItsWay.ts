// ⭐ MONEY ON ITS WAY: THE ONE FUNCTION THAT DECIDES IT.
//
// The owner paid a linked card in full. The card shows the payment the same day (a positive "payment" credit on the card
// account); the bank's debit posts 0 to a few days later. Until it does, nothing in H2 knows the money is spent: checking,
// the Forecast, "Pay this Friday" and the avalanche extra all still count it. A payment the card shows, with no bank debit
// yet, is ON ITS WAY: it is held against the main checking account from the card's date until the debit arrives.
//
//   - WHAT IS HELD. A positive credit on a linked credit-card account that says it is a card payment (the way the pairing
//     in ownTransfers.ts tells one: Plaid's card-payment category, or the word "payment" in its text), and not a refund
//     or a statement credit. Never a row already paired (`own_transfer_pair_id`), a row a person flagged "not a transfer",
//     a pending row a posted row replaced or that expired (they count nowhere), or a row marked `not_from_checking`.
//   - WHAT RELEASES IT. One bank debit on the main checking account, the same amount to the cent, dated from
//     ON_ITS_WAY_DEBIT_BEFORE_DAYS before to ON_ITS_WAY_DEBIT_AFTER_DAYS after the card's date. One debit releases one hold
//     and one hold is released by one debit; of two debits that could release a hold the earlier unused one does. A debit
//     whose text names one of our cards (its last four or name, `namedCards`) releases only that card's hold. A four-digit
//     group that is none of our cards (a trace or reference number) names nothing: the exact cents and the window decide,
//     as for any unnamed debit (the pairing in ownTransfers.ts refuses such a debit; a hold must not stay on a payment the
//     bank has already taken). Two equal payments on two cards hold twice and release one each.
//   - PENDING DEBITS. The bank balance counts a pending debit in full (cash rule: `counted`), so a hold ends the moment a
//     pending debit appears, not when it posts: counting both would count the money twice. A pending debit that expired
//     (7 days, counts nowhere) or that a posted row replaced does not release (the posted row does). Nothing is added to
//     or taken from the bank figure itself: it stays as the bank reads it.
//   - SAFETY BOUND. A card payment dated before the main checking account's stored history begins cannot be judged (its
//     debit may be older than anything stored) and is not held. No bank account, or no stored row on it: nothing is held.
//   - LOOK-BACK. Only payments from the last ON_ITS_WAY_LOOKBACK_DAYS are read: a payment older than that is no longer
//     in transit, whatever the bank shows.
//
// Reads only. Nothing calls Plaid or a model. A household with nothing on its way gets an empty answer, and every caller
// treats empty as "no change".
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db, forecastSettingsTable, plaidAccountsTable, transactionsTable } from "@workspace/db";
import { addDaysISO, householdTodayISO } from "./householdClock";
import { findSupersededPending } from "./supersededPending";
import { resolveSnapshotAccount } from "./resolveSnapshotAccount";
import { namedCards, type NamedCard } from "./ownTransfers";

/** The bank's debit may be dated this many days BEFORE the card's date (a card can date its credit a day late). */
export const ON_ITS_WAY_DEBIT_BEFORE_DAYS = 4;
/** …and this many days AFTER it. */
export const ON_ITS_WAY_DEBIT_AFTER_DAYS = 7;
/** A card payment older than this is not read. */
export const ON_ITS_WAY_LOOKBACK_DAYS = 45;

const CARD_PAYMENT_PFC = "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT";
const NOT_A_PAYMENT = /\b(refund|statement credit|reversal|adjustment|cash ?back|reward)/i;

export interface HeldPayment {
  /** The card's payment row (a transaction id). */
  id: string;
  date: string;
  cents: number;
  accountId: string;
  /** The card's name and last digits, for the rows behind the figure. */
  accountName: string | null;
  mask: string | null;
  /** The card's own words for the row ("Online Payment - Thank You"). */
  description: string;
  pending: boolean;
}

export interface OnItsWay {
  rows: HeldPayment[];
  /** Whole cents, always >= 0: what is held against checking. */
  cents: number;
}

export const NOTHING_ON_ITS_WAY: OnItsWay = { rows: [], cents: 0 };

export interface PayCredit {
  id: string;
  description?: string;
  pending?: boolean;
  accountId: string;
  date: string;
  cents: number;
}
export interface PayDebit {
  id: string;
  date: string;
  /** Positive: the size of the debit. */
  cents: number;
  named: NamedCard;
}

const dayGap = (a: string, b: string): number => Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000);

/**
 * The pairing of card payments with bank debits, one to one. Pure. Returns the credit ids a debit released
 * (credit id → debit id); every credit not in it is on its way.
 *
 * Two passes, so a debit that names a card goes to that card first; then the rest. In each pass the credits go oldest
 * first and each takes the earliest unused debit that fits.
 */
export function releaseHolds(credits: readonly PayCredit[], debits: readonly PayDebit[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  const orderedCredits = [...credits].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  const orderedDebits = [...debits].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  for (const pass of ["named", "any"] as const) {
    for (const c of orderedCredits) {
      if (out.has(c.id)) continue;
      const hit = orderedDebits.find((d) => {
        if (used.has(d.id) || d.cents !== c.cents) return false;
        const gap = dayGap(d.date, c.date);
        if (gap < -ON_ITS_WAY_DEBIT_BEFORE_DAYS || gap > ON_ITS_WAY_DEBIT_AFTER_DAYS) return false;
        if (d.named.kind === "linked") return d.named.accountIds.includes(c.accountId);
        return pass === "any";
      });
      if (hit) {
        out.set(c.id, hit.id);
        used.add(hit.id);
      }
    }
  }
  return out;
}

/** What is on its way, for a household whose main checking account is `bankAccountExternalId`. */
export async function readOnItsWay(
  householdId: string,
  opts: { bankAccountExternalId: string | null; hasSnapshot: boolean; today?: string },
): Promise<OnItsWay> {
  const bank = opts.bankAccountExternalId;
  if (!bank || !opts.hasSnapshot) return NOTHING_ON_ITS_WAY;
  const today = opts.today ?? householdTodayISO();
  const t = transactionsTable;

  const accounts = await db
    .select({ accountId: plaidAccountsTable.accountId, type: plaidAccountsTable.type, name: plaidAccountsTable.name, mask: plaidAccountsTable.mask })
    .from(plaidAccountsTable)
    .where(and(eq(plaidAccountsTable.householdId, householdId), sql`${plaidAccountsTable.accountId} is not null`));
  const cards = accounts.filter((a) => (a.type ?? "").toLowerCase() === "credit");
  if (cards.length === 0) return NOTHING_ON_ITS_WAY;
  const cardIds = cards.map((c) => c.accountId!);
  const cardById = new Map(cards.map((c) => [c.accountId!, c] as const));

  // The safety bound: the first day the main account has a stored row.
  const [first] = await db
    .select({ day: sql<string | null>`min(${t.occurredOn})` })
    .from(t)
    .where(and(eq(t.householdId, householdId), eq(t.plaidAccountId, bank)));
  const historyStart = first?.day ?? null;
  if (!historyStart) return NOTHING_ON_ITS_WAY;

  const from = addDaysISO(today, -ON_ITS_WAY_LOOKBACK_DAYS);
  const creditFrom = from > historyStart ? from : historyStart;
  const creditRows = await db
    .select({
      id: t.id,
      plaidAccountId: t.plaidAccountId,
      amount: t.amount,
      description: t.description,
      pending: t.pending,
      occurredOn: t.occurredOn,
      pfcDetailed: t.pfcDetailed,
      isTransferUserOverridden: t.isTransferUserOverridden,
      ownTransferPairId: t.ownTransferPairId,
      notFromChecking: t.notFromChecking,
    })
    .from(t)
    .where(and(eq(t.householdId, householdId), inArray(t.plaidAccountId, cardIds), gte(t.occurredOn, creditFrom), lte(t.occurredOn, today), sql`${t.amount} > 0`));
  if (creditRows.length === 0) return NOTHING_ON_ITS_WAY;

  const debitRows = await db
    .select({ id: t.id, amount: t.amount, description: t.description, occurredOn: t.occurredOn, ownTransferPairId: t.ownTransferPairId })
    .from(t)
    .where(
      and(
        eq(t.householdId, householdId),
        eq(t.plaidAccountId, bank),
        gte(t.occurredOn, addDaysISO(creditFrom, -ON_ITS_WAY_DEBIT_BEFORE_DAYS)),
        lte(t.occurredOn, today),
        sql`${t.amount} < 0`,
      ),
    );

  // Pending rows that count nowhere (replaced by a posted row, or expired) neither hold nor release.
  const dead = await findSupersededPending(householdId);
  const gone = (id: string): boolean => dead.replacedIds.has(id) || dead.expiredIds.has(id);

  const credits: PayCredit[] = [];
  for (const r of creditRows) {
    if (gone(r.id) || r.notFromChecking || r.isTransferUserOverridden || r.ownTransferPairId) continue;
    const says = (r.pfcDetailed ?? "").toUpperCase() === CARD_PAYMENT_PFC;
    if (!says && (!/\bpayment\b/i.test(r.description) || NOT_A_PAYMENT.test(r.description))) continue;
    credits.push({ id: r.id, description: r.description, pending: !!r.pending, accountId: r.plaidAccountId!, date: r.occurredOn, cents: Math.round(Number(r.amount) * 100) });
  }
  if (credits.length === 0) return NOTHING_ON_ITS_WAY;

  const debits: PayDebit[] = [];
  for (const r of debitRows) {
    // A debit already paired with a row (an own-account transfer) is spoken for.
    if (gone(r.id) || r.ownTransferPairId) continue;
    debits.push({ id: r.id, date: r.occurredOn, cents: -Math.round(Number(r.amount) * 100), named: namedCards(r.description, cards) });
  }

  const released = releaseHolds(credits, debits);
  const held: HeldPayment[] = credits
    .filter((c) => !released.has(c.id))
    .map((c) => {
      const card = cardById.get(c.accountId);
      return { id: c.id, date: c.date, cents: c.cents, accountId: c.accountId, accountName: card?.name ?? null, mask: card?.mask ?? null, description: c.description ?? "", pending: !!c.pending };
    })
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  return { rows: held, cents: held.reduce((s, h) => s + h.cents, 0) };
}

/** What is on its way for a household, resolving its main checking account the way the forecast ledger does. */
export async function onItsWayFor(householdId: string, ownerUserId: string): Promise<OnItsWay> {
  const [settings] = await db.select().from(forecastSettingsTable).where(eq(forecastSettingsTable.userId, ownerUserId));
  const account = await resolveSnapshotAccount({
    householdId,
    bankSnapshotAccountId: settings?.bankSnapshotAccountId ?? null,
    bankSnapshotMask: settings?.bankSnapshotMask ?? null,
  });
  return readOnItsWay(householdId, { bankAccountExternalId: account.externalId, hasSnapshot: settings?.bankSnapshotBalance != null });
}
