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
import { BigNumber, Card, Chip, Label, cents, whole } from "@/ui";

const MIN = 60_000;
/** How many upcoming payments the card can list. */
export const NEXT_LIST_LENGTH = 12;
/** How many it shows before "All N". */
export const NEXT_LIST_SHOWN = 5;

const SHORT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
/** "2026-12-25" → "Dec 25" (a household day, no timezone in the way). */
export function shortDay(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : SHORT.format(d);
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
  const view = weekPayView(plan);
  const paidHere = view.kind === "paid" ? view.paid : null;
  const week = view.kind === "hidden" || view.kind === "none" ? null : view.week;
  const weekday = plan?.weekday ?? settings?.extraWeekday ?? 5;

  const amount = paidHere ? paidHere.total : (week?.paid ?? 0);
  const debtWords = paidHere ? paidCardLabel(paidHere) : week ? weekCardLabel(week) : "—";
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
              <span className="fig text-[2.75rem] font-bold leading-none text-foreground sm:text-big">
                {/* To the cent: the whole dollars big, the cents the same size in the grey of a unit. */}
                {mainPart}
                <span className="text-secondary-ink">{centsPart}</span>
              </span>
              {s.week ? <span className="text-label text-secondary-ink">{shortDay(s.week.date)}</span> : null}
            </div>
            <div className="mt-1 text-body font-semibold text-foreground" data-testid="pay-friday-debt">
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
                    className={
                      i === 0
                        ? "press inline-flex min-h-9 items-center rounded-control bg-brand-navy px-4 py-1.5 text-body font-medium text-white hover:bg-brand-navy2"
                        : "press inline-flex min-h-9 items-center rounded-control bg-white px-4 py-1.5 text-body font-medium text-neutral-800 ring-1 ring-input hover:bg-neutral-50"
                    }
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
            <h3 className="text-title font-semibold text-foreground">Next</h3>
            {s.next.length > NEXT_LIST_SHOWN ? (
              <button
                type="button"
                className="press text-micro font-semibold text-foreground"
                aria-expanded={all}
                onClick={() => setAll((v) => !v)}
              >
                {all ? "Fewer" : `All ${s.next.length}`}
              </button>
            ) : null}
          </div>
          <div className="mt-1">
            {shown.map((w) => (
              <div
                key={w.date}
                data-testid={`avalanche-week-${w.date}`}
                className="grid grid-cols-[3.5rem_minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-3 py-1.5 text-body"
              >
                <span className="text-secondary-ink">{shortDay(w.date)}</span>
                <span className="truncate text-foreground">{weekCardLabel(w)}</span>
                <span className="h-2.5 rounded-full" aria-hidden>
                  <span
                    className="block h-full rounded-full bg-brand-fill"
                    style={{ width: `${max > 0 ? Math.max(0, Math.min(100, (w.paid / max) * 100)) : 0}%` }}
                  />
                </span>
                <span className="fig min-w-[3.5rem] text-right font-semibold text-foreground">{whole(w.paid)}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </Card>
  );
}
