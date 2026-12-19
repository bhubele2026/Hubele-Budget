import { and, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { loadDebtNamer } from "../../lib/debtNames";
import { addDaysISO, wholeMonthsBetween } from "@workspace/avalanche-core";
import { agentFindingsTable, db, debtLedgerEventsTable, debtProgressSnapshotsTable, debtsTable, transactionsTable, watchBaselinesTable } from "@workspace/db";
import type { CategoryBaseline, LearnedFacts, LineBaseline, MerchantBaseline, YearlyBaseline } from "../types";
import { BASELINE_KIND } from "./baselines";

// (Watch W3) What the household's own history says is normal, read ONCE per look from `watch_baselines` (the nightly
// pass wrote them), plus the two small live reads the learned checks need: which findings are open, and what interest
// or fees the nightly debt snapshots recorded in the last two days. Read-only; no Plaid; no money written.

export const POSTING_LOOKBACK_DAYS = 2;

export async function loadLearnedFacts(householdId: string, todayISO: string): Promise<LearnedFacts> {
  const [baselines, first, open, snaps, feed] = await Promise.all([
    db.select().from(watchBaselinesTable).where(eq(watchBaselinesTable.householdId, householdId)),
    db
      .select({ d: sql<string | null>`min(${transactionsTable.occurredOn})` })
      .from(transactionsTable)
      .where(eq(transactionsTable.householdId, householdId)),
    db
      .select({ key: agentFindingsTable.dedupeKey })
      .from(agentFindingsTable)
      .where(and(eq(agentFindingsTable.householdId, householdId), isNull(agentFindingsTable.resolvedAt), isNull(agentFindingsTable.dismissedAt))),
    db
      .select({
        debtId: debtProgressSnapshotsTable.debtId,
        asOf: debtProgressSnapshotsTable.asOf,
        interest: debtProgressSnapshotsTable.interest,
        fees: debtProgressSnapshotsTable.fees,
        name: debtsTable.name,
        type: debtsTable.type,
        plaidAccountId: debtsTable.plaidAccountId,
      })
      .from(debtProgressSnapshotsTable)
      .innerJoin(debtsTable, eq(debtsTable.id, debtProgressSnapshotsTable.debtId))
      .where(
        and(
          eq(debtProgressSnapshotsTable.householdId, householdId),
          gte(debtProgressSnapshotsTable.asOf, addDaysISO(todayISO, -POSTING_LOOKBACK_DAYS)),
          lte(debtProgressSnapshotsTable.asOf, todayISO),
        ),
      ),
    db
      .select({ id: debtLedgerEventsTable.id })
      .from(debtLedgerEventsTable)
      .where(and(eq(debtLedgerEventsTable.householdId, householdId), inArray(debtLedgerEventsTable.kind, ["interest", "fee"])))
      .limit(1),
  ]);

  const merchants: Record<string, MerchantBaseline> = {};
  const categories: Record<string, CategoryBaseline> = {};
  const lines: Record<string, LineBaseline> = {};
  const yearly: YearlyBaseline[] = [];
  for (const b of baselines) {
    const s = b.stats as unknown;
    if (b.kind === BASELINE_KIND.merchant) merchants[b.key] = s as MerchantBaseline;
    else if (b.kind === BASELINE_KIND.category) categories[b.key] = s as CategoryBaseline;
    else if (b.kind === BASELINE_KIND.line) lines[b.key] = s as LineBaseline;
    else if (b.kind === BASELINE_KIND.yearly) yearly.push(s as YearlyBaseline);
  }
  const firstDate = first[0]?.d ?? null;
  // A card is named the way the pages name it (`debtDisplayName`).
  const debtName = await loadDebtNamer(householdId);
  return {
    hasBaselines: baselines.length > 0,
    historyMonths: firstDate ? wholeMonthsBetween(firstDate, todayISO) : 0,
    firstDate,
    merchants,
    categories,
    lines,
    yearly,
    openKeys: open.map((o) => o.key),
    debtPostings: snaps
      .map((r) => ({ debtId: r.debtId, name: debtName(r), asOf: r.asOf, interest: Number(r.interest) || 0, fees: Number(r.fees) || 0 }))
      .filter((r) => r.interest > 0 || r.fees > 0),
    debtFeedExists: feed.length > 0,
  };
}
