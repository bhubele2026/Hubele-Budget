import { lazy, Suspense, useEffect, useState } from "react";
import { lazyWithPreload } from "@/lib/lazyWithPreload";
import { AffordLauncher } from "@/components/afford/AffordLauncher";
import { cn } from "@/lib/utils";
import { ChevronRight } from "lucide-react";
import Tiles, { warmTileNotes } from "./Tiles";
import { usePlaidItemsQ } from "./queries";
import { bankLines } from "./bankState";
import { useSpine } from "@/hooks/useSpine";
import { Fig } from "./tileParts";
import { dayLabel, money } from "./shared";

/** The quiet control beside the morning text: Afford stays one tap away. */
const QUIET = "bg-transparent px-1 text-label font-medium text-brand-navy ring-0 hover:bg-transparent hover:underline";
const QUIET_TEXT =
  "rounded-control text-label font-medium text-brand-navy underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40";

/** The morning text preview (and the request behind it) load on first open only. */
const RecapPreview = lazyWithPreload(() => import("./RecapPreview"));
// (W4) The Amex tile's "Purchases this week": its own chunk.
const AmexWeekCharges = lazy(() => import("./AmexWeekCharges"));
// (SAVINGS) "Use it": the dialog, its hooks and its three lists load when the button is first pressed.
const SavingsPanel = lazy(() => import("./SavingsPanel"));

/**
 * (SAVINGS) The owner's raise, held in checking and hidden from spendable cash. Shown only when the spine names
 * one (it is null otherwise). Balance, the next paycheck's addition, and the one action. It is not for paying
 * cards: the panel it opens pays a charge that already left checking.
 */
export function SavingsRow() {
  const sv = useSpine().data?.savings ?? null;
  const [open, setOpen] = useState(false);
  const [ever, setEver] = useState(false);
  if (!sv) return null;
  const add = Number(sv.perPaycheck);
  const on = dayLabel(sv.nextOn);
  const gap = sv.short != null && Number(sv.short) > 0 ? sv.short : null;
  return (
    <div className="span-12 panel flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3" data-testid="dash-savings">
      <div className="min-w-0 flex-1">
        <h2 className="text-micro font-medium text-neutral-600">
          <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full bg-acct-other align-[0.05em]" />
          {sv.name}
        </h2>
        <Fig big testid="dash-savings-held" value={money(sv.held)} />
        <div className="text-label text-neutral-600" data-testid="dash-savings-line">
          {gap ? <span className="mr-2 font-semibold text-bad-ink">Short {money(gap).replace(/\.00$/, "")}</span> : null}
          {add > 0 && on ? `+${money(sv.perPaycheck).replace(/\.00$/, "")} on ${on}` : null}
        </div>
      </div>
      <button
        type="button"
        data-testid="dash-savings-use"
        className="press min-h-11 rounded-control bg-brand-navy px-4 text-body font-medium text-white hover:bg-brand-navy2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40"
        onClick={() => { setEver(true); setOpen(true); }}
      >
        Use it
      </button>
      {ever ? (
        <Suspense fallback={null}>
          <SavingsPanel goalId={sv.goalId} name={sv.name} held={sv.held} open={open} onOpenChange={setOpen} />
        </Suspense>
      ) : null}
    </div>
  );
}

/** Everything the home page showed before it became four numbers, with the same words. Mounts on first open. */
function MoreBody() {
  const items = usePlaidItemsQ();
  const [recapOpen, setRecapOpen] = useState(false);
  const banks = bankLines(items.data, Date.now());
  return (
    <div className="grid-12 mt-3" data-testid="dash-more-body">
      <SavingsRow />
      <Tiles
        weekCharges={
          <Suspense fallback={null}>
            <AmexWeekCharges />
          </Suspense>
        }
      />
      <div className="span-12">
        {banks.length ? (
          <ul className="flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-label text-neutral-600" data-testid="dash-bank-fresh">
            {banks.map((b) => (
              <li key={b.itemId} data-state={b.state}>
                <span
                  aria-hidden
                  className={cn("mr-1.5 inline-block size-1.5 rounded-full align-middle", b.state === "ok" ? "bg-acct-checking" : b.state === "stale" || b.state === "never" ? "bg-neutral-400" : "bg-bad")}
                />
                <span className="font-medium text-neutral-800">{b.institution}</span>{" "}
                {/* Small alarm words take the rust (--color-bad-ink, 4.6–5.2:1); the dot keeps #e16d3e. */}
                <span className={cn(b.state === "reauth" || b.state === "failed" ? "font-semibold text-bad-ink" : undefined)}>· {b.words}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          <AffordLauncher className={QUIET} />
          <button
            type="button"
            className={QUIET_TEXT}
            aria-expanded={recapOpen}
            aria-controls="dash-recap"
            onClick={() => setRecapOpen((o) => !o)}
            data-testid="dash-recap-toggle"
          >
            {recapOpen ? "Hide morning text" : "Morning text"}
          </button>
          {recapOpen ? (
            <div id="dash-recap" className="mt-2">
              <Suspense fallback={<div className="skeleton h-12 w-full max-w-2xl rounded-control" aria-busy="true" />}>
                <RecapPreview />
              </Suspense>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * ⭐ "MORE" (Home is four numbers, 2026-11-11): a native disclosure, closed by
 * default, holding everything the home page used to open with — the six tiles
 * (`Tiles.tsx`, as it was), each bank's sync line, "Can we afford something?"
 * and the morning text. Nothing was dropped and no word changed; it is one tap
 * further away. (Home says less, 2026-11-11) Its summary names what is inside,
 * "Accounts, allowances and tools", and the body slides open (`.disclose`,
 * off for reduced motion). Its own lazy chunk (the six tiles left the open path), and the
 * contents mount, and ask for what they read, only once it is first opened.
 */
export default function MoreDrawer() {
  const [ever, setEver] = useState(false);
  // The tiles' small lazy notes, fetched while the drawer is still closed, so the first opening lands at its
  // final height (code only; nothing inside asks for data until it opens).
  useEffect(() => warmTileNotes(), []);
  return (
    <details
      className="disclose group/more span-12"
      data-testid="dash-more"
      onToggle={(e) => {
        if (e.currentTarget.open) setEver(true);
      }}
    >
      {/* (2026-11-12) A clearly labelled, full-width row — easy to find and reach — that opens to the tiles. */}
      <summary
        className="press flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-card border border-brand-line bg-white px-4 text-body font-medium text-foreground hover:bg-brand-tint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40 [&::-webkit-details-marker]:hidden"
        data-testid="dash-more-summary"
      >
        <ChevronRight aria-hidden className="size-4 shrink-0 text-neutral-500 transition-transform group-open/more:rotate-90" />
        Accounts, allowances and tools
      </summary>
      {ever ? <MoreBody /> : null}
    </details>
  );
}
