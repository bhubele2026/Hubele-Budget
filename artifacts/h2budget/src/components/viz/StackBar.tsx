import { cn } from "@/lib/utils";
import { wholePercent } from "@workspace/avalanche-core";
import { formatCurrency } from "@/lib/utils";

export type StackSegment = {
  label: string;
  value: number;
  color: string;
  /** (P) The segment's share, already computed by the caller's shared calculation (lib/spendShare). */
  share?: string;
  /** Always in the legend, even past `legendMax` (e.g. the Uncategorized row). */
  pinned?: boolean;
};

/**
 * Horizontal 100%-stacked bar — category mix, spend split, who-owes-what.
 * Renders a thin colored bar plus an optional legend with values and shares.
 */
export function StackBar({
  segments,
  height = 10,
  className,
  showLegend = true,
  legendMax = 5,
  money = true,
  denominatorText,
  bar,
}: {
  segments: StackSegment[];
  height?: number;
  className?: string;
  showLegend?: boolean;
  legendMax?: number;
  /** Format legend values as currency (vs raw number). */
  money?: boolean;
  /** The denominator in words ("of $X spent Sep 16 – Oct 16"); shown under the legend and in each tooltip. */
  denominatorText?: string;
  /** The bar's full width in value units (all spending in the span), so shown segments keep their true size. */
  bar?: number;
}) {
  const segs = (segments ?? []).filter((s) => (Number(s.value) || 0) > 0);
  const total = segs.reduce((sum, s) => sum + (Number(s.value) || 0), 0);
  if (total <= 0) return null;
  // A caller with a declared denominator (the Spending tile) hands each segment its `share`; a pure
  // mix (no `share`) is a share of the segments' own sum.
  const shareText = (s: StackSegment) =>
    s.share ?? `${wholePercent(((Number(s.value) || 0) / total) * 100)}%`;

  return (
    <div className={cn("w-full", className)}>
      {/* Flat-matte: squared 4px ends and a 2px surface gap between segments
          (the gap is the background showing through, per the dataviz spacer
          rule) — reads as one measured bar, not a pill of candy stripes. */}
      <div
        className="flex w-full gap-[2px] overflow-hidden rounded-full bg-muted"
        style={{ height }}
        role="img"
        aria-label="Spend mix"
      >
        {segs.map((s, i) => (
          <div
            key={`${s.label}-${i}`}
            style={{
              width: `${((Number(s.value) || 0) / Math.max(total, bar ?? 0)) * 100}%`,
              background: s.color,
            }}
            title={`${s.label} · ${money ? formatCurrency(s.value) : s.value} · ${shareText(s)}${denominatorText ? ` ${denominatorText}` : ""}`}
          />
        ))}
      </div>
      {showLegend && (
        <div className="mt-3 space-y-1.5" data-testid="stackbar-legend">
          {segs.filter((s, i) => i < legendMax || s.pinned).map((s, i) => (
            <div key={`${s.label}-${i}`} className="flex items-center gap-2 text-xs" data-share-name={s.label}>
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ background: s.color }}
              />
              <span className="flex-1 truncate">{s.label}</span>
              <span className="tabular-nums font-medium">
                {money ? formatCurrency(s.value) : s.value}
              </span>
              <span className="tabular-nums text-muted-foreground w-9 text-right">
                {shareText(s)}
              </span>
            </div>
          ))}
          {denominatorText && (
            <div className="text-micro text-muted-foreground" data-testid="stackbar-denominator">
              {`% ${denominatorText}`}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
