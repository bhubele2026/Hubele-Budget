// MOUNTAIN: every active debt as a layer, today's balance falling to $0 at the plan's debt-free month.
// Bottom layer = paid off last, top = paid off first. Geometry and type follow the owner-approved design.
import { useEffect, useMemo, useRef } from "react";
import { whole } from "@/ui";
import { axisMoney, longMonth, niceScale, rampColor, thinTicks, type PictureData } from "./pictureData";
import { fit, TipBox, useTip, useWidth } from "./chartKit";

const LABEL_MIN = 15; // a layer thinner than this at the start is not labelled (the table has it)

export function mountainLayout(p: PictureData, width: number, height: number) {
  const narrow = width < 560;
  const x0 = narrow ? 100 : 232;
  const x1 = width - (narrow ? 40 : 56);
  const yT = 44;
  const yB = height - 32;
  const { top, step } = niceScale(p.total);
  const X = (x: number) => x0 + ((x1 - x0) * x) / p.xMax;
  const Y = (v: number) => yB - ((yB - yT) * v) / top;
  // Bottom of the stack = paid off last.
  const order = [...p.debts].reverse();
  const base = new Array<number>(p.xs.length).fill(0);
  const layers = order.map((d, k) => {
    const lo = base.slice();
    const hi = lo.map((b, m) => b + d.series[m]!);
    hi.forEach((v, m) => (base[m] = v));
    let path = "";
    for (let m = 0; m <= d.payoffIndex; m++) path += `${m ? "L" : "M"}${X(p.xs[m]!).toFixed(1)} ${Y(hi[m]!).toFixed(1)} `;
    for (let m = d.payoffIndex; m >= 0; m--) path += `L${X(p.xs[m]!).toFixed(1)} ${Y(lo[m]!).toFixed(1)} `;
    const thick = Y(lo[0]!) - Y(hi[0]!);
    return { d, k, path: `${path}Z`, mid: Y((lo[0]! + hi[0]!) / 2), thick };
  });
  const labelled = layers.filter((l) => l.thick >= LABEL_MIN);
  return { narrow, x0, x1, yT, yB, top, step, X, Y, layers, labelled, hidden: layers.length - labelled.length };
}

export function Mountain({ p, label, onHidden }: { p: PictureData; label: string; onHidden?: (n: number) => void }) {
  const frame = useRef<HTMLDivElement>(null);
  const width = useWidth(frame);
  const { tip, bind } = useTip(frame);
  const extra = Math.max(0, p.debts.length - 6);
  const height = width < 560 ? 300 + Math.min(180, extra * 12) : 380 + Math.min(140, extra * 10);
  const g = useMemo(() => mountainLayout(p, width, height), [p, width, height]);
  const hidden = g.hidden;
  useEffect(() => onHidden?.(hidden), [hidden, onHidden]);
  const n = p.debts.length;
  const ticks = useMemo(() => thinTicks(p.ticks, g.X, 62, g.x1 + 24), [p.ticks, g]);
  const gridVals: number[] = [];
  for (let v = 0; v <= g.top + 1e-6; v += g.step) gridVals.push(v);
  const free = `Debt-free, ${longMonth(p.debtFreeDate)}`;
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
              className="outline-none hover:opacity-80 focus-visible:opacity-80"
              {...bind(title, lines)}
            />
          );
        })}
        {g.labelled.map(({ d, mid, thick }) => {
          const room = g.narrow ? g.x0 - 10 : 140;
          const two = g.narrow && thick >= 30;
          return (
            <g key={d.id} style={txt} pointerEvents="none">
              <text x={g.narrow ? 0 : g.x0 - 80} y={mid + (two ? -2 : 4)} textAnchor={g.narrow ? "start" : "end"} fontSize={12} fontWeight={500} style={{ fill: "var(--color-foreground)" }}>
                {fit(d.name, room)}
              </text>
              {g.narrow ? (
                two ? (
                  <text x={0} y={mid + 12} fontSize={12} style={{ fill: "var(--color-secondary-ink)" }}>
                    {whole(d.balance)}
                  </text>
                ) : null
              ) : (
                <text x={g.x0 - 12} y={mid + 4} textAnchor="end" fontSize={12} style={{ fill: "var(--color-secondary-ink)" }}>
                  {whole(d.balance)}
                </text>
              )}
            </g>
          );
        })}
        {ticks.map((t) => (
          <text key={t.x} x={g.X(t.x)} y={g.yB + 22} textAnchor={t.x === 0 ? "start" : "middle"} fontSize={12} style={{ ...txt, fill: "var(--color-secondary-ink)" }}>
            {t.label}
          </text>
        ))}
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
