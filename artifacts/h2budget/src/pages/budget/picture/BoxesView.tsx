import { GRAPH } from "@/lib/chartTokens";
import { boxLayout, boxesHeadline } from "./boxesModel";
import { AsTable, Heading, Swatch, useTip, useWidth } from "./shared";
import { usd, usdCents, type Picture } from "./words";
import { lineRows, pop, type PictureOpen } from "./pictureClick";

const GAP = 2; // the surface gap between boxes, in px

export default function BoxesView({ picture, details }: { picture: Picture; details?: PictureOpen }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const { box, node, marks } = useTip();
  const head = boxesHeadline(picture);
  const narrow = w > 0 && w < 640;
  const W = Math.max(w, 1);
  const H = narrow ? Math.round(Math.min(460, W * 1.15)) : Math.round(Math.min(460, Math.max(300, W * 0.44)));
  const rects = w > 0 ? boxLayout(picture, W, H) : [];
  const all = rects.map((r) => r).sort((a, b) => b.spentC - a.spentC);

  return (
    <div data-testid="picture-boxes" ref={box} className="relative">
      <Heading headline={head.headline} description={head.description} />
      <div ref={ref} className="w-full">
        <div role="group" aria-label={`Treemap of ${all.length} spending lines, ${usd(head.totalC / 100)} spent this month, ${head.overCount} over plan`} className="relative w-full" style={{ height: H }}>
          {rects.map((r) => {
            const over = r.overC > 0;
            const t = r.text;
            const tip = over ? `${usd(r.spentC / 100)} of ${usd(r.planC / 100)} · over by ${usd(r.overC / 100)}` : r.planC > 0 ? `${usd(r.spentC / 100)} of ${usd(r.planC / 100)}` : `${usd(r.spentC / 100)} (no plan)`;
            const ink = over ? GRAPH.onOrange : "var(--color-foreground)";
            const sub = over ? GRAPH.onOrange : "var(--color-secondary-ink)";
            return (
              <div
                key={r.id}
                role={details ? undefined : "img"}
                aria-label={details ? `${r.name}: ${tip}. Show the charges` : `${r.name}: ${tip}`}
                {...marks(r.name, tip)}
                {...pop(details, () => lineRows(picture.monthStart, r.id, r.name))}
                data-box={r.name}
                data-over={over ? "" : undefined}
                className={`absolute overflow-hidden rounded-[4px] ${details ? "cursor-pointer hover:brightness-95" : ""} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/60`}
                style={{ left: r.x + GAP / 2, top: r.y + GAP / 2, width: Math.max(0, r.w - GAP), height: Math.max(0, r.h - GAP), background: over ? GRAPH.orange : GRAPH.quiet }}
              >
                {t.name ? (
                  <div className="absolute leading-tight" style={{ left: t.x, top: t.nameY - t.size, right: 6 }}>
                    <div className="truncate font-medium" style={{ fontSize: t.size, color: ink }}>{t.name}</div>
                    {t.amount ? <div className="fig mt-0.5 truncate" style={{ fontSize: t.size >= 16 ? 14 : 12, color: sub }}>{t.amount}</div> : null}
                    {t.over ? <div className="fig mt-0.5 truncate font-medium" style={{ fontSize: 12, color: ink }}>{t.over}</div> : null}
                  </div>
                ) : t.over ? (
                  <div className="fig absolute truncate font-medium leading-tight" style={{ left: 8, top: 5, right: 4, fontSize: 12, color: ink }}>{t.over}</div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-micro text-secondary-ink" aria-label="Legend">
        <span className="inline-flex items-center gap-1.5"><Swatch color={GRAPH.quiet} />On or under plan</span>
        <span className="inline-flex items-center gap-1.5"><Swatch color={GRAPH.orange} />Over plan</span>
      </div>
      {node}
      <AsTable
        testId="picture-boxes-table"
        caption="Spending lines this month: spent so far against plan"
        head={["Line", "Spent", "Plan", "Over or under"]}
        rows={all.map((r) => [r.name, usdCents(r.spentC / 100), r.planC > 0 ? usdCents(r.planC / 100) : "No plan", r.overC > 0 ? `Over by ${usdCents(r.overC / 100)}` : r.planC > 0 ? (r.planC === r.spentC ? "On plan" : `Under by ${usdCents((r.planC - r.spentC) / 100)}`) : "—"])}
      />
    </div>
  );
}
