// Small shared pieces for the two pictures: a width-aware frame, a tooltip that follows the pointer or the focused mark,
// and the "View as table" disclosure. No animation here: a click is a soft cross-fade elsewhere, nothing arrives or re-plays.
import { useCallback, useLayoutEffect, useState, type ReactNode } from "react";

/** The frame's measured width (px). Starts at a phone-safe guess and follows the box. */
export function useWidth(ref: React.RefObject<HTMLElement | null>, start = 640): number {
  const [w, setW] = useState(start);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const next = Math.floor(el.clientWidth);
      if (next > 0) setW((cur) => (cur === next ? cur : next));
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

export type Tip = { x: number; y: number; title: string; lines: string[] };

/** Tooltip state for a frame: `bind(title, lines)` returns the handlers a mark spreads on itself (hover and keyboard focus). */
export function useTip(frame: React.RefObject<HTMLElement | null>) {
  const [tip, setTip] = useState<Tip | null>(null);
  const bind = useCallback(
    (title: string, lines: string[]) => ({
      onMouseMove: (e: React.MouseEvent) => {
        const r = frame.current?.getBoundingClientRect();
        if (r) setTip({ x: e.clientX - r.left, y: e.clientY - r.top, title, lines });
      },
      onMouseLeave: () => setTip(null),
      onFocus: (e: React.FocusEvent<Element>) => {
        const r = frame.current?.getBoundingClientRect();
        const t = e.currentTarget.getBoundingClientRect();
        if (r) setTip({ x: t.left - r.left + Math.min(t.width, 240) / 2, y: t.top - r.top, title, lines });
      },
      onBlur: () => setTip(null),
    }),
    [frame],
  );
  return { tip, bind, clear: () => setTip(null) };
}

export function TipBox({ tip, width }: { tip: Tip | null; width: number }) {
  if (!tip) return null;
  const boxW = 220;
  const left = Math.max(4, Math.min(width - boxW - 4, tip.x + 14));
  return (
    <div
      aria-hidden="true"
      data-testid="picture-tip"
      className="pointer-events-none absolute z-10 rounded-control bg-card px-3 py-2 text-micro text-foreground shadow-over ring-1 ring-brand-line"
      style={{ left, top: Math.max(0, tip.y - 8), width: boxW, transform: tip.y > 120 ? "translateY(-100%)" : undefined }}
    >
      <div className="font-medium">{tip.title}</div>
      {tip.lines.map((l) => (
        <div key={l} className="fig text-secondary-ink">
          {l}
        </div>
      ))}
    </div>
  );
}

/** "Mon YYYY" cut to fit `room` px at ~6.4 px a character, with an ellipsis. */
export function fit(text: string, room: number, charW = 6.6): string {
  const max = Math.max(3, Math.floor(room / charW));
  return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

/** A quiet "View as table" disclosure under a chart (a native <details>, which glides open and shut). */
export function TableDisclosure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="disclose mt-3 border-t border-brand-line pt-3" data-testid="picture-table">
      <summary className="press cursor-pointer text-micro font-medium text-secondary-ink hover:text-foreground">
        View as table<span className="sr-only"> of {label}</span>
      </summary>
      <div className="mt-2 overflow-x-auto">{children}</div>
    </details>
  );
}
