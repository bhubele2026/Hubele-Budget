// (PR-A) The review queue: open decisions (provisional | queue, unresolved,
// not undone), oldest first, and what a person can do with one.
import { and, asc, count, eq, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import {
  db,
  budgetCategoriesTable,
  categoryDecisionsTable,
  merchantMemoryTable,
  plaidAccountsTable,
  transactionsTable,
  type DecisionRowFlags,
} from "@workspace/db";
import { categoryDirectionConflict, isCardLedgerRow, type DirectionConflict } from "@workspace/avalanche-core";
import { merchantSignature } from "../merchantNameExtract";
import { uncategorizedCategoryIds } from "../pendingFiling";
import { spendContextOf } from "../spendContext";
import type { Exec } from "./db";
import { promotedDecisionIdOf } from "./promote";
import { DIRECTION_EXPLANATION } from "./direction";
import { rowsWithSignatures, type RetroactiveCandidates } from "./memory";
import {
  DECISION_FLAG_COLUMNS,
  categoryBelongs,
  decisionFlagsOf,
  recordHandFiling,
  setCategoryByHand,
} from "./userDecisions";

export const OPEN_DECISION = and(
  inArray(categoryDecisionsTable.band, ["provisional", "queue"]),
  isNull(categoryDecisionsTable.resolvedAt),
  isNull(categoryDecisionsTable.undoneAt),
);

/** (V1) How many decisions wait in the household's review queue. */
export async function openReviewCount(householdId: string): Promise<number> {
  const [{ total }] = (await db
    .select({ total: count() })
    .from(categoryDecisionsTable)
    .where(and(eq(categoryDecisionsTable.householdId, householdId), OPEN_DECISION))) as [{ total: number }];
  return Number(total);
}

/**
 * (V1) A provisional model suggestion nobody answered for this many days, whose
 * charge still carries it and is not locked, leaves the review queue.
 */
export const SILENT_ACCEPT_DAYS = 14;

/**
 * ⭐ (V1, V7) Left unchanged ≠ verified. A model decision that is provisional
 * (written and flagged), unresolved and not undone, decided at least
 * SILENT_ACCEPT_DAYS ago, whose transaction STILL carries that category and is
 * NOT locked by a person, becomes resolution 'unreviewed', resolved_via
 * 'silent', resolved_at now. It leaves the review queue (it is resolved) and
 * nothing else moves: the row KEEPS category_provisional (no person verified
 * it), its category stays, the lock stays off, no memory is learned. It counts
 * toward nothing: the gate record (loadJudgedRecord) and the priors
 * (modelPriors.ts) read accepted / corrected only. A changed category or a
 * locked row is never settled. Idempotent: a settled decision is no longer
 * open. Returns how many settled.
 */
export async function settleSilentAcceptances(householdId: string, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - SILENT_ACCEPT_DAYS * 86_400_000);
  const rows = await db
    .update(categoryDecisionsTable)
    .set({ resolution: "unreviewed", resolvedAt: now, resolvedVia: "silent" })
    .where(
      and(
        eq(categoryDecisionsTable.householdId, householdId),
        eq(categoryDecisionsTable.source, "model"),
        eq(categoryDecisionsTable.band, "provisional"),
        isNull(categoryDecisionsTable.resolution),
        isNull(categoryDecisionsTable.resolvedAt),
        isNull(categoryDecisionsTable.undoneAt),
        lte(categoryDecisionsTable.createdAt, cutoff),
        sql`${categoryDecisionsTable.categoryId} IS NOT NULL`,
        sql`EXISTS (
          SELECT 1 FROM ${transactionsTable}
           WHERE ${transactionsTable.id} = ${categoryDecisionsTable.transactionId}
             AND ${transactionsTable.householdId} = ${householdId}
             AND ${transactionsTable.categoryId} = ${categoryDecisionsTable.categoryId}
             AND ${transactionsTable.categoryLockedByUser} = false
        )`,
      ),
    )
    .returning({ id: categoryDecisionsTable.id });
  return rows.length;
}

/** (V7) Model suggestions left unchanged (resolution 'unreviewed'), not undone. */
export async function unreviewedCount(householdId: string): Promise<number> {
  const [{ total }] = (await db
    .select({ total: count() })
    .from(categoryDecisionsTable)
    .where(
      and(
        eq(categoryDecisionsTable.householdId, householdId),
        eq(categoryDecisionsTable.resolution, "unreviewed"),
        isNull(categoryDecisionsTable.undoneAt),
      ),
    )) as [{ total: number }];
  return Number(total);
}

const UNFILED = sql`${transactionsTable.categoryId} IS NULL AND ${transactionsTable.categoryLockedByUser} = false`;

/**
 * (V7) The household's backlog: charges with no category that no person
 * locked (the rows the engine may still file), the oldest one's date, and the
 * rows still flagged provisional.
 */
export async function backlogOf(
  householdId: string,
): Promise<{ unfiled: number; oldestUnfiledOn: string | null; provisional: number }> {
  const [r] = await db
    .select({
      unfiled: sql<number>`count(*) FILTER (WHERE ${UNFILED})::int`,
      oldest: sql<string | null>`(min(${transactionsTable.occurredOn}) FILTER (WHERE ${UNFILED}))::text`,
      provisional: sql<number>`count(*) FILTER (WHERE ${transactionsTable.categoryProvisional} = true)::int`,
    })
    .from(transactionsTable)
    .where(eq(transactionsTable.householdId, householdId));
  return { unfiled: Number(r?.unfiled ?? 0), oldestUnfiledOn: r?.oldest ?? null, provisional: Number(r?.provisional ?? 0) };
}

export interface ReviewItem {
  decisionId: string;
  transactionId: string;
  occurredOn: string;
  description: string;
  amount: string;
  account: string | null;
  currentCategoryId: string | null;
  suggestedCategoryId: string | null;
  confidence: number;
  band: string;
  source: string;
  explanation: string;
  createdAt: string;
  flags: { novelMerchant: boolean; amountAnomaly: boolean; splitNeedsRebalance: boolean };
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** > 3× the merchant's median over ≥ 3 earlier rows, or > $500 with none. */
export function amountAnomaly(amount: number, priors: readonly number[]): boolean {
  const a = Math.abs(amount);
  if (priors.length >= 3) return a > 3 * median(priors.map(Math.abs));
  if (priors.length === 0) return a > 500;
  return false;
}

/**
 * The open decisions, oldest first, each with its flags; `total` is
 * `openReviewCount`. (P3) The flags' history (each item's merchant's earlier
 * rows) is ONE read for the page (`rowsWithSignatures`), grouped here, where it
 * used to be one whole-history read per item, in sequence.
 */
export async function listReviewQueue(
  householdId: string,
  limit: number,
): Promise<{ items: ReviewItem[]; total: number }> {
  const listRead = db
    .select({
      decisionId: categoryDecisionsTable.id,
      transactionId: categoryDecisionsTable.transactionId,
      suggestedCategoryId: categoryDecisionsTable.categoryId,
      confidence: categoryDecisionsTable.confidence,
      band: categoryDecisionsTable.band,
      source: categoryDecisionsTable.source,
      explanation: categoryDecisionsTable.explanation,
      createdAt: categoryDecisionsTable.createdAt,
      occurredOn: transactionsTable.occurredOn,
      description: transactionsTable.description,
      amount: transactionsTable.amount,
      account: transactionsTable.account,
      currentCategoryId: transactionsTable.categoryId,
      splitsInvalid: transactionsTable.splitsInvalid,
      txnCreatedAt: transactionsTable.createdAt,
    })
    .from(categoryDecisionsTable)
    .innerJoin(transactionsTable, eq(transactionsTable.id, categoryDecisionsTable.transactionId))
    .where(and(eq(categoryDecisionsTable.householdId, householdId), OPEN_DECISION))
    .orderBy(asc(categoryDecisionsTable.createdAt), asc(categoryDecisionsTable.id))
    .limit(limit);
  const [rows, total] = await Promise.all([listRead, openReviewCount(householdId)]);
  const sigOf = rows.map((r) => merchantSignature(r.description));
  const history = await rowsWithSignatures(db, householdId, sigOf);
  const items: ReviewItem[] = [];
  for (const [i, r] of rows.entries()) {
    const sig = sigOf[i]!;
    const priors = sig
      ? (history.get(sig) ?? []).filter(
          (p) =>
            p.id !== r.transactionId &&
            (p.occurredOn < r.occurredOn ||
              (p.occurredOn === r.occurredOn && p.createdAt.getTime() < r.txnCreatedAt.getTime())),
        )
      : [];
    items.push({
      decisionId: r.decisionId,
      transactionId: r.transactionId,
      occurredOn: r.occurredOn,
      description: r.description,
      amount: r.amount,
      account: r.account,
      currentCategoryId: r.currentCategoryId,
      suggestedCategoryId: r.suggestedCategoryId,
      confidence: Number(r.confidence),
      band: r.band,
      source: r.source,
      explanation: r.explanation,
      createdAt: r.createdAt.toISOString(),
      flags: {
        novelMerchant: priors.length === 0,
        amountAnomaly: amountAnomaly(Number(r.amount), priors.map((p) => Number(p.amount))),
        splitNeedsRebalance: r.splitsInvalid,
      },
    });
  }
  return { items, total };
}

export type ReviewOutcome =
  | {
      status: 200;
      body: {
        decisionId: string;
        transactionId: string;
        resolution: "accepted" | "corrected" | "skipped";
        categoryId: string | null;
        userDecisionId: string | null;
        retroactiveCandidates: RetroactiveCandidates | null;
      };
    }
  | { status: 400 | 404 | 409; body: { error: string; code?: "direction_conflict"; conflict?: DirectionConflict } };

/**
 * ⭐ (F2) THE QUEUE'S DIRECTION GUARD. Accept or Change never files money IN
 * under an EXPENSE category, nor money OUT under an INCOME one — the one rule
 * (`categoryDirectionConflict`, the engine's own guard) on the row as it is,
 * with the category being picked. A refund (a credit on a card, or a REFUND
 * word), a transfer, a debt row and the system categories are never a
 * conflict. Null when the pick is fine; otherwise the conflict, and nothing is
 * written.
 */
export async function queuePickConflict(
  householdId: string,
  txnId: string,
  categoryId: string,
): Promise<DirectionConflict | null> {
  return (await directionConflictsOf(householdId, [txnId], categoryId)).get(txnId) ?? null;
}

/**
 * (Q2) What a write sets on the row BESIDE the category, among the fields the
 * direction rule reads: the guard judges the row as the write leaves it (a body
 * that also marks the row a transfer is never a conflict).
 */
export interface DirectionRowPatch {
  amount?: string;
  source?: string;
  description?: string;
  isTransfer?: boolean;
  debtId?: string | null;
  isExternalCardPayment?: boolean;
}

/** (Q2) The fields of a request body the direction rule reads (absent keys stay absent). */
export function directionPatchOf(body: Record<string, unknown>): DirectionRowPatch {
  const out: DirectionRowPatch = {};
  const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined;
  if (has("amount")) out.amount = String(body.amount);
  if (has("source")) out.source = String(body.source);
  if (has("description")) out.description = String(body.description);
  if (has("isTransfer")) out.isTransfer = body.isTransfer === true;
  if (has("debtId")) out.debtId = (body.debtId as string | null) ?? null;
  if (has("isExternalCardPayment")) out.isExternalCardPayment = body.isExternalCardPayment === true;
  return out;
}

/**
 * ⭐ (Q2) THE DIRECTION GUARD FOR MANY ROWS AT ONCE — the queue's rule
 * (`categoryDirectionConflict`) for every row a write would file under
 * `categoryId`, in three reads (the rows, the categories, the accounts). Only
 * the conflicting rows are in the map; a row not in the household is skipped.
 * PATCH, bulk-update, recategorize-by-pattern, the agent's set_category and a
 * proposed fix all ask it before they write anything.
 *
 * ⚠️ THE ONE EXCEPTION (Q2, kept by Q1 on purpose): a PATTERN UNDO —
 * `POST /transactions/recategorize-by-pattern` carrying `lockedIds` — is not
 * judged. It restores each row's OWN earlier filing (what the rows carried
 * before the pattern moved them), not a new pick; judging it could strand the
 * rows in the very category the Undo exists to leave. Every other write that
 * files money against its direction answers 409 `direction_conflict`.
 * (Documented again in reviewCorrections.ts and at the route.)
 */
export async function directionConflictsOf(
  householdId: string,
  txnIds: readonly string[],
  categoryId: string,
  opts: { patch?: DirectionRowPatch; exec?: Exec } = {},
): Promise<Map<string, DirectionConflict>> {
  const out = new Map<string, DirectionConflict>();
  const ids = [...new Set(txnIds)];
  if (ids.length === 0) return out;
  const exec = opts.exec ?? db;
  const rows = await exec
    .select({
      id: transactionsTable.id,
      amount: transactionsTable.amount,
      source: transactionsTable.source,
      isTransfer: transactionsTable.isTransfer,
      categoryId: transactionsTable.categoryId,
      description: transactionsTable.description,
      debtId: transactionsTable.debtId,
      isExternalCardPayment: transactionsTable.isExternalCardPayment,
      pfcDetailed: transactionsTable.pfcDetailed,
      plaidAccountId: transactionsTable.plaidAccountId,
    })
    .from(transactionsTable)
    .where(and(inArray(transactionsTable.id, ids), eq(transactionsTable.householdId, householdId)));
  if (rows.length === 0) return out;
  const accountIds = [...new Set(rows.map((r) => r.plaidAccountId).filter((a): a is string => !!a))];
  const [cats, accounts] = await Promise.all([
    exec
      .select({
        id: budgetCategoriesTable.id,
        name: budgetCategoriesTable.name,
        debtId: budgetCategoriesTable.debtId,
        kind: budgetCategoriesTable.kind,
        excludeFromBudget: budgetCategoriesTable.excludeFromBudget,
      })
      .from(budgetCategoriesTable)
      .where(eq(budgetCategoriesTable.householdId, householdId)),
    accountIds.length > 0
      ? exec
          .select({ accountId: plaidAccountsTable.accountId, type: plaidAccountsTable.type })
          .from(plaidAccountsTable)
          .where(and(eq(plaidAccountsTable.householdId, householdId), inArray(plaidAccountsTable.accountId, accountIds)))
      : Promise.resolve([] as { accountId: string; type: string | null }[]),
  ]);
  const typeOf = new Map(accounts.map((a) => [a.accountId, a.type] as const));
  const spendCtx = spendContextOf(cats);
  const uncategorizedIds = uncategorizedCategoryIds(cats);
  for (const r of rows) {
    const row = { ...r, ...(opts.patch ?? {}) };
    const conflict = categoryDirectionConflict(row, categoryId, spendCtx, {
      isCardAccount: isCardLedgerRow(row.source, r.plaidAccountId ? (typeOf.get(r.plaidAccountId) ?? null) : null),
      uncategorizedIds,
    });
    if (conflict) out.set(r.id, conflict);
  }
  return out;
}

/** (Q2) The 409 body a refused write answers with: the first conflict in words, and every row's. */
export function directionRefusalOf(conflicts: ReadonlyMap<string, DirectionConflict>): {
  error: string;
  code: "direction_conflict";
  conflict: DirectionConflict;
  conflicts: Array<{ id: string; conflict: DirectionConflict }>;
} {
  const list = [...conflicts].map(([id, conflict]) => ({ id, conflict })).sort((a, b) => a.id.localeCompare(b.id));
  const first = list[0]!.conflict;
  return { error: DIRECTION_EXPLANATION[first], code: "direction_conflict", conflict: first, conflicts: list };
}

async function openDecision(householdId: string, decisionId: string) {
  const [d] = await db
    .select()
    .from(categoryDecisionsTable)
    .where(and(eq(categoryDecisionsTable.id, decisionId), eq(categoryDecisionsTable.householdId, householdId)));
  return d ?? null;
}

/**
 * accept: the suggestion becomes the person's own filing (locked, memory);
 * a notice with no category is just acknowledged. skip: resolved, nothing
 * written. correct: the person's category, locked, memory learned.
 */
export async function resolveDecision(
  householdId: string,
  actor: string,
  decisionId: string,
  action: "accept" | "skip" | "correct",
  categoryId?: string,
): Promise<ReviewOutcome> {
  const d = await openDecision(householdId, decisionId);
  if (!d) return { status: 404, body: { error: "Not found" } };
  if (d.resolvedAt || d.undoneAt) return { status: 409, body: { error: "This decision is already resolved." } };
  const done = (
    resolution: "accepted" | "corrected" | "skipped",
    cat: string | null,
    userDecisionId: string | null,
    retro: RetroactiveCandidates | null,
  ): ReviewOutcome => ({
    status: 200,
    body: { decisionId: d.id, transactionId: d.transactionId, resolution, categoryId: cat, userDecisionId, retroactiveCandidates: retro },
  });
  const target = action === "correct" ? (categoryId ?? null) : action === "accept" ? d.categoryId : null;
  if (action === "correct" && (!target || !(await categoryBelongs(householdId, target)))) {
    return { status: 400, body: { error: "Unknown category." } };
  }
  // (F2) Accept / Change never file against the money's direction: 409, nothing written.
  if (target) {
    const conflict = await queuePickConflict(householdId, d.transactionId, target);
    if (conflict) {
      return { status: 409, body: { error: DIRECTION_EXPLANATION[conflict], code: "direction_conflict", conflict } };
    }
  }
  if (action === "skip" || (action === "accept" && !target)) {
    const resolution = action === "skip" ? "skipped" : "accepted";
    await db
      .update(categoryDecisionsTable)
      .set({ resolvedAt: new Date(), resolvedBy: actor, resolution, resolvedVia: "user" })
      .where(eq(categoryDecisionsTable.id, d.id));
    return done(resolution, d.categoryId, null, null);
  }
  const set = await setCategoryByHand(householdId, d.transactionId, target!);
  if (!set) return { status: 404, body: { error: "Not found" } };
  const resolution = action === "accept" ? "accepted" : "corrected";
  const filed = await recordHandFiling(householdId, actor, d.transactionId, {
    previousCategoryId: set.previousCategoryId,
    categoryId: target,
    answering: { decisionId: d.id, resolution },
    flagsBefore: set.flagsBefore,
    flagsAfter: set.flagsAfter,
  });
  return done(resolution, target, filed?.decisionId ?? null, filed?.retroactiveCandidates ?? null);
}

/**
 * (V1) Why a decision cannot be undone right now, or null when it can. The one
 * rule both `undoDecision` and the settings view's `undoable` use: not already
 * undone, not the `locked` marker, an automatic decision never moves a locked
 * row, and a decision that wrote a category only while the row still holds it.
 */
export function undoRefusal(
  d: { source: string; band: string; categoryId: string | null; undoneAt: Date | null },
  t: { categoryId: string | null; locked: boolean },
): { status: 400 | 409; error: string } | null {
  if (d.undoneAt) return { status: 409, error: "Already undone." };
  if (d.source === "locked") return { status: 400, error: "Nothing to undo." };
  if (d.source !== "user" && t.locked) return { status: 409, error: "You filed this one yourself; it does not move." };
  const wrote = d.source === "user" || (d.band !== "queue" && d.categoryId != null);
  if (wrote && t.categoryId !== d.categoryId) return { status: 409, error: "This charge changed since; nothing was undone." };
  return null;
}

/**
 * (Q2) The flags an undo puts back: each one the decision CHANGED (before ≠
 * after) and the row still holds as the decision left it. A flag someone set
 * since is theirs and stays. Empty for a decision written before 0210 (no
 * snapshot): its undo restores the category only, as it always did.
 */
export function flagsToRestore(
  d: { flagsBefore: DecisionRowFlags | null; flagsAfter: DecisionRowFlags | null },
  current: DecisionRowFlags,
): Partial<DecisionRowFlags> {
  const out: Partial<DecisionRowFlags> = {};
  if (!d.flagsBefore || !d.flagsAfter) return out;
  // Stage 9: an undo never writes a retired tag column, even when an old decision snapshot recorded one.
  for (const k of ["isTransfer", "isTransferUserOverridden"] as const) {
    if (d.flagsBefore[k] !== d.flagsAfter[k] && current[k] === d.flagsAfter[k]) out[k] = d.flagsBefore[k];
  }
  return out;
}

/**
 * ⭐ Undo: restore `previous_category_id`, clear provisional, stamp
 * `undone_at`, disable the memory the decision created. Refuses a locked row
 * for an automatic decision (locked rows never move) and a row whose category
 * changed since. Undoing a person's own decision restores the lock it had
 * before (true when an earlier live hand decision exists).
 * (Q2) It also restores the transfer flag, its person's override and the three
 * allowance flags the decision moved (`flagsToRestore`): undoing a Transfer
 * pick makes the row spending again, with the allowance it had.
 */
export async function undoDecision(
  householdId: string,
  decisionId: string,
): Promise<{ status: 200; body: { decisionId: string; transactionId: string; categoryId: string | null } } | { status: 400 | 404 | 409; body: { error: string } }> {
  const d = await openDecision(householdId, decisionId);
  if (!d) return { status: 404, body: { error: "Not found" } };
  if (d.undoneAt) return { status: 409, body: { error: "Already undone." } };
  if (d.source === "locked") return { status: 400, body: { error: "Nothing to undo." } };
  return db.transaction(async (tx) => {
    const [t] = await tx
      .select({
        categoryId: transactionsTable.categoryId,
        locked: transactionsTable.categoryLockedByUser,
        refundOfTxnId: transactionsTable.refundOfTxnId,
        ...DECISION_FLAG_COLUMNS,
      })
      .from(transactionsTable)
      .where(and(eq(transactionsTable.id, d.transactionId), eq(transactionsTable.householdId, householdId)))
      .for("update");
    if (!t) return { status: 404 as const, body: { error: "Not found" } };
    const refused = undoRefusal(d, t);
    if (refused) return { status: refused.status, body: { error: refused.error } };
    // ⭐ (BANK-AUTO) Undoing a promotion puts the charge back in the queue as it
    // was: the provisional decision it promoted is open again, the row is
    // provisional again, and its category (the suggestion's) stays.
    const promoted = promotedDecisionIdOf(d.inputHash);
    if (promoted) {
      await tx
        .update(transactionsTable)
        .set({ categoryProvisional: true })
        .where(and(eq(transactionsTable.id, d.transactionId), eq(transactionsTable.householdId, householdId)));
      await tx.update(categoryDecisionsTable).set({ undoneAt: new Date() }).where(eq(categoryDecisionsTable.id, d.id));
      await tx
        .update(categoryDecisionsTable)
        .set({ resolvedAt: null, resolvedBy: null, resolution: null, resolvedVia: null })
        .where(
          and(
            eq(categoryDecisionsTable.id, promoted),
            eq(categoryDecisionsTable.householdId, householdId),
            eq(categoryDecisionsTable.transactionId, d.transactionId),
            isNull(categoryDecisionsTable.undoneAt),
          ),
        );
      return { status: 200 as const, body: { decisionId: d.id, transactionId: d.transactionId, categoryId: t.categoryId } };
    }
    const wrote = d.source === "user" || (d.band !== "queue" && d.categoryId != null);
    const set: Record<string, unknown> = { categoryProvisional: false };
    if (wrote) set.categoryId = d.previousCategoryId;
    if (d.source === "user") {
      const [earlier] = await tx
        .select({ id: categoryDecisionsTable.id })
        .from(categoryDecisionsTable)
        .where(
          and(
            eq(categoryDecisionsTable.transactionId, d.transactionId),
            ne(categoryDecisionsTable.id, d.id),
            isNull(categoryDecisionsTable.undoneAt),
            lt(categoryDecisionsTable.createdAt, d.createdAt),
            or(
              eq(categoryDecisionsTable.source, "locked"),
              and(eq(categoryDecisionsTable.source, "user"), sql`${categoryDecisionsTable.categoryId} IS NOT NULL`),
            ),
          ),
        )
        .limit(1);
      set.categoryLockedByUser = !!earlier && d.previousCategoryId != null;
    }
    if (d.source === "refund" && t.refundOfTxnId) set.refundOfTxnId = null;
    if (wrote) Object.assign(set, flagsToRestore(d, decisionFlagsOf(t)));
    await tx
      .update(transactionsTable)
      .set(set)
      .where(and(eq(transactionsTable.id, d.transactionId), eq(transactionsTable.householdId, householdId)));
    await tx
      .update(categoryDecisionsTable)
      .set({ undoneAt: new Date() })
      .where(eq(categoryDecisionsTable.id, d.id));
    if (d.createdMemoryId) {
      await tx
        .update(merchantMemoryTable)
        .set({ disabledAt: new Date() })
        .where(and(eq(merchantMemoryTable.id, d.createdMemoryId), eq(merchantMemoryTable.householdId, householdId)));
    }
    return { status: 200 as const, body: { decisionId: d.id, transactionId: d.transactionId, categoryId: wrote ? d.previousCategoryId : t.categoryId } };
  });
}
