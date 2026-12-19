import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { CHART_INK, GRAPH } from "@/lib/chartTokens";
import { table, td, tdNum, th } from "@/ui";

/** The width of an element, kept current. 0 until it is measured. */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const take = () => setW(Math.round(el.clientWidth));
    take();
    const watch = new ResizeObserver(take);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, w];
}

export interface TipState {
  x: number;
  y: number;
  title: string;
  body?: string;
}

/** One hover/focus tooltip for a chart: the name and its dollars. Marks call `show` on pointer-move and focus, `hide` on leave and blur. */
export function useTip() {
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<TipState | null>(null);
  const showAt = useCallback((clientX: number, clientY: number, title: string, body?: string) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    setTip({ x: clientX - r.left, y: clientY - r.top, title, body });
  }, []);
  const onPointer = (title: string, body?: string) => (e: React.PointerEvent) => showAt(e.clientX, e.clientY, title, body);
  const onFocus = (title: string, body?: string) => (e: React.FocusEvent<Element>) => {
    const r = (e.currentTarget as Element).getBoundingClientRect();
    showAt(r.left + r.width / 2, r.top + Math.min(r.height / 2, 24), title, body);
  };
  const hide = useCallback(() => setTip(null), []);
  const marks = (title: string, body?: string) => ({
    tabIndex: 0,
    onPointerMove: onPointer(title, body),
    onPointerLeave: hide,
    onFocus: onFocus(title, body),
    onBlur: hide,
  });
  const node = tip ? <TipCard tip={tip} width={box.current?.clientWidth ?? 0} /> : null;
  return { box, node, marks };
}

function TipCard({ tip, width }: { tip: TipState; width: number }) {
  const left = Math.max(8, Math.min(tip.x + 12, Math.max(8, width - 200)));
  const style: CSSProperties = {
    left,
    top: Math.max(0, tip.y - 44),
    background: CHART_INK.tooltipBg,
    color: CHART_INK.tooltipInk,
    boxShadow: `0 0 0 1px ${CHART_INK.tooltipLine}, ${CHART_INK.tooltipShadow}`,
  };
  return (
    <div role="tooltip" className="pointer-events-none absolute z-20 max-w-[220px] rounded-control px-3 py-2 text-micro" style={style}>
      <div className="font-medium">{tip.title}</div>
      {tip.body ? <div className="fig mt-0.5 opacity-80">{tip.body}</div> : null}
    </div>
  );
}

/** Every chart's headline (one computed line that states the finding) and its plain one-line description. */
export function Heading({ headline, description }: { headline: string; description: string }) {
  return (
    <div className="mb-4 flex flex-col gap-1">
      <h3 className="text-title font-medium leading-snug text-foreground" data-testid="picture-headline">{headline}</h3>
      <p className="text-body text-secondary-ink">{description}</p>
    </div>
  );
}

/** A small "View as table" disclosure under a chart, listing the same figures. */
export function AsTable({ caption, head, rows, testId }: { caption: string; head: string[]; rows: ReactNode[][]; testId: string }) {
  return (
    <details className="disclose mt-4 border-t border-brand-line pt-3" data-testid={testId}>
      <summary className="press inline-flex cursor-pointer select-none rounded-control px-1 text-micro font-medium text-secondary-ink hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40">
        View as table
      </summary>
      <div className="mt-2 max-w-full overflow-x-auto">
        <table className={`${table} max-sm:[&_td]:px-2 max-sm:[&_th]:px-2 max-sm:[&_th]:!whitespace-normal max-sm:[&_td]:!whitespace-normal max-sm:[&_td]:!px-1.5 max-sm:[&_th]:!px-1.5`}>
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={h} scope="col" className={`${th} ${i > 0 ? "text-right" : ""}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (j === 0 ? <th key={j} scope="row" className={`${td} text-left font-normal`}>{c}</th> : <td key={j} className={tdNum}>{c}</td>))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** A legend swatch: a small rounded square. */
export function Swatch({ color, ring }: { color: string; ring?: boolean }) {
  return <span aria-hidden className="inline-block h-3.5 w-3.5 flex-none rounded-[3px]" style={{ background: color, boxShadow: ring ? `inset 0 0 0 1px ${GRAPH.under}` : undefined }} />;
}
