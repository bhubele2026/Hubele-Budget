// ⭐ STAGE 6 — THE ONE PAYOFF PLAN the Debt page and the Overview's "Debt paid
// off" card both read. Nothing here is new maths: it is the same `/debts`,
// `/avalanche/settings` and `/avalanche/extra` reads and the same shared
// simulator (`@/lib/avalanche`, the isomorphic avalanche-core) the Debt page ran
// in-line before the rebuild, gathered into one hook so a second page cannot
// re-derive its own copy.

import { useMemo } from "react";
import { useGetAvalancheExtra, useGetAvalancheSettings, useListDebts } from "@workspace/api-client-react";
import { useSpine } from "@/hooks/useSpine";
import { useCardNames } from "@/hooks/use-card-names";
import { finishOrder } from "@workspace/avalanche-core";
import {
  fmtMonth,
  simulateWithSolvableFallback,
  sortDebts,
  type SimDebt,
} from "@/lib/avalanche";
import { debtToSim, remainingDebtTotal } from "@/lib/debtBalance";

export const MANUAL_EXTRA_CAP = 5000;
const clampManual = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.min(MANUAL_EXTRA_CAP, n)) : 0);

/**
 * `draftManualExtra` is the slider's live value while it is dragged (manual source only), so the
 * simulation follows the thumb before the server round-trips, as the page always did.
 */
export function usePayoffPlan(draftManualExtra: number | null = null) {
  const debtsQ = useListDebts();
  const { data: settings } = useGetAvalancheSettings();
  const { data: resolvedExtra } = useGetAvalancheExtra();
  const { data: spine } = useSpine();
  const debts = debtsQ.data;

  const manualExtra = clampManual(Number(settings?.manualExtra ?? 0));
  const rawResolved = Number(resolvedExtra?.amount ?? manualExtra);
  const isManualSource = (resolvedExtra?.source ?? settings?.extraSource ?? "manual") === "manual";
  const extra = isManualSource
    ? clampManual(draftManualExtra ?? rawResolved)
    : Number.isFinite(rawResolved)
      ? Math.max(0, rawResolved)
      : 0;

  const simDebts: SimDebt[] = useMemo(() => (debts ?? []).map(debtToSim), [debts]);
  const fallback = useMemo(
    () => simulateWithSolvableFallback({ debts: simDebts, extraPerMonth: extra }),
    [simDebts, extra],
  );
  const sim = fallback.sim;

  const activeDebts = useMemo(() => simDebts.filter((d) => (d.status ?? "active") === "active"), [simDebts]);
  const sortedActive = useMemo(() => sortDebts(activeDebts), [activeDebts]);

  const cardNames = useCardNames();
  const debtById = useMemo(() => new Map((debts ?? []).map((d) => [d.id, d] as const)), [debts]);
  const killById = useMemo(() => {
    const m = new Map<string, { date: Date; monthIndex: number }>();
    for (const k of sim.killedOrder) m.set(k.id, { date: k.date, monthIndex: k.monthIndex });
    return m;
  }, [sim]);

  /** Every debt the plan puts money on this month, in cascade order (one, or more when the extra spills over). */
  const planTargets = useMemo(() => {
    const monthTargets = sim.months[0]?.targets ?? [];
    if (monthTargets.length > 0) {
      return monthTargets
        .map((t) => {
          const d = activeDebts.find((x) => x.id === t.id);
          return d ? { ...d, extraForTarget: t.extraPaid, killedThisMonth: t.killedThisMonth } : null;
        })
        .filter((d): d is NonNullable<typeof d> => Boolean(d));
    }
    const first =
      sortDebts(fallback.effectiveDebts.filter((d) => d.balance > 0))[0] ?? sortedActive[0] ?? null;
    return first ? [{ ...first, extraForTarget: 0, killedThisMonth: false }] : [];
  }, [sim.months, activeDebts, fallback.effectiveDebts, sortedActive]);
  const planTargetIds = useMemo(() => new Set(planTargets.map((d) => d.id)), [planTargets]);

  /** The open debts in the order the plan finishes them (`finishOrder`: the month each one is gone, soonest first; a tie goes to the higher rate, then name); any the plan never finishes go last. */
  const payoffOrder = useMemo(() => {
    const dies = finishOrder(
      activeDebts.filter((d) => killById.has(d.id)).map((d) => ({ ...d, name: cardNames.debtName(debtById.get(d.id) ?? ({ name: d.name } as never)) })),
      (d) => killById.get(d.id)!.monthIndex,
    ).map((d) => activeDebts.find((x) => x.id === d.id)!);
    const never = sortedActive.filter((d) => !killById.has(d.id));
    return [...dies, ...never];
  }, [killById, activeDebts, sortedActive, cardNames, debtById]);

  /** Balance left at the end of each month, for the payoff line (the plan's own months). */
  const lineData = useMemo(
    () =>
      sim.months.slice(0, 120).map((m) => ({ month: fmtMonth(m.date), balance: Math.round(m.totalBalanceEnd) })),
    [sim],
  );

  return {
    debts,
    isLoading: debtsQ.isLoading,
    isError: debtsQ.isError,
    refetch: debtsQ.refetch,
    settings,
    resolvedExtra,
    manualExtra,
    isManualSource,
    extra,
    sim,
    fallback,
    activeDebts,
    sortedActive,
    payoffOrder,
    killById,
    planTargets,
    planTargetIds,
    lineData,
    /** The server's percent paid (`/spine`), never recomputed here. */
    payoffPct: spine?.debt?.payoffPct ?? null,
    /** What is left: the one shared sum (`lib/debtBalance`). */
    totalBalance: remainingDebtTotal(debts),
  };
}
export type PayoffPlan = ReturnType<typeof usePayoffPlan>;
