import { useEffect, useMemo, useRef, useState } from "react";
import { useGetBudgetPicture } from "@workspace/api-client-react";
import { Segmented, segment } from "@/components/next";
import { Card } from "@/ui";
import { GlideHeight } from "@/components/collapse";
import { swapTransition } from "@/lib/motion";
import { useDetails } from "@/components/details/useDetails";
import { useCardNames } from "@/hooks/use-card-names";
import BoxesView from "./BoxesView";
import CalendarView from "./CalendarView";
import FunnelView from "./FunnelView";
import RiverView from "./RiverView";

/**
 * ⭐ THE BUDGET PAGE'S "PICTURE" CARD: one card, four views of the same month (Funnel, River, Boxes, Calendar), one at a time. The whole
 * card is lazy (the page imports it with React.lazy), so none of it is on the landing path. Every figure arrives from
 * `GET /budget/picture`, which reads the Budget month view and the spending facts; nothing here adds anything up that the server did not.
 */
export type PictureView = "funnel" | "river" | "boxes" | "calendar";
const VIEWS: ReadonlyArray<{ value: PictureView; label: string }> = [
  { value: "funnel", label: "Funnel" },
  { value: "river", label: "River" },
  { value: "boxes", label: "Boxes" },
  { value: "calendar", label: "Calendar" },
];
const STORE = "h2:budget-picture-view";

function readView(): PictureView {
  try {
    const v = window.localStorage.getItem(STORE);
    if (v && VIEWS.some((x) => x.value === v)) return v as PictureView;
  } catch {
    /* private mode: the default */
  }
  return "funnel";
}

export default function PictureCard({ monthStart }: { monthStart: string }) {
  const [view, setView] = useState<PictureView>(readView);
  const month = monthStart.slice(0, 7);
  const q = useGetBudgetPicture({ month }, { query: { queryKey: ["/api/budget/picture", { month }], staleTime: 30_000, gcTime: 5 * 60_000 } });
  // ⭐ One name for a card: a line that is a bank-linked card debt's saved name prints its card title in every view
  // (River, Boxes, tables), by the same function every other list uses. Display only: no figure changes.
  const { savedName } = useCardNames();
  const data = useMemo(() => (q.data ? { ...q.data, lines: q.data.lines.map((l) => ({ ...l, name: savedName(l.name) })) } : q.data), [q.data, savedName]);
  const group = useRef<HTMLDivElement>(null);
  // (click-in 2) One opener for every mark; its pop-up is its own lazy chunk, rendered once at the card.
  const details = useDetails();
  const opener = useMemo(() => ({ open: details.open, warm: () => details.warmCode() }), [details.open, details.warmCode]);
  useEffect(() => {
    try {
      window.localStorage.setItem(STORE, view);
    } catch {
      /* ignore */
    }
  }, [view]);

  const switcher = (
    <Segmented label="Picture view" data-testid="picture-switch">
      {VIEWS.map((v) => (
        <button key={v.value} type="button" aria-pressed={view === v.value} className={segment(view === v.value)} onClick={() => swapTransition(() => setView(v.value))} data-testid={`picture-view-${v.value}`}>
          {v.label}
        </button>
      ))}
    </Segmented>
  );

  return (
    <Card className="span-12" data-testid="budget-picture">
      <div ref={group} className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className="text-title font-medium text-foreground">Picture</h2>
        {switcher}
      </div>
      <GlideHeight>
      {data ? (
        <div data-view={view}>
          {view === "funnel" ? <FunnelView picture={data} details={opener} /> : null}
          {view === "river" ? <RiverView picture={data} details={opener} /> : null}
          {view === "boxes" ? <BoxesView picture={data} details={opener} /> : null}
          {view === "calendar" ? <CalendarView picture={data} details={opener} /> : null}
        </div>
      ) : q.isError ? (
        <p className="py-6 text-body text-secondary-ink" data-testid="picture-error">The picture could not be loaded.</p>
      ) : (
        <div className="h-[615px] w-full rounded-card bg-chip-bg" aria-busy="true" />
      )}
      </GlideHeight>
      {details.node}
    </Card>
  );
}
