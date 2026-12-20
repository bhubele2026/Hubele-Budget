import { Collapse } from "@/components/collapse";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "wouter";
import { Maximize2 } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { getGetBankingReviewQueryKey, useGetBankingReview } from "@workspace/api-client-react/features";
import { BANKING_MIN, bankingDefaultSummaryParams } from "../banking/reviewParams";
import { useSpine } from "@/hooks/useSpine";
import { householdToday } from "@/lib/householdDay";
import { shortDate, weekdayDate } from "@/lib/dates";
import { fullEventLabel, shortEventLabel, stepDate } from "@/lib/forecastEventKinds";
import { BigNumber, Card, Chip, ChoiceChips, GrowFill, Label, btnLink, cents, input, table, td, tdNum, th, whole } from "@/ui";
import { usePageReadyMark } from "@/lib/perfMarks";
import { ProjectedBalanceChart } from "./ProjectedBalanceChart";
import { Clickable } from "@/components/details/Clickable";
import { useDetails } from "@/components/details/useDetails";
import { piecesSource } from "@/components/details/piecesSource";
import { KindName } from "./KindName";
import { buildDayRows, splitKind, withOnItsWay, type DayRow } from "./nextDays";
import { nameWithMask } from "@/lib/accountIdentity";
import { useOnItsWay } from "@/components/on-its-way/useOnItsWay";
import { balancePieces, forecastItems, inOutPieces } from "./forecastPieces";
import { useChartModel, FORECAST_DRAW_KEY, SHOW_BILLS_KEY } from "../next/forecast/ChartPanel";
import type { ForecastNextCtx } from "../next/forecast/types";

// "Use it" (the goal's spend dialog) loads only when the button is first pressed.
const SavingsPanel = lazy(() => import("../next/dashboard/SavingsPanel"));

/**
 * ⭐ THE FORECAST SCREEN (Stage 7) — `/forecast`. One layout over `ForecastPage`'s own hooks and figures:
 * the lowest balance and its day, four chips, the chart; under it the next 14 days, the biggest things ahead,
 * in and out for the range, the balance on a day you pick, savings, and the late count.
 *
 * ⚠️ NOTHING HERE IS A SECOND FORMULA. Every figure is read off the cash signal the page already holds
 * (`ctx.proj`: lowest, ending, money in and out, the daily curve, its events and bank rows). The balance on a
 * day is the curve's own close for that day; the next-14-days rows are the walk's items with the curve's close;
 * "biggest ahead" sorts the walk's outflows. Sorting and grouping are the only work done.
 */


function readShowBills(): boolean {
  try {
    return window.localStorage.getItem(SHOW_BILLS_KEY) === "1";
  } catch {
    return false;
  }
}

const num = (v: string | number | null | undefined): number => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : NaN;
};

export function ForecastScreen({
  ctx,
  selectedDate,
  setSelectedDate,
}: {
  ctx: ForecastNextCtx;
  selectedDate: string | null;
  setSelectedDate: (d: string | null) => void;
}) {
  const { proj, projReady } = ctx;
  usePageReadyMark(projReady);
  const { kinded, bank, markers, incomeByDate, dayTotals } = useChartModel(ctx);
  const today = householdToday();
  const api = ctx.horizonApi;
  const horizonLabel = api?.options.find((o) => o.days === ctx.horizonDays)?.label ?? `${ctx.horizonDays} days`;
  const noCurve = ctx.dailySeries.length === 0 || proj?.status === "no_data";
  // "Show bills": the calm chart draws paydays only until it is on (remembered in this browser).
  const [showBills, setShowBills] = useState<boolean>(() => typeof window !== "undefined" && readShowBills());
  const toggleBills = useCallback(() => {
    setShowBills((on) => {
      try {
        window.localStorage.setItem(SHOW_BILLS_KEY, on ? "0" : "1");
      } catch {
        /* storage can be blocked; the toggle still works for this visit */
      }
      return !on;
    });
  }, []);

  // ── Head: the lowest balance in the range and its day ─────────────────────
  const lowest = proj?.lowestProjected != null ? num(proj.lowestProjected) : NaN;
  const lowShown = projReady && Number.isFinite(lowest);
  const ended = !!proj && proj.status !== "no_data";
  // The next paycheck, as the cash signal names it (one payday rule; one-time deposits never count): its own amount.
  const payday = useMemo(() => {
    const p = proj?.payday;
    const amount = p ? num(p.amount) : NaN;
    return p && Number.isFinite(amount) ? { date: p.date, amount } : null;
  }, [proj]);

  // ⭐ Click-in 2b: the lowest balance, the ending balance, In and Out each open the dated items behind them. They are the
  // cash signal's own `dayItems` (the walk read back), so each list adds up to its figure to the cent.
  const details = useDetails();
  const items = useMemo(() => forecastItems(kinded, bank), [kinded, bank]);
  const walkOk = proj?.dayItems != null && proj.startingBalance != null;
  const lowThrough = proj?.lowestDate ?? null;
  const horizonKey = `${ctx.horizonDays}-${proj?.fromDate ?? ""}`;
  const lowSource = () =>
    piecesSource({
      id: `forecast-low-${horizonKey}`,
      title: `Lowest balance, ${lowThrough ? shortDate(lowThrough) : ""}`,
      noun: { one: "item", many: "items" },
      empty: "Nothing yet.",
      pieces: balancePieces(proj!, items, lowThrough!),
      labelHead: "Item",
      subHead: "Day",
    });
  const endSource = () =>
    piecesSource({
      id: `forecast-end-${horizonKey}`,
      title: `Balance at the end, ${proj?.endingDate ? shortDate(proj.endingDate) : ""}`,
      noun: { one: "item", many: "items" },
      empty: "Nothing yet.",
      pieces: balancePieces(proj!, items, "9999-12-31"),
      labelHead: "Item",
      subHead: "Day",
    });
  const sideSource = (side: "in" | "out") =>
    piecesSource({
      id: `forecast-${side}-${horizonKey}`,
      title: side === "in" ? `Money in, ${horizonLabel}` : `Money out, ${horizonLabel}`,
      noun: { one: "item", many: "items" },
      empty: side === "in" ? "No money in." : "No money out.",
      pieces: inOutPieces(items, side),
      labelHead: "Item",
      subHead: "Day",
    });
  // From 1024 px the day list is capped to the height of the column beside it (see NextDays); under that the page is one column.
  const sideRef = useRef<HTMLDivElement>(null);
  const [sideH, setSideH] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = sideRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const read = () => setSideH(window.matchMedia("(min-width: 1024px)").matches ? Math.round(el.getBoundingClientRect().height) : null);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const chipBtn = "!min-h-0 !min-w-0 rounded-full p-0 hover:bg-transparent hover:opacity-80 focus-visible:ring-hero-ink/60";

  return (
    <div className="space-y-4" data-testid="forecast-screen">
      {details.node}
      <Card hero data-testid="forecast-head">
        {/* Phone: the label, then its figure straight under it, then the range chips, then the other chips (flex order; the header row dissolves). */}
        <div className="flex flex-col sm:block">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 max-sm:contents">
          <Label className="max-sm:order-1">Lowest · next {horizonLabel}</Label>
          {api ? (
            <div className="flex flex-wrap items-center gap-1.5 max-sm:order-3 max-sm:mt-3.5" data-testid="horizon-tabs">
              <ChoiceChips
                ariaLabel="Range"
                value={String(ctx.horizonDays)}
                onChange={(v) => api.set(Number(v))}
                options={api.options.map((o) => ({ value: String(o.days), label: o.label }))}
              />
              <button
                type="button"
                aria-pressed={api.lookbackOpen}
                aria-expanded={api.lookbackOpen}
                onClick={api.toggleLookback}
                data-testid="toggle-forecast-lookback"
                className={`press ml-2 rounded-full px-3 py-1 text-micro font-medium ${
                  api.lookbackOpen ? "bg-hero-ink text-hero-on-ink" : "bg-hero-chip text-hero-ink hover:bg-hero-track"
                }`}
              >
                Look back
              </button>
            </div>
          ) : null}
        </div>
        {api ? (
        <Collapse open={api.lookbackOpen} className="max-sm:order-4">
          <div className="mt-2 flex items-center justify-end gap-2" data-testid="forecast-lookback-panel">
            <label htmlFor="forecast-from" className="text-micro font-medium text-hero-ink-2">
              From
            </label>
            <input
              id="forecast-from"
              type="date"
              value={api.from}
              min={api.minFrom}
              max={api.maxFrom}
              onChange={(e) => api.setFrom(e.target.value)}
              data-testid="input-forecast-from"
              data-pending={api.fromPending ? "true" : undefined}
              aria-busy={api.fromPending || undefined}
              className="fig h-8 rounded-control bg-white px-2 text-label text-foreground ring-1 ring-input focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40"
            />
          </div>
        </Collapse>
        ) : null}

        <Clickable
          label="Show the items that lead to the lowest balance"
          disabled={!(lowShown && walkOk && lowThrough)}
          onOpen={(el) => details.open(lowSource(), el)}
          onWarm={() => lowShown && walkOk && lowThrough && details.warm(lowSource())}
          className="-ml-2 mt-2.5 flex w-fit justify-start px-2 hover:bg-hero-chip focus-visible:ring-hero-ink/60 disabled:cursor-default disabled:hover:bg-transparent max-sm:order-2 max-sm:mt-1"
          data-testid="forecast-lowest-open"
        >
          <BigNumber
            as="span"
            data-testid="forecast-lowest"
            value={lowShown ? whole(lowest) : "—"}
            unit={lowShown && proj?.lowestDate ? shortDate(proj.lowestDate) : undefined}
            tone={lowShown && lowest < 0 ? "bad" : "ink"}
          />
        </Clickable>

        <div className="mt-3.5 flex flex-wrap items-center gap-2 max-sm:order-5 max-sm:mt-2.5" data-testid="forecast-chips">
          <Chip data-testid="chip-today">Today {ctx.bankBalance != null ? whole(ctx.bankBalance) : "—"}</Chip>
          {payday ? (
            <Chip tone="good" data-testid="chip-payday">
              Payday {shortDate(payday.date)} · {whole(payday.amount, { signed: true })}
            </Chip>
          ) : null}
          {ended ? (
            <Clickable
              label="Show the items that lead to the ending balance"
              disabled={!walkOk}
              onOpen={(el) => details.open(endSource(), el)}
              onWarm={() => walkOk && details.warm(endSource())}
              className={`${chipBtn} disabled:cursor-default disabled:hover:opacity-100`}
              data-testid="chip-ends-open"
            >
              <Chip tone={num(proj!.endingBalance) < 0 ? "bad" : "plain"} data-testid="chip-ends">
                Ends {whole(proj!.endingBalance)}
                {proj!.endingDate ? ` · ${shortDate(proj!.endingDate)}` : ""}
              </Chip>
            </Clickable>
          ) : null}
          {/* The cushion setting: this opens the page's own forecast settings (cushion, days ahead, opening). */}
          <button type="button" onClick={ctx.openSettings} data-testid="chip-cushion" aria-haspopup="dialog" className="press rounded-full">
            <Chip>Cushion {Number.isFinite(ctx.cashBufferNum) ? whole(ctx.cashBufferNum) : "—"} ▾</Chip>
          </button>
          <button
            type="button"
            aria-pressed={showBills}
            data-testid="chart-show-bills"
            onClick={toggleBills}
            className={`press ml-auto rounded-full px-3 py-1 text-micro font-medium ${
              showBills ? "bg-hero-ink text-hero-on-ink" : "bg-hero-chip text-hero-ink hover:bg-hero-track"
            }`}
          >
            Show bills
          </button>
        </div>
        </div>
      </Card>

      <Card data-testid="forecast-chart-card">
        <ScreenChart
          ctx={ctx}
          kinded={kinded}
          markers={markers}
          incomeByDate={incomeByDate}
          dayTotals={dayTotals}
          selectedDate={selectedDate}
          onSelectDate={setSelectedDate}
          noCurve={noCurve}
          showBills={showBills}
        />
      </Card>

      {/* Two columns, tops level: the day list, and beside it the cards. The three short figure cards sit two up, so the column ends
          about where the list does; the list scrolls inside its card rather than run past the column. */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2.6fr)_minmax(0,2fr)] lg:items-start" data-testid="forecast-lower">
        <NextDays ctx={ctx} kinded={kinded} bank={bank} today={today} selectedDate={selectedDate} onSelect={setSelectedDate} noCurve={noCurve} matchH={sideH} />
        <div ref={sideRef} className="space-y-4" data-testid="forecast-side">
          <BiggestAhead kinded={kinded} today={today} onSelect={setSelectedDate} />
          <InOut ctx={ctx} label={horizonLabel} onOpen={walkOk ? (side, el) => details.open(sideSource(side), el) : undefined} onWarm={walkOk ? (side) => details.warm(sideSource(side)) : undefined} />
          <div className="grid grid-cols-2 gap-4" data-testid="forecast-figures">
            <OnDay ctx={ctx} today={today} selectedDate={selectedDate} />
            <LateCard />
          </div>
          <SavingsCard />
        </div>
      </div>
    </div>
  );
}

// ── The chart: the page's own interactions (hover a day, pin a day, arrow keys, expand on a phone) ───────
function ScreenChart({
  ctx,
  kinded,
  markers,
  incomeByDate,
  dayTotals,
  selectedDate,
  onSelectDate,
  noCurve,
  showBills,
}: {
  ctx: ForecastNextCtx;
  kinded: ReturnType<typeof useChartModel>["kinded"];
  markers: ReturnType<typeof useChartModel>["markers"];
  incomeByDate: ReturnType<typeof useChartModel>["incomeByDate"];
  dayTotals: ReturnType<typeof useChartModel>["dayTotals"];
  selectedDate: string | null;
  onSelectDate: (d: string | null) => void;
  noCurve: boolean;
  showBills: boolean;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const opening = ctx.proj?.opening ?? null;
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
      calm
      showBills={showBills}
      dayTotals={dayTotals}
      sessionKey={FORECAST_DRAW_KEY}
    />
  );
  // A horizon switch keeps the last curve on screen, dimmed, until the asked-for horizon answers.
  const shownHorizon = ctx.proj?.horizonDays ?? null;
  const horizonLoading = shownHorizon != null && shownHorizon !== ctx.horizonDays;
  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLElement>) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        onSelectDate(stepDate(ctx.dailySeries, selectedDate, e.key === "ArrowRight" ? 1 : -1));
      } else if (e.key === "Escape" && selectedDate) {
        e.preventDefault();
        onSelectDate(null);
      }
    },
    [ctx.dailySeries, selectedDate, onSelectDate],
  );
  if (ctx.cashProjectionLoading && ctx.dailySeries.length === 0) return <Skeleton className="h-[280px] w-full" />;
  if (noCurve) {
    return (
      <div className="flex h-[280px] w-full flex-col items-center justify-center gap-3 text-center" data-testid="empty-projected-balance">
        {/* The bank's reading is the only checking balance: Sync reads it. */}
        <p className="text-body text-secondary-ink">Sync to read the bank balance</p>
        {ctx.hasCheckingLink ? null : (
          <Link href="/settings" className="press text-label font-medium text-brand-navy underline" data-testid="button-empty-link-bank">
            Link a bank
          </Link>
        )}
      </div>
    );
  }
  return (
    <div className="relative">
      <div
        tabIndex={0}
        role="group"
        aria-label="Projected cash chart. Left and right arrow keys move the selected day; Escape clears it."
        onKeyDown={onKeyDown}
        className="relative h-[230px] w-full rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40 lg:h-[262px]"
        data-testid="chart-surface"
      >
        <div className={`h-full w-full transition-opacity ${horizonLoading ? "opacity-60" : ""}`} aria-busy={horizonLoading} data-testid="chart-hold">
          {chart}
        </div>
        {horizonLoading ? (
          <span
            role="status"
            className="pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 rounded-control bg-white px-2 py-0.5 text-micro text-secondary-ink shadow-lift ring-1 ring-brand-line"
            data-testid="chart-horizon-loading"
          >
            …
          </span>
        ) : null}
      </div>
      <button
        type="button"
        onClick={() => setSheetOpen(true)}
        aria-label="Expand chart"
        className="press absolute right-0 top-0 inline-flex items-center rounded-control p-1.5 text-secondary-ink ring-1 ring-brand-line hover:bg-chrome-hover lg:hidden"
        data-testid="chart-expand"
      >
        <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      <Dialog open={sheetOpen} onOpenChange={setSheetOpen}>
        <DialogContent className="flex h-dvh max-h-dvh w-screen max-w-none flex-col gap-3 rounded-none p-4 sm:rounded-none" data-testid="chart-sheet">
          <DialogTitle className="text-title font-medium text-foreground">Forecast</DialogTitle>
          <div className="min-h-0 flex-1" onKeyDown={onKeyDown}>
            {sheetOpen && chart}
          </div>
        </DialogContent>
      </Dialog>
      <span className="sr-only" aria-live="polite" data-testid="selected-day-live">
        {selectedDate ? `Selected day ${selectedDate}. ${kinded.filter((e) => e.date === selectedDate).length} events.` : ""}
      </span>
    </div>
  );
}

// ── Next 14 days, with the curve's close ──────────────────────────────────────────────────────────────
/** The least height (px) the day list is capped to, so a short column beside it never squeezes it to a few rows. */
const LIST_FLOOR = 440;
/** The list may run this far (px, one row) past the column beside it, so the last row is not hidden for the sake of a tidy edge. */
const LIST_SLACK = 36;

function NextDays({
  ctx,
  kinded,
  bank,
  today,
  selectedDate,
  onSelect,
  noCurve,
  matchH,
}: {
  ctx: ForecastNextCtx;
  kinded: ReturnType<typeof useChartModel>["kinded"];
  bank: ReturnType<typeof useChartModel>["bank"];
  today: string;
  selectedDate: string | null;
  onSelect: (d: string) => void;
  noCurve: boolean;
  /** From 1024 px: the height of the column beside this card. The list scrolls inside rather than run past it. */
  matchH: number | null;
}) {
  const [days, setDays] = useState<14 | 30>(14);
  // (On its way) The card payments the bank has not matched yet, on their dates, marked. Already in the curve's start: listed, never counted.
  const onWay = useOnItsWay().data;
  const held = useMemo(
    () => (onWay?.rows ?? []).map((h) => ({ id: h.id, date: h.date.slice(0, 10), name: nameWithMask(h.accountName, h.mask), title: h.name, amount: Number(h.amount) })).filter((h) => Number.isFinite(h.amount)),
    [onWay],
  );
  const rows = useMemo<DayRow[]>(
    () => (noCurve ? [] : withOnItsWay(buildDayRows(ctx.dailySeries, kinded, bank, today, days), held)),
    [noCurve, kinded, bank, ctx.dailySeries, today, days, held],
  );
  const listRef = useRef<HTMLDivElement>(null);
  const [cap, setCap] = useState<number | null>(null);
  // The list may be as tall as the column beside the card, less what sits above it in the card and the card's own bottom padding.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el || matchH == null || matchH <= 0) return setCap(null);
    const card = el.closest("section");
    const above = card ? el.getBoundingClientRect().top - card.getBoundingClientRect().top - el.scrollTop : 0;
    const raw = Math.max(LIST_FLOOR, Math.round(matchH + LIST_SLACK - above - 24));
    // Whole rows only: a row cut in half at the bottom edge reads as a mistake.
    const head = el.querySelector("thead")?.getBoundingClientRect().height ?? 0;
    const row = el.querySelector("tbody tr")?.getBoundingClientRect().height ?? 0;
    setCap(row > 0 ? Math.round(head + Math.max(1, Math.round((raw - head) / row)) * row) : raw);
  }, [matchH, rows.length, days]);

  return (
    <Card
      title={`Next ${days} days`}
      aside={
        <ChoiceChips
          ariaLabel="Days shown"
          value={String(days) as "14" | "30"}
          onChange={(v) => setDays(v === "30" ? 30 : 14)}
          options={[
            { value: "14", label: "14 days" },
            { value: "30", label: "30 days" },
          ]}
        />
      }
      data-testid="next-days-panel"
    >
      {rows.length === 0 ? (
        <p className="py-3 text-body text-secondary-ink" data-testid="next-days-empty">
          {ctx.cashProjectionLoading && ctx.dailySeries.length === 0 ? "…" : "—"}
        </p>
      ) : (
        <div
          ref={listRef}
          data-testid="next-days-scroll"
          className={cap != null ? "overflow-y-auto" : days === 30 ? "max-h-[640px] overflow-y-auto" : undefined}
          style={cap != null ? { maxHeight: cap } : undefined}
        >
          <table className={`${table} table-fixed [&_td]:px-2 [&_th]:px-2 sm:[&_td]:px-3 sm:[&_th]:px-3`} data-testid="next-days-list">
            <thead>
              <tr>
                <th className={`${th} w-[7.5rem]`}>Day</th>
                <th className={`${th} hidden sm:table-cell`}>
                  <span className="sr-only">Item</span>
                </th>
                <th className={`${th} w-[6.5rem] text-right`}>Amount</th>
                <th className={`${th} w-[6.5rem] text-right`}>Balance</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.key}
                  data-testid={`next-day-${r.date}`}
                  data-selected={r.date === selectedDate ? "true" : undefined}
                  data-held={r.held ? "true" : undefined}
                  onClick={r.held && r.date < today ? undefined : () => onSelect(r.date)}
                  className={`${r.held && r.date < today ? "" : "cursor-pointer hover:bg-chrome-hover"} ${r.last ? "[&>td]:border-b-input" : ""} ${r.date === selectedDate ? "bg-brand-tint" : ""}`}
                >
                  <td className={`${td} whitespace-nowrap`}>
                    {/* The day is printed once, on its first row; the others keep it for a screen reader. */}
                    {r.first ? weekdayDate(r.date) : <span className="sr-only">{weekdayDate(r.date)}</span>}
                    {/* A phone has no room for a column of names: the name sits under the day. */}
                    <span className="block max-w-[8.5rem] truncate text-micro text-secondary-ink sm:hidden">{r.name}</span>
                  </td>
                  <td className={`${td} hidden sm:table-cell`}>
                    <KindName name={r.name} kind={r.kind} title={r.title} note={r.note} />
                  </td>
                  <td className={`${tdNum} whitespace-nowrap ${r.amount > 0 ? "font-medium text-chip-good-ink" : ""}`}>
                    {cents(r.amount, { signed: true })}
                  </td>
                  <td className={`${tdNum} whitespace-nowrap ${r.last && r.close < 0 ? "font-medium text-bad-ink" : "text-secondary-ink"}`} data-testid={r.last && Number.isFinite(r.close) ? `next-day-balance-${r.date}` : undefined}>
                    {r.last && Number.isFinite(r.close) ? cents(r.close) : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

// ── Biggest ahead: the walk's largest outflows from today ─────────────────────────────────────────────
function BiggestAhead({ kinded, today, onSelect }: { kinded: ReturnType<typeof useChartModel>["kinded"]; today: string; onSelect: (d: string) => void }) {
  const rows = useMemo(
    () =>
      kinded
        .filter((e) => e.amount < 0 && e.date >= today)
        .map((e, i) => {
          const { name, kind } = splitKind(shortEventLabel(e));
          return {
            key: `${e.date}-${e.itemId ?? e.label}-${i}`,
            name,
            kind,
            title: fullEventLabel(e) ?? shortEventLabel(e),
            note: shortDate(e.date),
            value: Math.abs(e.amount),
            amount: whole(Math.abs(e.amount)),
            onClick: () => onSelect(e.date),
          };
        })
        .sort((a, b) => b.value - a.value)
        .slice(0, 4),
    [kinded, today, onSelect],
  );
  if (rows.length === 0) return null;
  return (
    <Card title="Biggest ahead" data-testid="biggest-ahead">
      {/* Three fixed columns: the name takes the room, the date and the amount each keep one width, so every row lines up. */}
      <div data-testid="biggest-ahead-list">
        {rows.map((r) => (
          <button
            key={r.key}
            type="button"
            onClick={r.onClick}
            data-testid="biggest-ahead-row"
            className="press grid w-full grid-cols-[minmax(0,1fr)_3.25rem_4.5rem] items-center gap-x-3 rounded-control py-1.5 text-left text-body hover:bg-chrome-hover"
          >
            <KindName name={r.name} kind={r.kind} title={r.title} />
            <span className="whitespace-nowrap text-label text-secondary-ink">{r.note}</span>
            <span className="fig whitespace-nowrap text-right font-medium text-foreground">{r.amount}</span>
          </button>
        ))}
      </div>
    </Card>
  );
}

// ── In and out for the range ──────────────────────────────────────────────────────────────────────────
function InOut({
  ctx,
  label,
  onOpen,
  onWarm,
}: {
  ctx: ForecastNextCtx;
  label: string;
  onOpen?: (side: "in" | "out", el: HTMLElement) => void;
  onWarm?: (side: "in" | "out") => void;
}) {
  const { proj, projReady } = ctx;
  if (!projReady || !proj) return null;
  const inn = num(proj.projectedIncome);
  const out = num(proj.projectedExpenses);
  const max = Math.max(inn || 0, out || 0);
  const row = (name: string, value: number, tone: "money" | "ink", id: string) => {
    const side = tone === "money" ? "in" : "out";
    const figure = <span className="fig min-w-[3.5rem] text-right font-medium text-foreground">{whole(value)}</span>;
    return (
    <div className="grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-3.5 py-1.5 text-body" data-testid={id}>
      <span className="text-foreground">{name}</span>
      <span className="h-1.5 rounded-full bg-track" aria-hidden>
        <GrowFill pct={max > 0 ? (value / max) * 100 : 0} index={tone === "money" ? 0 : 1} className={tone === "money" ? "bg-money-in" : "bg-brand-fill"} />
      </span>
      {onOpen ? (
        <Clickable
          label={`Show the items in ${side === "in" ? "money in" : "money out"}`}
          onOpen={(el) => onOpen(side, el)}
          onWarm={() => onWarm?.(side)}
          className="!min-h-0 -mr-2 justify-end px-2"
          data-testid={`${id}-open`}
        >
          {figure}
        </Clickable>
      ) : (
        figure
      )}
    </div>
    );
  };
  return (
    <Card title={label} data-testid="in-out">
      {row("In", inn, "money", "in-out-in")}
      {row("Out", out, "ink", "in-out-out")}
    </Card>
  );
}

// ── The balance on a day you pick: the curve's own close for that day ──────────────────────────────────
function OnDay({ ctx, today, selectedDate }: { ctx: ForecastNextCtx; today: string; selectedDate: string | null }) {
  const daily = ctx.proj?.status === "no_data" ? [] : (ctx.proj?.daily ?? []);
  const first = daily[0]?.date;
  const last = daily.at(-1)?.date;
  // Opens on the month's last day when the curve has it, else the curve's last day.
  const monthEnd = `${today.slice(0, 8)}${String(new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0).getDate()).padStart(2, "0")}`;
  const preset = daily.some((d) => d.date === monthEnd) ? monthEnd : (last ?? "");
  const [picked, setPicked] = useState("");
  // A day pinned on the chart is the day shown here.
  useEffect(() => {
    if (selectedDate) setPicked(selectedDate);
  }, [selectedDate]);
  const date = picked || preset;
  const point = daily.find((d) => d.date === date);
  const amount = point ? Number(point.balance) : NaN;
  return (
    <Card
      title="Balance"
      aside={
        <input
          type="date"
          aria-label="Balance on"
          value={date}
          min={first}
          max={last}
          disabled={!daily.length}
          onChange={(e) => setPicked(e.target.value)}
          data-testid="forecast-balance-date"
          className={`${input} fig !h-8 !w-auto !px-2 !py-0 !text-label`}
        />
      }
      data-testid="forecast-date-balance"
    >
      <BigNumber size="medium" data-testid="forecast-date-balance-figure" value={Number.isFinite(amount) ? whole(amount) : "—"} tone={Number.isFinite(amount) && amount < 0 ? "bad" : "ink"} />
    </Card>
  );
}

// ── Savings: what is held back and the next addition; "Use it" opens the goal's spend dialog ───────────
function SavingsCard() {
  const sv = useSpine().data?.savings ?? null;
  const [open, setOpen] = useState(false);
  const [ever, setEver] = useState(false);
  if (!sv) return null;
  const add = Number(sv.perPaycheck);
  return (
    <Card
      title="Savings"
      aside={
        <button
          type="button"
          data-testid="savings-use"
          onClick={() => {
            setEver(true);
            setOpen(true);
          }}
          className={btnLink}
        >
          Use it
        </button>
      }
      data-testid="forecast-savings"
    >
      <BigNumber
        size="medium"
        data-testid="forecast-savings-held"
        value={whole(sv.held)}
        unit={add > 0 && sv.nextOn ? `${whole(sv.perPaycheck, { signed: true })} ${shortDate(sv.nextOn)}` : undefined}
      />
      {ever ? (
        <Suspense fallback={null}>
          <SavingsPanel goalId={sv.goalId} name={sv.name} held={sv.held} open={open} onOpenChange={setOpen} />
        </Suspense>
      ) : null}
    </Card>
  );
}

// ── Late: planned items still unpaid past their day; Reconcile is where they are answered ──────────────
/** The count is Reconcile's own: `plannedMonth.late` on the Banking review's default call (this month, default account), under the
 *  same query key the Banking page and its nav warm-up use, so the number matches the page it links to and nothing loads twice. */
export function useReconcileLate(): number | null {
  const params = useMemo(() => bankingDefaultSummaryParams(new Date()), []);
  const q = useGetBankingReview(params, { query: { queryKey: getGetBankingReviewQueryKey(params), staleTime: BANKING_MIN } });
  return q.data ? (q.data.plannedMonth?.late ?? 0) : null;
}

function LateCard() {
  const n = useReconcileLate();
  return (
    <Card
      title="Late"
      aside={
        <Link href="/banking" className={btnLink} data-testid="link-reconcile">
          Reconcile
        </Link>
      }
      data-testid="forecast-late"
    >
      <BigNumber size="medium" data-testid="forecast-late-count" value={n == null ? "—" : String(n)} tone={n != null && n > 0 ? "bad" : "ink"} />
    </Card>
  );
}
