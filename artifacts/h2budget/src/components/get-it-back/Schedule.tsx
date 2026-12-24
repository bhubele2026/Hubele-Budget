import { useContext, useLayoutEffect, useRef, type CSSProperties } from "react";
import type { GetItBack, GetItBackCell, GetItBackScheduleRow } from "@workspace/api-client-react/features";
import { Card, cents } from "@/ui";
import { shortDate } from "@/lib/dates";
import { asOfDay, cardOf, listSource, periodWords, rowsSource, STATE_WORD, type CardId } from "./model";
import { Bones, OpenerCtx } from "./parts";

const MONTHS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const GRID = "grid grid-cols-[var(--gib-label)_repeat(12,minmax(2.25rem,1fr))] items-center gap-x-1";

/** Each state's look, from tokens only; the accent is the card's. */
function cellLook(state: GetItBackCell["state"], color: string): { className: string; style?: CSSProperties } {
  switch (state) {
    case "used":
      return { className: "gib-cell gib-used", style: { background: color } };
    case "partial":
      return { className: "gib-cell gib-partial ring-1 ring-inset ring-brand-line bg-track" };
    case "missed":
      return {
        className: "gib-cell gib-missed text-neutral-500 line-through ring-1 ring-inset ring-input",
        style: { backgroundImage: "linear-gradient(to top left, transparent calc(50% - 1px), var(--color-neutral-400) 50%, transparent calc(50% + 1px))" },
      };
    case "open":
      return { className: "gib-cell gib-open ring-2 ring-inset ring-brand-orange" };
    case "coming":
      return { className: "gib-cell gib-coming bg-track opacity-55" };
    default:
      return { className: "gib-cell gib-not-linked border border-dashed border-neutral-300" };
  }
}

/** Whole dollars, short enough for a month's width: "8", "120", "1.2k". */
const short = (n: number) => (n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : String(Math.round(n)));

function Cell({ row, cell, card, data, cardLabel }: { row: GetItBackScheduleRow; cell: GetItBackCell; card: CardId; data: GetItBack; cardLabel: (k: string) => string }) {
  const opener = useContext(OpenerCtx);
  const when = periodWords(row.period, cell.monthStart, data.year);
  const perk = row.kind === "perk";
  const figure = perk
    ? row.count != null
      ? `, ${cell.uses} of ${row.count} used`
      : `, ${cell.uses} used`
    : cell.amount != null
      ? `, ${cents(cell.got)} of ${cents(cell.amount)}`
      : `, ${cents(cell.got)}`;
  const label = `${row.label}, ${when}: ${STATE_WORD[cell.state]}${cell.state === "not_linked" ? "" : figure}`;
  const source = () => {
    if (!perk) return rowsSource({ rowKey: `credit:${row.ref}:${cell.periodStart}`, year: data.year, title: `${row.label}, ${when}`, cardLabel, onRemoveMark: opener.removeMark });
    // A perk has no charges: its cell lists the uses marked in the period.
    const marks = (data.perks.find((p) => p.ref === row.ref)?.marks ?? []).filter((m) => m.usedOn >= cell.periodStart && m.usedOn <= cell.periodEnd);
    const pieces = Array.from({ length: Math.max(cell.uses, marks.length) }, (_, i) => ({
      key: marks[i]?.id ?? `use-${i}`,
      label: marks[i] ? `Used ${shortDate(marks[i]!.usedOn)}` : "Used",
      value: null,
    }));
    return listSource({ id: `perk-${row.ref}-${cell.periodStart}`, title: `${row.label}, ${when}`, one: "use", many: "uses", empty: "Not used.", pieces, figure: "count" });
  };
  const look = cellLook(cell.state, card.color);
  const text = perk ? (cell.uses > 0 || cell.state === "open" || cell.state === "partial" ? `${cell.uses}${row.count != null ? `/${row.count}` : ""}` : "") : cell.state === "partial" ? short(cell.got) : "";
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-state={cell.state}
      data-testid={`gib-cell-${row.ref}-${cell.periodStart}`}
      onClick={(e) => opener.open(source(), e.currentTarget)}
      onPointerEnter={() => opener.warm(source())}
      onFocus={() => opener.warm(source())}
      className={`press relative flex h-8 min-w-0 items-center ${cell.monthSpan >= 6 ? "justify-end pr-2" : "justify-center"} overflow-hidden rounded-control hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy ${look.className}`}
      style={{ ...look.style, gridColumn: `${cell.monthStart + 1} / span ${cell.monthSpan}`, gridRow: 1 }}
    >
      {cell.state === "partial" ? <span aria-hidden className="absolute inset-y-0 left-0 w-1/2" style={{ background: card.color }} /> : null}
      {text ? <span className={`fig relative text-micro font-medium ${cell.state === "used" || cell.state === "partial" ? "rounded-full bg-card px-1 text-foreground" : "text-foreground"}`}>{text}</span> : null}
    </button>
  );
}

function Legend() {
  const swatch = (state: GetItBackCell["state"]) => {
    const look = cellLook(state, "var(--color-brand-fill)");
    return (
      <span key={state} className="inline-flex items-center gap-1.5">
        <span aria-hidden className={`relative inline-block h-3 w-4 overflow-hidden rounded-full ${look.className}`} style={look.style}>
          {state === "partial" ? <span className="absolute inset-y-0 left-0 w-1/2 bg-brand-fill" /> : null}
        </span>
        {STATE_WORD[state]}
      </span>
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-micro text-secondary-ink" data-testid="gib-legend">
      {(["used", "partial", "open", "missed", "coming", "not_linked"] as const).map(swatch)}
    </div>
  );
}

export function Schedule({ data, ids }: { data: GetItBack | undefined; ids: Map<string, CardId> }) {
  const today = data ? asOfDay(data.asOf) : "";
  const month = data && Number(today.slice(0, 4)) === data.year ? Number(today.slice(5, 7)) : null;
  const scroller = useRef<HTMLDivElement>(null);
  // On a narrow screen the grid scrolls: open it at this month, not at January.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || month == null || el.scrollWidth <= el.clientWidth) return;
    const head = el.querySelector<HTMLElement>(`[data-month="${month}"]`);
    const label = el.querySelector<HTMLElement>("[data-label-head]");
    if (head && label) el.scrollLeft = Math.max(0, head.offsetLeft - label.offsetWidth - head.offsetWidth * 2);
  }, [month]);
  const order = [...ids.keys()];
  const rows = data ? [...data.schedule].sort((a, b) => order.indexOf(a.cardKey) - order.indexOf(b.cardKey)) : [];
  const cardLabel = (k: string) => cardOf(ids, k).label;
  return (
    <Card title="Schedule" aside={data ? String(data.year) : undefined} data-testid="gib-schedule">
      {!data ? (
        <Bones rows={9} height={44} />
      ) : rows.length === 0 ? (
        <p className="py-4 text-body text-secondary-ink body-in">No credits or perks.</p>
      ) : (
        <div className="body-in">
          <div ref={scroller} className="overflow-x-auto pb-2 [--gib-label:8rem] sm:[--gib-label:11rem]" data-testid="gib-scroll">
            <div className="min-w-max sm:min-w-0">
              <div className={`${GRID} pb-1`} aria-hidden>
                <span data-label-head className="sticky left-0 z-10 h-6 bg-card md:bg-transparent" />
                {MONTHS.map((m, i) => (
                  <span
                    key={i}
                    data-month={i + 1}
                    data-today={month === i + 1 || undefined}
                    title={MONTH_NAMES[i]}
                    className={`fig flex h-6 items-center justify-center rounded-full text-micro font-medium ${month === i + 1 ? "bg-choice-on-bg text-choice-on-ink" : "text-secondary-ink"}`}
                  >
                    {m}
                  </span>
                ))}
              </div>
              {rows.map((row) => {
                const card = cardOf(ids, row.cardKey);
                return (
                  <div key={`${row.ref}`} className={`${GRID} border-t border-brand-line py-1.5`} data-testid={`gib-row-${row.ref}`}>
                    <div className="sticky left-0 z-10 flex min-w-0 flex-col items-start gap-0.5 self-stretch bg-card pr-2 md:bg-transparent" style={{ gridColumn: 1, gridRow: 1 }}>
                      <span className="line-clamp-2 w-full break-words text-label font-medium text-foreground sm:line-clamp-none sm:block sm:truncate" title={row.label}>
                        {row.label}
                      </span>
                      <span className="flex w-full min-w-0 items-center gap-1.5 text-micro text-secondary-ink" title={card.label}>
                        <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: card.color }} />
                        <span className="line-clamp-1 min-w-0 break-all sm:line-clamp-none sm:block sm:truncate" title={card.label}>
                          {card.label}
                        </span>
                      </span>
                    </div>
                    {row.cells.map((cell) => (
                      <Cell key={cell.periodStart} row={row} cell={cell} card={card} data={data} cardLabel={cardLabel} />
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="border-t border-brand-line pt-3">
            <Legend />
          </div>
        </div>
      )}
    </Card>
  );
}
