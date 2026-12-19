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

let measureCtx: CanvasRenderingContext2D | null | undefined;
/** Width in px of `text` set in the app's face. Measured on a canvas; a guess only where there is no canvas (tests). */
export function textWidth(text: string, size = 12, weight = 400): number {
  if (measureCtx === undefined) {
    try {
      measureCtx = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
    } catch {
      measureCtx = null;
    }
  }
  if (measureCtx) {
    measureCtx.font = `${weight} ${size}px Inter, system-ui, sans-serif`;
    const w = measureCtx.measureText(text).width;
    if (w > 0) return w;
  }
  return text.length * size * (weight >= 500 ? 0.58 : 0.55);
}

/** Wrap `text` to lines no wider than `maxW`, at word breaks (a single over-long word breaks by letters). Nothing is ever cut. */
export function wrapLines(text: string, maxW: number, size = 12, weight = 400): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  const push = (w: string) => {
    if (textWidth(w, size, weight) <= maxW) return void (cur = w);
    let part = "";
    for (const ch of w) {
      if (part && textWidth(part + ch, size, weight) > maxW) {
        lines.push(part);
        part = ch;
      } else part += ch;
    }
    cur = part;
  };
  for (const w of words) {
    if (!cur) push(w);
    else if (textWidth(`${cur} ${w}`, size, weight) <= maxW) cur = `${cur} ${w}`;
    else {
      lines.push(cur);
      cur = "";
      push(w);
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [text];
}

/** Re-render once the app's font has loaded, so text measured before it arrived is measured again. */
export function useFontsReady(): number {
  const [n, setN] = useState(0);
  useLayoutEffect(() => {
    const f = typeof document !== "undefined" ? document.fonts : undefined;
    if (!f?.ready) return;
    let live = true;
    void f.ready.then(() => live && setN(1));
    return () => {
      live = false;
    };
  }, []);
  return n;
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
