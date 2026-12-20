// MOUNTAIN: every active debt as a layer, today's balance falling to $0 at the plan's debt-free month.
// Bottom layer = paid off last, top = paid off first; each layer wears its debt's rate colour. A playhead stands on the ridge
// at the clock's point (the plan's `totals`): behind it the stack fades to a ghost, ahead of it the stack stays solid. A pin sits
// on the ridge where debts end (debts ending the same day share one pin). Geometry and type follow the owner-approved design.
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { whole } from "@/ui";
import { axisMoney, longMonth, niceScale, pointAt, thinTicks, totalAt, type PictureData } from "./pictureData";
import { TipBox, heatColor, textWidth, useFontsReady, useTip, useWidth, victimTitle, wrapLines } from "./chartKit";
import { stepsOnly, type Clock } from "./useClock";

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
  const cand = rows.filter((r) => r.thick >= LABEL_MIN && r.d.payoffX / (p.xMax || 1) >= SEEN_MIN);
  const nameCap = narrow ? Math.max(80, width * 0.4) : NAME_MAX;
  const widest = (rs: typeof cand) => rs.reduce((w, r) => Math.max(w, textWidth(r.d.name, 12, 500)), 0);
  const linesOf = (name: string, col: number) => wrapLines(name, col, 12, 500);
  // A wrapped name needs a taller layer; one that cannot fit is folded into the table like any other thin layer.
  let col = Math.min(nameCap, widest(cand));
  const kept = cand.filter((r) => linesOf(r.d.name, col).length * LINE + 2 <= Math.max(r.thick, LABEL_MIN) || linesOf(r.d.name, col).length === 1);
  col = Math.min(nameCap, widest(kept));
  const balW = narrow ? 0 : kept.reduce((w, r) => Math.max(w, textWidth(whole(r.d.balance), 12, 400)), 0);
  const x0 = narrow ? Math.ceil(col) + 12 : Math.ceil(col + 16 + balW + 14);
  const X = (x: number) => x0 + ((x1 - x0) * x) / (p.xMax > 0 ? p.xMax : 1);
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

/** The ridge (the stack's top edge) at x, read off the plan's totals along the line the chart draws between two points. */
export function ridgeAt(p: PictureData, x: number): number {
  const i = pointAt(p, x);
  if (i >= p.xs.length - 1) return p.totals[p.xs.length - 1]!;
  const a = p.xs[i]!;
  const u = Math.min(1, Math.max(0, (x - a) / (p.xs[i + 1]! - a)));
  return p.totals[i]! + (p.totals[i + 1]! - p.totals[i]!) * u;
}

export type Pin = { x: number; index: number; ids: string[]; names: string[]; date: Date };
/** One pin for every moment a debt ends; debts that end the same day share it. In order along the ridge. */
export function mountainPins(p: PictureData): Pin[] {
  const by = new Map<number, Pin>();
  for (const d of p.debts) {
    const hit = by.get(d.payoffX);
    if (hit) {
      hit.ids.push(d.id);
      hit.names.push(d.name);
    } else by.set(d.payoffX, { x: d.payoffX, index: d.payoffIndex, ids: [d.id], names: [d.name], date: d.payoffDate });
  }
  return [...by.values()].sort((a, b) => a.x - b.x);
}

export function Mountain({ p, clock, label, onHidden }: { p: PictureData; clock: Clock; label: string; onHidden?: (n: number) => void }) {
  const frame = useRef<HTMLDivElement>(null);
  const width = useWidth(frame);
  const fonts = useFontsReady();
  const { tip, bind } = useTip(frame);
  const extra = Math.max(0, p.debts.length - 6);
  const height = width < 560 ? 300 + Math.min(180, extra * 12) : 380 + Math.min(140, extra * 10);
  const g = useMemo(() => mountainLayout(p, width, height), [p, width, height, fonts]);
  const hidden = g.hidden;
  useEffect(() => onHidden?.(hidden), [hidden, onHidden]);
  const { idx } = clock;
  const x = p.xs[idx]!;
  const pins = useMemo(() => mountainPins(p), [p]);
  const head = useRef<SVGGElement>(null);
  const headLine = useRef<SVGLineElement>(null);
  const pillG = useRef<SVGGElement>(null);
  const clip = useRef<SVGRectElement>(null);
  const gid = useRef(`dp-m-${Math.random().toString(36).slice(2, 8)}`).current;
  const ticks = useMemo(() => thinTicks(p.ticks, g.X, 62, g.x1 + 24), [p.ticks, g]);
  const gridVals: number[] = [];
  for (let v = 0; v <= g.top + 1e-6; v += g.step) gridVals.push(v);
  const { subscribe, getX } = clock;
  const totalNow = totalAt(p, idx);
  const endedNow = idx === p.xs.length - 1;
  const pillWidth = Math.max(76, Math.ceil(textWidth(endedNow ? "$0" : whole(totalNow), 12, 500)) + 24);
  // Where each pin stands (its disc and stem), so the playhead's pill can keep clear of them.
  const pinBoxes = useMemo(
    () =>
      pins.map((pin) => {
        const r = pin.ids.length > 1 ? 9 : 4.5;
        const cy = g.Y(p.totals[pin.index]!) - 14;
        return { x: g.X(pin.x), y0: cy - r - 2, y1: cy + 14 + 2, r };
      }),
    [pins, g, p],
  );
  // The playhead walks the drawn ridge between points; React is not asked per frame. Stepped pictures stand on the plan point.
  useLayoutEffect(() => {
    const place = (cx: number) => {
      const at = stepsOnly() ? p.xs[pointAt(p, cx)]! : cx;
      const px = g.X(at);
      const py = g.Y(ridgeAt(p, at));
      head.current?.setAttribute("transform", `translate(${px.toFixed(1)} ${py.toFixed(1)})`);
      headLine.current?.setAttribute("y2", (g.yB - py).toFixed(1));
      clip.current?.setAttribute("x", px.toFixed(1));
      // The pill sits above the dot; if a pin would be under it, it rises until it is clear (never over a pin).
      let off = -30;
      for (let t = 0; t < 8; t++, off -= 26) {
        const x0 = px - pillWidth / 2 - 3;
        const x1 = px + pillWidth / 2 + 3;
        const y0 = py + off - 12 - 3;
        const y1 = py + off + 12 + 3;
        if (!pinBoxes.some((b) => b.x + b.r > x0 && b.x - b.r < x1 && b.y1 > y0 && b.y0 < y1)) break;
      }
      pillG.current?.setAttribute("transform", `translate(0 ${off})`);
    };
    place(getX());
    return subscribe(place);
  }, [p, g, subscribe, getX, pinBoxes, pillWidth]);
  const total = totalAt(p, idx);
  const ended = idx === p.xs.length - 1;
  const pillText = ended ? "$0" : whole(total);
  const pillW = pillWidth;
  // "Debt-free" and the month stand above the end of the slope: over the ridge under the words, never on the fill.
  const freeW = Math.max(textWidth("Debt-free", 13, 500), textWidth(longMonth(p.debtFreeDate), 12, 400)) + 8;
  let ridgeTop = g.yB;
  for (let t = 0; t <= 16; t++) ridgeTop = Math.min(ridgeTop, g.Y(ridgeAt(p, p.xMax - (t / 16) * (freeW + 12) * (p.xMax / Math.max(1, g.X(p.xMax) - g.X(0))))));
  const freeY = Math.max(40, Math.min(g.yB - 26, ridgeTop - 10));
  const txt = { fontFamily: "var(--font-figure, inherit)" } as const;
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
        <defs>
          <clipPath id={gid}>
            <rect ref={clip} x={g.X(0)} y={-20} width={width + 60} height={height + 40} />
          </clipPath>
        </defs>
        <g pointerEvents="none" aria-hidden="true">
          {g.layers.map(({ d, path }) => (
            <path key={d.id} d={path} style={{ fill: "var(--dp-ghost-fill)" }} stroke="var(--dp-gap)" strokeWidth={2} strokeLinejoin="round" />
          ))}
        </g>
        <g clipPath={`url(#${gid})`}>
        {g.layers.map(({ d, k, path }) => {
          const title = victimTitle(p.debts.indexOf(d), d.name);
          const lines = [`${whole(d.balance)} today`, `Gone ${longMonth(d.payoffDate)}`];
          return (
            <path
              key={d.id}
              d={path}
              tabIndex={0}
              role="img"
              aria-label={`${d.name}: ${whole(d.balance)} today, gone ${longMonth(d.payoffDate)}`}
              fill={heatColor(d.apr)}
              stroke="var(--dp-gap)"
              strokeWidth={2}
              strokeLinejoin="round"
              className="outline-none hover:brightness-110 focus-visible:brightness-110"
              {...bind(title, lines)}
            />
          );
        })}
        </g>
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
        {ticks.map((t) => (
          <text key={t.x} x={g.X(t.x)} y={g.yB + 22} textAnchor={t.x === 0 ? "start" : "middle"} fontSize={12} style={{ ...txt, fill: "var(--color-secondary-ink)" }}>
            {t.label}
          </text>
        ))}
        {pins.map((pin) => {
          const px = g.X(pin.x);
          const py = g.Y(p.totals[pin.index]!);
          const passed = x >= pin.x - 1e-9;
          const many = pin.ids.length > 1;
          const title = `Gone ${longMonth(pin.date)}`;
          return (
            <g
              key={pin.x}
              transform={`translate(${px.toFixed(1)} ${(py - 14).toFixed(1)})`}
              opacity={passed ? 1 : 0.4}
              tabIndex={0}
              role="img"
              aria-label={`${pin.names.join(", ")}: gone ${longMonth(pin.date)}`}
              className="dp-lane outline-none"
              {...bind(title, pin.names, `pin${pin.x}`)}
            >
              <line x1={0} x2={0} y1={many ? 9 : 5} y2={14} stroke="var(--color-foreground)" strokeWidth={1.4} />
              <circle r={many ? 9 : 4.5} fill="var(--color-card)" stroke="var(--color-foreground)" strokeWidth={1.6} />
              {many ? (
                <text y={4} textAnchor="middle" fontSize={11} fontWeight={500} style={{ ...txt, fill: "var(--color-foreground)" }}>
                  {pin.ids.length}
                </text>
              ) : null}
              <circle r={14} fill="transparent" />
              <circle className="dp-focusbox" r={15} fill="none" strokeWidth={2} pointerEvents="none" />
            </g>
          );
        })}
        <g pointerEvents="none" style={txt} data-testid="picture-debtfree">
          <text x={g.X(p.xMax) - 12} y={freeY - 16} textAnchor="end" fontSize={13} fontWeight={500} style={{ fill: "var(--color-foreground)" }}>
            Debt-free
          </text>
          <text x={g.X(p.xMax) - 12} y={freeY} textAnchor="end" fontSize={12} style={{ fill: "var(--color-secondary-ink)" }}>
            {longMonth(p.debtFreeDate)}
          </text>
        </g>
        <g ref={head} pointerEvents="none" data-testid="picture-playhead">
          <line ref={headLine} x1={0} x2={0} y1={0} y2={0} stroke="var(--color-foreground)" strokeWidth={1.2} strokeDasharray="3 4" opacity={0.55} />
          <circle r={6} fill="var(--color-card)" stroke="var(--color-foreground)" strokeWidth={2.4} />
          <g ref={pillG} transform="translate(0 -30)" opacity={ended ? 0 : 1}>
            <rect x={-pillW / 2} y={-12} width={pillW} height={24} rx={12} style={{ fill: "var(--color-foreground)" }} />
            <text y={4} textAnchor="middle" fontSize={12} fontWeight={500} data-testid="picture-pill" style={{ ...txt, fill: "var(--color-card)" }}>
              {pillText}
            </text>
          </g>
        </g>
      </svg>
      <TipBox tip={tip} width={width} />
    </div>
  );
}
