import type { CSSProperties } from "react";
import { CHART, GRAPH } from "@/lib/chartTokens";
import { calendarModel, type CalDay, type CalWeek } from "./calendarModel";
import { AsTable, Heading, Swatch, useTip, useWidth } from "./shared";
import { DOW, usd, usdCents, weekWords, type Picture } from "./words";
import { Clickable } from "@/components/details/Clickable";
import { daySource, pop, weekSource, type PictureOpen } from "./pictureClick";

const NARROW = 640;

const fillOf = (d: CalDay): string => (d.step === 0 ? GRAPH.soft : GRAPH.cal[d.step - 1]!);
const inkOf = (d: CalDay): string => (d.step === 0 ? "var(--color-secondary-ink)" : GRAPH.calInk[d.step - 1]!);

function marker(w: CalWeek): { over: boolean; words: string } | null {
  if (w.diffC === null) return null;
  return w.diffC > 0 ? { over: true, words: `Over by ${usd(w.diffC / 100)}` } : { over: false, words: `Under by ${usd(-w.diffC / 100)}` };
}

export default function CalendarView({ picture, details }: { picture: Picture; details?: PictureOpen }) {
  const m = calendarModel(picture);
  const [ref, w] = useWidth<HTMLDivElement>();
  const narrow = w > 0 && w < NARROW;
  const { box, node, marks } = useTip();
  const month = picture.monthStart.slice(0, 7);
  const cellH = narrow ? 52 : 84;
  const cols: CSSProperties = { gridTemplateColumns: narrow ? "repeat(7, minmax(0, 1fr))" : "repeat(7, minmax(0, 1fr)) 12.5rem", columnGap: narrow ? 4 : 6, rowGap: narrow ? 4 : 6 };

  const summary = (wk: CalWeek) => {
    const mk = marker(wk);
    if (!wk.started) return <span className="text-body text-secondary-ink">Not yet</span>;
    return (
      <>
        <WeekFigure wk={wk} details={details} picture={picture}>
          <span className="flex items-baseline justify-between gap-2 sm:w-full">
            <span className="fig text-[20px] font-medium leading-none text-foreground max-sm:text-body">{wk.totalC === null ? "—" : usd(wk.totalC / 100)}</span>
            {wk.targetC !== null ? <span className="fig text-micro text-secondary-ink">of {usd(wk.targetC / 100)}</span> : null}
          </span>
        </WeekFigure>
        {mk ? (
          <span className="inline-flex items-center gap-1.5 text-micro font-medium text-foreground">
            <span aria-hidden className="inline-block h-2 w-2 rounded-[2px]" style={{ background: mk.over ? GRAPH.orange : GRAPH.under }} />
            {mk.words}
          </span>
        ) : null}
      </>
    );
  };

  return (
    <div data-testid="picture-calendar" ref={box} className="relative">
      <Heading headline={m.headline} description={m.description} />
      <div ref={ref} role="group" aria-label={`${month} calendar, each day shaded by spending in the weekly spending lines`}>
        <div className="grid" style={cols}>
          {DOW.map((d) => (
            <div key={d} className="px-1 pb-1 text-micro font-medium text-secondary-ink">{d}</div>
          ))}
          {!narrow ? <div /> : null}
          {m.weeks.map((wk) => (
            <WeekRow key={wk.start} wk={wk} narrow={narrow} cellH={cellH} marks={marks} summary={summary} details={details} picture={picture} />
          ))}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-micro text-secondary-ink" aria-label="Legend">
        {[GRAPH.soft, ...GRAPH.cal].map((c, i) => (
          <span key={i} className="inline-flex items-center gap-1.5">
            <Swatch color={c} />
            {m.legend[i]}
          </span>
        ))}
      </div>
      {node}
      <AsTable
        testId="picture-calendar-table"
        caption="Weekly spending by week, against the weekly amount"
        head={["Week", "Spent", "Weekly amount", "Over or under"]}
        rows={m.weeks.map((wk) => {
          const mk = marker(wk);
          return [
            weekWords(wk.start, wk.end),
            wk.totalC === null ? "Not yet" : usdCents(wk.totalC / 100),
            wk.targetC === null ? "—" : usdCents(wk.targetC / 100),
            mk ? mk.words : "—",
          ];
        })}
      />
    </div>
  );
}

function WeekRow({
  wk,
  narrow,
  cellH,
  marks,
  summary,
  details,
  picture,
}: {
  details?: PictureOpen;
  picture: Picture;
  wk: CalWeek;
  narrow: boolean;
  cellH: number;
  marks: ReturnType<typeof useTip>["marks"];
  summary: (w: CalWeek) => React.ReactNode;
}) {
  return (
    <>
      {wk.days.map((d) => {
        const label = `${DOW[d.dow]} ${d.date}: ${d.spendC === null ? "nothing yet" : usd(d.spendC / 100)}`;
        const style: CSSProperties = d.future || d.spendC === null
          ? { height: cellH, boxShadow: `inset 0 0 0 1px ${CHART.grid}` }
          : { height: cellH, background: fillOf(d), color: inkOf(d), opacity: d.inMonth ? 1 : 0.6 };
        if (d.today) style.boxShadow = `inset 0 0 0 2px ${GRAPH.orange}`;
        return (
          <div
            key={d.date}
            role={details && d.spendC !== null ? undefined : "img"}
            aria-label={d.today ? `${label} (today)` : details && d.spendC !== null ? `${label}. Show the rows` : label}
            {...marks(`${DOW[d.dow]} ${d.date.slice(5, 7)}/${d.dom}`, d.spendC === null ? "Nothing yet" : usd(d.spendC / 100))}
            {...pop(details, d.spendC === null ? null : () => daySource(picture, d))}
            className={`${details && d.spendC !== null ? "cursor-pointer hover:brightness-95 " : ""}relative flex min-w-0 flex-col justify-between overflow-hidden rounded-[6px] px-[4px] py-[6px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/60 sm:px-2.5 sm:py-2`}
            style={style}
            data-day={d.date}
            data-today={d.today ? "" : undefined}
          >
            <span className="fig flex items-start justify-between text-micro font-medium leading-none" style={{ color: d.spendC === null ? "var(--color-secondary-ink)" : undefined }}>
              {d.dom}
              {d.today && !narrow ? <span className="text-[11px] font-medium">Today</span> : null}
            </span>
            {d.spendC !== null ? <span className="fig whitespace-nowrap text-[11px] font-medium leading-none sm:text-[15px]">{usd(d.spendC / 100)}</span> : <span />}
          </div>
        );
      })}
      {!narrow ? (
        <div className="flex min-w-0 flex-col justify-center gap-1 pl-3" style={{ minHeight: cellH }}>
          <span className="text-micro text-secondary-ink">{weekWords(wk.start, wk.end)}</span>
          <span className="flex flex-col gap-1.5">{summary(wk)}</span>
        </div>
      ) : (
        <div className="col-span-7 -mt-1 mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-1 pb-1">
          <span className="text-micro text-secondary-ink">{weekWords(wk.start, wk.end)}</span>
          {summary(wk)}
        </div>
      )}
    </>
  );
}

/** A week's total: the figure opens its days (then a day opens its rows). Only a week that has begun has a total. */
function WeekFigure({ wk, details, picture, children }: { wk: CalWeek; details?: PictureOpen; picture: Picture; children: React.ReactNode }) {
  if (!details || wk.totalC === null) return <>{children}</>;
  const make = () => weekSource(picture, wk);
  return (
    <Clickable
      label={`${usd(wk.totalC / 100)}${wk.targetC !== null ? ` of ${usd(wk.targetC / 100)}` : ""}. Show the days behind it, ${weekWords(wk.start, wk.end)}`}
      onOpen={(t) => details.open(make(), t)}
      onWarm={() => details.warm(make())}
      className="-mx-1 min-h-0 min-w-0 justify-start px-1 py-0.5 sm:w-[calc(100%+0.5rem)]"
      data-testid={`week-${wk.start}`}
    >
      {children}
    </Clickable>
  );
}
