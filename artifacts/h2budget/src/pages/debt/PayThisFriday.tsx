// ⭐ STAGE 6 — "PAY THIS FRIDAY". Two pieces, one state:
//
//   - `PayThisFridayRow`: the compact row the Overview shows (label, the amount
//     to the cent, which debt, `We paid it`).
//   - `PayThisFridayCard`: the Debt page's big card (same state, plus the chips
//     and the next payments).
//
// PRESENTATION ONLY. Every figure is the server's (`GET /avalanche/weekly`: the
// plan the forecast puts on the curve, and `lastPaid`). `We paid it` and Undo are
// the existing mutations (`POST /avalanche/weekly/pay`, `…/pay/:id/undo`) through
// the existing hook. Nothing is added, rounded or re-derived here.
//
// ⚠️ LAZY CHUNKS ONLY. This file reads the weekly plan and the pay mutations from
// `@workspace/api-client-react/features`, which must never ride on the landing
// chunk: a page that wants it on the landing path loads it with `React.lazy`.

import { useMemo, useState, type ReactNode } from "react";
import { useGetAvalancheSettings, useListDebts } from "@workspace/api-client-react";
import { useGetAvalancheWeekly } from "@workspace/api-client-react/features";
import { Skeleton } from "@/components/ui/skeleton";
import { WeekPayButton, WeekPayError, WeekUndoButton } from "@/components/avalanche-week-pay";
import { useAvalancheWeekPay } from "@/hooks/useAvalancheWeekPay";
import { dayName, paidCardLabel, weekCardLabel, weekPayView } from "@/lib/avalancheWeekPay";
import { fmtPct } from "@/lib/avalanche";
import { BigNumber, Card, Chip, GrowFill, Label, btn, btnSecondary, cents, whole } from "@/ui";
import { shortDate } from "@/lib/dates";
import { useCardNames } from "@/hooks/use-card-names";

const MIN = 60_000;
/** How many upcoming payments the card can list. */
export const NEXT_LIST_LENGTH = 12;
/** How many it shows before "All N". */
export const NEXT_LIST_SHOWN = 5;

/** "2026-12-25" → "Dec 25" (a household day, no timezone in the way). */
export function shortDay(iso: string): string {
  return shortDate(iso.slice(0, 10)) || iso;
}

export function usePayThisFriday() {
  const { data: settings } = useGetAvalancheSettings();
  const { data: debts } = useListDebts();
  const cadence = settings?.extraCadence === "weekly" ? "weekly" : "monthly";
  const q = useGetAvalancheWeekly({
    query: { enabled: cadence === "weekly", staleTime: 5 * MIN, gcTime: 30 * MIN } as never,
  });
  const plan = cadence === "weekly" ? q.data : undefined;
  const pay = useAvalancheWeekPay();
  const cardNames = useCardNames();
  const view = weekPayView(plan);
  const paidHere = view.kind === "paid" ? view.paid : null;
  const week = view.kind === "hidden" || view.kind === "none" ? null : view.week;
  const weekday = plan?.weekday ?? settings?.extraWeekday ?? 5;

  const amount = paidHere ? paidHere.total : (week?.paid ?? 0);
  const debtWords = paidHere ? paidCardLabel(paidHere, cardNames.savedName) : week ? weekCardLabel(week, cardNames.savedName) : "—";
  const firstId = paidHere ? paidHere.targets[0]?.debtId : (week?.targets[0]?.debtId ?? week?.nextTarget?.debtId);
  const apr = useMemo(() => {
    const d = (debts ?? []).find((x) => x.id === firstId);
    const n = d ? Number(d.apr) : NaN;
    return Number.isFinite(n) && d?.apr !== "" ? fmtPct(n) : null;
  }, [debts, firstId]);

  /** The payments after this one that pay something, on the curve. */
  const next = useMemo(
    () => (plan?.weeks ?? []).slice(1).filter((w) => w.paid > 0).slice(0, NEXT_LIST_LENGTH),
    [plan],
  );

  return {
    cadence,
    plan,
    view,
    pay,
    week,
    paidHere,
    amount,
    debtWords,
    apr,
    next,
    weekday,
    dayWord: dayName(weekday),
    loading: cadence === "weekly" && q.isLoading && !plan,
    failed: cadence === "weekly" && q.isError && !plan,
    lastPaid: plan?.lastPaid ?? null,
    debtFreeDate: plan?.debtFreeDate ?? null,
    /** The server's payoff day per debt (weekly only). */
    payoffs: plan?.payoffs ?? null,
  };
}
export type PayThisFridayState = ReturnType<typeof usePayThisFriday>;

/** The paid chip (the latest press) and its Undo. Nothing when no press is on record. */
function PaidAndUndo({ s }: { s: PayThisFridayState }) {
  if (!s.lastPaid) return null;
  return (
    <>
      <Chip tone="good" data-testid="pay-friday-paid-chip">
        Paid {shortDay(s.lastPaid.date)} · {cents(s.lastPaid.total)}
      </Chip>
      <WeekUndoButton controls={s.pay} paid={s.lastPaid} />
    </>
  );
}

function stateWords(s: PayThisFridayState): string | null {
  if (s.view.kind === "answered") return "Answered";
  if (s.view.kind === "nothingSafe") return "Nothing safe";
  if (s.view.kind === "none") return "No debt left";
  return null;
}

/**
 * The Overview's row: `<PayThisFridayRow />`. Draws nothing for a monthly household (the Debt page
 * holds the monthly payment) and a skeleton line while the plan is first read.
 */
export function PayThisFridayRow({ className }: { className?: string }) {
  const s = usePayThisFriday();
  if (s.cadence !== "weekly") return null;
  const day = s.dayWord;
  return (
    <Card className={className} data-testid="pay-friday-row">
      {s.loading ? (
        <Skeleton className="h-10 w-full" />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <Label>Pay this {day}</Label>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-3">
              <BigNumber size="medium" value={cents(s.amount)} data-testid="pay-friday-amount" />
              <span className="text-body text-secondary-ink" data-testid="pay-friday-debt">
                {s.debtWords}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <PaidAndUndo s={s} />
            {s.view.kind === "toPay" ? <WeekPayButton controls={s.pay} date={s.view.week.date} /> : null}
            {stateWords(s) ? <Chip>{stateWords(s)}</Chip> : null}
          </div>
          <WeekPayError controls={s.pay} />
        </div>
      )}
    </Card>
  );
}

/**
 * The Debt page's card. `chips` are the plan chips (Avalanche, the day, Extra …) drawn top right;
 * `below` is the plan-settings panel, opened from those chips. `monthly` is what the card shows for a
 * household paid monthly (the page owns that payment's dialog).
 */
export function PayThisFridayCard({
  chips,
  below,
  monthly,
}: {
  chips: ReactNode;
  below?: ReactNode;
  monthly: { amount: number; debtWords: string; apr: string | null; pays: Array<{ id: string; name: string; onPay: () => void }> } | null;
}) {
  const s = usePayThisFriday();
  const cardNames = useCardNames();
  const [all, setAll] = useState(false);
  const weekly = s.cadence === "weekly";
  const amount = weekly ? s.amount : (monthly?.amount ?? 0);
  const debtWords = weekly ? s.debtWords : (monthly?.debtWords ?? "—");
  const apr = weekly ? s.apr : (monthly?.apr ?? null);
  const shown = all ? s.next : s.next.slice(0, NEXT_LIST_SHOWN);
  const max = Math.max(0, ...s.next.map((w) => w.paid));
  const amountText = cents(amount);
  const dot = amountText.lastIndexOf(".");
  const mainPart = dot > 0 ? amountText.slice(0, dot) : amountText;
  const centsPart = dot > 0 ? amountText.slice(dot) : "";

  return (
    <Card data-testid="pay-friday-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Label>{weekly ? `Pay this ${s.dayWord}` : "Pay this month"}</Label>
        <div className="flex flex-wrap items-center gap-1.5">{chips}</div>
      </div>
      {below}
      {s.loading ? (
        <Skeleton className="mt-3 h-20 w-2/3" />
      ) : s.failed ? (
        <p className="mt-3 text-body text-secondary-ink" data-testid="avalanche-weekly-empty">
          The weekly plan could not be read.
        </p>
      ) : (
        <div className="mt-2 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1" data-testid="pay-friday-amount">
              <span className="fig text-[2.75rem] font-medium leading-none tracking-figure text-foreground sm:text-big">
                {/* To the cent: the whole dollars big, the cents the same size in the grey of a unit. */}
                {mainPart}
                <span className="text-secondary-ink">{centsPart}</span>
              </span>
              {s.week ? <span className="text-label text-secondary-ink">{shortDay(s.week.date)}</span> : null}
            </div>
            <div className="mt-1 text-body font-medium text-foreground" data-testid="pay-friday-debt">
              {debtWords}
              {apr ? <span className="font-normal text-secondary-ink"> · {apr}</span> : null}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {weekly ? <PaidAndUndo s={s} /> : null}
            {weekly && s.view.kind === "toPay" ? <WeekPayButton controls={s.pay} date={s.view.week.date} /> : null}
            {weekly && stateWords(s) ? <Chip>{stateWords(s)}</Chip> : null}
            {!weekly && monthly
              ? monthly.pays.map((p, i) => (
                  <button
                    key={p.id}
                    type="button"
                    className={i === 0 ? btn : btnSecondary}
                    data-testid={monthly.pays.length > 1 ? `btn-pay-target-${p.id}` : "btn-pay-target"}
                    onClick={p.onPay}
                  >
                    {monthly.pays.length > 1 ? `Pay ${p.name}` : "Pay"}
                  </button>
                ))
              : null}
          </div>
        </div>
      )}
      <WeekPayError controls={s.pay} />

      {weekly && s.next.length > 0 ? (
        <div className="mt-5 border-t border-brand-line pt-3" data-testid="avalanche-weekly-list">
          <div className="flex items-baseline justify-between">
            <h3 className="text-title font-medium text-foreground">Next</h3>
            {s.next.length > NEXT_LIST_SHOWN ? (
              <button
                type="button"
                className="press rounded-full px-2 py-0.5 text-micro font-medium text-foreground hover:bg-chrome-hover"
                aria-expanded={all}
                onClick={() => setAll((v) => !v)}
              >
                {all ? "Fewer" : `All ${s.next.length}`}
              </button>
            ) : null}
          </div>
          {/* ONE grid for the list: the name column is as wide as the longest name (every row on the same edges), the bar keeps at least 80 px and takes the rest. */}
          <div className="mt-1 grid grid-cols-[max-content_minmax(0,max-content)_minmax(80px,1fr)_max-content] gap-x-1.5">
            {shown.map((w, i) => (
              <div
                key={w.date}
                data-testid={`avalanche-week-${w.date}`}
                className="grid grid-cols-subgrid col-span-4 items-center py-1.5 text-body"
              >
                <span className="text-secondary-ink">{shortDay(w.date)}</span>
                <span className="truncate text-foreground" title={weekCardLabel(w, cardNames.savedName)}>{weekCardLabel(w, cardNames.savedName)}</span>
                <span className="h-1.5 rounded-full bg-track" aria-hidden>
                  <GrowFill pct={max > 0 ? Math.max(0, Math.min(100, (w.paid / max) * 100)) : 0} index={i} className="bg-brand-fill" />
                </span>
                <span className="fig text-right font-medium text-foreground">{whole(w.paid)}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </Card>
  );
}
