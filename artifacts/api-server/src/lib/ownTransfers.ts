// OWN-ACCOUNT TRANSFERS, written onto the rows (the pairing itself is
// `pairOwnAccountTransfers` in avalanche-core). Money moved between two of the
// household's own bank accounts is never spending, income or a refund; this
// marks both rows with the app's existing transfer flag, so every reader (the
// weekly and monthly figures, the budget, the Watch, the funnel) already
// counts them as the transfer they are, with no second mechanism.
//
// Run after every sync (best-effort). It is not run when the main bank moves:
// a move changes which account the figures follow, not which rows are transfers.
// Idempotent: the same rows give the same pairs, and a second run writes nothing.
//
// WHEN IT RUNS AT ALL
//   - Only with two or more depository accounts, and only once a bank account
//     has been linked AFTER own-account transfers shipped (`before_own_transfers`,
//     migration 0266, is false on it). A household whose accounts were all there
//     at the release changes no stored row: deploying is a no-op.
//   - Only rows dated on or after the day that second account was first listed are
//     written. One exception, one-sided on purpose: the NEW account's own rows from
//     before that day may pair with the old account's rows, and only the new
//     account's row is written (the transfer that funded it is not income); an old
//     account's stored row is never touched, so past months do not move.
//   - Only inside the lookback window. A mark older than the window, or on an
//     account that is no longer listed, is never touched (past months stay put).
//
// WHICH ROWS MAY PAIR
//   - Evidence on BOTH rows (Plaid's detailed account-transfer or savings category,
//     or the other account named): equal cents alone is not enough.
//   - Never a row filed on an income or expense category, a card payment, a debt
//     row, a deposit, a withdrawal, a cash advance, income, a Zelle/Venmo-type
//     payment, a row a person flagged by hand, or a pending row that was replaced.

import { and, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { budgetCategoriesTable, db, plaidAccountsTable, plaidItemsTable, transactionsTable } from "@workspace/db";
import {
  OWN_TRANSFER_DAYS,
  ownTransferBlocked,
  ownTransferEvidence,
  pairOwnAccountTransfers,
  type OwnTransferRow,
} from "@workspace/avalanche-core";
import { addDaysISO, householdDayOf, householdTodayISO } from "./householdClock";
import { findSupersededPending } from "./supersededPending";

/** How far back the pairing looks. A transfer older than this is left as it is filed. */
export const OWN_TRANSFER_LOOKBACK_DAYS = 120;

export interface OwnTransferSyncResult {
  paired: number;
  cleared: number;
}

/** The first day own-account pairing may look at, or null while it is off for this household. */
export function ownTransferStart(
  accounts: ReadonlyArray<{ createdAt: Date | null; beforeOwnTransfers: boolean }>,
): string | null {
  if (accounts.length < 2) return null;
  const byCreated = [...accounts].sort(
    (a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0),
  );
  const fresh = byCreated.filter((a) => !a.beforeOwnTransfers);
  if (fresh.length === 0) return null; // everything was linked before the release: stay off
  // With older accounts already there, the first new one is the second bank; otherwise the second account listed.
  const second = fresh.length < byCreated.length ? fresh[0]! : byCreated[1]!;
  return second.createdAt ? householdDayOf(second.createdAt) : null;
}

/** The accounts the owner linked on or after the start day: the only ones whose earlier rows may pair. */
export function freshOwnTransferAccounts<T extends { createdAt: Date | null; beforeOwnTransfers: boolean }>(
  accounts: readonly T[],
  start: string,
): T[] {
  return accounts.filter((a) => !a.beforeOwnTransfers && a.createdAt != null && householdDayOf(a.createdAt) >= start);
}

async function syncBankTransfers(
  householdId: string,
  opts: { today?: string } = {},
): Promise<OwnTransferSyncResult> {
  const none: OwnTransferSyncResult = { paired: 0, cleared: 0 };
  const t = transactionsTable;

  // A person's override ends a row's pairing for good: drop its stale pair id (a second run finds none).
  await db
    .update(t)
    .set({ ownTransferPairId: null })
    .where(
      and(
        eq(t.householdId, householdId),
        eq(t.isTransferUserOverridden, true),
        isNotNull(t.ownTransferPairId),
      ),
    );

  const today = opts.today ?? householdTodayISO();
  const accounts = await db
    .select({
      accountId: plaidAccountsTable.accountId,
      name: plaidAccountsTable.name,
      mask: plaidAccountsTable.mask,
      createdAt: plaidAccountsTable.createdAt,
      beforeOwnTransfers: plaidAccountsTable.beforeOwnTransfers,
    })
    .from(plaidAccountsTable)
    .where(
      and(
        eq(plaidAccountsTable.householdId, householdId),
        sql`lower(coalesce(${plaidAccountsTable.type}, '')) = 'depository'`,
      ),
    );
  const start = ownTransferStart(accounts);
  if (!start) return none; // off: fewer than two banks, or nothing linked by the owner since the release
  const externalIds = accounts.map((a) => a.accountId).filter((v): v is string => !!v);
  if (externalIds.length < 2) return none;
  const freshIds = new Set(
    freshOwnTransferAccounts(accounts, start)
      .map((a) => a.accountId)
      .filter((v): v is string => !!v),
  );

  // The window is the lookback. Partners sit up to OWN_TRANSFER_DAYS earlier, so they are read too.
  const lookback = addDaysISO(today, -OWN_TRANSFER_LOOKBACK_DAYS);
  const readFrom = addDaysISO(lookback, -OWN_TRANSFER_DAYS);

  const candidates = await db
    .select({
      id: t.id,
      plaidAccountId: t.plaidAccountId,
      amount: t.amount,
      description: t.description,
      occurredOn: t.occurredOn,
      isTransferUserOverridden: t.isTransferUserOverridden,
      pending: t.pending,
      categoryId: t.categoryId,
      debtId: t.debtId,
      isExternalCardPayment: t.isExternalCardPayment,
      paymentState: t.paymentState,
      pfcPrimary: t.pfcPrimary,
      pfcDetailed: t.pfcDetailed,
      ownTransferPairId: t.ownTransferPairId,
    })
    .from(t)
    .where(
      and(
        eq(t.householdId, householdId),
        inArray(t.plaidAccountId, externalIds),
        gte(t.occurredOn, readFrom),
      ),
    );
  if (candidates.length === 0) return none;

  // Income and expense categories: a row filed there by a person or a rule is that, not a move.
  const filed = await db
    .select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name })
    .from(budgetCategoriesTable)
    .where(
      and(
        eq(budgetCategoriesTable.householdId, householdId),
        inArray(budgetCategoriesTable.kind, ["income", "expense"]),
      ),
    );
  const filedCats = new Set(
    filed.filter((c) => c.name.trim().toLowerCase() !== "transfer").map((c) => c.id),
  );

  // A pending row a posted row replaced, or an expired hold, counts nowhere: it never pairs.
  const hasPending = candidates.some((c) => c.pending);
  const dead = hasPending ? await findSupersededPending(householdId) : null;
  const names = accounts
    .filter((a): a is typeof a & { accountId: string } => !!a.accountId)
    .map((a) => ({ key: a.accountId, name: a.name, mask: a.mask }));
  const rows: OwnTransferRow[] = [];
  for (const c of candidates) {
    if (c.isTransferUserOverridden || !c.plaidAccountId) continue;
    if (dead && (dead.replacedIds.has(c.id) || dead.expiredIds.has(c.id))) continue;
    if (c.categoryId && filedCats.has(c.categoryId)) continue;
    if (c.debtId || c.isExternalCardPayment || c.paymentState) continue;
    if ((c.pfcPrimary ?? "").toUpperCase() === "LOAN_PAYMENTS") continue;
    if (ownTransferBlocked(c)) continue;
    rows.push({
      id: c.id,
      accountKey: c.plaidAccountId,
      cents: Math.round(Number(c.amount) * 100),
      date: c.occurredOn,
      evidence: ownTransferEvidence(
        { accountKey: c.plaidAccountId, description: c.description, pfcDetailed: c.pfcDetailed },
        names,
      ),
    });
  }
  const pairs = pairOwnAccountTransfers(rows);
  const byId = new Map(candidates.map((c) => [c.id, c] as const));

  // Which of a row's writes are allowed. A row dated before the start day is written only when it
  // sits on an account the owner linked on or after that day (the transfer that funded it).
  const writable = (id: string): boolean => {
    const c = byId.get(id);
    if (!c || !c.plaidAccountId) return false;
    if (c.occurredOn < lookback) return false;
    return c.occurredOn >= start || freshIds.has(c.plaidAccountId);
  };

  const cardPaired = await rowsPairedWithCardRows(candidates.filter((c) => c.ownTransferPairId).map((c) => [c.id, c.ownTransferPairId!] as const));
  let paired = 0;
  let cleared = 0;
  await db.transaction(async (tx) => {
    for (const [id, partner] of [...pairs.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      if (!writable(id)) continue;
      // A pair is written whole, or not at all: no half pair when the partner is older than the
      // window. The one deliberate half: the partner is an old account's row from before the start
      // day (the new account's own funding transfer), which is never touched.
      if (!writable(partner)) {
        const p = byId.get(partner);
        const funding = !!p && p.occurredOn >= lookback && p.occurredOn < start && !freshIds.has(p.plaidAccountId ?? "");
        if (!funding) continue;
      }
      if (byId.get(id)!.ownTransferPairId === partner) continue;
      await tx
        .update(t)
        .set({ isTransfer: true, ownTransferPairId: partner })
        .where(and(eq(t.id, id), eq(t.isTransferUserOverridden, false)));
      paired += 1;
    }
    for (const c of candidates) {
      // Cleared only when the row may be written, and its pairing no longer holds: the partner is
      // gone, or the pair no longer qualifies.
      if (!c.ownTransferPairId || c.isTransferUserOverridden) continue;
      if (cardPaired.has(c.id)) continue; // paired with a card's payment row: that pass owns it
      if (!writable(c.id) || pairs.has(c.id)) continue;
      // The sync's own heuristic marks nothing as a transfer (#666), so a pair that lapses is a plain row again.
      await tx
        .update(t)
        // Only the flag the pairing itself set is cleared: a row filed in the Transfer category (a
        // Transfer rule set it before the pairing) stays a transfer.
        .set({
          isTransfer: sql`COALESCE((SELECT lower(btrim(bc.name)) = 'transfer' FROM budget_categories bc WHERE bc.id = ${t.categoryId}), false)`,
          ownTransferPairId: null,
        })
        .where(and(eq(t.id, c.id), eq(t.isTransferUserOverridden, false)));
      cleared += 1;
    }
  });
  return { paired, cleared };
}

/** Ids (of the first of each pair) whose partner row sits on a credit-card account. */
async function rowsPairedWithCardRows(pairsIn: ReadonlyArray<readonly [string, string]>): Promise<Set<string>> {
  if (pairsIn.length === 0) return new Set();
  const partnerIds = pairsIn.map((p) => p[1]);
  const onCard = await db
    .select({ id: transactionsTable.id })
    .from(transactionsTable)
    .innerJoin(plaidAccountsTable, eq(plaidAccountsTable.accountId, transactionsTable.plaidAccountId))
    .where(and(inArray(transactionsTable.id, partnerIds), sql`lower(coalesce(${plaidAccountsTable.type}, '')) = 'credit'`));
  const cardRowIds = new Set(onCard.map((r) => r.id));
  return new Set(pairsIn.filter((p) => cardRowIds.has(p[1])).map((p) => p[0]));
}

const CARD_PAYMENT_PFC = "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT";

/** What a bank debit's text says about the card it pays: a linked card (its last four or name), another card, or nothing. */
export type NamedCard =
  | { kind: "linked"; accountIds: string[] }
  | { kind: "other" }
  | { kind: "none" };
export interface CardPayDebit { id: string; cents: number; date: string; named: NamedCard; text?: string }
export interface CardPayCredit { id: string; accountKey: string; cents: number; date: string; pairable: boolean; issuer?: string[] }

const ISSUER_STOP = new Set(["the", "and", "bank", "card", "cards", "credit", "union", "financial", "services", "national", "trust", "company", "inc", "llc", "corp", "usa", "co"]);
/** The words of an issuer's name (the item's institution name and its slug) that can show up in a bank's debit text. */
export function issuerTokens(name: string | null | undefined, slug: string | null | undefined): string[] {
  const words = `${name ?? ""} ${slug ?? ""}`.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !ISSUER_STOP.has(w));
  return [...new Set(words)];
}
const namesIssuer = (text: string | undefined, issuer: string[] | undefined): boolean => {
  if (!text || !issuer || issuer.length === 0) return false;
  const low = text.toLowerCase();
  return issuer.some((w) => new RegExp(`(^|[^a-z0-9])${w}`).test(low));
};

/** Does the text name the issuer (one of its name words)? The pairing's own test, shared with the hold. */
export const namesIssuerText = (text: string | undefined, issuer: string[] | undefined): boolean => namesIssuer(text, issuer);

export function namedCards(
  description: string,
  cards: ReadonlyArray<{ accountId: string | null; mask: string | null; name: string | null }>,
): NamedCard {
  const text = description.toLowerCase();
  const hit: string[] = [];
  for (const k of cards) {
    const m = (k.mask ?? "").replace(/\W/g, "");
    const n = (k.name ?? "").trim().toLowerCase();
    if (k.accountId && ((m.length >= 4 && new RegExp(`(^|\\D)${m}(\\D|$)`).test(text)) || (n.length >= 6 && text.includes(n)))) hit.push(k.accountId);
  }
  if (hit.length > 0) return { kind: "linked", accountIds: hit };
  // A four-digit group that is none of our cards' last four: a payment to a card we do not read.
  return /(^|\D)\d{4}(\D|$)/.test(text) ? { kind: "other" } : { kind: "none" };
}

/**
 * Card-payment pairs, never a guess. A bank debit pairs with a card credit of the same amount within the window only
 * when the match is certain: the debit names THE card (its last four or name) and exactly one pairable credit on that
 * card fits; or it names nothing, and across ALL the household's cards (old and new) exactly one credit of that amount
 * fits, and exactly one such debit exists. A debit that names a card we do not read never pairs. Any tie: no pair.
 */
export function pairCardPayments(debits: readonly CardPayDebit[], credits: readonly CardPayCredit[]): Map<string, string> {
  const out = new Map<string, string>();
  const gap = (a: string, b: string): number => Math.abs((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000);
  const ordered = [...debits].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  for (const d of ordered) {
    if (d.named.kind === "other" || out.has(d.id)) continue;
    const near = credits.filter((c) => c.cents === -d.cents && gap(c.date, d.date) <= OWN_TRANSFER_DAYS);
    const rivals = ordered.filter((o) => o.id !== d.id && o.cents === d.cents && o.named.kind !== "other" && gap(o.date, d.date) <= OWN_TRANSFER_DAYS);
    let pick: CardPayCredit | null = null;
    if (d.named.kind === "linked") {
      const ids = new Set(d.named.accountIds);
      const onThat = near.filter((c) => ids.has(c.accountKey));
      const rivalsForThat = rivals.filter((o) => o.named.kind === "linked" && o.named.accountIds.some((x) => ids.has(x)));
      if (onThat.length === 1 && onThat[0]!.pairable && rivalsForThat.length === 0 && !out.has(onThat[0]!.id)) pick = onThat[0]!;
    } else {
      // Unnamed: the sole candidate, and the debit's text must also name that card's issuer.
      if (near.length === 1 && near[0]!.pairable && rivals.length === 0 && !out.has(near[0]!.id) && namesIssuer(d.text, near[0]!.issuer)) pick = near[0]!;
    }
    if (pick) {
      out.set(d.id, pick.id);
      out.set(pick.id, d.id);
    }
  }
  return out;
}

/**
 * A bank payment to a card the owner linked (a card first stored after this feature) is a move between the
 * household's own accounts, not spending: when the bank's debit and the card's payment credit are both in
 * the ledger (same amount, opposite sign, within the pairing window, each saying it is a card payment), they
 * pair as an own-account transfer and count nowhere. Cards that existed before the feature, and any row filed
 * on a card's debt line (the Budget's own rule for those), are never touched here.
 */
async function syncCardPaymentTransfers(
  householdId: string,
  opts: { today?: string } = {},
): Promise<OwnTransferSyncResult> {
  const none: OwnTransferSyncResult = { paired: 0, cleared: 0 };
  const t = transactionsTable;
  const accts = await db
    .select({
      accountId: plaidAccountsTable.accountId,
      type: plaidAccountsTable.type,
      name: plaidAccountsTable.name,
      mask: plaidAccountsTable.mask,
      createdAt: plaidAccountsTable.createdAt,
      beforeOwnTransfers: plaidAccountsTable.beforeOwnTransfers,
      institutionName: plaidItemsTable.institutionName,
      institutionSlug: plaidItemsTable.institutionSlug,
    })
    .from(plaidAccountsTable)
    .leftJoin(plaidItemsTable, eq(plaidItemsTable.id, plaidAccountsTable.itemId))
    .where(and(eq(plaidAccountsTable.householdId, householdId), sql`${plaidAccountsTable.accountId} is not null`));
  const issuerOf = new Map(accts.map((a) => [a.accountId!, issuerTokens(a.institutionName, a.institutionSlug)] as const));
  const cards = accts.filter((a) => (a.type ?? "").toLowerCase() === "credit" && !a.beforeOwnTransfers);
  const banks = accts.filter((a) => (a.type ?? "").toLowerCase() === "depository");
  if (cards.length === 0 || banks.length === 0) return none;
  const cardIds = new Set(cards.map((c) => c.accountId!));
  const allCardIds = new Set(accts.filter((a) => (a.type ?? "").toLowerCase() === "credit").map((a) => a.accountId!));
  const earliest = cards.map((c) => (c.createdAt ? householdDayOf(c.createdAt) : null)).filter((d): d is string => !!d).sort()[0];
  if (!earliest) return none;
  const today = opts.today ?? householdTodayISO();
  const lookback = addDaysISO(today, -OWN_TRANSFER_LOOKBACK_DAYS);
  const from = `${earliest.slice(0, 7)}-01`; // the cards' own import floor: nothing earlier exists on them
  const floorDay = from > lookback ? from : lookback;
  const rowsAll = await db
    .select({
      id: t.id,
      plaidAccountId: t.plaidAccountId,
      amount: t.amount,
      description: t.description,
      occurredOn: t.occurredOn,
      isTransferUserOverridden: t.isTransferUserOverridden,
      pending: t.pending,
      categoryId: t.categoryId,
      categoryLockedByUser: t.categoryLockedByUser,
      debtId: t.debtId,
      paymentState: t.paymentState,
      pfcDetailed: t.pfcDetailed,
      ownTransferPairId: t.ownTransferPairId,
    })
    .from(t)
    .where(
      and(
        eq(t.householdId, householdId),
        inArray(t.plaidAccountId, [...banks.map((b) => b.accountId!), ...allCardIds]),
        gte(t.occurredOn, addDaysISO(floorDay, -OWN_TRANSFER_DAYS)),
      ),
    );
  if (rowsAll.length === 0) return none;
  const filed = await db
    .select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name })
    .from(budgetCategoriesTable)
    .where(and(eq(budgetCategoriesTable.householdId, householdId), inArray(budgetCategoriesTable.kind, ["income", "expense"])));
  const filedCats = new Set(filed.filter((c) => c.name.trim().toLowerCase() !== "transfer").map((c) => c.id));
  const hasPending = rowsAll.some((c) => c.pending);
  const dead = hasPending ? await findSupersededPending(householdId) : null;
  const allCards = accts.filter((a) => (a.type ?? "").toLowerCase() === "credit");
  const debits: CardPayDebit[] = [];
  const credits: CardPayCredit[] = [];
  for (const c of rowsAll) {
    if (!c.plaidAccountId) continue;
    const cents = Math.round(Number(c.amount) * 100);
    const onCard = allCardIds.has(c.plaidAccountId);
    const fresh = cardIds.has(c.plaidAccountId);
    const saysCardPayment = (c.pfcDetailed ?? "").toUpperCase() === CARD_PAYMENT_PFC;
    if (onCard) {
      if (cents <= 0 || !(saysCardPayment || /\bpayment\b/i.test(c.description))) continue;
      // An older card's credit is never paired, but it still counts as a competing credit.
      let pairable = fresh;
      if (c.isTransferUserOverridden || c.debtId || c.paymentState) pairable = false;
      if (dead && (dead.replacedIds.has(c.id) || dead.expiredIds.has(c.id))) pairable = false;
      if (c.categoryId && filedCats.has(c.categoryId) && c.categoryLockedByUser) pairable = false;
      credits.push({ id: c.id, accountKey: c.plaidAccountId, cents, date: c.occurredOn, pairable, issuer: issuerOf.get(c.plaidAccountId) });
    } else {
      if (cents >= 0 || c.isTransferUserOverridden || c.debtId || c.paymentState) continue;
      if (dead && (dead.replacedIds.has(c.id) || dead.expiredIds.has(c.id))) continue;
      if (c.categoryId && filedCats.has(c.categoryId) && c.categoryLockedByUser) continue;
      const named = namedCards(c.description, allCards);
      if (!(saysCardPayment || named.kind === "linked")) continue;
      debits.push({ id: c.id, cents, date: c.occurredOn, named, text: c.description });
    }
  }
  const pairs = pairCardPayments(debits, credits);
  const byId = new Map(rowsAll.map((c) => [c.id, c] as const));
  const writable = (id: string): boolean => {
    const c = byId.get(id);
    return !!c && c.occurredOn >= floorDay;
  };
  let paired = 0;
  let cleared = 0;
  await db.transaction(async (tx) => {
    for (const [id, partner] of [...pairs.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      if (!writable(id) || !writable(partner)) continue;
      if (byId.get(id)!.ownTransferPairId === partner) continue;
      await tx.update(t).set({ isTransfer: true, ownTransferPairId: partner }).where(and(eq(t.id, id), eq(t.isTransferUserOverridden, false)));
      paired += 1;
    }
    // A pair that lapsed (a partner gone) is plain again, but only for the pairs this pass wrote: those whose
    // partner sat on a card row, or whose own row is a card's payment credit.
    const cardPairIds = await rowsPairedWithCardRows(rowsAll.filter((c) => c.ownTransferPairId).map((c) => [c.id, c.ownTransferPairId!] as const));
    const partnerIds = rowsAll.filter((c) => c.ownTransferPairId).map((c) => c.ownTransferPairId!);
    const alive = new Set(
      partnerIds.length === 0 ? [] : (await tx.select({ id: t.id }).from(t).where(inArray(t.id, partnerIds))).map((r) => r.id),
    );
    for (const c of rowsAll) {
      if (!c.ownTransferPairId || c.isTransferUserOverridden) continue;
      // A bank row whose partner row is gone altogether is a lapsed pair of this pass too (a bank row paired with a card
      // row cannot be told apart once the card row is deleted).
      const mine = cardIds.has(c.plaidAccountId ?? "") || cardPairIds.has(c.id) || !alive.has(c.ownTransferPairId);
      if (!mine || !writable(c.id) || pairs.has(c.id)) continue;
      await tx
        .update(t)
        .set({
          isTransfer: sql`COALESCE((SELECT lower(btrim(bc.name)) = 'transfer' FROM budget_categories bc WHERE bc.id = ${t.categoryId}), false)`,
          ownTransferPairId: null,
        })
        .where(and(eq(t.id, c.id), eq(t.isTransferUserOverridden, false)));
      cleared += 1;
    }
  });
  return { paired, cleared };
}

export async function syncOwnAccountTransfers(
  householdId: string,
  opts: { today?: string } = {},
): Promise<OwnTransferSyncResult> {
  const a = await syncBankTransfers(householdId, opts);
  const b = await syncCardPaymentTransfers(householdId, opts);
  return { paired: a.paired + b.paired, cleared: a.cleared + b.cleared };
}
