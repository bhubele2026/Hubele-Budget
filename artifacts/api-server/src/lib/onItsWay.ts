// ⭐ MONEY ON ITS WAY: THE ONE FUNCTION THAT DECIDES IT.
//
// The owner paid a linked card in full. The card shows the payment the same day (a positive "payment" credit on the card
// account); the bank's debit posts 0 to a few days later. Until it does, nothing in H2 knows the money is spent: checking,
// the Forecast, "Pay this Friday" and the avalanche extra all still count it. A payment the card shows, with no bank debit
// yet, is ON ITS WAY: it is held against the main checking account from the card's date until the debit arrives.
//
//   - WHAT IS HELD. A positive credit on a linked credit-card account that says it is a card payment (the way the pairing
//     in ownTransfers.ts tells one: Plaid's card-payment category, or the word "payment" in its text), and not a refund,
//     a statement credit, a reversal, an adjustment, cash back, a reward or a balance transfer (said or not by the bank's
//     category). Never a row already paired (`own_transfer_pair_id`), a row a person marked "not a transfer", a pending row
//     a posted row replaced or that expired (they count nowhere), a row marked `not_from_checking`, or a payment the card
//     itself later returned (a later negative row of the same cents on the same card with return / reversal wording).
//     A row a person filed BY HAND as a Transfer is still a card payment and is held.
//   - WHAT RELEASES IT. One bank debit on the main checking account, the same amount to the cent, dated from
//     CARD_CREDIT_PAIR_BEFORE days before to ON_ITS_WAY_DEBIT_AFTER_DAYS after the card's date (the same "before" the
//     forecast's own card-credit pairing uses). One debit releases one hold and one hold is released by one debit. THREE
//     PASSES, so a plain transfer of the same cents never releases a hold while the real payment is still on its way:
//       1. a debit that names the card (its last four or name), or is tagged to the card's debt;
//       2. a payment-like debit: the bank's card-payment category, or text naming the card's issuer (its institution
//          name, or the abbreviated issuer payment names the pairing already knows);
//       3. any other debit of the same cents, unless the forecast already gave it a job (a plan or recurring item it
//          matched, `claimedDebitIds`) or it is tagged to another debt.
//     In a pass the credits go oldest first and each takes the earliest unused debit that fits. A debit that names another
//     of our cards releases only that card's hold. A four-digit group that is none of our cards (a trace number) names
//     nothing. Two equal payments on two cards hold twice and release one each.
//   - PENDING DEBITS. The bank balance counts a pending debit in full (cash rule: `counted`), so a hold ends the moment a
//     pending debit appears, not when it posts. A pending debit that expired (7 days, counts nowhere) or that a posted row
//     replaced does not release (the posted row does). A debit dated after today releases only when the forecast puts it on
//     its curve (flagged for the forecast, as `inForecast` reads it): the money is then subtracted once, on its date.
//     Nothing is added to or taken from the bank figure itself.
//   - FIXED START (a hold is never dropped by itself). A card payment is a candidate only when dated on or after the later
//     of ON_ITS_WAY_START (the day this rule starts: earlier payments were never held and are not judged) and the day the
//     main checking account's stored history begins (before that its debit cannot be judged). There is no rolling
//     look-back: a hold stays until its debit pairs, the payment is returned, or the owner marks it. No bank account,
//     snapshot or stored row on it: nothing is held.
//   - ERRORS. A database error inside the read propagates: the forecast fails loudly rather than quietly leaving a hold
//     out. The Watch loads it through its own catch and skips the check for that look.
//
// Reads only. Nothing calls Plaid or a model. A household with nothing on its way gets an empty answer, and every caller
// treats empty as "no change".
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db, debtsTable, forecastSettingsTable, plaidAccountsTable, plaidItemsTable, transactionsTable } from "@workspace/db";
import { CARD_CREDIT_PAIR_BEFORE, paymentNamesCardIssuer } from "@workspace/avalanche-core";
import { addDaysISO, householdTodayISO } from "./householdClock";
import { loadAccountNamer } from "./debtNames";
import { findSupersededPending } from "./supersededPending";
import { readBankSet } from "./bankSet";
import { issuerTokens, namedCards, namesIssuerText, type NamedCard } from "./ownTransfers";

/** The day this rule starts. A card payment dated before it was never held and is not judged. `ON_ITS_WAY_START` (env) moves it for tests. */
export const ON_ITS_WAY_START = "2026-12-01";
export const onItsWayStart = (): string => (process.env.ON_ITS_WAY_START && /^\d{4}-\d\d-\d\d$/.test(process.env.ON_ITS_WAY_START) ? process.env.ON_ITS_WAY_START : ON_ITS_WAY_START);

/** The bank's debit may be dated this many days BEFORE the card's date (the forecast's own card-credit pairing's window). */
export const ON_ITS_WAY_DEBIT_BEFORE_DAYS = CARD_CREDIT_PAIR_BEFORE;
/** …and this many days AFTER it. */
export const ON_ITS_WAY_DEBIT_AFTER_DAYS = 7;

const CARD_PAYMENT_PFC = "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT";
const NOT_A_PAYMENT = /\b(refund|statement credit|reversal|adjustment|cash ?back|reward|balance transfer)/i;
const RETURNED = /\b(return(ed)?|revers(al|ed)|unpaid|nsf|chargeback|reject(ed)?)\b/i;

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
  /** Cards (account ids) whose debt the debit is tagged to. */
  taggedCards?: string[];
  /** The bank's own category says card payment. */
  paymentLike?: boolean;
  /** Cards (account ids) whose issuer the debit's text names. */
  issuerOf?: string[];
  /** Pass 3 never takes it: the forecast gave it a job, or it is tagged to another debt. */
  blocked?: boolean;
}

const dayGap = (a: string, b: string): number => Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000);

/**
 * The pairing of card payments with bank debits, one to one. Pure. Returns credit id → debit id; every credit not in it is
 * on its way. Three passes (see the header): names the card or tagged to its debt; payment-like (category or issuer name);
 * any other unblocked debit. In a pass the credits go oldest first and each takes the earliest unused debit that fits.
 */
export function releaseHolds(credits: readonly PayCredit[], debits: readonly PayDebit[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  const byDate = <T extends { date: string; id: string }>(a: T, b: T): number => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1);
  const orderedCredits = [...credits].sort(byDate);
  const orderedDebits = [...debits].sort(byDate);
  const fits = (d: PayDebit, c: PayCredit): boolean => {
    if (used.has(d.id) || d.cents !== c.cents) return false;
    const gap = dayGap(d.date, c.date);
    return gap >= -ON_ITS_WAY_DEBIT_BEFORE_DAYS && gap <= ON_ITS_WAY_DEBIT_AFTER_DAYS;
  };
  const namesThis = (d: PayDebit, c: PayCredit): boolean => (d.named.kind === "linked" && d.named.accountIds.includes(c.accountId)) || !!d.taggedCards?.includes(c.accountId);
  // A debit that names another of our cards is that card's, in every pass.
  const namesOther = (d: PayDebit, c: PayCredit): boolean => d.named.kind === "linked" && !d.named.accountIds.includes(c.accountId);
  const passes: Array<(d: PayDebit, c: PayCredit) => boolean> = [
    (d, c) => namesThis(d, c),
    (d, c) => !namesOther(d, c) && (!!d.paymentLike || !!d.issuerOf?.includes(c.accountId)),
    (d, c) => !namesOther(d, c) && !d.blocked,
  ];
  for (const ok of passes) {
    for (const c of orderedCredits) {
      if (out.has(c.id)) continue;
      const hit = orderedDebits.find((d) => fits(d, c) && ok(d, c));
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
  opts: {
    /** The checking account (or, with two banks, accounts) a card payment may be debited from. */
    bankAccountExternalId: string | readonly string[] | null;
    hasSnapshot: boolean;
    today?: string;
    /** Bank rows the forecast already gave a job (a plan or recurring item it matched, a stored match): pass 3 never takes them. */
    claimedDebitIds?: ReadonlySet<string>;
  },
): Promise<OnItsWay> {
  const bank = opts.bankAccountExternalId;
  const t = transactionsTable;
  if (!bank || bank.length === 0 || !opts.hasSnapshot) return NOTHING_ON_ITS_WAY;
  const bankIds: string[] = typeof bank === "string" ? [bank] : [...bank];
  const onBank = typeof bank === "string" ? eq(t.plaidAccountId, bank) : inArray(t.plaidAccountId, bankIds);
  const today = opts.today ?? householdTodayISO();

  const accounts = await db
    .select({
      id: plaidAccountsTable.id,
      accountId: plaidAccountsTable.accountId,
      type: plaidAccountsTable.type,
      name: plaidAccountsTable.name,
      mask: plaidAccountsTable.mask,
      institutionName: plaidItemsTable.institutionName,
      institutionSlug: plaidItemsTable.institutionSlug,
    })
    .from(plaidAccountsTable)
    .leftJoin(plaidItemsTable, eq(plaidItemsTable.id, plaidAccountsTable.itemId))
    .where(and(eq(plaidAccountsTable.householdId, householdId), sql`${plaidAccountsTable.accountId} is not null`));
  const cards = accounts.filter((a) => (a.type ?? "").toLowerCase() === "credit");
  if (cards.length === 0) return NOTHING_ON_ITS_WAY;
  const cardIds = cards.map((c) => c.accountId!);
  const cardById = new Map(cards.map((c) => [c.accountId!, c] as const));

  // The first day the main account has a stored row: a payment before it cannot be judged.
  const [first] = await db
    .select({ day: sql<string | null>`min(${t.occurredOn})` })
    .from(t)
    .where(and(eq(t.householdId, householdId), onBank));
  const historyStart = first?.day ?? null;
  if (!historyStart) return NOTHING_ON_ITS_WAY;
  const start = onItsWayStart();
  const creditFrom = historyStart > start ? historyStart : start;

  const cardRows = await db
    .select({
      id: t.id,
      plaidAccountId: t.plaidAccountId,
      amount: t.amount,
      description: t.description,
      pending: t.pending,
      occurredOn: t.occurredOn,
      pfcDetailed: t.pfcDetailed,
      isTransfer: t.isTransfer,
      isTransferUserOverridden: t.isTransferUserOverridden,
      ownTransferPairId: t.ownTransferPairId,
      notFromChecking: t.notFromChecking,
    })
    .from(t)
    .where(and(eq(t.householdId, householdId), inArray(t.plaidAccountId, cardIds), gte(t.occurredOn, creditFrom), lte(t.occurredOn, today)));
  const candidates = cardRows.filter((r) => Number(r.amount) > 0);
  if (candidates.length === 0) return NOTHING_ON_ITS_WAY;
  const returns = cardRows.filter((r) => Number(r.amount) < 0 && RETURNED.test(r.description));

  const earliest = candidates.reduce((m, r) => (r.occurredOn < m ? r.occurredOn : m), candidates[0]!.occurredOn);
  const debitRows = await db
    .select({ id: t.id, amount: t.amount, description: t.description, occurredOn: t.occurredOn, pending: t.pending, forecastFlag: t.forecastFlag, ownTransferPairId: t.ownTransferPairId, debtId: t.debtId, pfcDetailed: t.pfcDetailed })
    .from(t)
    .where(and(eq(t.householdId, householdId), onBank, gte(t.occurredOn, addDaysISO(earliest, -ON_ITS_WAY_DEBIT_BEFORE_DAYS)), sql`${t.amount} < 0`));

  // Pending rows that count nowhere (replaced by a posted row, or expired) neither hold nor release. Read only with a pending row.
  const anyPending = candidates.some((r) => r.pending) || debitRows.some((r) => r.pending);
  const dead = anyPending ? await findSupersededPending(householdId, db, { today }) : null;
  const gone = (id: string): boolean => !!dead && (dead.replacedIds.has(id) || dead.expiredIds.has(id));

  const credits: PayCredit[] = [];
  for (const r of candidates) {
    if (gone(r.id) || r.notFromChecking || r.ownTransferPairId) continue;
    // A person said "this is not a transfer": it is not a card payment. Filing it BY HAND as a Transfer is still a payment.
    if (r.isTransferUserOverridden && !r.isTransfer) continue;
    if (NOT_A_PAYMENT.test(r.description)) continue;
    const says = (r.pfcDetailed ?? "").toUpperCase() === CARD_PAYMENT_PFC;
    if (!says && !/\bpayment\b/i.test(r.description)) continue;
    credits.push({ id: r.id, description: r.description, pending: !!r.pending, accountId: r.plaidAccountId!, date: r.occurredOn, cents: Math.round(Number(r.amount) * 100) });
  }
  if (credits.length === 0) return NOTHING_ON_ITS_WAY;

  // A payment the card itself returned (a later negative row of the same cents with return wording) never left: one return ends one hold.
  const spent = new Set<string>();
  const returnedIds = new Set<string>();
  for (const c of [...credits].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1))) {
    const hit = returns
      .filter((r) => !spent.has(r.id) && r.plaidAccountId === c.accountId && Math.round(-Number(r.amount) * 100) === c.cents && r.occurredOn >= c.date && !gone(r.id))
      .sort((a, b) => (a.occurredOn < b.occurredOn ? -1 : 1))[0];
    if (hit) {
      spent.add(hit.id);
      returnedIds.add(c.id);
    }
  }

  // Which card each debt belongs to, for a debit tagged to a debt.
  const debtRows = await db.select({ id: debtsTable.id, plaidAccountId: debtsTable.plaidAccountId }).from(debtsTable).where(eq(debtsTable.householdId, householdId));
  const cardOfRow = new Map(cards.map((c) => [c.id, c.accountId!] as const));
  const cardOfDebt = new Map(debtRows.filter((d) => d.plaidAccountId && cardOfRow.has(d.plaidAccountId)).map((d) => [d.id, cardOfRow.get(d.plaidAccountId!)!] as const));
  const issuerOf = new Map(cards.map((c) => [c.accountId!, issuerTokens(c.institutionName, c.institutionSlug)] as const));
  const claimed = opts.claimedDebitIds ?? new Set<string>();

  const debits: PayDebit[] = [];
  for (const r of debitRows) {
    // A debit already paired with a row (an own-account transfer) is spoken for; a future-dated one counts only when the forecast reads it.
    if (gone(r.id) || r.ownTransferPairId) continue;
    if (r.occurredOn > today && !r.forecastFlag) continue;
    const tagged = r.debtId ? cardOfDebt.get(r.debtId) : undefined;
    debits.push({
      id: r.id,
      date: r.occurredOn,
      cents: -Math.round(Number(r.amount) * 100),
      named: namedCards(r.description, cards),
      ...(tagged ? { taggedCards: [tagged] } : {}),
      paymentLike: (r.pfcDetailed ?? "").toUpperCase() === CARD_PAYMENT_PFC || paymentNamesCardIssuer(r.description),
      issuerOf: cards.filter((c) => namesIssuerText(r.description, issuerOf.get(c.accountId!))).map((c) => c.accountId!),
      blocked: claimed.has(r.id) || (!!r.debtId && !tagged),
    });
  }

  const released = releaseHolds(credits.filter((c) => !returnedIds.has(c.id)), debits);
  const stillHeld = credits.filter((c) => !released.has(c.id) && !returnedIds.has(c.id));
  // The card's one name (its current short name; the page adds the "••" mask), read once and only when something is held.
  const nameOf = stillHeld.length > 0 ? await loadAccountNamer(householdId) : null;
  const held: HeldPayment[] = stillHeld
    .map((c) => {
      const card = cardById.get(c.accountId);
      const named = nameOf?.(c.accountId);
      return { id: c.id, date: c.date, cents: c.cents, accountId: c.accountId, accountName: named?.name ?? card?.name ?? null, mask: card?.mask ?? null, description: c.description ?? "", pending: !!c.pending };
    })
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  return { rows: held, cents: held.reduce((s, h) => s + h.cents, 0) };
}

/** What is on its way for a household, resolving its main checking account the way the forecast does. */
export async function onItsWayFor(householdId: string, ownerUserId: string, opts: { claimedDebitIds?: ReadonlySet<string> } = {}): Promise<OnItsWay> {
  const [settings] = await db.select().from(forecastSettingsTable).where(eq(forecastSettingsTable.userId, ownerUserId));
  const set = await readBankSet({ householdId, settings });
  return readOnItsWay(householdId, { bankAccountExternalId: set.externalIds, hasSnapshot: settings?.bankSnapshotBalance != null, ...opts });
}
