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
import { countedDebtWords, dayName, paidCardLabel, weekCardLabel, weekPayView } from "@/lib/avalancheWeekPay";
import { fmtPct } from "@/lib/avalanche";
import { BigNumber, Card, Chip, GrowFill, Label, btn, btnSecondary, cents, whole } from "@/ui";
import { shortDate } from "@/lib/dates";
import { useCardNames } from "@/hooks/use-card-names";
import { Clickable } from "@/components/details/Clickable";
import { useDetails } from "@/components/details/useDetails";
import { piecesSource } from "@/components/details/piecesSource";
import { weekFigureAndTargets, weekTargetPieces, weeklyFinishRank } from "@/lib/clickIn/debt";
import type { DetailsPiece } from "@/components/details/types";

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
  const fullWords = paidHere ? paidCardLabel(paidHere, cardNames.savedName) : week ? weekCardLabel(week, cardNames.savedName) : "—";
  // The Forecast's wording: more than two debts read "11 debts" (the names open on a click).
  const counted = countedDebtWords(paidHere ? paidHere.targets : (week?.targets ?? []), fullWords);
  const debtWords = counted.text;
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

  const finishRank = useMemo(() => weeklyFinishRank(debts, plan, cardNames.debtName), [debts, plan, cardNames]);

  return {
    cadence,
    plan,
    view,
    pay,
    week,
    paidHere,
    amount,
    debtWords,
    /** True when `debtWords` is a count ("11 debts") and not the names. */
    debtsCounted: counted.counted,
    apr,
    next,
    weekday,
    dayWord: dayName(weekday),
    loading: cadence === "weekly" && q.isLoading && !plan,
    failed: cadence === "weekly" && q.isError && !plan,
    lastPaid: plan?.lastPaid ?? null,
    debtFreeDate: plan?.debtFreeDate ?? null,
    /** Each debt's place in the order the plan finishes them (`finishOrder`, fed the server's payoff days). */
    finishRank,
    /** The server's payoff day per debt (weekly only). */
    payoffs: plan?.payoffs ?? null,
  };
}
export type PayThisFridayState = ReturnType<typeof usePayThisFriday>;

/**
 * ⭐ Click-in 2b: the Friday figures open what the payment is made of, per debt (the server's own `targets`; they add up to the
 * figure clicked, to the cent). One opener for the row, the card's big amount and each "Next" week.
 */
function usePayPieces(s: PayThisFridayState) {
  const details = useDetails();
  const names = useCardNames();
  const open = (el: HTMLElement | null, key: string, title: string, pieces: DetailsPiece[], amountHead = "Pays") =>
    details.open(
      piecesSource({ id: `pay-${key}`, title, noun: { one: "debt", many: "debts" }, empty: "Nothing to pay.", pieces, labelHead: "Debt", subHead: "", amountHead }),
      el,
    );
  const thisWeek = () => {
    const f = weekFigureAndTargets(s.week, s.paidHere);
    return f ? weekTargetPieces(f.targets, f.figure, names.savedName, s.finishRank) : [];
  };
  const forWeek = (w: { date: string; paid: number; targets: Array<{ debtId: string; name: string; amount: number; paidOff: boolean }> }) =>
    weekTargetPieces(w.targets, w.paid, names.savedName, s.finishRank);
  return { details, thisWeek, forWeek, open };
}

/** A Next row's debts: more than two read as a count ("4 debts", as the Pay this Friday figure does), the names one click away; else the names. */
function NextWords({ w, names, onOpen }: { w: { date: string; targets: ReadonlyArray<unknown> }; names: string; onOpen: (el: HTMLElement | null) => void }) {
  const counted = countedDebtWords(w.targets, names);
  if (!counted.counted) return <span className="truncate text-foreground" title={names}>{names}</span>;
  return (
    <Clickable
      label={`Show the ${counted.text} to pay on ${shortDay(w.date)}`}
      onOpen={onOpen}
      className="!min-h-0 -ml-2 justify-start px-2"
      data-testid={`avalanche-week-debts-open-${w.date}`}
    >
      <span className="truncate text-foreground" data-testid={`avalanche-week-debts-${w.date}`}>{counted.text}</span>
    </Clickable>
  );
}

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
  const click = usePayPieces(s);
  if (s.cadence !== "weekly") return null;
  const day = s.dayWord;
  const pieces = click.thisWeek();
  return (
    <>
    <Card className={className} data-testid="pay-friday-row">
      {s.loading ? (
        <Skeleton className="h-10 w-full" />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <Label>Pay this {day}</Label>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-3">
              <Clickable
                label={`Show what makes up the ${cents(s.amount)} to pay`}
                disabled={pieces.length === 0}
                onOpen={(el) => click.open(el, "row", `Pay this ${day}`, click.thisWeek())}
                className="-ml-2 px-2 disabled:cursor-default disabled:hover:bg-transparent"
                data-testid="pay-friday-amount-open"
              >
                <BigNumber as="span" size="medium" value={cents(s.amount)} data-testid="pay-friday-amount" />
              </Clickable>
              {s.debtsCounted && pieces.length > 0 ? (
                <Clickable
                  label={`Show the ${s.debtWords} to pay`}
                  onOpen={(el) => click.open(el, "row-debts", `Pay this ${day}`, click.thisWeek())}
                  className="px-2 text-body text-secondary-ink"
                  data-testid="pay-friday-debts-open"
                >
                  <span data-testid="pay-friday-debt">{s.debtWords}</span>
                </Clickable>
              ) : (
                <span className="text-body text-secondary-ink" data-testid="pay-friday-debt">
                  {s.debtWords}
                </span>
              )}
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
    {click.details.node}
    </>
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
  monthly: { amount: number; debtWords: string; apr: string | null; pays: Array<{ id: string; name: string; onPay: () => void }>; pieces?: DetailsPiece[] } | null;
}) {
  const s = usePayThisFriday();
  const click = usePayPieces(s);
  const cardNames = useCardNames();
  const [all, setAll] = useState(false);
  const weekly = s.cadence === "weekly";
  const amount = weekly ? s.amount : (monthly?.amount ?? 0);
  const debtWords = weekly ? s.debtWords : (monthly?.debtWords ?? "—");
  const apr = weekly ? s.apr : (monthly?.apr ?? null);
  const shown = all ? s.next : s.next.slice(0, NEXT_LIST_SHOWN);
  const max = Math.max(0, ...s.next.map((w) => w.paid));
  const amountText = cents(amount);
  const bigPieces = weekly ? click.thisWeek() : (monthly?.pieces ?? []);
  const dot = amountText.lastIndexOf(".");
  const mainPart = dot > 0 ? amountText.slice(0, dot) : amountText;
  const centsPart = dot > 0 ? amountText.slice(dot) : "";

  return (
    <>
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
            <Clickable
              label={`Show what makes up the ${amountText} to pay`}
              disabled={bigPieces.length === 0}
              onOpen={(el) => click.open(el, "card", weekly ? `Pay this ${s.dayWord}` : "Pay this month", bigPieces, weekly ? "Pays" : "Pay")}
              className="-ml-2 px-2 disabled:cursor-default disabled:hover:bg-transparent"
              data-testid="pay-friday-amount-open"
            >
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1" data-testid="pay-friday-amount">
              <span className="fig text-[2.75rem] font-medium leading-none tracking-figure text-foreground sm:text-big">
                {/* To the cent: the whole dollars big, the cents the same size in the grey of a unit. */}
                {mainPart}
                <span className="text-secondary-ink">{centsPart}</span>
              </span>
              {s.week ? <span className="text-label text-secondary-ink">{shortDay(s.week.date)}</span> : null}
            </div>
            </Clickable>
            <div className="mt-1 text-body font-medium text-foreground">
              {weekly && s.debtsCounted && bigPieces.length > 0 ? (
                <Clickable
                  label={`Show the ${debtWords} to pay`}
                  onOpen={(el) => click.open(el, "card-debts", `Pay this ${s.dayWord}`, bigPieces, "Pays")}
                  className="-ml-2 px-2"
                  data-testid="pay-friday-debts-open"
                >
                  <span data-testid="pay-friday-debt">{debtWords}</span>
                </Clickable>
              ) : (
                <span data-testid="pay-friday-debt">{debtWords}</span>
              )}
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
                <NextWords w={w} names={weekCardLabel(w, cardNames.savedName)} onOpen={(el) => click.open(el, `next-debts-${w.date}`, `Pay ${shortDay(w.date)}`, click.forWeek(w))} />
                <span className="h-1.5 rounded-full bg-track" aria-hidden>
                  <GrowFill pct={max > 0 ? Math.max(0, Math.min(100, (w.paid / max) * 100)) : 0} index={i} className="bg-brand-fill" />
                </span>
                <Clickable
                  label={`Show what makes up the ${cents(w.paid)} on ${shortDay(w.date)}`}
                  onOpen={(el) => click.open(el, `next-${w.date}`, `Pay ${shortDay(w.date)}`, click.forWeek(w))}
                  className="!min-h-0 -mr-2 justify-end px-2"
                  data-testid={`avalanche-week-open-${w.date}`}
                >
                  <span className="fig text-right font-medium text-foreground">{whole(w.paid)}</span>
                </Clickable>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </Card>
    {click.details.node}
    </>
  );
}
