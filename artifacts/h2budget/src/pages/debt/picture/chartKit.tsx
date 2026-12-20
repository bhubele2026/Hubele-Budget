// Small shared pieces for the three pictures: a width-aware frame, a tooltip that follows the pointer or the focused mark,
// the heat ramp and its legend, and the "View as table" disclosure. No animation here: whatever moves in the card is drawn by
// the views, and only after a press (Play, a drag of the timeline, hover, a dragged bubble).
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

export type Tip = { x: number; y: number; title: string; lines: string[]; key?: string };

/** Tooltip state for a frame: `bind(title, lines)` returns the handlers a mark spreads on itself (hover and keyboard focus). */
export function useTip(frame: React.RefObject<HTMLElement | null>) {
  const [tip, setTip] = useState<Tip | null>(null);
  const bind = useCallback(
    (title: string, lines: string[], key?: string) => ({
      onMouseMove: (e: React.MouseEvent) => {
        const r = frame.current?.getBoundingClientRect();
        if (r) setTip({ x: e.clientX - r.left, y: e.clientY - r.top, title, lines, key });
      },
      onMouseLeave: () => setTip(null),
      onFocus: (e: React.FocusEvent<Element>) => {
        const r = frame.current?.getBoundingClientRect();
        const t = e.currentTarget.getBoundingClientRect();
        if (r) setTip({ x: t.left - r.left + Math.min(t.width, 240) / 2, y: t.top - r.top, title, lines, key });
      },
      onBlur: () => setTip(null),
    }),
    [frame],
  );
  return { tip, bind, clear: () => setTip(null) };
}

/** `resolve(key)` rebuilds a tip's words from the clock's current point, so a tip kept open while Play runs never shows a stale figure. */
export function TipBox({ tip: raw, width, resolve }: { tip: Tip | null; width: number; resolve?: (key: string) => { title: string; lines: string[] } | null }) {
  if (!raw) return null;
  const live = raw.key && resolve ? resolve(raw.key) : null;
  const tip = live ? { ...raw, ...live } : raw;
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
const widthMemo = new Map<string, number>();
/** Width in px of `text` set in the app's face. Measured on a canvas (and remembered, the layout asks for the same few words many times); a guess only where there is no canvas (tests). */
export function textWidth(text: string, size = 12, weight = 400): number {
  const mk = `${weight}|${size}|${text}`;
  const memo = widthMemo.get(mk);
  if (memo !== undefined) return memo;
  const w = measureWidth(text, size, weight);
  if (widthMemo.size > 4000) widthMemo.clear();
  widthMemo.set(mk, w);
  return w;
}
function measureWidth(text: string, size: number, weight: number): number {
  if (measureCtx === undefined) {
    try {
      measureCtx = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
      // widths measured before the face arrived are stale: forget them once it has
      if (typeof document !== "undefined" && document.fonts?.ready) void document.fonts.ready.then(() => widthMemo.clear());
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

// ── Colour is the rate: one ramp from 0% to 30% APR, the same in all three views ─────────────────────────────────────

/** The ramp's stops, in APR percent. */
export const HEAT_STOPS = [0, 18, 24, 30] as const;

/** A debt's colour from its APR (a fraction: 0.2499). Exactly at a stop it is that stop's token; between two it is a CSS mix of
 * the two tokens, so no colour is held here. Above 30% it stays on the last stop. */
export function heatColor(apr: number): string {
  const pct = Math.max(0, Number.isFinite(apr) ? apr * 100 : 0);
  if (pct >= HEAT_STOPS[3]) return "var(--dp-heat-3)";
  for (let i = 0; i < 3; i++) {
    const a = HEAT_STOPS[i]!;
    const b = HEAT_STOPS[i + 1]!;
    if (pct < b) {
      const u = (pct - a) / (b - a);
      if (u < 1e-9) return `var(--dp-heat-${i})`;
      return `color-mix(in srgb, var(--dp-heat-${i}) ${Math.round((1 - u) * 100)}%, var(--dp-heat-${i + 1}))`;
    }
  }
  return "var(--dp-heat-3)";
}

const RAMP_CSS = `linear-gradient(to right, var(--dp-heat-0) 0%, var(--dp-heat-1) ${(HEAT_STOPS[1] / 30) * 100}%, var(--dp-heat-2) ${(HEAT_STOPS[2] / 30) * 100}%, var(--dp-heat-3) 100%)`;

/** The one legend: "0%", the ramp as a 6 px bar, "30% APR", and (Bubbles, Race) a ringed dot and "Extra payment". */
export function HeatLegend({ extra = false }: { extra?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-micro text-secondary-ink" data-testid="picture-legend">
      <span className="inline-flex items-center gap-2">
        <span>0%</span>
        <span aria-hidden="true" className="block h-[6px] w-[84px] rounded-full" style={{ background: RAMP_CSS }} />
        <span>30% APR</span>
      </span>
      {extra ? (
        <span className="inline-flex items-center gap-2">
          <span aria-hidden="true" className="relative inline-block h-[17px] w-[17px] rounded-full border-[1.5px] border-secondary-ink">
            <span className="absolute inset-[3px] rounded-full bg-secondary-ink" />
          </span>
          <span>Extra payment</span>
        </span>
      ) : null}
    </div>
  );
}

/** A debt's tooltip title: its place in the plan's order, then its name. */
export const victimTitle = (index: number, name: string): string => `Victim #${index + 1} · ${name}`;
