// ⭐ (click-in 2) THE BUDGET MONTH'S ONE READ OF ITS OWN LEDGER.
//
// `GET /budget/months/:m` adds up every line's actual from this read, and `GET /budget/months/:m/rows` lists the rows
// behind a figure from the very same read: one snapshot, one pairing of pending and posted rows, one filing, one split
// expansion, one pass of `aggregateBudgetMonth`. So a figure and its rows cannot disagree. Moved here from the route,
// unchanged (the route's answer is pinned byte for byte by clickIn2Unchanged.integration.test.ts). Reads only.
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, debtsTable, plaidAccountsTable, transactionsTable } from "@workspace/db";
import { findSupersededPendingForRange } from "./supersededPending";
import { uncategorizedCategoryIds } from "./pendingFiling";
import { aggregateBudgetMonth, budgetExclusions, type LinkedCardFacts } from "./budgetActuals";
import { loadPaymentTwins, withSkipped } from "./paymentTwins";
import { patchRows, patchSupersede, type CorrectionOverlay } from "./correctionOverlay";
import { expandSplits, loadSplitsByTxn } from "./categorizer/splits";
import { addDaysISO } from "./householdClock";
import { monthEndExclusive } from "./monthBounds";

export async function readBudgetMonthSpend(
  householdId: string,
  monthStart: string,
  // debtId and sourceKind are REQUIRED: a caller that leaves them out fails to compile instead of skipping the card rule.
  allCats: ReadonlyArray<{ id: string; name: string; debtId: string | null; sourceKind: string | null }>,
  opts: { overlay?: CorrectionOverlay | null } = {},
) {
  const monthEndStr = monthEndExclusive(monthStart);

  // ⭐ (PR-D, owner decisions 6 and 14) A PENDING PURCHASE COUNTS ONCE, AND A
  // POSTED ROW CARRIES THE FILING OF THE PENDING ROW IT REPLACED — Spending's
  // rule, from the same two helpers.
  //   - "When they post, replace the pending version and adjust for the final
  //     amount": a $40 pending charge that posts at $48 is $48, not $88. A
  //     replaced pending row counts in NO figure below.
  //   - Sync inserts the posted row bare (no category, no allowance flag). It
  //     counts under the pending row's filing wherever it lacks its own
  //     (`effectiveFiling`, review H1); a posted row filed on its own keeps
  //     its own (review M2). Read-time only — nothing is written.
  //   - Pairs come from `findSupersededPendingForRange`: the whole-ledger
  //     answer for rows in this month, read from a window around it, and
  //     skipped when no pending row is in reach (review M3).
  //
  // ⚠️ ONE SNAPSHOT (review NIT6): the pending-row check, the pairing and the
  // month's rows are read in one REPEATABLE READ, read-only transaction, so a
  // sync landing mid-read cannot pair rows the totals never saw.
  //
  // Bank-style sources (Plaid bank, manual, import): NEGATIVE amounts are
  // spend, POSITIVE are inflow. Amex (`source='amex'`, Task #93/#130): the
  // reverse. Transfers are excluded from both. Arithmetic: `budgetActuals.ts`.
  const snapshot = await db.transaction(
    async (tx) => {
      const supersede = await findSupersededPendingForRange(householdId, monthStart, addDaysISO(monthEndStr, -1), tx);
      const monthRows = await tx
        .select({
          id: transactionsTable.id,
          description: transactionsTable.description,
          source: transactionsTable.source,
          amount: transactionsTable.amount,
          pending: transactionsTable.pending,
          isTransfer: transactionsTable.isTransfer,
          isExternalCardPayment: transactionsTable.isExternalCardPayment,
          categoryId: transactionsTable.categoryId,
          debtId: transactionsTable.debtId,
          // (round 4, review H1/H2) THE signal `effectiveFiling` decides
          // hand-vs-automatic and transfer inheritance from.
          isTransferUserOverridden: transactionsTable.isTransferUserOverridden,
          // (WP6) What the one spending rule reads beside the filing, so the
          // month's reconciliation with household spending uses these rows.
          occurredOn: transactionsTable.occurredOn,
          plaidAccountId: transactionsTable.plaidAccountId,
          pfcDetailed: transactionsTable.pfcDetailed,
          pfcPrimary: transactionsTable.pfcPrimary,
        })
        .from(transactionsTable)
        .where(
          and(
            eq(transactionsTable.householdId, householdId),
            sql`${transactionsTable.occurredOn} >= ${monthStart}`,
            sql`${transactionsTable.occurredOn} < ${monthEndStr}`,
          ),
        );
      // ⭐ (F1 item 3) A hand-recorded payment and the bank's row for it are one
      // payment: the bank twin counts nowhere here (`lib/paymentTwins.ts`), so
      // the month's Spent, every line and the reconciliation count it once,
      // under the envelope the hand-recorded payment was filed in.
      const twins = await loadPaymentTwins(householdId, monthStart, addDaysISO(monthEndStr, -1), tx);
      // (Q2) A dry run reads the rows and the pairs' filing as a proposed fix would leave them.
      // ⭐ The cards H2 reads, in this same snapshot: each linked debt, its account's type, and when the card's own feed
      // starts (its earliest row). `budgetExclusions` decides from these; a linked debt alone is not proof.
      const linked = await tx
        .select({ debtId: debtsTable.id, debtType: debtsTable.type, accountType: plaidAccountsTable.type, accountId: plaidAccountsTable.accountId, floor: plaidAccountsTable.importFloorDate })
        .from(debtsTable)
        .innerJoin(plaidAccountsTable, eq(debtsTable.plaidAccountId, plaidAccountsTable.id))
        .where(eq(debtsTable.householdId, householdId));
      const firsts = linked.length
        ? await tx
            .select({ accountId: transactionsTable.plaidAccountId, first: sql<string | null>`min(${transactionsTable.occurredOn})` })
            .from(transactionsTable)
            .where(and(eq(transactionsTable.householdId, householdId), inArray(transactionsTable.plaidAccountId, linked.map((l) => l.accountId))))
            .groupBy(transactionsTable.plaidAccountId)
        : [];
      const firstOn = new Map(firsts.map((f) => [f.accountId, f.first] as const));
      // A card added after the new-bank feature has no earlier history by design (its import floor is the first of its link
      // month): its purchases from the floor on ARE all in the ledger, so the floor month counts as covered, not just the
      // days after its first row. Cards with no floor (every card there was) read exactly as before.
      const cards: LinkedCardFacts[] = linked.map(({ floor, ...l }) => {
        const first = firstOn.get(l.accountId) ?? null;
        return { ...l, firstRowOn: first !== null && floor && floor < first ? floor : first };
      });
      return {
        supersede: withSkipped(patchSupersede(supersede, opts.overlay), twins.skipIds),
        monthRows: patchRows(monthRows, opts.overlay),
        cards,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  // (round 4) A hand filing on a pending row beats an automatic one on its
  // posted row, decided from the stored `isTransferUserOverridden` flag —
  // never by re-reading mapping rules (review H1).
  const uncategorizedIds = uncategorizedCategoryIds(allCats);
  // (PR-A) Category totals of split rows come from their splits.
  const splitParts = expandSplits(snapshot.monthRows, await loadSplitsByTxn(householdId, { from: monthStart, to: addDaysISO(monthEndStr, -1) }));
  // ⭐ A payment to a credit card H2 already reads counts on no line: `budgetExclusions` (lib/budgetActuals.ts).
  const exclusions = budgetExclusions(allCats, snapshot.cards, monthStart);
  const monthSpend = aggregateBudgetMonth(snapshot.monthRows, snapshot.supersede, { uncategorizedIds }, splitParts, exclusions);
  return { monthEndStr, snapshot, uncategorizedIds, splitParts, monthSpend, exclusions };
}
