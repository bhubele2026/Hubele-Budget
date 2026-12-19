import { fullEventLabel, shortEventLabel } from "@/lib/forecastEventKinds";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import React, { useDeferredValue, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useDeleteForecastResolution,
  useGetAvalancheExtra,
  useGetAvalancheSettings,
  useGetForecast,
  useGetForecastCashSignal,
  useListDebts,
  useListRecurringItems,
  useUpsertForecastResolution,
} from "@workspace/api-client-react";
import { getGetBankingReviewQueryKey, undoForecastResolution, useGetBankingReview } from "@workspace/api-client-react/features";
import { toastWithActions } from "@/components/ui/action-toast";
import { toast } from "@/hooks/use-toast";
import { MoveOccurrenceDialog, type MoveTarget } from "@/components/move-occurrence-dialog";
import { simulate, type SimDebt } from "@/lib/avalanche";
import { debtToSim } from "@/lib/debtBalance";
import { card, cardHead, cents, btnLink, emptyNote, table, td, th } from "@/ui";
import { cn } from "@/lib/utils";
import { DEFAULT_HORIZON, storedHorizon } from "@/lib/forecastHorizon";
import {
  computePayoffsByDebt,
  linkRecurringToDebts,
  type DebtLite,
  type RecurringLite,
} from "@/lib/forecastDebts";
import { buildBucket, canRecordPartial, partialRemainder, type PlanLine, type Resolution } from "@/lib/forecastMatch";
import { hookCadenceByItem, hookPayoffWords, hookPayoffsOf } from "@/lib/forecastHooks";
import { buildPlannedRegister, checkingAccountIds, resolvedBankRows } from "@/lib/forecastRegister";
import { withResolutionWrite } from "@/lib/forecastResolutionCache";
import { householdToday, monthBounds } from "@/lib/householdDay";
import { AmountDifference, curveLabel, DayDelta, RemainderNote, type SuggestionAnswer } from "@/pages/forecast/probablyPaidText";
import { dayWords } from "./words";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { BankLine } from "@/lib/forecastMatch";
import { useCardNames } from "@/hooks/use-card-names";
import { FadeSwap } from "@/components/fade-swap";
import { buildPlannedRows, matchBankRowsFor, skippedInMonth, STATE_TONE, STATE_WORD, type PlannedRow } from "./plannedRows";

/**
 * ⭐ BANKING › RECONCILE › "PLANNED ITEMS" — a plain list: date, item, amount, state, and what a person can do to it.
 *
 * It replaces the old forecast screen that used to open in this place (range pills, a chart, a second inbox). Matching a
 * bank row to a plan happens only in Needs you. What is left here is the planned item itself:
 *   - an open plan: Move (to another day within 30), Mark missed, Skip; a plan a bank row probably paid also gets
 *     Confirm / Not this / Partial, exactly as before;
 *   - a missed one: Set new date, Skip, Undo; a moved one, a skipped one, a matched or not-planned bank row: Undo.
 * The rows, their states and every amount come from the same register the forecast reads (`lib/forecastRegister.ts`);
 * every write is the one it always was (`POST /forecast/resolutions`, `DELETE /forecast/resolutions/:id`).
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthWords = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
/** The month `n` months before `YYYY-MM`. */
const monthBack = (m: string, n: number) => {
  const total = Number(m.slice(0, 4)) * 12 + (Number(m.slice(5, 7)) - 1) - n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
};
/** The household's month (its own day, not the browser's). */
const householdMonth = () => householdToday().slice(0, 7);

function usePlannedData(month: string) {
  const horizonDays = storedHorizon() ?? DEFAULT_HORIZON;
  const today = useMemo(() => new Date(), []);
  const lastMonth = monthBack(householdMonth(), 1);
  const deferredMonth = useDeferredValue(month);
  // (Round 3) The register's data starts at the first of last month; an older month asks the server to start there.
  const fromMonth = deferredMonth < lastMonth ? deferredMonth : undefined;
  const forecastQuery = useGetForecast({ days: horizonDays, ...(fromMonth ? { fromMonth } : {}) });
  const cashQuery = useGetForecastCashSignal({ horizonDays });
  const { data } = forecastQuery;
  const cashProjection = cashQuery.data;
  const { data: debts } = useListDebts();
  const { data: recurringItems } = useListRecurringItems();
  const { data: avaSettings } = useGetAvalancheSettings();
  const { data: resolvedExtra } = useGetAvalancheExtra();
  // (Fix 2, item 3) ONE definition of Late: the card's. The review for this month says which occurrences it counts late.
  const todayIso = data?.today ?? householdToday();
  const reviewFrom = `${deferredMonth}-01`;
  const reviewEnd = monthBounds(reviewFrom).end;
  // Never a range that runs backwards (a month the household has not reached yet).
  const reviewTo = reviewEnd > todayIso ? (todayIso < reviewFrom ? reviewFrom : todayIso) : reviewEnd;
  const reviewParams = { from: reviewFrom, to: reviewTo, rowsPerBucket: 1 };
  const review = useGetBankingReview(reviewParams, { query: { queryKey: getGetBankingReviewQueryKey(reviewParams), staleTime: 60_000 } });
  // A failed review must never hide lateness: with no answer from the server, the list's own rule reads Late (`null`).
  const lateKeys = useMemo(
    () => (review.isError ? null : new Set((review.data?.plannedMonth?.lateItems ?? []).map((l) => `${l.itemId}|${l.occurrenceDate}`))),
    [review.data, review.isError],
  );

  const model = useMemo(() => {
    if (!data) return null;
    const extra = Number(resolvedExtra?.amount);
    const extraPerMonth = Number.isFinite(extra) ? extra : Number(avaSettings?.manualExtra ?? 0) || 0;
    const sim = simulate({ debts: (debts ?? []).map(debtToSim) as SimDebt[], extraPerMonth });
    const debtLinks = linkRecurringToDebts((debts ?? []) as DebtLite[], (recurringItems ?? []) as RecurringLite[]);
    const payoffsByDebt = computePayoffsByDebt(sim);
    const checkingIds = checkingAccountIds(data);
    const closedMonths = new Set<string>(data.closedMonths ?? []);
    const hookSignal = cashProjection ?? data.cashSignal ?? null;
    const register = buildPlannedRegister({
      data,
      debtLinks,
      payoffsByDebt,
      checkingPlaidAccountIds: checkingIds,
      closedMonths,
      todayIso: data.today ?? householdToday(),
      today,
      visibleFromISO: householdToday(),
      // Overdue plans stay on the list until they are matched, missed, skipped or moved.
      lingerPastDuePlans: true,
      matches: cashProjection?.matches ?? null,
      hookSignal,
    });
    const descriptionById = new Map(((data.transactions ?? []) as Array<{ id: string; description?: string | null }>).map((t) => [t.id, t.description ?? null]));
    const hookPayoffs = hookPayoffsOf(hookSignal, (id) => descriptionById.get(id) ?? null);
    const resolutions = (data.resolutions ?? []) as Resolution[];
    const bucket = buildBucket({ allPlan: register.allPlan, allBank: register.allBank, resolutions, closedMonths, monthFilter: deferredMonth });
    const rows = buildPlannedRows({
      open: register.rows.filter((r): r is PlanLine => r.kind === "plan"),
      bucket,
      resolved: resolvedBankRows(register, deferredMonth, checkingIds),
      skipped: skippedInMonth(resolutions, deferredMonth, (recurringItems ?? []) as Array<{ id: string; name: string; amount: string | number; kind: string }>),
      hookPayoffs,
      month: deferredMonth,
      today: data.today ?? householdToday(),
      lateKeys,
      hookCadence: hookCadenceByItem(hookSignal),
    });
    return { rows, register, closed: closedMonths.has(deferredMonth), hookSignal, checkingIds };
  }, [data, cashProjection, debts, recurringItems, avaSettings?.manualExtra, resolvedExtra?.amount, deferredMonth, today, lateKeys]);

  return { model, isPending: (data === undefined && !forecastQuery.isError) || (review.isPending && !review.isError), isError: forecastQuery.isError, switching: deferredMonth !== month };
}

export default function PlannedList() {
  const thisMonth = useMemo(householdMonth, []);
  const months = useMemo(() => Array.from({ length: 6 }, (_, i) => monthBack(thisMonth, i)), [thisMonth]);
  const [month, setMonth] = useState(thisMonth);
  const { model, isPending, isError, switching } = usePlannedData(month);
  const qc = useQueryClient();
  const upsert = useUpsertForecastResolution();
  const del = useDeleteForecastResolution();
  const [moveTarget, setMoveTarget] = useState<{ target: MoveTarget; itemId: string; occurrenceDate: string; blank: boolean } | null>(null);
  // Rows answered a moment ago leave the list at once; a failed write puts them back.
  const [matchFor, setMatchFor] = useState<PlanLine | null>(null);
  const [gone, setGone] = useState<Set<string>>(() => new Set());

  const refresh = () => void qc.invalidateQueries();
  const hide = (k: string) => setGone((s) => new Set(s).add(k));
  const show = (k: string) =>
    setGone((s) => {
      const n = new Set(s);
      n.delete(k);
      return n;
    });

  const partialKeys = useMemo(() => {
    const s = new Set<string>();
    for (const p of model?.register.allPlan ?? []) {
      if (p.status !== "partial") continue;
      s.add(`${p.itemId}|${p.date}`);
      if (p.originalDate) s.add(`${p.itemId}|${p.originalDate}`);
    }
    return s;
  }, [model]);
  // (PR5b) Would a write keyed on `<itemId>|<writeDate>` replace a partial answer? Never over one.
  const writeKeyIsPartial = (itemId: string, writeDate: string) => {
    const lines = model?.register.allPlan ?? [];
    const owner = lines.find((p) => p.itemId === itemId && (p.originalDate ?? p.date) === writeDate);
    if (owner) return owner.status === "partial";
    return lines.some((p) => p.itemId === itemId && p.date === writeDate && p.status === "partial");
  };

  const undo = (id: string, rowKey?: string) => {
    del.mutate(
      { id },
      {
        onSuccess: () => {
          refresh();
          toast({ title: "Undone" });
        },
        onError: () => {
          if (rowKey) show(rowKey);
          toast({ title: "Couldn't undo that. Nothing was changed.", variant: "destructive" });
        },
      },
    );
  };

  /** Skip or mark missed: writes the answer, offers Undo. `occurrenceDate` is the occurrence's own key, never its moved-to day. */
  const answer = async (opts: { rowKey: string; status: "skipped" | "missed"; itemId: string; occurrenceDate: string; label: string; date: string }) => {
    hide(opts.rowKey);
    try {
      const r = await upsert.mutateAsync({ data: { status: opts.status, recurringItemId: opts.itemId, occurrenceDate: opts.occurrenceDate } });
      refresh();
      toastWithActions({
        title: opts.status === "skipped" ? "Skipped" : "Marked missed",
        description: `${opts.label || "Occurrence"} · ${dayWords(opts.date)}`,
        duration: 15_000,
        actions: [
          {
            label: "Undo",
            altText: `Undo ${opts.status === "skipped" ? "skip" : "mark missed"}: ${opts.label}`,
            onClick: () => {
              void undoForecastResolution(r.id, { restore: r.replaced ?? [] }).then(() => {
                show(opts.rowKey);
                refresh();
              });
            },
            "data-testid": opts.status === "skipped" ? "toast-undo-skip" : "toast-undo-mark-missed",
          },
        ],
      });
    } catch {
      show(opts.rowKey);
      toast({ title: opts.status === "skipped" ? "Couldn't skip that one." : "Couldn't mark that missed.", variant: "destructive" });
    }
  };

  const skipPlan = (p: PlanLine) => {
    // (PR6) The occurrence key, never the moved-to date. (PR5b) Never over a partial: the skip would replace it.
    const occurrenceDate = p.originalDate ?? p.date;
    if (writeKeyIsPartial(p.itemId, occurrenceDate)) return;
    void answer({ rowKey: `${p.itemId}-${p.date}`, status: "skipped", itemId: p.itemId, occurrenceDate, label: p.label, date: p.date });
  };
  const markMissed = (p: PlanLine) => {
    if (p.status !== "pending_plan" && p.status !== "future") return;
    const occurrenceDate = p.originalDate ?? p.date;
    if (writeKeyIsPartial(p.itemId, occurrenceDate)) return;
    void answer({ rowKey: `${p.itemId}-${p.date}`, status: "missed", itemId: p.itemId, occurrenceDate, label: p.label, date: p.date });
  };

  // The three answers to a "Suggested" pair: Confirm (matched), Not this (not_match), Partial. Each posts the pair's own key.
  const answerPair = (plan: PlanLine, a: SuggestionAnswer) => {
    const pp = plan.probablyPaid;
    if (!pp) return;
    upsert.mutate(
      { data: { status: a, recurringItemId: plan.itemId, occurrenceDate: pp.planDate, matchedTxnId: pp.txnId } },
      {
        onSuccess: (created: { id?: string } | undefined) => {
          // (PR5b second review N2) The answer goes into the cached bundle BEFORE the refetch, so a cash signal that
          // lands first cannot rebuild a rejected pair as a suggestion.
          const written: Resolution = {
            id: created?.id ?? `pending:${plan.itemId}|${pp.planDate}#${pp.txnId}:${a}`,
            recurringItemId: plan.itemId,
            occurrenceDate: pp.planDate,
            status: a,
            matchedTxnId: pp.txnId,
            rescheduledTo: null,
            txnDate: pp.txnDate,
            txnDescription: pp.txnDescription,
            txnAmount: String(pp.txnAmount),
          };
          qc.setQueriesData({ predicate: (q) => q.queryKey[0] === "/api/forecast" }, (old: unknown) => withResolutionWrite(old, written));
          refresh();
          const newId = created?.id;
          if (a === "matched") toast({ title: `Matched to ${plan.label}` });
          else
            toastWithActions({
              title: a === "not_match" ? "Not this row" : "Partial payment",
              description: a === "not_match" ? `${plan.label || "Occurrence"} · ${dayWords(plan.date)} stays planned` : `${cents(partialRemainder(plan.amount, pp.txnAmount))} still planned`,
              actions: newId ? [{ label: "Undo", altText: "Undo", onClick: () => undo(newId), "data-testid": `toast-undo-${a}` }] : ([{ label: "OK", onClick: () => undefined }] as const),
            });
        },
      },
    );
  };

  /** "Match": a bank row paid this open plan. The same write Needs you makes for a picked plan (`status: "matched"`). */
  const matchPlan = async (p: PlanLine, b: BankLine) => {
    const rowKey = `${p.itemId}-${p.date}`;
    setMatchFor(null);
    hide(rowKey);
    try {
      const r = await upsert.mutateAsync({ data: { status: "matched", recurringItemId: p.itemId, occurrenceDate: p.originalDate ?? p.date, matchedTxnId: b.txn.id } });
      refresh();
      toastWithActions({
        title: `Matched to ${p.label || "the plan"} · ${dayWords(p.date)}`,
        duration: 15_000,
        actions: [
          {
            label: "Undo",
            altText: `Undo: matched to ${p.label}`,
            onClick: () => {
              void undoForecastResolution(r.id, { restore: r.replaced ?? [] }).then(() => {
                show(rowKey);
                refresh();
              });
            },
            "data-testid": "toast-undo-match",
          },
        ],
      });
    } catch (e) {
      show(rowKey);
      toast({ title: "Couldn't save that answer. It's still in the list.", description: (e as Error).message, variant: "destructive" });
    }
  };

  const saveMove = async (date: string) => {
    if (!moveTarget) return;
    try {
      await upsert.mutateAsync({ data: { status: "rescheduled", recurringItemId: moveTarget.itemId, occurrenceDate: moveTarget.occurrenceDate, rescheduledTo: date } });
    } catch (e) {
      const message = (e as Error).message ?? "Failed to move occurrence";
      toast({ title: message, variant: "destructive" });
      throw new Error(message);
    }
    refresh();
    toast({ title: `Moved to ${dayWords(date)}` });
    setMoveTarget(null);
  };

  const rows = (model?.rows ?? []).filter((r) => !gone.has(r.key));
  const earlierCount = rows.filter((r) => r.group === 2).length;

  return (
    <div data-testid="planned-list" className={cn(card, "[transition:opacity_var(--dur-in)_var(--ease-out)]", switching && "opacity-70")}>
      <div className={cn(cardHead, "justify-end")}>
        <label className="sr-only" htmlFor="planned-month">
          Month
        </label>
        <select
          id="planned-month"
          data-testid="planned-month"
          className="press soft-select h-8 rounded-control bg-white pl-2.5 pr-8 text-label text-foreground ring-1 ring-input hover:ring-brand-navy/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
        >
          {months.map((m) => (
            <option key={m} value={m}>
              {monthWords(m)}
            </option>
          ))}
        </select>
        {model?.closed ? (
          <span className="chip gray" data-testid="planned-closed">
            Closed
          </span>
        ) : null}
      </div>
      {isError ? (
        <div className={emptyNote} role="alert" data-testid="planned-error">
          Couldn't load the planned items.
        </div>
      ) : isPending ? (
        <div className="skeleton h-40 w-full rounded-card" aria-busy="true" data-testid="planned-loading" />
      ) : rows.length === 0 ? (
        <div className={emptyNote} data-testid="planned-empty">
          Nothing planned.
        </div>
      ) : (
        <table className={table} data-testid="planned-table">
          <thead>
            <tr>
              <th className={th}>Date</th>
              <th className={th}>Item</th>
              <th className={cn(th, "text-right")}>Amount</th>
              <th className={th}>State</th>
              <th className={th}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <React.Fragment key={`${r.group}:${r.key}`}>
              {r.group === 2 && rows[i - 1]?.group !== 2 ? (
                <tr data-testid="planned-earlier-head" data-group-head>
                  <th colSpan={5} scope="colgroup" className={cn(th, "bg-chip-bg/40 text-left")}>
                    Earlier <span className="fig">· {earlierCount}</span>
                  </th>
                </tr>
              ) : null}
              <Row
                r={r}
                busy={upsert.isPending}
                partialLocked={r.plan ? partialKeys.has(`${r.plan.itemId}|${r.plan.date}`) : false}
                onMove={(p) => setMoveTarget({ target: { label: p.label, date: p.date, amount: p.amount }, itemId: p.itemId, occurrenceDate: p.originalDate ?? p.date, blank: false })}
                onSetNewDate={(b) =>
                  b.recurringItemId && b.occurrenceDate
                    ? setMoveTarget({ target: { label: b.label, date: b.date, amount: b.amount }, itemId: b.recurringItemId, occurrenceDate: b.occurrenceDate, blank: true })
                    : undefined
                }
                onMatch={setMatchFor}
                onSkipPlan={skipPlan}
                onMissed={markMissed}
                onSkipEntry={(b) =>
                  b.recurringItemId && b.occurrenceDate
                    ? void answer({ rowKey: r.key, status: "skipped", itemId: b.recurringItemId, occurrenceDate: b.occurrenceDate, label: b.label, date: b.date })
                    : undefined
                }
                onAnswerPair={answerPair}
                onUndo={(id) => {
                  hide(r.key);
                  undo(id, r.key);
                }}
              />
              </React.Fragment>
            ))}
          </tbody>
        </table>
      )}
      <MatchPicker plan={matchFor} bankRows={matchFor && model ? matchBankRowsFor(model.register.allBank, matchFor, model.checkingIds) : []} onClose={() => setMatchFor(null)} onPick={(b) => matchFor && void matchPlan(matchFor, b)} />
      <MoveOccurrenceDialog
        target={moveTarget?.target ?? null}
        initialDate={moveTarget?.blank ? "" : undefined}
        pending={upsert.isPending}
        onClose={() => setMoveTarget(null)}
        onSave={saveMove}
      />
    </div>
  );
}

function Row({
  r,
  busy,
  partialLocked,
  onMove,
  onSetNewDate,
  onMatch,
  onSkipPlan,
  onMissed,
  onSkipEntry,
  onAnswerPair,
  onUndo,
}: {
  r: PlannedRow;
  busy: boolean;
  partialLocked: boolean;
  onMove: (p: PlanLine) => void;
  onSetNewDate: (b: NonNullable<PlannedRow["entry"]>) => void;
  onMatch: (p: PlanLine) => void;
  onSkipPlan: (p: PlanLine) => void;
  onMissed: (p: PlanLine) => void;
  onSkipEntry: (b: NonNullable<PlannedRow["entry"]>) => void;
  onAnswerPair: (p: PlanLine, a: SuggestionAnswer) => void;
  onUndo: (id: string) => void;
}) {
  const { inLabel } = useCardNames();
  const p = r.plan;
  const pp = p?.probablyPaid;
  const offCurveSuggestion = !!pp?.offCurve;
  const hasRemainder = !!pp && pp.remainderAmount !== undefined;
  const canMove = !!p && !offCurveSuggestion && !hasRemainder && (p.status === "pending_plan" || p.status === "future" || p.status === "partial");
  const open = !!p && (p.status === "pending_plan" || p.status === "future");
  const canMissed = !!p && !offCurveSuggestion && open;
  // Match: an open plan row (Planned, Late, Earlier) the forecast takes something for; not an answered row, not a hook row off the curve.
  const canMatch = !!p && open && !pp && r.amount !== null && (r.state === "planned" || r.state === "late" || r.state === "earlier");
  const canSkip = !!p && !offCurveSuggestion && open && !partialLocked;
  const canPartial = !!p && !!pp && canRecordPartial(p, pp);
  const partialFirst = !!pp && pp.needsReview === "partial" && canPartial;
  const testKey = r.plan ? `${r.plan.itemId}-${r.plan.date}` : r.key;
  const amount = r.amount;
  const note = r.hook ? hookPayoffWords(r.hook, { face: Math.abs(amount ?? r.plan?.amount ?? 0) }) : null;
  const rowId = r.plan ? `plan-row-${testKey}` : `planned-row-${r.state}-${r.key}`;
  const btn = `${btnLink} whitespace-nowrap`;
  // A weekly avalanche payment to more than two debts reads "Avalanche → 5 debts"; the whole list is its hover text.
  const planEvent = { label: inLabel(r.label), itemId: p?.itemId };
  const planShort = shortEventLabel(planEvent);
  const planFull = fullEventLabel(planEvent);
  // The menu is not modal: a modal menu locks the page's pointer events and, when a dialog opens from one of its items at
  // once, leaves them locked after the dialog closes.
  const undoId = r.undoId;
  const undoTestId = r.state === "missed" || r.state === "carried" || r.state === "still_owed" ? `missed-undo-${r.key}` : r.state === "moved" ? `rescheduled-undo-${r.key}` : r.state === "skipped" ? `skipped-undo-${r.key}` : `undo-resolution-${r.key}`;
  return (
    <tr data-testid={rowId} data-state={r.state} className="align-top">
      <td className={cn(td, "whitespace-nowrap fig")} data-testid={`planned-date-${testKey}`}>
        {dayWords(r.date)}
        {r.movedTo ? ` → ${dayWords(r.movedTo)}` : ""}
      </td>
      <td className={cn(td, "min-w-0")}>
        <div className="text-foreground" title={planFull ?? undefined}>
          {planShort}
        </div>
        {note ? (
          <div className="text-micro text-secondary-ink" data-testid={`plan-hook-${testKey}`}>
            {note}
          </div>
        ) : r.amount === null ? (
          <div className="text-micro text-secondary-ink" data-testid={`plan-hook-${testKey}`}>
            Nothing on the forecast
          </div>
        ) : null}
        {pp ? (
          <div className="flex flex-wrap items-center gap-x-2 text-micro text-secondary-ink" data-testid={`plan-probably-paid-${testKey}`}>
            <span className="max-w-[180px] truncate">{pp.txnDescription ?? "Bank row"}</span>
            <span>{dayWords(pp.txnDate)}</span>
            <span className="fig">{cents(pp.txnAmount)}</span>
            <span>·</span>
            <AmountDifference difference={pp.difference} />
            <span>·</span>
            <DayDelta days={pp.dayDelta} />
            <span>·</span>
            <span data-testid={`plan-probably-paid-curve-${testKey}`}>
              {pp.remainderAmount !== undefined ? <RemainderNote remainderAmount={pp.remainderAmount} /> : curveLabel(pp.offCurve)}
            </span>
          </div>
        ) : null}
        {p?.status === "partial" && p.plannedAmount != null ? (
          <div className="text-micro text-secondary-ink" data-testid={`plan-partial-paid-${testKey}`}>
            Paid <span className="fig">{p.paidAmount != null ? cents(Math.abs(p.paidAmount)) : "—"}</span> of <span className="fig">{cents(Math.abs(p.plannedAmount))}</span>
          </div>
        ) : null}
      </td>
      <td className={cn(td, "fig whitespace-nowrap text-right", amount === null ? "text-secondary-ink" : amount < 0 ? "text-foreground" : "text-brand-navy")} data-testid={`plan-amount-${testKey}`}>
        {amount === null ? "—" : cents(amount, { signed: true })}
      </td>
      <td className={td}>
        <span className={`chip ${STATE_TONE[r.state]}`} data-testid={`planned-state-${testKey}`}>
          <FadeSwap value={STATE_WORD[r.state]} />
        </span>
      </td>
      <td className={td}>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {pp && p ? (
            <>
              {partialFirst ? (
                <button type="button" className={btn} disabled={busy} onClick={() => onAnswerPair(p, "partial")} data-testid={`plan-partial-${testKey}`}>
                  Partial
                </button>
              ) : null}
              <button type="button" className={btn} disabled={busy} onClick={() => onAnswerPair(p, "matched")} data-testid={`plan-confirm-${testKey}`}>
                {partialFirst ? "Confirm full" : "Confirm"}
              </button>
              <button type="button" className={btn} disabled={busy} onClick={() => onAnswerPair(p, "not_match")} data-testid={`plan-not-this-${testKey}`}>
                Not this
              </button>
              {canPartial && !partialFirst ? (
                <button type="button" className={btn} disabled={busy} onClick={() => onAnswerPair(p, "partial")} data-testid={`plan-partial-${testKey}`}>
                  Partial
                </button>
              ) : null}
            </>
          ) : null}
          {p && (canMove || canMatch || canMissed || canSkip) ? (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`More actions for ${inLabel(r.label)}`} title="More" data-testid={`plan-menu-${testKey}`}>
                  <MoreHorizontal className="h-4 w-4 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" data-testid={`plan-menu-items-${testKey}`}>
                {canMove ? (
                  <DropdownMenuItem onSelect={() => onMove(p)} data-testid={`move-plan-${testKey}`} title="Move this occurrence to another day (next 30 days)">
                    Move
                  </DropdownMenuItem>
                ) : null}
                {canMatch ? (
                  <DropdownMenuItem onSelect={() => onMatch(p)} data-testid={`match-plan-${testKey}`} title="Say which bank row paid this">
                    Match
                  </DropdownMenuItem>
                ) : null}
                {canMissed ? (
                  <DropdownMenuItem onSelect={() => onMissed(p)} data-testid={`mark-missed-${testKey}`}>
                    Mark missed
                  </DropdownMenuItem>
                ) : null}
                {canSkip ? (
                  <DropdownMenuItem onSelect={() => onSkipPlan(p)} data-testid={`skip-plan-${testKey}`} title="Clear this occurrence: it won't return or affect the forecast">
                    Skip
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {r.entry && r.state !== "moved" && r.entry.recurringItemId && r.entry.occurrenceDate ? (
            <>
              <button type="button" className={btn} onClick={() => onSetNewDate(r.entry!)} data-testid={`missed-set-new-date-${r.key}`}>
                Set new date
              </button>
              <button type="button" className={btn} onClick={() => onSkipEntry(r.entry!)} data-testid={`missed-skip-${r.key}`}>
                Skip
              </button>
            </>
          ) : null}
          {undoId ? (
            <button type="button" className={btn} onClick={() => onUndo(undoId)} data-testid={undoTestId}>
              Undo
            </button>
          ) : null}
        </div>
      </td>
    </tr>
  );
}

/** "Match" on an open plan: which unanswered bank row paid it. Exact amount first, then within 14 days, then the rest. */
function MatchPicker({ plan, bankRows, onClose, onPick }: { plan: PlanLine | null; bankRows: readonly BankLine[]; onClose: () => void; onPick: (b: BankLine) => void }) {
  const { inLabel } = useCardNames();
  return (
    <Dialog open={plan != null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto" data-testid="planned-match-picker">
        <DialogHeader>
          <DialogTitle>Which bank row paid this?</DialogTitle>
          <DialogDescription>{plan ? `${inLabel(plan.label)} · ${cents(Math.abs(plan.plannedAmount ?? plan.amount))} · ${dayWords(plan.date)}` : ""}</DialogDescription>
        </DialogHeader>
        {bankRows.length ? (
          <ul className="divide-y divide-brand-line" data-testid="planned-match-options">
            {bankRows.map((b) => (
              <li key={b.txn.id}>
                <button
                  type="button"
                  className="press flex min-h-10 w-full items-center justify-between gap-3 rounded-control px-1 py-2 text-left text-body text-brand-navy hover:bg-platinum-3"
                  onClick={() => onPick(b)}
                  data-testid="planned-match-option"
                  data-txn={b.txn.id}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{inLabel(b.txn.description || "—")}</span>
                    <span className="block text-micro text-neutral-600">{dayWords(b.date)}</span>
                  </span>
                  <span className="fig shrink-0 text-label">{cents(Math.abs(b.amount))}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={emptyNote} data-testid="planned-match-none">
            No bank rows to match.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
