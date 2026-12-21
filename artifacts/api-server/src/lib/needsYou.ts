import { and, desc, eq, inArray, isNull, notInArray, or } from "drizzle-orm";
import { db, budgetCategoriesTable, categoryDecisionsTable, plaidAccountsTable, plaidItemsTable, transactionsTable } from "@workspace/db";
import { addDaysISO, isCardLedgerRow } from "@workspace/avalanche-core";
import { loadAnnotatedRows } from "./bankLedger";
import { OPEN_DECISION, directionConflictsOf } from "./categorizer/review";
import { DIRECTION_EXPLANATION } from "./categorizer/direction";
import { readUnresolvedBankRows } from "./unresolvedBankRows";
import { planBankMatches, listAutoDone, plannedRowTest, type MatchSuggestion } from "./bankAutoSort";
import { computeCashSignalDetailed } from "./cashSignal";
import { POSITION_HORIZON_DAYS } from "./moneyPosition";
import { loadConfirmedPairIds } from "./paymentTwins";
import { loadAccountNamer } from "./debtNames";
import { loadBudgetLineNames } from "./budgetLineNames";

/**
 * ⭐ (BANK-AUTO) ONE LIST, ONE COUNT — `GET /banking/needs-you`.
 *
 * Everything H2 still needs a person for, after the auto-sort
 * (lib/bankAutoSort.ts) did what it was sure of:
 *
 *   match     the bank rows still waiting for a match (`readUnresolvedBankRows`:
 *             this household month, the forecast's account, in the forecast, no
 *             deciding answer) that are PLANNED: a planned item has the row's
 *             amount to the cent and its direction (`plannedRowTest`). Any other
 *             row is not planned and is not asked for a match; it is on the list
 *             only when its category is unsure (an open decision, or none or a
 *             provisional one on the row), and then it asks for the category;
 *   category  the categorization review queue (open decisions: provisional or
 *             queued, unresolved, not undone), ONE item per charge. A charge on
 *             both lists is one item, kind "match", whose reason mentions the
 *             category.
 *
 * `count` is the number of charges on the list — the figure every badge shows:
 * `computeReviewCount` (the spine's `reviewCount`, GET /forecast/review-count,
 * the banking review's `badgeCount`) is `countNeedsYou`, this same reading.
 * `items` is capped (`limit`, at most NEEDS_YOU_MAX_LIMIT), newest first;
 * `truncated` says when the cap cut it, so `count === items.length` whenever
 * `truncated` is false.
 */

export const NEEDS_YOU_DEFAULT_LIMIT = 200;
export const NEEDS_YOU_MAX_LIMIT = 500;

export type NeedsYouKind = "match" | "category";
export type NeedsYouConfidence = "high" | "medium" | "low";

export interface NeedsYouSuggestion {
  label: string;
  planOccurrenceId?: string;
  categoryId?: string;
  reviewItemId?: string;
  confidence: NeedsYouConfidence;
}

export interface NeedsYouItem {
  id: string;
  txId: string;
  accountName: string;
  mask: string | null;
  date: string;
  name: string;
  amount: string;
  /** The row's current category (a provisional one included), or null when it has none. */
  categoryName: string | null;
  pending: boolean;
  kind: NeedsYouKind;
  suggestion: NeedsYouSuggestion | null;
  reason: string;
}

export interface NeedsYou {
  throughDate: string;
  count: number;
  /** ⭐ Every charge the count counts (the match rows plus the category-only ones): the ONE predicate the web draws its orange "Pick a category", its chips and its lists from. `count === ids.length`. */
  ids: string[];
  truncated: boolean;
  items: NeedsYouItem[];
  autoDone: { matched: number; categorized: number; since: string };
}

/** The ids behind the count: the match rows, and the charges only the queue holds. */
type NeedsYouLedger = Awaited<ReturnType<typeof computeCashSignalDetailed>>["ledger"];
/** The forecast ledger a caller already holds (the spine's, the banking review's): handed in so a badge never builds a second one. */
export interface NeedsYouReadOpts {
  ledger?: NeedsYouLedger | PromiseLike<NeedsYouLedger>;
}

async function readNeedsYouIds(householdId: string, ownerUserId: string, opts: NeedsYouReadOpts = {}) {
  // A caller's ledger may be a derived promise nobody else awaits (when no row is waiting, or an earlier read fails first):
  // wrap it once, before the first await, and mark it handled, so a failed build never ends as an unhandled rejection.
  // Where it IS awaited below, the real error still surfaces to the request.
  const ledgerP = opts.ledger === undefined ? undefined : Promise.resolve(opts.ledger);
  ledgerP?.catch(() => {});
  const unanswered = await readUnresolvedBankRows(householdId, ownerUserId);
  // ⭐ (G1 item 2) A row is asked about a match only when it is a planned one: a planned item has its amount to the cent and
  // its direction (`plannedRowTest`), or its pair is in question (`pairInQuestion`). The rest are not planned: no match question (nothing is written; the row stays
  // unanswered). They stay in Needs you only through their open category decision, below. The ledger is the spine's own
  // cached 90-day read, so a badge does not build a second one.
  let ledger: NeedsYouLedger | null = null;
  let waiting = unanswered;
  if (unanswered.rows.length > 0) {
    ledger = ledgerP
      ? await ledgerP
      : (await computeCashSignalDetailed(householdId, ownerUserId, { horizonDays: POSITION_HORIZON_DAYS })).ledger;
    const planned = plannedRowTest(ledger);
    waiting = { ...unanswered, rows: unanswered.rows.filter((r) => r.pairInQuestion || planned(r)) };
  }
  const matchIds = waiting.rows.map((r) => r.id);
  // ⭐ (F1 item 3) Both rows of a confirmed payment pair are answered: the queue does not hold them either.
  const pairIds = [...(await loadConfirmedPairIds(householdId, addDaysISO(waiting.today, -120), waiting.today))];
  const rows = await db
    .selectDistinct({ id: categoryDecisionsTable.transactionId })
    .from(categoryDecisionsTable)
    .where(
      and(
        eq(categoryDecisionsTable.householdId, householdId),
        OPEN_DECISION,
        matchIds.length > 0 ? notInArray(categoryDecisionsTable.transactionId, matchIds) : undefined,
        pairIds.length > 0 ? notInArray(categoryDecisionsTable.transactionId, pairIds) : undefined,
      ),
    );
  // ⭐ (G1 item 2) A row that is not asked for a match still has its category to settle when it has none or only a provisional
  // one (the Register's own "unsure": `!categoryId || categoryProvisional`), even with no open decision to carry it.
  const matchSet = new Set(matchIds);
  const droppedIds = unanswered.rows.map((r) => r.id).filter((id) => !matchSet.has(id));
  const unsureRows =
    droppedIds.length > 0
      ? await db
          .select({ id: transactionsTable.id, categoryId: transactionsTable.categoryId })
          .from(transactionsTable)
          .where(
            and(
              eq(transactionsTable.householdId, householdId),
              inArray(transactionsTable.id, droppedIds),
              or(isNull(transactionsTable.categoryId), eq(transactionsTable.categoryProvisional, true)),
            ),
          )
      : [];
  const decided = new Set(rows.map((r) => r.id));
  const unsureOnlyIds = unsureRows.map((r) => r.id).filter((id) => !decided.has(id) && !pairIds.includes(id));
  const unsureHasCategory = new Set(unsureRows.filter((r) => r.categoryId !== null).map((r) => r.id));
  const categoryIds = [...rows.map((r) => r.id), ...unsureOnlyIds];
  return { waiting, ledger, matchIds, pairIds, categoryIds, unsureOnlyIds, unsureHasCategory, categoryOnly: categoryIds.length };
}

export interface NeedsYouCounts {
  /** Every charge on the list: the whole inbox (the top bar's number). */
  total: number;
  /** Of those, charges on a card's own ledger (Cards' number). */
  card: number;
  /** The rest (Register's number): `total - card`. */
  other: number;
}

/** Which of these charges sit on a card's own ledger (`isCardLedgerRow`: a credit account, or a card ledger source). */
async function cardRowsOf(householdId: string, ids: string[]) {
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      id: transactionsTable.id,
      source: transactionsTable.source,
      type: plaidAccountsTable.type,
      occurredOn: transactionsTable.occurredOn,
      description: transactionsTable.description,
      amount: transactionsTable.amount,
      pending: transactionsTable.pending,
      categoryId: transactionsTable.categoryId,
      plaidAccountId: transactionsTable.plaidAccountId,
    })
    .from(transactionsTable)
    .leftJoin(
      plaidAccountsTable,
      and(eq(plaidAccountsTable.accountId, transactionsTable.plaidAccountId), eq(plaidAccountsTable.householdId, householdId)),
    )
    .where(and(eq(transactionsTable.householdId, householdId), inArray(transactionsTable.id, ids)));
  return rows.filter((r) => isCardLedgerRow(r.source, r.type));
}

/** How many of these charges sit on a card's own ledger. */
async function countCardRows(householdId: string, ids: string[]): Promise<number> {
  return (await cardRowsOf(householdId, ids)).length;
}

/**
 * ⭐ (click-in 2) THE CHARGES BEHIND CARDS' "needs you" CHIP: the very list `countNeedsYouSplit` counts `card` from (the
 * same ids, the same card test), with what the row editor and the pop-up need. Newest first; the caller sizes and caps.
 */
export async function listNeedsYouCardRows(householdId: string, ownerUserId: string, opts: NeedsYouReadOpts = {}) {
  const { matchIds, categoryIds } = await readNeedsYouIds(householdId, ownerUserId, opts);
  const rows = await cardRowsOf(householdId, [...matchIds, ...categoryIds]);
  return rows.map((r) => ({
    id: r.id,
    date: r.occurredOn,
    description: r.description ?? "",
    plaidAccountId: r.plaidAccountId,
    categoryId: r.categoryId,
    pending: r.pending === true,
    // Signed as the register shows money: out is negative. A card-ledger row of source `amex` stores a charge as positive.
    cents: (r.source === "amex" ? -1 : 1) * Math.round((Number(r.amount) || 0) * 100),
  }));
}

/**
 * ⭐ THE COUNT every badge shows: charges waiting for a match, plus charges only
 * the categorization queue holds (a charge on both counts once). Cheap: no
 * forecast ledger, no item detail. The split is done here, over the whole list,
 * because `items` is capped.
 */
export async function countNeedsYouSplit(householdId: string, ownerUserId: string, opts: NeedsYouReadOpts = {}): Promise<NeedsYouCounts> {
  const { matchIds, categoryIds } = await readNeedsYouIds(householdId, ownerUserId, opts);
  const ids = [...matchIds, ...categoryIds];
  const card = await countCardRows(householdId, ids);
  return { total: ids.length, card, other: ids.length - card };
}

export async function countNeedsYou(householdId: string, ownerUserId: string, opts: NeedsYouReadOpts = {}): Promise<number> {
  const { matchIds, categoryOnly } = await readNeedsYouIds(householdId, ownerUserId, opts);
  return matchIds.length + categoryOnly;
}

/** Why the queue proposed a category, in plain words (the web's `reviewWhy`). */
function categoryWhy(source: string, explanation: string, suggested: string | null): string {
  if (!suggested) return explanation || "H2 needs a look at this one.";
  switch (source) {
    case "rule":
      return "Matches a rule. Confirm the category.";
    case "memory":
      return "Learned from a correction. Confirm the category.";
    case "recurring":
      return "Looks like a recurring bill. Confirm the category.";
    case "inherited":
      return "Same as a related charge. Confirm the category.";
    case "refund":
      return "Looks like a refund. Confirm the category.";
    default:
      return "H2's best guess. Confirm the category.";
  }
}

function matchWhy(pending: boolean, s: MatchSuggestion | undefined, alsoCategory: boolean): string {
  const base = pending
    ? s
      ? `Pending at the bank. Looks like ${matchLabelOf(s)}.`
      : "Pending at the bank. Match it to a plan or mark it not in the plan."
    : s
      ? `Looks like ${matchLabelOf(s)}. Confirm the match or pick another.`
      : "Not matched to the plan yet. Match it or mark it not in the plan.";
  return alsoCategory ? `${base} Its category needs a look too.` : base;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Nov 3" from "2026-11-03" (a calendar day; no time zone involved). */
const shortDay = (iso: string): string => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
/** "$1,112.00" from a signed amount: its size, to the cent, as code formats it. */
const dollars = (n: number): string => {
  const cents = Math.abs(Math.round(n * 100));
  return `$${Math.floor(cents / 100).toLocaleString("en-US")}.${String(cents % 100).padStart(2, "0")}`;
};

/**
 * A match suggestion's label, written to follow "Looks like ": "the Car
 * insurance payment, planned $112.00 on Nov 3" (money in: "deposit").
 */
export function matchLabelOf(s: Pick<MatchSuggestion, "label" | "amount" | "dueDate">): string {
  const what = s.amount != null && s.amount > 0 ? "deposit" : "payment";
  const planned =
    s.amount != null && s.amount !== 0 ? `planned ${dollars(s.amount)} on ${shortDay(s.dueDate)}` : `planned on ${shortDay(s.dueDate)}`;
  return `the ${s.label} ${what}, ${planned}`;
}

const bandConfidence = (band: string): NeedsYouConfidence => (band === "provisional" ? "medium" : band === "auto" ? "high" : "low");

/** ⭐ The one list (see the file header). `since` (YYYY-MM-DD) dates `autoDone`; default a week back. */
export async function computeNeedsYou(
  householdId: string,
  ownerUserId: string,
  opts: { limit?: number; since?: string } = {},
): Promise<NeedsYou> {
  const limit = Math.min(Math.max(1, opts.limit ?? NEEDS_YOU_DEFAULT_LIMIT), NEEDS_YOU_MAX_LIMIT);
  const { waiting, ledger, matchIds, pairIds, categoryIds, unsureOnlyIds, unsureHasCategory } = await readNeedsYouIds(householdId, ownerUserId);
  const throughDate = waiting.today;
  const since = opts.since ?? addDaysISO(throughDate, -7);
  const ids = [...matchIds, ...categoryIds];
  const count = ids.length;

  const cd = categoryDecisionsTable;
  const decisionCols = {
    decisionId: cd.id,
    transactionId: cd.transactionId,
    suggestedCategoryId: cd.categoryId,
    band: cd.band,
    source: cd.source,
    explanation: cd.explanation,
    occurredOn: transactionsTable.occurredOn,
  };
  const [planning, onMatchRows, queueRows, autoDone] = await Promise.all([
    matchIds.length > 0 ? planBankMatches(householdId, ownerUserId, ledger ? { ledger } : {}) : Promise.resolve(null),
    matchIds.length > 0
      ? db
          .select(decisionCols)
          .from(cd)
          .innerJoin(transactionsTable, eq(transactionsTable.id, cd.transactionId))
          .where(and(eq(cd.householdId, householdId), OPEN_DECISION, inArray(cd.transactionId, matchIds)))
      : Promise.resolve([]),
    // Newest charges first; one charge may hold more than one open decision, so read twice the page.
    db
      .select(decisionCols)
      .from(cd)
      .innerJoin(transactionsTable, eq(transactionsTable.id, cd.transactionId))
      .where(
        and(
          eq(cd.householdId, householdId),
          eq(transactionsTable.householdId, householdId),
          OPEN_DECISION,
          matchIds.length > 0 ? notInArray(cd.transactionId, matchIds) : undefined,
          pairIds.length > 0 ? notInArray(cd.transactionId, pairIds) : undefined,
        ),
      )
      .orderBy(desc(transactionsTable.occurredOn), desc(cd.createdAt), desc(cd.id))
      .limit(limit * 2),
    listAutoDone(householdId, since),
  ]);

  // One open decision per charge: the newest that proposes a category, else the newest.
  const pickDecision = <T extends { transactionId: string; suggestedCategoryId: string | null }>(rows: readonly T[]) => {
    const out = new Map<string, T>();
    for (const r of rows) {
      const cur = out.get(r.transactionId);
      if (!cur || (!cur.suggestedCategoryId && r.suggestedCategoryId)) out.set(r.transactionId, r);
    }
    return out;
  };
  const matchDecisions = pickDecision(onMatchRows);
  const queueByTxn = pickDecision(queueRows);

  type Draft = Omit<NeedsYouItem, "accountName" | "mask" | "name" | "amount" | "categoryName" | "pending"> & { txId: string };
  const drafts: Draft[] = [];
  for (const r of waiting.rows) {
    const s = planning?.suggestionByTxn.get(r.id);
    drafts.push({
      id: `match:${r.id}`,
      txId: r.id,
      date: r.occurredOn,
      kind: "match",
      suggestion: s
        ? { label: matchLabelOf(s), planOccurrenceId: s.planKey, confidence: s.confidence }
        : null,
      reason: matchWhy(r.pending, s, matchDecisions.has(r.id)),
    });
  }
  // The household's categories (a short list): the suggestions' names and each row's current one.
  // A debt's line reads under the debt's one name (lib/budgetLineNames.ts); every match below is by id.
  const catRows = await db
    .select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name, sourceKind: budgetCategoriesTable.sourceKind, debtId: budgetCategoriesTable.debtId })
    .from(budgetCategoriesTable)
    .where(eq(budgetCategoriesTable.householdId, householdId));
  const lineNames = await loadBudgetLineNames(householdId, ownerUserId, catRows);
  const catNames = new Map<string, string>(catRows.map((c) => [c.id, lineNames.get(c.id) ?? c.name] as const));
  // READ-PATH GUARD (no data write): a saved suggestion that goes against the money's direction (a deposit filed under an
  // expense category, a payment under an income one) is not offered, whatever it was saved as. Same rule the engine applies
  // when it decides (`guardDirection`), so Reconcile and Register give the same answer.
  const conflictOf = new Map<string, keyof typeof DIRECTION_EXPLANATION>();
  const byCategory = new Map<string, string[]>();
  for (const d of queueByTxn.values()) {
    if (d.suggestedCategoryId) byCategory.set(d.suggestedCategoryId, [...(byCategory.get(d.suggestedCategoryId) ?? []), d.transactionId]);
  }
  for (const [categoryId, txnIds] of byCategory) {
    for (const [txnId, c] of await directionConflictsOf(householdId, txnIds, categoryId)) conflictOf.set(txnId, c);
  }
  for (const d of queueByTxn.values()) {
    const conflict = conflictOf.get(d.transactionId);
    const name = d.suggestedCategoryId && !conflict ? catNames.get(d.suggestedCategoryId) : undefined;
    drafts.push({
      id: `category:${d.transactionId}`,
      txId: d.transactionId,
      date: d.occurredOn,
      kind: "category",
      suggestion:
        d.suggestedCategoryId && name && !conflict
          ? { label: name, categoryId: d.suggestedCategoryId, reviewItemId: d.decisionId, confidence: bandConfidence(d.band) }
          : null,
      reason: conflict ? DIRECTION_EXPLANATION[conflict] : categoryWhy(d.source, d.explanation, d.suggestedCategoryId),
    });
  }
  // Rows with no category to settle and no decision to carry it: "Pick a category", no suggestion.
  if (unsureOnlyIds.length > 0) {
    const dates = await db
      .select({ id: transactionsTable.id, occurredOn: transactionsTable.occurredOn })
      .from(transactionsTable)
      .where(and(eq(transactionsTable.householdId, householdId), inArray(transactionsTable.id, unsureOnlyIds)));
    for (const t of dates) {
      drafts.push({ id: `category:${t.id}`, txId: t.id, date: t.occurredOn, kind: "category", suggestion: null, reason: unsureHasCategory.has(t.id) ? "H2 isn't sure of the category." : "No category yet. Pick one." });
    }
  }
  drafts.sort(
    (a, b) =>
      (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) ||
      (a.kind === b.kind ? 0 : a.kind === "match" ? -1 : 1) ||
      (a.txId < b.txId ? 1 : a.txId > b.txId ? -1 : 0),
  );
  const page = drafts.slice(0, limit);

  // The charges' own words and accounts: the rows as GET /transactions annotates them.
  const annotated = await loadAnnotatedRows(householdId, page.map((d) => d.txId));
  const accounts = await db
    .select({ accountId: plaidAccountsTable.accountId, name: plaidAccountsTable.name, mask: plaidAccountsTable.mask, institution: plaidItemsTable.institutionName })
    .from(plaidAccountsTable)
    .leftJoin(plaidItemsTable, eq(plaidItemsTable.id, plaidAccountsTable.itemId))
    .where(eq(plaidAccountsTable.householdId, householdId));
  const accountOf = new Map(accounts.map((a) => [a.accountId, a] as const));
  // A card reads by its current short name (the page adds the mask); a bank account keeps its bank name.
  const nameOf = page.length > 0 ? await loadAccountNamer(householdId, ownerUserId) : null;
  const items: NeedsYouItem[] = [];
  for (const d of page) {
    const t = annotated.get(d.txId) as
      | {
          description: string;
          displayName?: unknown;
          amount: string;
          pending: boolean;
          plaidAccountId: string | null;
          account: string | null;
          categoryId: string | null;
        }
      | undefined;
    if (!t) continue;
    const a = t.plaidAccountId ? accountOf.get(t.plaidAccountId) : undefined;
    items.push({
      ...d,
      accountName: (a ? nameOf?.(a.accountId)?.name : undefined) ?? a?.name ?? a?.institution ?? t.account ?? "Manual entry",
      mask: a?.mask ?? null,
      name: String(t.displayName ?? t.description),
      amount: t.amount,
      categoryName: t.categoryId ? (catNames.get(t.categoryId) ?? null) : null,
      pending: t.pending === true,
    });
  }
  return {
    throughDate,
    count,
    ids,
    truncated: count > items.length,
    items,
    autoDone: { matched: autoDone.matched, categorized: autoDone.categorized, since },
  };
}
