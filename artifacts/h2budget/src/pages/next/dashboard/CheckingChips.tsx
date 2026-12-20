import { lazy, Suspense, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { offAmount, type MatchResult as BankMatch } from "@/lib/bankMatches";
import { shortDateOfInstant } from "@/lib/dates";
import { Chip, whole } from "@/ui";
import { cn } from "@/lib/utils";

// "Why this number?" (the existing pop-up, its own chunk) opens from the matches chip; the chunk is fetched on hover or focus.
const importWhy = () => import("@/components/bank-balance-why");
const BankBalanceWhy = lazy(() => importWhy().then((m) => ({ default: m.BankBalanceWhy })));

/** The matches chip as a button: the first press mounts the pop-up, open, on it. Same button and words as the Reconcile hero's. */
function MatchesWhy({ children, extra }: { children: ReactNode; extra: ReactNode }) {
  const [opened, setOpened] = useState(false);
  const button = (
    <button
      type="button"
      className="press shrink-0 rounded-full text-left hover:ring-2 hover:ring-hero-ink/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hero-ink/70"
      aria-label="Why this number?"
      data-testid="overview-matches-open"
      onPointerEnter={() => void importWhy()}
      onFocus={() => void importWhy()}
      onClick={opened ? undefined : () => setOpened(true)}
    >
      {children}
    </button>
  );
  return opened ? (
    <Suspense fallback={button}>
      <BankBalanceWhy defaultOpen trigger={button} extra={extra} />
    </Suspense>
  ) : (
    button
  );
}

const earlierWords = (h: NonNullable<BankMatch["history"]>) => `Earlier check${h.checkedAt ? ` ${shortDateOfInstant(h.checkedAt)}` : ""}: off ${offAmount(h.difference)}`;

/**
 * ⭐ THE CHECKING TILE'S CHIPS: always ONE line. The row measures itself before paint; when the chips do not all fit, the earlier
 * check leaves first, then the payday, and both go into the pop-up the matches chip opens (the earlier check is always there when
 * there is one). A chip is never shown and then taken away: the row re-decides in the same frame as the change that needed it
 * (a layout effect, and the row's own size and content watched with `ResizeObserver` / `MutationObserver`, flushed before paint).
 */
export function CheckingChips({
  match,
  onItsWay,
  low,
  payday,
}: {
  match: BankMatch | null;
  /** The lazy "On its way" chip, mounted by the caller. */
  onItsWay: ReactNode;
  low: { value: number; day: string } | null;
  payday: string | null;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const widths = useRef<Record<string, number>>({});
  const [gone, setGone] = useState(0);
  const goneRef = useRef(0);
  goneRef.current = gone;

  // What may leave, in the order it leaves. Nothing leaves when there is no matches chip to hold it.
  const leavers: Array<"history" | "payday"> = [];
  if (match?.history) leavers.push("history");
  if (match && payday) leavers.push("payday");
  const leaversKey = leavers.join();
  const out = (k: "history" | "payday") => leavers.indexOf(k) >= 0 && leavers.indexOf(k) < gone;

  const fit = (sync: boolean) => {
    const el = rowRef.current;
    if (!el) return;
    const room = el.clientWidth;
    if (room <= 0) return; // not laid out (hidden): nothing to decide
    const kids = [...el.children].filter((c) => (c as HTMLElement).offsetWidth > 0) as HTMLElement[];
    const gap = parseFloat(getComputedStyle(el).columnGap) || 8;
    const need = kids.reduce((s, k) => s + k.offsetWidth, 0) + gap * Math.max(0, kids.length - 1);
    const n = goneRef.current;
    const set = (v: number) => (sync ? flushSync(() => setGone(v)) : setGone(v));
    if (need > room + 0.5 && n < leavers.length) {
      const next = leavers[n]!;
      const node = el.querySelector<HTMLElement>(`[data-leaver="${next}"]`);
      if (node) widths.current[next] = node.offsetWidth;
      set(n + 1);
    } else if (n > 0 && need <= room) {
      const back = leavers[n - 1]!;
      if (need + (widths.current[back] ?? Infinity) + gap <= room) set(n - 1);
    }
  };
  const fitRef = useRef(fit);
  fitRef.current = fit;

  useLayoutEffect(() => {
    // A new set of chips has new widths: start from the full row again.
    widths.current = {};
    goneRef.current = 0;
    setGone(0);
  }, [leaversKey, match?.state, match?.history?.checkedAt, payday]);

  // Before paint, after every render (the chain of leavers settles in one commit); and whenever the row's size or its content changes later.
  useLayoutEffect(() => fit(false));
  useLayoutEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    const run = () => fitRef.current(true);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(run);
    ro?.observe(el);
    const mo = typeof MutationObserver === "undefined" ? null : new MutationObserver(run);
    mo?.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      ro?.disconnect();
      mo?.disconnect();
    };
  }, []);

  const extra =
    match?.history || (payday && out("payday")) ? (
      <>
        {match?.history ? <span data-testid="overview-check-history-why">{earlierWords(match.history)}</span> : null}
        {payday && out("payday") ? <span data-testid="overview-payday-why">Payday {payday}</span> : null}
      </>
    ) : null;

  const chip =
    match?.state === "matches" ? (
      <Chip tone="good" data-testid="overview-matches">Matches bank</Chip>
    ) : match?.state === "off" ? (
      <Chip tone="bad" data-testid="overview-matches">Off {offAmount(match.difference)}</Chip>
    ) : match ? (
      <Chip data-testid="overview-matches">Not checked</Chip>
    ) : null;

  return (
    <div
      ref={rowRef}
      className={cn("mt-3 flex min-h-7 flex-nowrap gap-2 whitespace-nowrap [&>*]:shrink-0")}
      data-testid="overview-checking-chips"
      data-chip-row=""
    >
      {chip ? <MatchesWhy extra={extra}>{chip}</MatchesWhy> : null}
      {onItsWay}
      {match?.history && !out("history") ? (
        <span className="self-center text-micro text-hero-ink" data-leaver="history" data-testid="overview-check-history">
          {earlierWords(match.history)}
        </span>
      ) : null}
      {low ? <Chip tone={low.value < 0 ? "bad" : "plain"} data-testid="overview-low">Low {whole(low.value)} · {low.day}</Chip> : null}
      {payday && !out("payday") ? (
        <span className="inline-flex" data-leaver="payday">
          <Chip data-testid="overview-payday">Payday {payday}</Chip>
        </span>
      ) : null}
    </div>
  );
}
