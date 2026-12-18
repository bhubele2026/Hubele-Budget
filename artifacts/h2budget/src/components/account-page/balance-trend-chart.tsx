import { CHART_ANIM } from "@/lib/chartAnim";
// (C0) Through the kit, never from "recharts" directly (`chartsDoor.test.ts`).
import {
  RcResponsiveContainer as ResponsiveContainer,
  RcLineChart as LineChart,
  RcLine as Line,
  RcXAxis as XAxis,
  RcYAxis as YAxis,
  RcCartesianGrid as CartesianGrid,
  RcTooltip as RechartsTooltip,
  RcReferenceDot as ReferenceDot,
  RcReferenceLine as ReferenceLine,
  RcLabel as RechartsLabel,
} from "@/lib/charts";
import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Panel } from "@/components/next/Panel";
import type { AccountAccentName } from "@/lib/accountIdentity";
import { cn, formatCurrency } from "@/lib/utils";

export type TrendPoint = {
  key: string;
  label: string;
  shortLabel: string;
  balance: number;
  isSelected: boolean;
};

// (#809) A single point on the forward-looking, date-keyed window
// series. `x` is the millisecond timestamp the point is anchored at
// (the Saturday that closes its Sun–Sat week); `balance` is the actual
// ending balance at that point; `label` is the human date shown in the
// tooltip.
export type WindowPoint = {
  x: number;
  balance: number;
  label: string;
};

// (#809) Additive forward-window configuration. When supplied, the
// chart renders a fixed date-keyed window over `domain` (a numeric/time
// X-axis) instead of the default month-keyed trailing series. Only
// points up to today are plotted, so the portion after `todayMs` stays
// genuinely blank rather than flat-lining the last value.
export type WindowConfig = {
  series: WindowPoint[];
  domain: [number, number];
  monthTicks: number[];
  todayMs: number;
  subtitle: string;
  /** "May 2026" when the months before it have no data; the chart says so quietly. */
  noHistoryBefore?: string | null;
};

/** A single weekly (Sun–Sat) balance sample keyed by ISO date. */
export type BalanceSeriesPoint = {
  /** Bucket date, `YYYY-MM-DD` (the week-ending Saturday, or `todayISO`). */
  date: string;
  balance: number;
};

type SingleSeriesProps = {
  caption: string;
  data?: TrendPoint[];
  color?: string;
  valueLabel?: string;
  testId?: string;
  // (#809) When provided, switch to the forward-looking windowed mode.
  // Leaving it undefined preserves the original trailing-12-months
  // behavior exactly.
  window?: WindowConfig;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  /** The account's identity edge on the chart panel. */
  accent?: AccountAccentName;
  /** A short line under the chart while part of it is still loading. */
  statusNote?: string;
};

type MultiSeriesProps = {
  caption: string;
  /** Right-aligned window range, e.g. "May 2026 – May 2027". */
  subtitle?: string;
  /** Historical end-of-week checking balance, weeks ending on/before today. */
  historicalActual: BalanceSeriesPoint[];
  /** Daily projection aggregated into weekly buckets, today → horizon. */
  forecastFromToday: BalanceSeriesPoint[];
  /** Actual points from today forward (today's seed + any real future points). */
  actualFromToday: BalanceSeriesPoint[];
  /** The actual/forecast split marker, `YYYY-MM-DD`. */
  todayISO: string;
  /**
   * Full weekly date scaffold (ISO) spanning the intended window. Seeds
   * empty rows so the monthly x-axis ticks span the whole ~12-month
   * window even when the forecast data is sparse or still loading.
   */
  axisDates?: string[];
  actualColor?: string;
  forecastColor?: string;
  valueLabel?: string;
  testId?: string;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  /** The account's identity edge on the chart panel. */
  accent?: AccountAccentName;
  /** A short line under the chart while part of it is still loading. */
  statusNote?: string;
};

type BalanceTrendChartProps = SingleSeriesProps | MultiSeriesProps;

/**
 * The chart's frame (C9): a full-width panel on the grid — the caption is the
 * panel title, the window range and the collapse control sit in its head, and
 * the body is a FIXED height so `ResponsiveContainer` always has a sized box
 * (never 0 px on the first frame). Collapsed, the body is hidden but stays
 * mounted, so expanding never replays the draw from nothing.
 */
function ChartFrame({
  testId,
  caption,
  subtitle,
  collapsed,
  onToggle,
  accent,
  note,
  children,
}: {
  testId: string;
  caption: string;
  subtitle?: ReactNode;
  collapsed?: boolean;
  onToggle?: () => void;
  accent?: AccountAccentName;
  note?: string;
  children: ReactNode;
}) {
  return (
    <Panel
      title={caption}
      span={12}
      variant="static"
      accent={accent}
      data-testid={testId}
      bodyClassName={cn("space-y-2", collapsed && "hidden")}
      actions={
        <>
          {subtitle != null && (
            <span className="hidden text-micro text-neutral-500 sm:inline">{subtitle}</span>
          )}
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={!collapsed}
            aria-label={collapsed ? `Show ${caption}` : `Hide ${caption}`}
            title={collapsed ? "Show chart" : "Hide chart"}
            data-testid="chart-collapse-toggle"
            className="press inline-flex h-7 w-7 items-center justify-center rounded-control text-neutral-500 ring-1 ring-brand-line hover:bg-platinum-2 hover:text-brand-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40"
          >
            <ChevronDown
              className={cn(
                "h-4 w-4 transition-transform duration-[var(--dur-soft)]",
                collapsed && "-rotate-90",
              )}
            />
          </button>
        </>
      }
    >
      {children}
      {note ? (
        <p className="text-micro text-neutral-600" role="status" data-testid="trend-status">{note}</p>
      ) : null}
    </Panel>
  );
}

/** Chart body height: large enough to read, fixed so the container has a size. */
const CHART_BOX = "h-[220px] w-full md:h-[260px]";
/** Axis ticks one step up from the old 10 px, so the axes read at a glance. */
const TICK = { fontSize: 11 };

function isMultiSeries(
  props: BalanceTrendChartProps,
): props is MultiSeriesProps {
  return "historicalActual" in props;
}

export function BalanceTrendChart(props: BalanceTrendChartProps) {
  // Collapse state is remembered per chart (keyed by testId/caption) so a
  // user who hides a chart keeps it hidden across visits.
  const storageKey = `h2:chart-collapsed:${props.testId ?? props.caption}`;
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(storageKey) === "1";
    } catch {
      return false;
    }
  });
  const onToggleCollapsed = () =>
    setCollapsed((c) => {
      const next = !c;
      try {
        localStorage.setItem(storageKey, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });

  if (isMultiSeries(props)) {
    return (
      <MultiSeriesBalanceTrendChart
        {...props}
        collapsed={collapsed}
        onToggleCollapsed={onToggleCollapsed}
      />
    );
  }
  return (
    <SingleSeriesBalanceTrendChart
      {...props}
      collapsed={collapsed}
      onToggleCollapsed={onToggleCollapsed}
    />
  );
}

function SingleSeriesBalanceTrendChart({
  caption,
  data = [],
  color = "hsl(var(--chart-1))",
  valueLabel = "Ending balance",
  testId = "card-balance-trend",
  window,
  collapsed,
  onToggleCollapsed,
  accent,
  statusNote,
}: SingleSeriesProps) {
  if (window) {
    // (#809) Render the fixed window (axes, month ticks, today marker)
    // even when no week has closed yet — e.g. the first few days of a
    // new month before the first Saturday. The series simply hasn't
    // accumulated any points; the frame should still show so the chart
    // never disappears mid-month.
    return (
      <ChartFrame
        testId={testId}
        caption={caption}
        subtitle={window.subtitle}
        collapsed={collapsed}
        onToggle={onToggleCollapsed}
        accent={accent}
        note={statusNote}
      >
          <div className={CHART_BOX}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={window.series}
                margin={{ top: 6, right: 12, bottom: 0, left: 0 }}
              >
                <CartesianGrid stroke="hsl(var(--border))" strokeOpacity={0.7} vertical={false} />
                <XAxis
                  dataKey="x"
                  type="number"
                  scale="time"
                  domain={window.domain}
                  ticks={window.monthTicks}
                  tick={TICK}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v: number) =>
                    new Date(v).toLocaleDateString("en-US", { month: "short" })
                  }
                />
                <YAxis
                  tick={TICK}
                  tickFormatter={(v: number) => `$${Math.round(v / 1000)}k`}
                  width={44}
                  tickLine={false}
                  axisLine={false}
                />
                <RechartsTooltip
                  contentStyle={{
                    background: "hsl(var(--card))",
                    border: "1px solid var(--card-edge)",
                    color: "hsl(var(--card-foreground))",
                    borderRadius: "var(--radius-card)",
                    fontSize: 12,
                    boxShadow: "var(--shadow-card)",
                  }}
                  labelFormatter={(_label: unknown, payload: any) => {
                    const p = payload?.[0]?.payload as
                      | { label?: string }
                      | undefined;
                    return p?.label ?? String(_label);
                  }}
                  formatter={(v: number) => [formatCurrency(v), valueLabel]}
                />
                <ReferenceLine
                  x={window.todayMs}
                  stroke="hsl(var(--muted-foreground))"
                  strokeDasharray="4 4"
                  strokeWidth={1.5}
                  ifOverflow="extendDomain"
                  data-testid="ref-today"
                >
                  <RechartsLabel
                    value="Today"
                    position="insideTopRight"
                    fill="hsl(var(--muted-foreground))"
                    fontSize={10}
                  />
                </ReferenceLine>
                <Line
                  type="monotone"
                  dataKey="balance"
                  stroke={color}
                  strokeWidth={2}
                  dot={{ r: 2.5, stroke: color, fill: "hsl(var(--background))", strokeWidth: 1.5 }}
                  activeDot={{ r: 4 }}
                  connectNulls={false}
                  {...CHART_ANIM}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
          {window.noHistoryBefore ? (
            <p className="mt-1 text-micro text-neutral-600" data-testid="trend-no-history">
              No history before {window.noHistoryBefore}
            </p>
          ) : null}
      </ChartFrame>
    );
  }

  if (data.length === 0) return null;
  return (
    <ChartFrame
      testId={testId}
      caption={caption}
      subtitle={`${data[0].label} – ${data[data.length - 1].label}`}
      collapsed={collapsed}
      onToggle={onToggleCollapsed}
      accent={accent}
      note={statusNote}
    >
        <div className={CHART_BOX}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={data}
              margin={{ top: 6, right: 12, bottom: 0, left: 0 }}
            >
              <CartesianGrid stroke="hsl(var(--border))" strokeOpacity={0.7} vertical={false} />
              <XAxis
                dataKey="shortLabel"
                tick={TICK}
                tickLine={false}
                axisLine={false}
                interval="preserveStartEnd"
                minTickGap={16}
              />
              <YAxis
                tick={TICK}
                tickFormatter={(v: number) => `$${Math.round(v / 1000)}k`}
                width={44}
                tickLine={false}
                axisLine={false}
              />
              <RechartsTooltip
                contentStyle={{
                  background: "hsl(var(--card))",
                  border: "1px solid var(--card-edge)",
                  color: "hsl(var(--card-foreground))",
                  borderRadius: "var(--radius-card)",
                  fontSize: 12,
                  boxShadow: "var(--shadow-card)",
                }}
                labelFormatter={(_label: unknown, payload: any) => {
                  const p = payload?.[0]?.payload as
                    | { label?: string }
                    | undefined;
                  return p?.label ?? String(_label);
                }}
                formatter={(v: number) => [formatCurrency(v), valueLabel]}
              />
              <Line
                type="monotone"
                dataKey="balance"
                stroke={color}
                strokeWidth={2}
                dot={{ r: 2.5, stroke: color, fill: "hsl(var(--background))", strokeWidth: 1.5 }}
                activeDot={{ r: 4 }}
                {...CHART_ANIM}
              />
              {data
                .filter((p) => p.isSelected)
                .map((p) => (
                  <ReferenceDot
                    key={p.key}
                    x={p.shortLabel}
                    y={p.balance}
                    r={5}
                    fill={color}
                    stroke="hsl(var(--background))"
                    strokeWidth={2}
                    ifOverflow="extendDomain"
                  />
                ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
    </ChartFrame>
  );
}

type MergedRow = {
  date: string;
  /** Continuous solid line: historical + actual-from-today. */
  actual: number | null;
  /** Dashed forecast line, today → horizon. */
  forecast: number | null;
};

function monthTickLabel(iso: string): string {
  // iso is YYYY-MM-DD; build a local Date at noon to dodge TZ edges.
  const [y, m] = iso.split("-").map(Number);
  const d = new Date(y, (m || 1) - 1, 1);
  return d.toLocaleDateString("en-US", { month: "short" });
}

function MultiSeriesBalanceTrendChart({
  caption,
  subtitle,
  historicalActual,
  forecastFromToday,
  actualFromToday,
  todayISO,
  axisDates,
  actualColor = "hsl(var(--chart-1))",
  forecastColor = "hsl(var(--chart-2))",
  valueLabel = "Balance",
  testId = "card-balance-trend",
  collapsed,
  onToggleCollapsed,
  accent,
  statusNote,
}: MultiSeriesProps) {
  // Merge the three weekly series into one date-keyed row set. The
  // historical and actual-from-today series are folded into a single
  // `actual` field so they render as one continuous solid line that
  // meets — and then continues past — today's real balance.
  // Memoised on the CONTENT (a fresh array each render restarts the chart's draw), before the early return.
  const fp = JSON.stringify([axisDates ?? [], historicalActual, actualFromToday, forecastFromToday]);
  const { merged, monthTicks } = useMemo(() => {
    const byDate = new Map<string, MergedRow>();
    const ensure = (date: string): MergedRow => {
      let row = byDate.get(date);
      if (!row) {
        row = { date, actual: null, forecast: null };
        byDate.set(date, row);
      }
      return row;
    };
    // Seed the full window scaffold first so the axis spans the whole
    // ~12-month range even when the forecast is sparse or still loading.
    for (const d of axisDates ?? []) ensure(d);
    for (const p of historicalActual) ensure(p.date).actual = p.balance;
    for (const p of actualFromToday) ensure(p.date).actual = p.balance;
    for (const p of forecastFromToday) ensure(p.date).forecast = p.balance;

    const rows = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));

    // Explicit monthly ticks: the first bucket date of each distinct
    // calendar month present in the data. Keeps the axis to clean monthly
    // labels across the ~12-month span instead of one tick per week.
    const ticks: string[] = [];
    const seenMonths = new Set<string>();
    for (const row of rows) {
      const mk = row.date.slice(0, 7);
      if (!seenMonths.has(mk)) {
        seenMonths.add(mk);
        ticks.push(row.date);
      }
    }
    return { merged: rows, monthTicks: ticks };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fp]);
  if (merged.length === 0) return null;

  return (
    <ChartFrame
      testId={testId}
      caption={caption}
      subtitle={
        subtitle ? (
          <span data-testid="text-trend-subtitle">{subtitle}</span>
        ) : null
      }
      collapsed={collapsed}
      onToggle={onToggleCollapsed}
      accent={accent}
      note={statusNote}
    >
        {/* The legend says it in words: solid is what happened, dashed is the
            projection. Colour never carries it alone. */}
        <div className="flex items-center gap-4" data-testid="trend-legend">
          <span className="flex items-center gap-1.5 text-micro text-neutral-600">
            <span
              className="inline-block h-[2px] w-5 rounded-full"
              style={{ background: actualColor }}
            />
            Actual
          </span>
          <span className="flex items-center gap-1.5 text-micro text-neutral-600">
            <span
              className="inline-block h-0 w-5 border-t-2 border-dashed"
              style={{ borderColor: forecastColor }}
            />
            Forecast
          </span>
          <span className="flex items-center gap-1.5 text-micro text-neutral-600">
            <span className="inline-block h-3 w-0 border-l border-dashed border-neutral-400" />
            Today
          </span>
        </div>
        <div className={CHART_BOX}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={merged}
              margin={{ top: 6, right: 12, bottom: 0, left: 0 }}
            >
              <CartesianGrid stroke="hsl(var(--border))" strokeOpacity={0.7} vertical={false} />
              <XAxis
                dataKey="date"
                ticks={monthTicks}
                tickFormatter={monthTickLabel}
                tick={TICK}
                tickLine={false}
                axisLine={false}
                minTickGap={8}
              />
              <YAxis
                tick={TICK}
                tickFormatter={(v: number) => `$${Math.round(v / 1000)}k`}
                width={44}
                tickLine={false}
                axisLine={false}
              />
              <RechartsTooltip
                content={({
                  active,
                  payload,
                }: {
                  active?: boolean;
                  payload?: any[];
                }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const row = payload[0]?.payload as MergedRow | undefined;
                  if (!row) return null;
                  const isFuture = row.date >= todayISO;
                  const hasActual =
                    row.actual != null && Number.isFinite(row.actual);
                  const hasForecast =
                    row.forecast != null && Number.isFinite(row.forecast);
                  const showDelta =
                    isFuture && hasActual && hasForecast;
                  const delta = showDelta
                    ? (row.actual as number) - (row.forecast as number)
                    : NaN;
                  const [y, m, d] = row.date.split("-").map(Number);
                  const labelDate = new Date(
                    y,
                    (m || 1) - 1,
                    d || 1,
                  ).toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  });
                  return (
                    <div
                      style={{
                        background: "hsl(var(--card))",
                        border: "1px solid var(--card-edge)",
                        color: "hsl(var(--card-foreground))",
                        borderRadius: "var(--radius-card)",
                        fontSize: 12,
                        padding: "8px 10px",
                        minWidth: 150,
                        boxShadow: "var(--shadow-card)",
                      }}
                    >
                      <div style={{ fontWeight: 500 }}>{labelDate}</div>
                      {isFuture ? (
                        <>
                          {hasForecast && (
                            <div style={{ marginTop: 2 }}>
                              Forecast:{" "}
                              <span
                                style={{
                                  fontVariantNumeric: "tabular-nums",
                                  color: forecastColor,
                                  fontWeight: 500,
                                }}
                              >
                                {formatCurrency(row.forecast as number)}
                              </span>
                            </div>
                          )}
                          {hasActual && (
                            <div style={{ marginTop: 2 }}>
                              Actual:{" "}
                              <span
                                style={{
                                  fontVariantNumeric: "tabular-nums",
                                  color: actualColor,
                                  fontWeight: 500,
                                }}
                              >
                                {formatCurrency(row.actual as number)}
                              </span>
                            </div>
                          )}
                          {showDelta && (
                            <div
                              style={{ marginTop: 2 }}
                              data-testid={`tooltip-delta-${row.date}`}
                            >
                              Δ:{" "}
                              <span
                                style={{ fontVariantNumeric: "tabular-nums" }}
                              >
                                {delta >= 0 ? "+" : ""}
                                {formatCurrency(delta)}
                              </span>
                            </div>
                          )}
                        </>
                      ) : (
                        <div style={{ marginTop: 2 }}>
                          {valueLabel}:{" "}
                          <span
                            style={{
                              fontVariantNumeric: "tabular-nums",
                              color: actualColor,
                              fontWeight: 500,
                            }}
                          >
                            {hasActual
                              ? formatCurrency(row.actual as number)
                              : "—"}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                }}
              />
              <ReferenceLine
                x={todayISO}
                stroke="hsl(var(--muted-foreground))"
                strokeDasharray="2 2"
                strokeOpacity={0.6}
              />
              <Line
                type="monotone"
                dataKey="actual"
                stroke={actualColor}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4 }}
                connectNulls
                {...CHART_ANIM}
              />
              <Line
                type="monotone"
                dataKey="forecast"
                stroke={forecastColor}
                strokeWidth={2}
                strokeDasharray="5 4"
                dot={false}
                activeDot={{ r: 4 }}
                connectNulls
                {...CHART_ANIM}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
    </ChartFrame>
  );
}
