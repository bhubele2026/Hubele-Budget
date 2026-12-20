// ⭐ STAGE 2: THE CHECKING FORECAST LINE (lazy chunk; no chart library: one small SVG).
//
// Draws the cash signal's `daily` balances as one SMOOTH line (a monotone cubic: it never overshoots a real balance, so the
// low point stays exact) over a soft vertical fill, the cushion as a dashed orange line (label at its left) and the low
// point as an orange dot with its label. Every number is the server's; this only places them. Y ticks are whole dollars
// ("$1.5K"), X ticks are dates. Tokens only (light and dark): no colour literal.
// `hero`: drawn on the navy hero tile, so the line is white (85%) and the fill white-to-clear.
// Motion (index.css): the line is drawn once, left to right (`.line-draw`); its fill and the low-point mark fade in after.
// The classes sit on nodes that stay mounted, so a refetch or a resize never replays them.
import { LOW_CHAR_PX, placeCushionLabel, type Box } from "@/lib/chartLabelPlacement";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { shortDate } from "@/lib/dates";
import { MINUS } from "@/lib/money";
import { monotoneArea, monotonePath } from "@/lib/monotone";
import { whole } from "@/ui";

export interface LinePoint {
  date: string;
  balance: number;
}

/** A card-coloured halo behind a label, so it stays readable where the line runs under it. */
const HALO = { paintOrder: "stroke", stroke: "var(--color-card)", strokeLinejoin: "round" } as const;
/** The same halo on the navy hero tile. */
const HALO_HERO = { paintOrder: "stroke", stroke: "var(--hero-to)", strokeLinejoin: "round" } as const;
const H = 190;
const PAD = { top: 10, right: 6, bottom: 26, left: 44 };
const STEPS = [250, 500, 1000, 1500, 2000, 2500, 5000, 10000, 25000, 50000, 100000];

/** "$1.5K", "$6K", "$750", "$0": a short axis label. */
export function tickLabel(v: number): string {
  const a = Math.abs(v);
  const sign = v < 0 ? MINUS : "";
  if (a >= 1000) return `${sign}$${String(Math.round((a / 1000) * 10) / 10)}K`;
  return `${sign}$${Math.round(a)}`;
}

/** Ticks from `min` (at most 0) up to `max`, on round steps (a handful at most). */
export function niceTicks(min: number, max: number): number[] {
  const span = Math.max(1, max - min);
  const step = STEPS.find((s) => span / s <= 4) ?? STEPS[STEPS.length - 1]!;
  const lo = Math.floor(min / step) * step;
  const out: number[] = [];
  for (let v = lo; ; v += step) {
    out.push(v);
    if (v >= max) break;
  }
  return out;
}

function useWidth(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(640);
  useLayoutEffect(() => {
    if (ref.current && ref.current.clientWidth > 0) setW(ref.current.clientWidth);
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => el.clientWidth > 0 && setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** A px per character of the 12 px cushion words, a little generous so the box is never short of the text. */
const CUSHION_CHAR_PX = 7;

export default function ForecastLine({
  points,
  cushion,
  low,
  hero = false,
}: {
  points: LinePoint[];
  cushion: number | null;
  low: { date: string; value: number } | null;
  hero?: boolean;
}) {
  const [ref, W] = useWidth();
  const gid = `fl-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const g = useMemo(() => {
    const vals = points.map((p) => p.balance);
    const top = Math.max(0, cushion ?? 0, ...vals);
    const bottom = Math.min(0, ...vals);
    const ticks = niceTicks(bottom, top);
    const yMin = ticks[0]!;
    const yMax = ticks[ticks.length - 1]!;
    const iw = Math.max(40, W - PAD.left - PAD.right);
    const ih = H - PAD.top - PAD.bottom;
    const n = points.length;
    const x = (i: number) => PAD.left + (n <= 1 ? 0 : (i / (n - 1)) * iw);
    const y = (v: number) => PAD.top + (1 - (v - yMin) / Math.max(1, yMax - yMin)) * ih;
    const px = points.map((p, i) => [x(i), y(p.balance)] as const);
    const line = monotonePath(px);
    const area = monotoneArea(px, y(yMin));
    const count = W < 520 ? 4 : 7;
    const xt = n < 2 ? [] : Array.from({ length: count }, (_, k) => Math.round((k / (count - 1)) * (n - 1)));
    const lowIdx = low ? points.findIndex((p) => p.date === low.date) : -1;
    return { ticks, x, y, line, area, xt, lowIdx };
  }, [points, cushion, low, W]);

  if (points.length < 2) return <div ref={ref} style={{ height: H }} aria-hidden />;
  const lowX = g.lowIdx >= 0 ? g.x(g.lowIdx) : null;
  const lowY = g.lowIdx >= 0 && low ? g.y(low.value) : null;
  // The low label sits beside the dot, flipped to its left near the right edge.
  const flip = lowX != null && lowX > W - 150;
  // The cushion label sits at the line's left end, or at its right end when the low point is in the left half (the two
  // labels would otherwise land on each other).
  // The low label goes under its dot, or above it, or further out: wherever it clears the cushion line, the axis and the
  // balance line itself (the label is ~130 px wide, on the dot's right or, near the right edge, its left).
  const labelY = (() => {
    if (lowY == null || lowX == null) return null;
    const bottom = PAD.top + (H - PAD.top - PAD.bottom);
    const cy = cushion != null && cushion > 0 ? g.y(cushion) : null;
    const x0 = flip ? lowX - 140 : lowX + 6;
    const x1 = flip ? lowX - 6 : lowX + 140;
    const onLine = (y: number) => points.some((p, i) => g.x(i) >= x0 && g.x(i) <= x1 && g.y(p.balance) >= y - 14 && g.y(p.balance) <= y + 7);
    const clear = (y: number) => y + 5 <= bottom - 2 && y - 12 >= PAD.top - 4 && (cy == null || cy < y - 12 - 3 || cy > y + 5 + 3) && !onLine(y);
    for (const d of [17, -11, 31, -25, 45, -39]) if (clear(lowY + d)) return lowY + d;
    // Nowhere clear: the dot stays and the "Low" chip above the chart already says the figure and the day.
    return null;
  })();
  // ⭐ The cushion label is drawn only where the balance line clears it by 6 px: the right end of the rule, else the left end,
  // else not at all (`placeCushionLabel`, lib/chartLabelPlacement). The low label, when drawn, is kept clear of it too.
  const cushionLabel = (() => {
    if (cushion == null || cushion <= 0) return null;
    const ih = H - PAD.top - PAD.bottom;
    const text = `Cushion ${whole(cushion)}`;
    const lowBox: Box | null =
      labelY != null && lowX != null && low
        ? (() => {
            const w = `Low ${whole(low.value)} · ${shortDate(low.date)}`.length * LOW_CHAR_PX;
            const x1 = flip ? lowX - 10 : lowX + 10 + w;
            return { x0: x1 - w, x1, y0: labelY - 12, y1: labelY + 3 };
          })()
        : null;
    return {
      text,
      spot: placeCushionLabel({
        plot: { x0: PAD.left, x1: W - PAD.right, y0: PAD.top, y1: PAD.top + ih },
        y: g.y(cushion),
        width: text.length * CUSHION_CHAR_PX,
        blockers: [lowBox],
        curveSpan: (x0, x1) => {
          let top = Infinity;
          let bottom = -Infinity;
          points.forEach((p, i) => {
            const x = g.x(i);
            if (x < x0 || x > x1) return;
            top = Math.min(top, g.y(p.balance));
            bottom = Math.max(bottom, g.y(p.balance));
          });
          return top <= bottom ? { y0: top, y1: bottom } : null;
        },
      }),
    };
  })();
  const halo = hero ? HALO_HERO : HALO;
  const axisInk = hero ? "fill-hero-ink-2" : "fill-secondary-ink";
  return (
    <div ref={ref} className="w-full" data-testid="overview-forecast-line">
      <svg width={W} height={H} role="img" aria-label="Checking balance, next 90 days" className="block overflow-visible">
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style={{ stopColor: hero ? "var(--color-hero-fill)" : "var(--color-brand-fill)", stopOpacity: hero ? 0.26 : 0.16 }} />
            <stop offset="100%" style={{ stopColor: hero ? "var(--color-hero-fill)" : "var(--color-brand-fill)", stopOpacity: 0 }} />
          </linearGradient>
        </defs>
        {g.ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={g.y(t)} y2={g.y(t)} className={hero ? "stroke-hero-grid" : "stroke-chart-grid"} strokeWidth={1} />
            <text x={PAD.left - 8} y={g.y(t) + 4} textAnchor="end" className={axisInk} fontSize={12}>
              {tickLabel(t)}
            </text>
          </g>
        ))}
        <path d={g.area} fill={`url(#${gid})`} className="fill-fade" />
        <g className="line-draw">
          <path d={g.line} fill="none" className={hero ? "stroke-hero-line" : "stroke-brand-fill"} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
        </g>
        {cushion != null && cushion > 0 ? (
          <g className="mark-in">
            <line x1={PAD.left} x2={W - PAD.right} y1={g.y(cushion)} y2={g.y(cushion)} className={hero ? "stroke-brand-orange" : "stroke-bad"} strokeWidth={1.25} strokeDasharray="4 4" strokeLinecap="round" opacity={0.85} />
            {cushionLabel?.spot ? (
              <text
                data-testid="overview-cushion-label"
                x={cushionLabel.spot.end === "right" ? cushionLabel.spot.box.x1 : cushionLabel.spot.box.x0}
                y={cushionLabel.spot.above ? cushionLabel.spot.box.y1 : cushionLabel.spot.box.y1 - 2}
                textAnchor={cushionLabel.spot.end === "right" ? "end" : "start"}
                className={hero ? "fill-hero-ink-2" : "fill-bad-ink"}
                strokeWidth={3}
                style={halo}
                fontSize={12}
              >
                {cushionLabel.text}
              </text>
            ) : null}
          </g>
        ) : null}
        {lowX != null && lowY != null && low ? (
          <g data-testid="overview-forecast-low" className="mark-in">
            <circle cx={lowX} cy={lowY} r={4.5} className="fill-brand-orange" strokeWidth={2} style={{ stroke: hero ? "var(--hero-to)" : "var(--color-card)" }} />
            {labelY == null ? null : (
            <text
              x={flip ? lowX - 10 : lowX + 10}
              y={labelY}
              textAnchor={flip ? "end" : "start"}
              className={hero ? "fill-hero-ink" : "fill-foreground"}
              strokeWidth={3}
              style={halo}
              fontSize={12}
              fontWeight={500}
            >
              Low {whole(low.value)} · {shortDate(low.date)}
            </text>
            )}
          </g>
        ) : null}
        {g.xt.map((i, k) => (
          <text
            key={`${i}-${k}`}
            x={g.x(i)}
            y={H - 6}
            textAnchor={k === 0 ? "start" : k === g.xt.length - 1 ? "end" : "middle"}
            className={axisInk}
            fontSize={12}
          >
            {shortDate(points[i]!.date)}
          </text>
        ))}
      </svg>
    </div>
  );
}
