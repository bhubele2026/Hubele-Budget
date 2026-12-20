// ⭐ THE PAYOFF LINE (balance left, month by month). One small SVG, no chart library (it is loaded lazily by
// `DebtPaidOffCard`; the Overview and the Debt page share it).
//
// One smooth monotone curve (it never overshoots a real balance), 1.75 px, a soft fill under it, a faint grid, four quiet
// date labels (first, two between, last) and a dot where we are today. The line is DRAWN once, left to right
// (`.line-draw`), then its fill and the dot fade in. The classes sit on nodes that stay mounted, so a refetch or a resize
// never replays them. Hover or touch reads one point: the month and what is left. Tokens only (light and dark).
// `hero`: drawn on the navy hero tile (white line, white-to-clear fill).
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { monotoneArea, monotonePath } from "@/lib/monotone";
import { whole } from "@/ui";
import { dateWords } from "@/lib/dates";

/** "Jan 2028" → "Jan '28". */
const shortLabel = (m: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(m)
    ? new Date(`${m}T12:00:00Z`).toLocaleString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" }).replace(/ (\d{2})$/, " '$1")
    : m.replace(/ (\d{2})(\d{2})$/, " '$2");
/** A day key reads "Dec 10" ("Dec 10, 2027" in another year); a month key stays as it is. */
const longLabel = (m: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(m)
    ? dateWords(m)
    : m;

const PAD = { top: 12, right: 22, bottom: 26, left: 22 };

export default function PayoffLine({
  data: given,
  height = 220,
  hero = false,
}: {
  data: Array<{ month: string; balance: number }>;
  height?: number | string;
  hero?: boolean;
}) {
  // A point with no finite balance (a plan with no payoff date) is not a point: nothing with NaN is ever drawn.
  const data = useMemo(() => given.filter((d) => Number.isFinite(d.balance)), [given]);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 640, h: typeof height === "number" ? height : 220 });
  useLayoutEffect(() => {
    const el = box.current;
    if (el && el.clientWidth > 0) setSize({ w: el.clientWidth, h: el.clientHeight || size.h });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => el.clientWidth > 0 && setSize({ w: el.clientWidth, h: el.clientHeight || 220 }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const gid = `pl-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  // The point being read is keyed by its DATE (the row's `month`), never by its index, so a refetch that adds or drops a
  // row never moves the readout onto another month.
  const [sel, setSel] = useState<string | null>(null);
  // A finger or pen leaves the reading in place after it lifts; a mouse reads while it is over the chart.
  const held = useRef(false);
  const { w: W, h: H } = size;
  const n = data.length;
  const top = Math.max(1, ...data.map((d) => d.balance));
  const g = useMemo(() => {
    const iw = Math.max(40, W - PAD.left - PAD.right);
    const ih = Math.max(40, H - PAD.top - PAD.bottom);
    const x = (i: number) => PAD.left + (n <= 1 ? 0 : (i / (n - 1)) * iw);
    const y = (v: number) => PAD.top + (1 - v / top) * ih;
    const px = data.map((d, i) => [x(i), y(d.balance)] as const);
    const ticks = [0, Math.round((n - 1) / 3), Math.round(((n - 1) * 2) / 3), n - 1].filter((v, i, a) => a.indexOf(v) === i);
    return { x, y, line: monotonePath(px), area: monotoneArea(px, y(0)), ticks, ih };
  }, [data, top, W, H, n]);
  const first = data[0] ?? { month: "", balance: 0 };
  const hover = sel == null ? -1 : data.findIndex((d) => d.month === sel);
  const pick = hover >= 0 ? data[hover]! : null;
  const axisInk = hero ? "fill-hero-ink-2" : "fill-secondary-ink";
  const read = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const iw = Math.max(40, W - PAD.left - PAD.right);
    const i = Math.round(((e.clientX - r.left - PAD.left) / iw) * (n - 1));
    setSel(data[Math.max(0, Math.min(n - 1, i))]!.month);
  };
  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    held.current = e.pointerType === "touch" || e.pointerType === "pen";
    read(e);
  };
  const onLeave = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === "touch" || e.pointerType === "pen" || held.current) return;
    setSel(null);
  };
  // A kept reading clears on the next tap anywhere outside the chart.
  const open = sel != null && held.current;
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (box.current && e.target instanceof Node && box.current.contains(e.target)) return;
      held.current = false;
      setSel(null);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  // Fewer than two real points is the empty state: the same box, nothing drawn.
  if (n < 2) return <div ref={box} style={{ width: "100%", height }} className="relative" data-testid="payoff-line-empty" />;
  return (
    <div ref={box} style={{ width: "100%", height }} className="relative" role="img" aria-label="Balance left on all debts, over time">
      <svg
        width={W}
        height={H}
        className="block overflow-visible"
        style={{ touchAction: "pan-y" }}
        onPointerDown={onDown}
        onPointerMove={(e) => {
          if (e.pointerType === "mouse") held.current = false;
          read(e);
        }}
        onPointerLeave={onLeave}
      >
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style={{ stopColor: hero ? "var(--color-hero-fill)" : "var(--color-brand-fill)", stopOpacity: hero ? 0.26 : 0.16 }} />
            <stop offset="100%" style={{ stopColor: hero ? "var(--color-hero-fill)" : "var(--color-brand-fill)", stopOpacity: 0 }} />
          </linearGradient>
        </defs>
        <line x1={PAD.left} x2={W - PAD.right} y1={g.y(0)} y2={g.y(0)} className={hero ? "stroke-hero-grid" : "stroke-chart-grid"} strokeWidth={1} />
        <line x1={PAD.left} x2={W - PAD.right} y1={g.y(top / 2)} y2={g.y(top / 2)} className={hero ? "stroke-hero-grid" : "stroke-chart-grid"} strokeWidth={1} />
        <path d={g.area} fill={`url(#${gid})`} className="fill-fade" />
        <g className="line-draw">
          <path d={g.line} fill="none" className={hero ? "stroke-hero-line" : "stroke-brand-fill"} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
        </g>
        <g className="mark-in">
          <circle cx={g.x(0)} cy={g.y(first.balance)} r={4.5} className="fill-brand-orange" strokeWidth={2} style={{ stroke: hero ? "var(--hero-to)" : "var(--color-card)" }} />
        </g>
        {pick ? (
          <g data-testid="payoff-line-pick" pointerEvents="none">
            <line x1={g.x(hover)} x2={g.x(hover)} y1={PAD.top} y2={g.y(0)} className={hero ? "stroke-hero-grid" : "stroke-chart-grid"} strokeWidth={1} />
            <circle cx={g.x(hover)} cy={g.y(pick.balance)} r={4} className={hero ? "fill-hero-ink" : "fill-brand-fill"} />
            <text
              x={g.x(hover)}
              y={PAD.top + 2}
              textAnchor={g.x(hover) > W * 0.6 ? "end" : "start"}
              dx={g.x(hover) > W * 0.6 ? -8 : 8}
              className={hero ? "fill-hero-ink" : "fill-foreground"}
              fontSize={12}
              fontWeight={500}
              strokeWidth={3}
              style={{ paintOrder: "stroke", stroke: hero ? "var(--hero-to)" : "var(--color-card)", strokeLinejoin: "round" }}
            >
              {longLabel(pick.month)} · {whole(pick.balance)} left
            </text>
          </g>
        ) : null}
        {g.ticks.map((i, k) => (
          <text
            key={`${i}-${k}`}
            x={g.x(i)}
            y={H - 6}
            textAnchor={k === 0 ? "start" : k === g.ticks.length - 1 ? "end" : "middle"}
            className={axisInk}
            fontSize={12}
          >
            {shortLabel(data[i]!.month)}
          </text>
        ))}
      </svg>
    </div>
  );
}
