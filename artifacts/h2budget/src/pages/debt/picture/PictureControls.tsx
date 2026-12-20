// THE CONTROL ROW under the picture: Play / Pause / Replay, the timeline, and the readout (the date, then what is left).
// The timeline is a real range input over 0..xMax. Its value follows the clock through a ref, not through React.
import { useEffect, useMemo, useRef, useState } from "react";
import { whole } from "@/ui";
import { dateWords, evenTicks, pointAt, totalAt, type PictureData } from "./pictureData";
import { useWidth } from "./chartKit";
import { stepsOnly, type Clock } from "./useClock";

/** The readout's two parts for the clock at plan point `idx` (the figure steps with the plan point; the date follows the clock). */
export function readout(p: PictureData, idx: number, x: number): { date: string; left: string } {
  const last = idx >= p.xs.length - 1;
  return { date: dateWords(p, stepsOnly() ? p.xs[idx]! : x), left: last ? "Debt-free" : `${whole(totalAt(p, idx))} left` };
}

export function PictureControls({ p, clock }: { p: PictureData; clock: Clock }) {
  const input = useRef<HTMLInputElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const trackW = useWidth(track, 480);
  const [date, setDate] = useState(() => readout(p, clock.idx, clock.getX()).date);
  const { subscribe, getX } = clock;
  useEffect(() => {
    const paint = (x: number) => {
      const el = input.current;
      if (el) {
        // Stepped (reduced motion or lite): the thumb and its fill stand on the plan point, they do not glide.
        const at = stepsOnly() ? p.xs[pointAt(p, x)]! : x;
        el.value = String(at);
        el.style.setProperty("--p", `${(p.xMax > 0 ? (at / p.xMax) * 100 : 0).toFixed(2)}%`);
      }
      const d = dateWords(p, stepsOnly() ? p.xs[pointAt(p, x)]! : x);
      setDate((cur) => (cur === d ? cur : d));
    };
    paint(getX());
    return subscribe(paint);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p, subscribe, getX]);
  const left = readout(p, clock.idx, getX()).left;
  const span = p.xMax > 0 ? p.xMax : 1;
  const ticks = useMemo(() => evenTicks(p.ticks, (x) => 10 + ((trackW - 20) * x) / span, 52, trackW - 14), [p, trackW, span]);
  const label = clock.playing ? "Pause" : clock.ended ? "Replay" : "Play";
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1" data-testid="picture-controls">
      <button
        type="button"
        onClick={clock.toggle}
        className="press inline-flex h-9 min-w-[6.25rem] items-center justify-center gap-2 rounded-full bg-choice-on-bg px-4 text-label font-medium text-choice-on-ink"
        data-testid="picture-play"
      >
        <svg viewBox="0 0 12 12" width={12} height={12} aria-hidden="true">
          <path d={clock.playing ? "M2 1h3v10H2zM7 1h3v10H7z" : clock.ended ? "M6 2a4 4 0 1 0 4 4h-1.5A2.5 2.5 0 1 1 6 3.5V5l3-2.25L6 .5z" : "M2 1l9 5-9 5z"} fill="currentColor" />
        </svg>
        {label}
      </button>
      <div ref={track} className="relative min-w-[180px] flex-1 pb-5 pt-2">
        <input
          ref={input}
          type="range"
          className="dp-range"
          min={0}
          max={p.xMax}
          step="any"
          defaultValue={clock.getX()}
          aria-label="Date"
          aria-valuetext={`${date}, ${left}`}
          onChange={(e) => clock.seek(Number(e.currentTarget.value))}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowLeft" || e.key === "ArrowDown") {
              e.preventDefault();
              clock.step(e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : -1);
            }
          }}
          data-testid="picture-timeline"
        />
        <div aria-hidden="true" className="pointer-events-none absolute left-0 right-0 top-[26px]">
          {ticks.map((t) => (
            <span key={t.x} className="fig absolute -translate-x-1/2 whitespace-nowrap text-[10.5px] text-secondary-ink" style={{ left: 10 + ((trackW - 20) * t.x) / span }}>
              {t.label}
            </span>
          ))}
        </div>
      </div>
      <div className="fig ml-auto min-w-[13rem] text-right text-label text-secondary-ink max-sm:min-w-0 max-sm:basis-full max-sm:text-left" data-testid="picture-readout">
        <span>{date}</span>
        <b className="ml-2 font-medium text-foreground">{left}</b>
      </div>
    </div>
  );
}
