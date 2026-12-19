// RACE: one lane per debt, first to finish on top. The light step is the stretch where the debt only gets its minimum,
// the solid step is where the plan's extra payment is aimed at it. Geometry and type follow the owner-approved design.
import { useMemo, useRef } from "react";
import { whole } from "@/ui";
import { aprWords, longMonth, shortMonth, thinTicks, type PictureData, type PictureDebt } from "./pictureData";
import { TipBox, textWidth, useFontsReady, useTip, useWidth, wrapLines } from "./chartKit";

export function laneHeight(n: number, narrow: boolean): number {
  if (narrow) return 70;
  return n <= 6 ? 62 : n <= 10 ? 52 : 44;
}

/** The bar's two stretches, in x from today: [0, split] minimum only, [split, end] getting the extra. */
export function stretches(d: PictureDebt): { split: number; end: number } {
  const end = d.payoffX;
  if (d.firstExtraX === null) return { split: end, end };
  return { split: Math.min(d.firstExtraX, end), end };
}

export function Race({
  p,
  label,
  onDebt,
}: {
  p: PictureData;
  label: string;
  /** (click-in 2b) A debt's bar was picked (click, Enter or Space): its balance, rate, payments and payoff month open. */
  onDebt?: (debtId: string, trigger: Element | null) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const width = useWidth(frame);
  const { tip, bind } = useTip(frame);
  const fonts = useFontsReady();
  const narrow = width < 560;
  const n = p.debts.length;
  // Names are never cut: the name column is as wide as the longest name (up to 300 px), a longer one wraps.
  const nameSize = narrow ? 12 : 14;
  const nameLine = narrow ? 15 : 17;
  const col = narrow
    ? width - 8
    : Math.min(300, Math.max(140, ...p.debts.map((d) => Math.ceil(textWidth(d.name, nameSize, 500)))));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const nameLines = useMemo(() => p.debts.map((d) => wrapLines(d.name, col, nameSize, 500)), [p.debts, col, nameSize, fonts]);
  const maxLines = Math.max(1, ...nameLines.map((l) => l.length));
  const rh = narrow ? maxLines * nameLine + 15 + 6 + 14 + 14 : Math.max(laneHeight(n, false), maxLines * nameLine + 16 + 14);
  const x0 = narrow ? 0 : col + 28;
  const x1 = width - (narrow ? 56 : 72);
  const yTop = 40;
  const yAx = yTop + rh * n + 4;
  const height = yAx + 34 + (narrow ? 48 : 28);
  const X = (x: number) => x0 + ((x1 - x0) * x) / p.xMax;
  const ticks = thinTicks(p.ticks, X, 62, x1 + 24);
  const free = `Debt-free, ${longMonth(p.debtFreeDate)}`;
  const txt = { fontFamily: "var(--font-figure, inherit)" } as const;
  const BH = 14;
  const bar = (xa: number, xb: number, y: number, roundEnd: boolean) => {
    const w = xb - xa;
    if (w <= 0) return "";
    const r = roundEnd ? Math.min(4, w / 2) : 0;
    return r
      ? `M${xa.toFixed(1)} ${y} H${(xb - r).toFixed(1)} Q${xb.toFixed(1)} ${y} ${xb.toFixed(1)} ${y + r} V${y + BH - r} Q${xb.toFixed(1)} ${y + BH} ${(xb - r).toFixed(1)} ${y + BH} H${xa.toFixed(1)} Z`
      : `M${xa.toFixed(1)} ${y} H${xb.toFixed(1)} V${y + BH} H${xa.toFixed(1)} Z`;
  };
  return (
    <div ref={frame} className="relative w-full" data-testid="picture-race">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="block overflow-visible">
        {ticks.map((t) => (
          <g key={t.x}>
            <line x1={X(t.x)} x2={X(t.x)} y1={yTop} y2={yAx} stroke="var(--color-chart-grid)" strokeWidth={1} />
            <text x={X(t.x)} y={yAx + 20} textAnchor={t.x === 0 ? "start" : "middle"} fontSize={12} style={{ ...txt, fill: "var(--color-secondary-ink)" }}>
              {t.label}
            </text>
          </g>
        ))}
        {p.debts.map((d, k) => {
          const top = yTop + k * rh;
          const { split, end } = stretches(d);
          const lns = nameLines[k]!;
          const blockH = lns.length * nameLine + (narrow ? 15 : 16);
          const y = narrow ? top + blockH + 6 : top + rh / 2 - BH / 2;
          const start = narrow ? top : top + (rh - blockH) / 2;
          const title = `${d.name}: gone ${longMonth(d.payoffDate)}`;
          const lines =
            d.firstExtraX === null || !d.firstExtraDate
              ? ["Minimum payment only"]
              : split > 0
                ? ["Minimum payment first", `Extra payment from ${longMonth(d.firstExtraDate)}`]
                : ["Getting the extra payment from the start"];
          const handlers = bind(title, lines);
          const aria = `${title}. ${d.firstExtraX === null ? "Minimum payment only" : "Gets the extra payment"}.`;
          return (
            <g key={d.id}>
              {lns.map((ln, i) => (
                <text key={i} x={0} y={start + 13 + i * nameLine} fontSize={nameSize} fontWeight={500} style={{ ...txt, fill: "var(--color-foreground)" }}>
                  {ln}
                </text>
              ))}
              <text x={0} y={start + 13 + lns.length * nameLine} fontSize={12} style={{ ...txt, fill: "var(--color-secondary-ink)" }}>
                {aprWords(d.apr)} · {whole(d.balance)}
              </text>
              <g
                tabIndex={0}
                role={onDebt ? "button" : "img"}
                aria-label={onDebt ? `Show ${d.name}: balance, rate, payments and payoff month. ${aria}` : aria}
                className={`outline-none hover:opacity-80 focus-visible:opacity-80 focus-visible:[&>rect]:stroke-[var(--color-foreground)] ${onDebt ? "cursor-pointer" : ""}`}
                {...handlers}
                {...(onDebt
                  ? {
                      onClick: (e: React.MouseEvent<SVGGElement>) => onDebt(d.id, e.currentTarget),
                      onKeyDown: (e: React.KeyboardEvent<SVGGElement>) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onDebt(d.id, e.currentTarget);
                        }
                      },
                    }
                  : {})}
              >
                {split > 0 ? <path d={bar(X(0), d.firstExtraX === null ? X(end) : X(split) - 1, y, d.firstExtraX === null)} fill="var(--dp-ra)" /> : null}
                {d.firstExtraX !== null ? <path d={bar(split > 0 ? X(split) + 1 : X(0), X(end), y, true)} fill="var(--dp-rb)" /> : null}
                {/* a generous invisible target so thin bars are easy to hit */}
                <rect x={X(0)} y={y - 6} width={Math.max(1, X(end) - X(0))} height={BH + 12} fill="transparent" stroke="transparent" strokeWidth={2} />
              </g>
              {end < p.xMax - 0.5 ? (
                <text x={X(end) + 10} y={y + BH - 2} fontSize={12} fontWeight={500} style={{ ...txt, fill: "var(--color-foreground)" }}>
                  {shortMonth(d.payoffDate)}
                </text>
              ) : null}
            </g>
          );
        })}
        <line x1={X(p.xMax)} x2={X(p.xMax)} y1={yTop - 10} y2={yAx} stroke="var(--color-brand-orange)" strokeWidth={2} />
        <text x={X(p.xMax) - 10} y={yTop - 14} textAnchor="end" fontSize={13} fontWeight={500} style={{ ...txt, fill: "var(--color-foreground)" }}>
          {free}
        </text>
        <g style={txt}>
          <rect x={0} y={height - (narrow ? 42 : 22)} width={14} height={14} rx={3} fill="var(--dp-ra)" />
          <text x={20} y={height - (narrow ? 31 : 11)} fontSize={12} style={{ fill: "var(--color-secondary-ink)" }}>
            Minimum payment only
          </text>
          <rect x={narrow ? 0 : 190} y={height - 22} width={14} height={14} rx={3} fill="var(--dp-rb)" />
          <text x={narrow ? 20 : 210} y={height - 11} fontSize={12} style={{ fill: "var(--color-secondary-ink)" }}>
            Getting the extra payment
          </text>
        </g>
      </svg>
      <TipBox tip={tip} width={width} />
    </div>
  );
}
