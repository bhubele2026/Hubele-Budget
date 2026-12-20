// RACE: one lane per debt, first to finish on top. A dot runs from Today to $0; its distance is the share paid at the clock's
// point (1 − balance / opening balance, read off the plan). The trail behind it is the debt's rate colour, fading in from the
// start (a solid line: a faded rate colour over the dark card turns brown). A ring marks a debt that is getting the extra payment. Shapes ease by transform only (CSS), figures never count.
import { useMemo, useRef } from "react";
import { whole } from "@/ui";
import { aprWords, figureAt, longMonth, shortMonth, type PictureData, type PictureDebt } from "./pictureData";
import { TipBox, heatColor, textWidth, useFontsReady, useTip, useWidth, victimTitle, wrapLines } from "./chartKit";
import { stepsOnly, type Clock } from "./useClock";

export function laneHeight(n: number, narrow: boolean): number {
  if (narrow) return 70;
  return n <= 6 ? 62 : n <= 10 ? 52 : 34;
}

/** The share of the debt paid at plan point `i`: 0 today, 1 from the payoff point on, and never less than at any earlier point
 * (a balance that grows with interest for a while does not walk the dot backwards). Read at real points only, like every figure. */
export function raceShare(d: PictureDebt, i: number, p: Pick<PictureData, "real"> = { real: [] }): number {
  let best = 0;
  for (let m = 1; m <= Math.min(i, d.series.length - 1); m++) {
    if (m >= d.payoffIndex) return 1;
    if (p.real.length && !p.real[m]) continue;
    best = Math.max(best, 1 - d.series[m]! / d.balance);
  }
  return Math.min(1, Math.max(0, best));
}

/** Every dot's place on its lane at plan point `idx`: x runs from `x0` (today) to `x1` ($0). In `p.debts` order. */
export function raceLayout(p: PictureData, idx: number, x0: number, x1: number): Array<{ id: string; f: number; x: number; done: boolean }> {
  return p.debts.map((d) => {
    const f = raceShare(d, idx, p);
    return { id: d.id, f, x: x0 + (x1 - x0) * f, done: idx >= d.payoffIndex };
  });
}

export function Race({ p, clock, label }: { p: PictureData; clock: Clock; label: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const width = useWidth(frame);
  const { tip, bind } = useTip(frame);
  const fonts = useFontsReady();
  const { idx, playing } = clock;
  const x = p.xs[idx]!;
  const stepped = stepsOnly();
  const narrow = width < 560;
  const n = p.debts.length;
  // Names are never cut: the name column is as wide as the longest name (up to 300 px), a longer one wraps.
  const nameSize = narrow ? 12 : 14;
  const nameLine = narrow ? 15 : 17;
  // The victim number stands before the name, in the secondary ink.
  const numW = Math.ceil(textWidth(String(n), nameSize, 500)) + 10;
  const col = narrow ? width - 8 - numW : Math.min(300, Math.max(140, ...p.debts.map((d) => Math.ceil(textWidth(d.name, nameSize, 500)))));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const nameLines = useMemo(() => p.debts.map((d) => wrapLines(d.name, col, nameSize, 500)), [p.debts, col, nameSize, fonts]);
  const balW = narrow ? 0 : Math.ceil(Math.max(...p.debts.map((d) => textWidth(whole(d.balance), 12, 400))));
  const maxLines = Math.max(1, ...nameLines.map((l) => l.length));
  // A wrapped name makes only its own lane taller; every other lane keeps the plain height (34 px a lane past ten debts).
  const hs = nameLines.map((l) => (narrow ? maxLines * nameLine + 15 + 6 + 14 + 14 : Math.max(laneHeight(n, false), (l.length - 1) * nameLine + 34)));
  const tops = hs.map((_, k) => hs.slice(0, k).reduce((a, b) => a + b, 0));
  const x0 = narrow ? 8 : numW + col + 16 + balW + 24;
  const x1 = width - (narrow ? 56 : 80);
  const yTop = 40;
  const yEnd = yTop + hs.reduce((a, b) => a + b, 0);
  const height = yEnd + 12;
  const lay = raceLayout(p, idx, x0, x1);
  const tipOf = (d: PictureDebt, k: number) => ({
    title: victimTitle(k, d.name),
    lines: [whole(figureAt(d, p, idx)), aprWords(d.apr) === "No interest" ? "No interest" : `${aprWords(d.apr)} APR`, `Gone ${longMonth(d.payoffDate)}`],
  });
  const resolveTip = (key: string) => {
    const k = p.debts.findIndex((q) => q.id === key);
    return k >= 0 ? tipOf(p.debts[k]!, k) : null;
  };
  const txt = { fontFamily: "var(--font-figure, inherit)" } as const;
  return (
    <div ref={frame} className="relative w-full" data-testid="picture-race">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="block overflow-visible">
        <text x={x0} y={yTop - 16} textAnchor="start" fontSize={12} style={{ ...txt, fill: "var(--color-secondary-ink)" }}>
          Today
        </text>
        <text x={x1} y={yTop - 16} textAnchor="middle" fontSize={12} fontWeight={500} style={{ ...txt, fill: "var(--color-foreground)" }}>
          $0
        </text>
        {[0.25, 0.5, 0.75].map((q) => (
          <line key={q} x1={x0 + (x1 - x0) * q} x2={x0 + (x1 - x0) * q} y1={yTop - 6} y2={yEnd - 8} stroke="var(--color-chart-grid)" strokeWidth={1} />
        ))}
        <line x1={x1} x2={x1} y1={yTop - 8} y2={yEnd - 6} stroke="var(--color-foreground)" strokeWidth={1.6} />
        {p.debts.map((d, k) => {
          const top = yTop + tops[k]!;
          const rh = hs[k]!;
          const L = lay[k]!;
          const color = heatColor(d.apr);
          const lns = nameLines[k]!;
          const blockH = lns.length * nameLine + (narrow ? 15 : 0);
          const y = narrow ? top + blockH + 14 : top + rh / 2 - 4;
          const start = narrow ? top : y + 5 - 13 - ((lns.length - 1) * nameLine) / 2;
          const bal = figureAt(d, p, idx);
          const active = !L.done && d.firstExtraX !== null && x >= d.firstExtraX;
          const tp = tipOf(d, k);
          return (
            <g key={d.id} tabIndex={0} role="img" aria-label={`${d.name}: ${whole(bal)} left, gone ${longMonth(d.payoffDate)}`} className="dp-lane outline-none" {...bind(tp.title, tp.lines, d.id)}>
              <text x={0} y={start + 13} fontSize={nameSize} style={{ ...txt, fill: "var(--color-secondary-ink)" }}>
                {k + 1}
              </text>
              {lns.map((ln, i) => (
                <text key={i} x={numW} y={start + 13 + i * nameLine} fontSize={nameSize} fontWeight={500} style={{ ...txt, fill: "var(--color-foreground)" }}>
                  {ln}
                </text>
              ))}
              <text x={narrow ? numW : numW + col + 16 + balW} y={narrow ? start + 13 + lns.length * nameLine : y + 4} textAnchor={narrow ? "start" : "end"} fontSize={12} style={{ ...txt, fill: "var(--color-secondary-ink)" }}>
                {whole(d.balance)}
              </text>
              <rect x={x0} y={y - 1} width={x1 - x0} height={2} rx={1} fill="var(--color-track)" />
              <rect className="dp-trail" x={x0} y={y - 2.5} width={x1 - x0} height={5} rx={2.5} style={{ fill: color, transformOrigin: `${x0}px ${y}px`, transform: `scaleX(${L.f})` }} />
              <g className="dp-dot" style={{ transform: `translate(${L.x}px, ${y}px)` }}>
                <circle className={playing && active && !stepped ? "dp-halo-dot" : undefined} r={6} opacity={playing && active ? 0.6 : 0} style={{ fill: "var(--color-secondary-ink)" }} />
                <circle r={10.5} fill="none" strokeWidth={1.5} opacity={active ? 0.7 : 0} style={{ stroke: "var(--color-secondary-ink)" }} />
                <circle r={6.5} strokeWidth={2.4} style={{ fill: color, stroke: "var(--dp-gap)" }} />
              </g>
              <text x={x1 + 18} y={y + 4} fontSize={12} fontWeight={500} opacity={L.done ? 1 : 0} style={{ ...txt, fill: "var(--color-foreground)" }}>
                {shortMonth(d.payoffDate)}
              </text>
              <rect className="dp-focusbox" x={-4} y={top} width={width + 8} height={rh} rx={6} fill="none" strokeWidth={2} pointerEvents="none" />
              <rect x={0} y={top} width={width} height={rh} fill="transparent" />
            </g>
          );
        })}
      </svg>
      <TipBox tip={tip} width={width} resolve={resolveTip} />
    </div>
  );
}
