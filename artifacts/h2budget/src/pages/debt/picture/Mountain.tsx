// MOUNTAIN: every active debt as a layer, today's balance falling to $0 at the plan's debt-free month.
// Bottom layer = paid off last, top = paid off first. Geometry and type follow the owner-approved design.
import { useEffect, useMemo, useRef } from "react";
import { whole } from "@/ui";
import { axisMoney, longMonth, niceScale, rampColor, thinTicks, type PictureData } from "./pictureData";
import { TipBox, textWidth, useFontsReady, useTip, useWidth, wrapLines } from "./chartKit";

const LABEL_MIN = 15; // a layer thinner than this at the start is not labelled (the table has it)
const LINE = 14; // label line height
const SEEN_MIN = 0.05; // a layer must stay on the chart for at least this share of its width to be labelled
const NAME_MAX = 300; // widest name column on desktop; a longer name wraps onto a second line, it is never cut

export function mountainLayout(p: PictureData, width: number, height: number) {
  const narrow = width < 560;
  const x1 = width - (narrow ? 40 : 56);
  const yT = 44;
  const yB = height - 32;
  const { top, step } = niceScale(p.total);
  const Y = (v: number) => yB - ((yB - yT) * v) / top;
  // Bottom of the stack = paid off last. Thickness and middle at today, from the balances alone.
  const order = [...p.debts].reverse();
  let acc = 0;
  const rows = order.map((d, k) => {
    const lo = acc;
    acc += d.series[0]!;
    return { d, k, thick: Y(lo) - Y(acc), mid: Y((lo + acc) / 2) };
  });
  // Labels only where the layer has room beside it at the left edge AND stays on the chart a while.
  const cand = rows.filter((r) => r.thick >= LABEL_MIN && r.d.payoffX / p.xMax >= SEEN_MIN);
  const nameCap = narrow ? Math.max(80, width * 0.4) : NAME_MAX;
  const widest = (rs: typeof cand) => rs.reduce((w, r) => Math.max(w, textWidth(r.d.name, 12, 500)), 0);
  const linesOf = (name: string, col: number) => wrapLines(name, col, 12, 500);
  // A wrapped name needs a taller layer; one that cannot fit is folded into the table like any other thin layer.
  let col = Math.min(nameCap, widest(cand));
  const kept = cand.filter((r) => linesOf(r.d.name, col).length * LINE + 2 <= Math.max(r.thick, LABEL_MIN) || linesOf(r.d.name, col).length === 1);
  col = Math.min(nameCap, widest(kept));
  const balW = narrow ? 0 : kept.reduce((w, r) => Math.max(w, textWidth(whole(r.d.balance), 12, 400)), 0);
  const x0 = narrow ? Math.ceil(col) + 12 : Math.ceil(col + 16 + balW + 14);
  const X = (x: number) => x0 + ((x1 - x0) * x) / p.xMax;
  const keptIds = new Set(kept.map((r) => r.d.id));
  const layers = (() => {
    const base = new Array<number>(p.xs.length).fill(0);
    return rows.map(({ d, k, thick, mid }) => {
      const lo = base.slice();
      const hi = lo.map((b, m) => b + d.series[m]!);
      hi.forEach((v, m) => (base[m] = v));
      let path = "";
      for (let m = 0; m <= d.payoffIndex; m++) path += `${m ? "L" : "M"}${X(p.xs[m]!).toFixed(1)} ${Y(hi[m]!).toFixed(1)} `;
      for (let m = d.payoffIndex; m >= 0; m--) path += `L${X(p.xs[m]!).toFixed(1)} ${Y(lo[m]!).toFixed(1)} `;
      const lines = keptIds.has(d.id) ? linesOf(d.name, col) : [];
      return { d, k, path: `${path}Z`, mid, thick, lines };
    });
  })();
  const labelled = layers.filter((l) => l.lines.length > 0);
  return { narrow, x0, x1, yT, yB, top, step, X, Y, layers, labelled, col, balRight: x0 - 14, hidden: layers.length - labelled.length };
}

export function Mountain({
  p,
  label,
  onHidden,
  onMonth,
}: {
  p: PictureData;
  label: string;
  onHidden?: (n: number) => void;
  /** (click-in 2b) A point of the picture was picked (index into `p.xs`): a click on a layer opens the month at that spot, a month label or Enter opens its own. */
  onMonth?: (index: number, trigger: Element | null) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const width = useWidth(frame);
  const fonts = useFontsReady();
  const { tip, bind } = useTip(frame);
  const extra = Math.max(0, p.debts.length - 6);
  const height = width < 560 ? 300 + Math.min(180, extra * 12) : 380 + Math.min(140, extra * 10);
  const g = useMemo(() => mountainLayout(p, width, height), [p, width, height, fonts]);
  const hidden = g.hidden;
  useEffect(() => onHidden?.(hidden), [hidden, onHidden]);
  const n = p.debts.length;
  const ticks = useMemo(() => thinTicks(p.ticks, g.X, 62, g.x1 + 24), [p.ticks, g]);
  const gridVals: number[] = [];
  for (let v = 0; v <= g.top + 1e-6; v += g.step) gridVals.push(v);
  const free = `Debt-free, ${longMonth(p.debtFreeDate)}`;
  const txt = { fontFamily: "var(--font-figure, inherit)" } as const;
  /** The point of the picture nearest a pixel column of the frame. */
  const nearest = (clientX: number): number => {
    const left = frame.current?.getBoundingClientRect().left ?? 0;
    const px = clientX - left;
    let best = 0;
    for (let m = 1; m < p.xs.length; m++) if (Math.abs(g.X(p.xs[m]!) - px) < Math.abs(g.X(p.xs[best]!) - px)) best = m;
    return best;
  };
  /** The point whose x is closest to a tick's x (a month label). */
  const pointOfTick = (x: number): number => {
    let best = 0;
    for (let m = 1; m < p.xs.length; m++) if (Math.abs(p.xs[m]! - x) < Math.abs(p.xs[best]! - x)) best = m;
    return best;
  };
  const press = (index: number) => (e: React.KeyboardEvent<SVGElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onMonth?.(index, e.currentTarget);
    }
  };
  return (
    <div ref={frame} className="relative w-full" data-testid="picture-mountain">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="block overflow-visible">
        {gridVals.map((v) => (
          <g key={v}>
            <line x1={g.x0} x2={g.x1} y1={g.Y(v)} y2={g.Y(v)} stroke="var(--color-chart-grid)" strokeWidth={1} />
            <text x={width} y={g.Y(v) + 4} textAnchor="end" fontSize={12} style={{ ...txt, fill: "var(--color-secondary-ink)" }}>
              {axisMoney(v)}
            </text>
          </g>
        ))}
        {g.layers.map(({ d, k, path }) => {
          const title = `${d.name}: ${whole(d.balance)} today`;
          const lines = [`Gone ${longMonth(d.payoffDate)}`];
          return (
            <path
              key={d.id}
              d={path}
              tabIndex={0}
              role="img"
              aria-label={`${title}, gone ${longMonth(d.payoffDate)}`}
              fill={rampColor(k, n)}
              stroke="var(--dp-gap)"
              strokeWidth={2}
              strokeLinejoin="round"
              className={`outline-none hover:opacity-80 focus-visible:opacity-80 focus-visible:[stroke-width:3] focus-visible:[stroke:var(--color-foreground)] ${onMonth ? "cursor-pointer" : ""}`}
              {...bind(title, lines)}
              {...(onMonth
                ? {
                    onClick: (e: React.MouseEvent<SVGPathElement>) => onMonth(nearest(e.clientX), e.currentTarget),
                    onKeyDown: press(d.payoffIndex),
                  }
                : {})}
            />
          );
        })}
        {g.labelled.map(({ d, mid, thick, lines }) => {
          const withBal = g.narrow && (lines.length + 1) * LINE + 2 <= thick;
          const all = withBal ? [...lines, whole(d.balance)] : lines;
          const y0 = mid - ((all.length - 1) * LINE) / 2 + 4;
          return (
            <g key={d.id} style={txt} pointerEvents="none">
              {lines.map((ln, i) => (
                <text key={i} x={g.narrow ? 0 : g.col} y={y0 + i * LINE} textAnchor={g.narrow ? "start" : "end"} fontSize={12} fontWeight={500} style={{ fill: "var(--color-foreground)" }}>
                  {ln}
                </text>
              ))}
              {withBal ? (
                <text x={0} y={y0 + lines.length * LINE} fontSize={12} style={{ fill: "var(--color-secondary-ink)" }}>
                  {whole(d.balance)}
                </text>
              ) : null}
              {!g.narrow ? (
                <text x={g.balRight} y={mid + 4} textAnchor="end" fontSize={12} style={{ fill: "var(--color-secondary-ink)" }}>
                  {whole(d.balance)}
                </text>
              ) : null}
            </g>
          );
        })}
        {ticks.map((t) => {
          const idx = pointOfTick(t.x);
          const text = (
            <text x={g.X(t.x)} y={g.yB + 22} textAnchor={t.x === 0 ? "start" : "middle"} fontSize={12} style={{ ...txt, fill: "var(--color-secondary-ink)" }}>
              {t.label}
            </text>
          );
          return onMonth ? (
            <g
              key={t.x}
              role="button"
              tabIndex={0}
              aria-label={`Show the debts in ${p.labels?.[idx] ?? t.label}`}
              className="cursor-pointer outline-none hover:opacity-70 focus-visible:[&>rect]:stroke-[var(--color-foreground)]"
              onClick={(e) => onMonth(idx, e.currentTarget)}
              onKeyDown={press(idx)}
              data-testid={`picture-tick-${t.x}`}
            >
              <rect x={g.X(t.x) - (t.x === 0 ? 2 : 24)} y={g.yB + 6} width={48} height={22} rx={4} fill="transparent" stroke="transparent" strokeWidth={2} />
              {text}
            </g>
          ) : (
            <g key={t.x}>{text}</g>
          );
        })}
        <line x1={g.X(p.xMax)} x2={g.X(p.xMax)} y1={g.yT - 14} y2={g.yB} stroke="var(--color-brand-orange)" strokeWidth={2} />
        <circle cx={g.X(p.xMax)} cy={g.yB} r={5} fill="var(--color-brand-orange)" stroke="var(--dp-gap)" strokeWidth={2} />
        <text x={g.X(p.xMax) - 10} y={g.yT - 4} textAnchor="end" fontSize={13} fontWeight={500} style={{ ...txt, fill: "var(--color-foreground)" }}>
          {free}
        </text>
      </svg>
      <TipBox tip={tip} width={width} />
    </div>
  );
}
