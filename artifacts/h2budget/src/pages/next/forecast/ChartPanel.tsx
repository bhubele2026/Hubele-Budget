import { useCallback, useMemo, useState, type KeyboardEvent } from "react";
import { Maximize2 } from "lucide-react";
import { Panel } from "@/components/next";
import { Link } from "wouter";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { householdToday } from "@/lib/householdDay";
import { bankReadCaption, openingCaption } from "@/lib/openingWords";
import { BalanceDetails } from "@/components/checking-balance-note";
import { shortDate } from "@/lib/dates";
import { groupMarkers, inOutByDate, kindDayItems, kindEvents, runsBelow, stepDate, type BankDayRow, type KindedEvent } from "@/lib/forecastEventKinds";
import { cn } from "@/lib/utils";
import { ProjectedBalanceChart } from "../../forecast/ProjectedBalanceChart";
import { ChartLegend } from "./ChartLegend";
import type { ForecastNextCtx } from "./types";
import { nameWithMask } from "@/lib/accountIdentity";
import { useCardNames } from "@/hooks/use-card-names";

const NO_BANK: BankDayRow[] = [];

/** Kinded events + markers, derived once from the same events the register and
 *  the tooltip read. ⭐ (T3) With `dayItems` (every item the walk applied) the
 *  model holds the paydays and the counted bank rows too, so a day's items
 *  explain its close; an older answer without it falls back to `events`. */
export function useChartModel(ctx: ForecastNextCtx) {
  const events = ctx.proj?.events;
  const dayItems = ctx.proj?.dayItems;
  const { bankLabel } = ctx;
  // A card is named the one way on every page (display only): "… ••4410 minimum" reads with the card's short name.
  const { inLabel } = useCardNames();
  const { kinded, bank } = useMemo(() => {
    const m = dayItems ? kindDayItems(dayItems, ctx.debtLinks, bankLabel) : { kinded: kindEvents(events ?? [], ctx.debtLinks), bank: NO_BANK };
    return { kinded: m.kinded.map((e) => ({ ...e, label: inLabel(e.label) })), bank: m.bank };
  }, [dayItems, events, ctx.debtLinks, bankLabel, inLabel]);
  const markers = useMemo(() => {
    const byDate = new Map(ctx.dailySeries.map((d) => [d.rawDate, d.balance]));
    return groupMarkers(kinded, byDate);
  }, [kinded, ctx.dailySeries]);
  const incomeByDate = useMemo(() => {
    const m = new Map<string, Array<{ label: string; amount: number }>>();
    for (const e of kinded) {
      if (e.amount <= 0) continue;
      const slot = m.get(e.date) ?? [];
      slot.push({ label: e.label, amount: e.amount });
      m.set(e.date, slot);
    }
    return m;
  }, [kinded]);
  // (Readable forecast) Each day's money in and out, for the calm tooltip and the Next 14 days rows.
  const dayTotals = useMemo(() => inOutByDate(kinded, bank), [kinded, bank]);
  return { kinded, bank, markers, incomeByDate, dayTotals };
}

/** (Readable forecast) "Show bills" is remembered per viewer, in this browser only. */
export const SHOW_BILLS_KEY = "h2.forecast.showBills";
/** (Clean forecast line) The Forecast page's chart draws in once per visit (the chart's `sessionKey`). */
export const FORECAST_DRAW_KEY = "forecast-curve";
function readShowBills(): boolean {
  try {
    return window.localStorage.getItem(SHOW_BILLS_KEY) === "1";
  } catch {
    return false;
  }
}
function writeShowBills(on: boolean) {
  try {
    window.localStorage.setItem(SHOW_BILLS_KEY, on ? "1" : "0");
  } catch {
    /* storage can be blocked; the toggle still works for this visit */
  }
}

export function ChartPanel({
  ctx,
  kinded,
  markers,
  incomeByDate,
  selectedDate,
  onSelectDate,
  calm = false,
  dayTotals,
  className,
}: {
  ctx: ForecastNextCtx;
  kinded: KindedEvent[];
  markers: ReturnType<typeof useChartModel>["markers"];
  incomeByDate: ReturnType<typeof useChartModel>["incomeByDate"];
  selectedDate: string | null;
  onSelectDate: (iso: string | null) => void;
  /** ⭐ (Readable forecast) The calmer chart: paydays only until "Show bills", the short tooltip. Off: as before. */
  calm?: boolean;
  dayTotals?: ReturnType<typeof useChartModel>["dayTotals"];
  className?: string;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [showBills, setShowBills] = useState<boolean>(() => calm && typeof window !== "undefined" && readShowBills());
  const toggleBills = useCallback(() => {
    setShowBills((on) => {
      writeShowBills(!on);
      return !on;
    });
  }, []);
  const label = nameWithMask(ctx.bankAccountName, ctx.bankAccountMask);
  const noCurve = ctx.dailySeries.length === 0 || ctx.proj?.status === "no_data";
  // ⭐ (C2) Where the curve starts, in ONE moment: the day the window opens, the balance at the START of that
  // day (`cashSignal.opening.balance`), the first plotted point = that day's CLOSE (`daily[0]`), and the reading
  // + rows it rolls from ("+N rows since", the one phrase everywhere). Drawn ONCE, in the panel head; the plot
  // carries no copy of it (it covered the Today marker and the first points).
  const opening = ctx.proj?.opening ?? null;
  const firstClose = ctx.dailySeries[0]?.balance;
  const startLines: string[] | null =
    noCurve || !opening
      ? null
      : [
          openingCaption({
            dateLabel: shortDate(opening.date),
            opens: opening.balance,
            closes: firstClose,
            hasReading: !!opening.reading,
          }),
          bankReadCaption(opening.reading, opening.since, ctx.savingsHeld),
        ];

  const chart = (
    <ProjectedBalanceChart
      variant="expanded"
      data={ctx.dailySeries}
      cashBuffer={ctx.cashBufferNum}
      lowestPoint={ctx.lowestPoint}
      bigBillMarkers={ctx.bigBillMarkers}
      eventsByDate={ctx.eventsByDate}
      onJumpToPlan={ctx.jumpToPlan}
      onMarkMissed={ctx.onMarkMissed}
      lockedPlanKeys={ctx.partialPlanKeys}
      todayISO={householdToday()}
      markers={markers}
      incomeByDate={incomeByDate}
      riskShading
      selectedDate={selectedDate}
      onSelectDate={onSelectDate}
      hoverSelects
      horizonKey={ctx.horizonDays}
      openingBalance={opening?.reading ? Number(opening.balance) : null}
      calm={calm}
      showBills={showBills}
      dayTotals={dayTotals}
      {...(calm ? { sessionKey: FORECAST_DRAW_KEY } : {})}
    />
  );
  // ⭐ (Clean forecast line) A horizon switch keeps the last curve on screen (the page's query holds it) and the
  // calm chart mounted: dimmed, with "Loading N days…", until the asked-for horizon answers — then the line
  // reshapes. `proj.horizonDays` is the horizon the curve on screen was worked out for.
  const shownHorizon = ctx.proj?.horizonDays ?? null;
  const horizonLoading = calm && shownHorizon != null && shownHorizon !== ctx.horizonDays;
  // The legend names a tint only when the chart draws it (the chart's own two runs).
  const hasUnder = useMemo(() => runsBelow(ctx.dailySeries, ctx.cashBufferNum).length > 0, [ctx.dailySeries, ctx.cashBufferNum]);
  const hasNegative = useMemo(() => runsBelow(ctx.dailySeries, 0).length > 0, [ctx.dailySeries]);
  const legend = <ChartLegend {...(calm ? { showBills, onToggleBills: toggleBills, hasUnder, hasNegative } : {})} />;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      onSelectDate(stepDate(ctx.dailySeries, selectedDate, e.key === "ArrowRight" ? 1 : -1));
    } else if (e.key === "Escape" && selectedDate) {
      e.preventDefault();
      onSelectDate(null);
    }
  };

  return (
    <Panel
      title={`Projected cash — ${label}`}
      sub={startLines ? `${startLines[0]} · ${ctx.horizonDays} days` : `${ctx.horizonDays} days`}
      span={8}
      className={className}
      data-testid="card-projected-balance-chart"
      actions={
        !noCurve ? (
          <>
            {startLines ? (
              <span className="inline-flex items-center gap-2 text-micro" data-testid="chart-start-details">
                <span className="hidden text-neutral-600 sm:inline" data-testid="chart-start-bankread">{startLines[1]}</span>
                <BalanceDetails testid="chart-start-details-button" />
              </span>
            ) : null}
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className="press inline-flex items-center gap-1.5 rounded-control px-2.5 py-1 text-micro font-medium text-brand-navy ring-1 ring-brand-line hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40 lg:hidden"
            data-testid="chart-expand"
          >
            <Maximize2 className="h-3 w-3" aria-hidden="true" />
            Expand
          </button>
          </>
        ) : null
      }
    >
      {ctx.cashProjectionLoading && ctx.dailySeries.length === 0 ? (
        <Skeleton className="h-[360px] w-full lg:h-[460px]" />
      ) : noCurve ? (
        <div
          className="flex h-[360px] w-full flex-col items-center justify-center gap-3 px-4 text-center lg:h-[460px]"
          data-testid="empty-projected-balance"
        >
          {/* (T1) The bank's reading is the only checking balance: Sync reads it; no typed balance here. */}
          <p className="text-body text-neutral-500">Sync to read the bank balance, or add planned items to draw the curve.</p>
          {ctx.hasCheckingLink ? null : (
            <Link href="/settings" className="press text-label font-medium text-brand-navy underline" data-testid="button-empty-link-bank">
              Link a bank
            </Link>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div
            tabIndex={0}
            role="group"
            aria-label="Projected cash chart. Left and right arrow keys move the selected day; Escape clears it."
            onKeyDown={onKeyDown}
            className="relative h-[360px] w-full rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40 lg:h-[460px]"
            data-testid="chart-surface"
          >
            {calm ? (
              <div className={cn("h-full w-full transition-opacity", horizonLoading && "opacity-60")} aria-busy={horizonLoading} data-testid="chart-hold">
                {chart}
              </div>
            ) : (
              chart
            )}
            {horizonLoading ? (
              <span
                role="status"
                className="pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 rounded-control bg-white px-2 py-0.5 text-micro text-neutral-600 shadow-lift ring-1 ring-brand-line"
                data-testid="chart-horizon-loading"
              >
                Loading {ctx.horizonDays} days…
              </span>
            ) : null}
          </div>
          {legend}
        </div>
      )}
      <Dialog open={sheetOpen} onOpenChange={setSheetOpen}>
        <DialogContent
          className="flex h-dvh max-h-dvh w-screen max-w-none flex-col gap-3 rounded-none p-4 sm:rounded-none"
          data-testid="chart-sheet"
        >
          <DialogTitle className="text-title font-medium text-foreground">Projected cash — {label}</DialogTitle>
          <div className="min-h-0 flex-1" onKeyDown={onKeyDown}>
            {sheetOpen && chart}
          </div>
          {legend}
        </DialogContent>
      </Dialog>
      <span className="sr-only" aria-live="polite" data-testid="selected-day-live">
        {selectedDate ? `Selected day ${selectedDate}. ${kinded.filter((e) => e.date === selectedDate).length} events.` : ""}
      </span>
    </Panel>
  );
}
