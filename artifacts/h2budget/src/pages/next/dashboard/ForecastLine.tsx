// ⭐ STAGE 2: THE CHECKING FORECAST LINE (lazy chunk; no chart library: one small SVG).
//
// Draws the cash signal's `daily` balances as one navy line over a light area, the cushion as a dashed orange line
// (label at its left) and the low point as a dot with its label. Every number is the server's; this only places them.
// Y ticks are whole dollars ("$1.5K"), X ticks are dates. Tokens only (light and dark): no colour literal.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { shortDate } from "@/lib/dates";
import { whole } from "@/ui";

export interface LinePoint {
  date: string;
  balance: number;
}

/** A card-coloured halo behind a label, so it stays readable where the line runs under it. */
const HALO = { paintOrder: "stroke", stroke: "var(--color-card)", strokeLinejoin: "round" } as const;
const H = 190;
const PAD = { top: 10, right: 6, bottom: 26, left: 44 };
const STEPS = [250, 500, 1000, 1500, 2000, 2500, 5000, 10000, 25000, 50000, 100000];

/** "$1.5K", "$6K", "$750", "$0": a short axis label. */
export function tickLabel(v: number): string {
  const a = Math.abs(v);
  const sign = v < 0 ? "-" : "";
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

export default function ForecastLine({
  points,
  cushion,
  low,
}: {
  points: LinePoint[];
  cushion: number | null;
  low: { date: string; value: number } | null;
}) {
  const [ref, W] = useWidth();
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
    const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.balance).toFixed(1)}`).join(" ");
    const area = `${line} L${x(n - 1).toFixed(1)},${y(yMin).toFixed(1)} L${x(0).toFixed(1)},${y(yMin).toFixed(1)} Z`;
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
  return (
    <div ref={ref} className="w-full" data-testid="overview-forecast-line">
      <svg width={W} height={H} role="img" aria-label="Checking balance, next 90 days" className="block overflow-visible">
        {g.ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={g.y(t)} y2={g.y(t)} className="stroke-brand-line" strokeWidth={1} />
            <text x={PAD.left - 8} y={g.y(t) + 4} textAnchor="end" className="fill-secondary-ink" fontSize={12}>
              {tickLabel(t)}
            </text>
          </g>
        ))}
        <path d={g.area} className="fill-chip-bg" opacity={0.7} />
        <path d={g.line} fill="none" className="stroke-brand-fill" strokeWidth={2} strokeLinejoin="round" />
        {cushion != null && cushion > 0 ? (
          <g>
            <line x1={PAD.left} x2={W - PAD.right} y1={g.y(cushion)} y2={g.y(cushion)} className="stroke-bad" strokeWidth={1.25} strokeDasharray="4 3" />
            <text x={PAD.left + 6} y={g.y(cushion) - 5} className="fill-bad-ink" strokeWidth={3} style={HALO} fontSize={12}>
              Cushion {whole(cushion)}
            </text>
          </g>
        ) : null}
        {lowX != null && lowY != null && low ? (
          <g data-testid="overview-forecast-low">
            <circle cx={lowX} cy={lowY} r={4} className="fill-brand-fill" />
            <text
              x={flip ? lowX - 10 : lowX + 10}
              y={lowY + 16}
              textAnchor={flip ? "end" : "start"}
              className="fill-foreground"
              strokeWidth={3}
              style={HALO}
              fontSize={12}
              fontWeight={600}
            >
              Low {whole(low.value)} · {shortDate(low.date)}
            </text>
          </g>
        ) : null}
        {g.xt.map((i, k) => (
          <text
            key={`${i}-${k}`}
            x={g.x(i)}
            y={H - 6}
            textAnchor={k === 0 ? "start" : k === g.xt.length - 1 ? "end" : "middle"}
            className="fill-secondary-ink"
            fontSize={12}
          >
            {shortDate(points[i]!.date)}
          </text>
        ))}
      </svg>
    </div>
  );
}
