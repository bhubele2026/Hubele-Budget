import { GRAPH } from "@/lib/chartTokens";
import { riverGutter, riverLegend, riverModel, type RiverNode } from "./riverModel";
import { AsTable, Heading, Swatch, useTip, useWidth } from "./shared";
import { usd, usdCents, type Picture } from "./words";
import { Clickable } from "@/components/details/Clickable";
import { pop, riverSource, type PictureOpen } from "./pictureClick";

const NW = 12; // a node's width
const NARROW = 640;
const PAD = 22; // room above the pool's label
const INK = "var(--color-foreground)";
const MUTED = "var(--color-secondary-ink)";

const f = (n: number): string => n.toFixed(1);
const dollars = (c: number): number => c / 100;

export default function RiverView({ picture, details }: { picture: Picture; details?: PictureOpen }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const { box, node, marks } = useTip();
  const m = riverModel(picture);
  const narrow = w > 0 && w < NARROW;

  return (
    <div data-testid="picture-river" ref={box} className="relative">
      <Heading headline={m.headline} description={m.description} />
      <div ref={ref} className="w-full">
        {w === 0 ? <div style={{ height: 120 }} /> : narrow ? <RiverList m={m} picture={picture} details={details} /> : <RiverSvg m={m} w={w} marks={marks} picture={picture} details={details} />}
      </div>
      {!narrow ? (
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-micro text-secondary-ink" aria-label="Legend">
          {riverLegend(m).map(({ name, tone }) => (
            <span key={name} className="inline-flex items-center gap-1.5">
              <Swatch color={GRAPH.group[tone]!} />
              {name}
            </span>
          ))}
        </div>
      ) : null}
      {node}
      <AsTable
        testId="picture-river-table"
        caption="This month's plan by group and line"
        head={["Group or line", "Planned"]}
        rows={[
          ...m.sources.map((s) => [`In: ${s.name}`, usdCents(dollars(s.cents))]),
          ...m.rows.flatMap((g) => [[g.name, usdCents(dollars(g.cents))], ...g.lines.map((l) => [`\u2003${l.name}`, usdCents(dollars(l.cents))])]),
        ]}
      />
    </div>
  );
}

type Marks = ReturnType<typeof useTip>["marks"];

function RiverSvg({ m, w, marks, picture, details }: { m: ReturnType<typeof riverModel>; w: number; marks: Marks; picture: Picture; details?: PictureOpen }) {
  const { gutter: labelL, lines: srcLines } = riverGutter(m.sources);
  const labelR = Math.min(260, Math.max(190, w * 0.2));
  const x0 = labelL;
  const xe = w - labelR;
  const step = (xe - x0) / 3;
  const X = [x0, x0 + step, x0 + 2 * step, xe];
  const byId = new Map<string, RiverNode>([...m.sources, m.pool, ...m.groups, ...m.ends].map((n) => [n.id, n]));
  const colOf = (id: string): number => (id.startsWith("src") ? 0 : id === "pool" ? 1 : id.startsWith("g-") ? 2 : 3);
  const H = m.height;
  const name = (id: string) => byId.get(id)?.name ?? "";
  // A node opens its lines; a band opens the node whose figure it carries (a paycheck's band: the paycheck; a group's band into
  // "Cards and loans": that group; any other: the place it flows to).
  const nodeSource = (n: RiverNode | undefined) => {
    const make = n ? () => riverSource(picture, n) : null;
    return make && make() ? pop(details, () => make()!) : {};
  };

  return (
    <svg width={w} height={H + PAD} viewBox={`0 0 ${w} ${H + PAD}`} role="img" aria-label={`Flow of ${usd(dollars(m.pool.cents))} from ${m.sources.length} ${m.sources.length === 1 ? "source" : "sources"} through ${m.groups.length} groups to ${m.ends.length} places`} className="block overflow-visible fig">
      <g transform={`translate(0 ${PAD})`}>
      <g>
        {m.links.map((l, i) => {
          const a = colOf(l.from);
          const xa = X[a]! + NW;
          const xb = X[a + 1]!;
          const mx = (xa + xb) / 2;
          const d = `M${f(xa)} ${f(l.y0)} C${f(mx)} ${f(l.y0)} ${f(mx)} ${f(l.y1)} ${f(xb)} ${f(l.y1)} L${f(xb)} ${f(l.y1 + l.h)} C${f(mx)} ${f(l.y1 + l.h)} ${f(mx)} ${f(l.y0 + l.h)} ${f(xa)} ${f(l.y0 + l.h)} Z`;
          const title = `${name(l.from)} to ${name(l.to)}`;
          return <path key={i} d={d} fill={GRAPH.link[l.tone]} className={`outline-none transition-opacity hover:opacity-80 focus-visible:opacity-80${details ? " cursor-pointer" : ""}`} {...marks(title, usd(dollars(l.cents)))} {...nodeSource(byId.get(l.to === "pool" || l.to === "e-cards" ? l.from : l.to))} role={details ? "button" : undefined} aria-label={`${title}: ${usd(dollars(l.cents))}`} />;
        })}
      </g>
      <g>
        {[...m.sources, m.pool, ...m.groups, ...m.ends].map((n) => {
          const x = X[colOf(n.id)]!;
          return <rect key={n.id} x={x} y={n.y} width={NW} height={Math.max(n.h, 2)} rx={2} fill={GRAPH.group[n.tone]} className={`outline-none${details ? " cursor-pointer" : ""}`} {...marks(n.name, usd(dollars(n.cents)))} {...nodeSource(n)} role={details ? "button" : undefined} aria-label={`${n.name}: ${usd(dollars(n.cents))}`} />;
        })}
      </g>
      <g aria-hidden>
        {m.sources.map((n) => (
          <g key={n.id}>
            {(srcLines.get(n.id) ?? [n.name]).map((ln, i, all) => (
              <text key={i} data-left-label x={X[0]! - 10} y={n.y + n.h / 2 - 2 - (all.length - 1 - i) * 14} textAnchor="end" fontSize={12} fontWeight={500} style={{ fill: INK }}>{ln}</text>
            ))}
            <text data-left-label x={X[0]! - 10} y={n.y + n.h / 2 + 14} textAnchor="end" fontSize={12} style={{ fill: MUTED }}>{usd(dollars(n.cents))}</text>
          </g>
        ))}
        <text x={X[1]! + NW / 2} y={m.pool.y - 26} textAnchor="middle" fontSize={12} fontWeight={500} style={{ fill: INK }}>{m.pool.name}</text>
        <text x={X[1]! + NW / 2} y={m.pool.y - 10} textAnchor="middle" fontSize={12} style={{ fill: MUTED }}>{usd(dollars(m.pool.cents))}</text>
        {m.groups.map((n) => {
          const cy = n.y + n.h / 2;
          return n.h >= 30 ? (
            <g key={n.id}>
              <text x={X[2]! - 10} y={cy - 2} textAnchor="end" fontSize={12} fontWeight={500} style={{ fill: INK }}>{n.name}</text>
              <text x={X[2]! - 10} y={cy + 14} textAnchor="end" fontSize={12} style={{ fill: MUTED }}>{usd(dollars(n.cents))}</text>
            </g>
          ) : (
            <text key={n.id} x={X[2]! - 10} y={cy + 4} textAnchor="end" fontSize={12} fontWeight={500} style={{ fill: INK }}>
              {n.name}
              <tspan fontWeight={400} style={{ fill: MUTED }}>{`  ${usd(dollars(n.cents))}`}</tspan>
            </text>
          );
        })}
        {m.ends.map((n) => (
          <g key={n.id}>
            <text x={X[3]! + NW + 10} y={n.y + n.h / 2 + 4} fontSize={12} fontWeight={500} style={{ fill: INK }}>{n.name}</text>
            <text x={w} y={n.y + n.h / 2 + 4} textAnchor="end" fontSize={12} style={{ fill: MUTED }}>{usd(dollars(n.cents))}</text>
          </g>
        ))}
      </g>
      </g>
    </svg>
  );
}

/** The phone's river: the same bands as a stacked list, each group with its share of the month's take-home. */
function RiverList({ m, picture, details }: { m: ReturnType<typeof riverModel>; picture: Picture; details?: PictureOpen }) {
  const total = Math.max(1, m.pool.cents);
  return (
    <div role="group" aria-label={`Plan by group, ${usd(dollars(m.pool.cents))} take-home`} className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between text-body">
        <span className="font-medium text-foreground">Take-home</span>
        <span className="fig text-foreground">{usd(dollars(m.pool.cents))}</span>
      </div>
      {m.rows.map((g) => (
        <div key={g.name} className="flex flex-col gap-1.5">
          {(() => {
            const node = m.groups.find((x) => x.name === g.name);
            const make = details && node ? () => riverSource(picture, node) : null;
            const head = (
              <>
                <span className="min-w-0 truncate font-medium text-foreground">{g.name}</span>
                <span className="fig flex-none text-foreground">{usd(dollars(g.cents))}</span>
              </>
            );
            return make && make() ? (
              <Clickable label={`Show the lines in ${g.name}`} onOpen={(t) => details!.open(make()!, t)} onWarm={() => details!.warm(make()!)} className="w-full min-h-0 min-w-0 items-baseline justify-between gap-3 px-1 -mx-1 text-body">
                {head}
              </Clickable>
            ) : (
              <div className="flex items-baseline justify-between gap-3 text-body">{head}</div>
            );
          })()}
          <div className="h-2 w-full rounded-full" style={{ background: GRAPH.soft }} aria-hidden>
            <div className="h-2 rounded-full" style={{ width: `${Math.max(1.5, (g.cents / total) * 100)}%`, background: GRAPH.group[g.tone] }} />
          </div>
          {g.lines.length > 1 || (g.lines.length === 1 && g.lines[0]!.name !== g.name) ? (
            <ul className="flex flex-col gap-0.5 pl-3 text-micro text-secondary-ink">
              {g.lines.map((l) => (
                <li key={l.name} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate">{l.name}</span>
                  <span className="fig flex-none">{usd(dollars(l.cents))}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ))}
    </div>
  );
}
