import { whole } from "@/ui";
import { shortDate } from "@/lib/dates";
import type { DayBar } from "./billsView";

const UP = 84;
const DOWN = 56;
const LABEL_DAYS = new Set([1, 8, 15, 22, 29]);

/**
 * The month, day by day: money in above the line (teal), bills and debt payments below (navy), days after today
 * faded. Plain boxes, no chart library (it lives on the Bills chunk, never the landing path). Heights share ONE
 * scale, so a bar's length says what its dollars say. The bars are the bills' own dates (`billsView.monthDayBars`).
 */
export function MonthStrip({ bars }: { bars: ReadonlyArray<DayBar> }) {
  const maxIn = Math.max(0, ...bars.map((b) => b.moneyIn));
  const maxOut = Math.max(0, ...bars.map((b) => b.moneyOut));
  const scale = Math.min(maxIn > 0 ? UP / maxIn : Infinity, maxOut > 0 ? DOWN / maxOut : Infinity);
  const k = Number.isFinite(scale) ? scale : 0;
  return (
    <div className="flex w-full items-stretch gap-[3px]" role="img" aria-label="Month by day, money in and bills out" data-testid="month-strip">
      {bars.map((b) => (
        <div
          key={b.date}
          data-testid={`strip-day-${b.date}`}
          data-future={b.future ? "true" : undefined}
          title={`${shortDate(b.date)}${b.moneyIn > 0 ? ` · In ${whole(b.moneyIn)}` : ""}${b.moneyOut > 0 ? ` · Out ${whole(b.moneyOut)}` : ""}`}
          className="relative min-w-0 flex-1"
        >
          <div className="flex items-end justify-center" style={{ height: UP }}>
            {b.moneyIn > 0 ? <span className={`block w-full rounded-sm bg-money-in ${b.future ? "opacity-35" : ""}`} style={{ height: Math.max(2, b.moneyIn * k) }} /> : null}
          </div>
          <div className="flex items-start justify-center" style={{ height: DOWN }}>
            {b.moneyOut > 0 ? <span className={`block w-full rounded-sm bg-brand-fill ${b.future ? "opacity-35" : ""}`} style={{ height: Math.max(2, Math.min(DOWN, b.moneyOut * k)) }} /> : null}
          </div>
          <div className="h-5 text-center text-micro leading-5">
            {b.isToday ? (
              <span className="relative z-10 -mx-3 inline-block whitespace-nowrap font-semibold text-foreground">Today</span>
            ) : LABEL_DAYS.has(b.day) ? (
              <span className="text-secondary-ink">{b.day}</span>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}
