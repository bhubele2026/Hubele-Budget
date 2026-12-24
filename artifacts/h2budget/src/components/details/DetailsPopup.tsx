import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { GhostDiv } from "@/components/ui/skeleton";
import { TxDrawer, type DrawerRow } from "@/pages/banking/TxDrawer";
import { PiecesTable } from "./PiecesTable";
import { ChoiceChips, Chip, cents, td, tdNum, th, whole } from "@/ui";
import { cn } from "@/lib/utils";
import { shortDate } from "@/lib/dates";
import { nameWithMask } from "@/lib/accountIdentity";
import type { DetailsRow, RowsSource } from "./types";
import "./details.css";

/** A row of the table: 36–40 px (CLAUDE.md "compact transaction tables"). */
const ROW_PX = 38;
/** What a piece's note line adds to its row. */
const NOTE_PX = 8;
/** The table never grows past this many rows' height; more rows scroll inside the frame. */
const MAX_ROWS = 10;
/** The rows reserved when the clicker did not say how many there would be. */
const DEFAULT_ROWS = 6;

type Sort = "amount" | "date";

const SORTS: ReadonlyArray<{ value: Sort; label: string }> = [
  { value: "amount", label: "Largest first" },
  { value: "date", label: "By date" },
];

/**
 * ⭐ THE ONE CLICK-IN POP-UP (lazy chunk; `useDetails` mounts it). Title in plain words, the figure and its count, a
 * compact table of the rows behind it, and a footer — "N rows · $total" — that is the figure clicked, to the cent. The
 * frame opens at its final size at once; the rows fade in inside it. A row opens the transaction editor over the
 * pop-up; a saved edit refreshes the pop-up and the card through the central write invalidation (the rows source's key
 * is in `mutationInvalidation.ts`), never by hand.
 */
export default function DetailsPopup({
  source,
  open,
  onOpenChange,
  returnFocusTo,
  onSwap,
}: {
  source: RowsSource;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocusTo: HTMLElement | null;
  /** (click-in 2) A piece's rows, or Back: the same frame shows the other list. */
  onSwap?: (source: RowsSource) => void;
}) {
  const q = useQuery({ ...source.query, enabled: open });
  const data = q.data;
  const [sort, setSort] = useState<Sort>("amount");
  const [opened, setOpened] = useState<DrawerRow | null>(null);
  // (On its way) Rows whose action has landed leave the list at once; the refetch then agrees. `busy`: an action in flight.
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const action = source.rowAction;
  const pieces = source.pieces === true;
  const moneyFigure = source.figure !== "count";
  // The frame stays when a piece opens its rows (or Back): only the list changes, so the order starts fresh.
  useEffect(() => {
    setSort("amount");
    setGone(new Set());
    setBusy(new Set());
  }, [source.id]);
  // Moving into a piece (or Back) swaps the list under the focused button: keyboard focus goes to the pop-up's heading, never to the page.
  const titleRef = useRef<HTMLHeadingElement>(null);
  const firstSource = useRef(source.id);
  useEffect(() => {
    if (firstSource.current === source.id) return;
    firstSource.current = source.id;
    titleRef.current?.focus();
  }, [source.id]);
  // A hidden row the server no longer returns is forgotten (so a payment held again later shows again).
  useEffect(() => {
    setGone((g) => {
      if (g.size === 0) return g;
      const live = new Set((data?.rows ?? []).map((r) => r.key ?? r.id));
      const next = new Set([...g].filter((k) => live.has(k)));
      return next.size === g.size ? g : next;
    });
  }, [data]);
  const reserved = Math.min(Math.max(source.expectedCount ?? DEFAULT_ROWS, 1), MAX_ROWS);
  const rows = useMemo(() => {
    const list = (data?.rows ?? []).filter((r) => !gone.has(r.key ?? r.id)); // an answer with no rows is the empty state, never a crash
    // `rows` arrive largest first (ties newest first): "by date" is newest first, the larger first within a day.
    if (sort === "date") list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : Number(b.amount) - Number(a.amount)));
    return list;
  }, [data, sort, gone]);
  const act = (row: DetailsRow) => {
    if (!action) return;
    const k = row.key ?? row.id;
    setBusy((b) => new Set(b).add(k));
    void action.run(row).then(
      () => {
        setGone((g) => new Set(g).add(k));
        setBusy((b) => {
          const n = new Set(b);
          n.delete(k);
          return n;
        });
        // The last row leaving closes the pop-up by its own glide.
        if ((data?.rows ?? []).every((r) => r === row || gone.has(r.key ?? r.id))) onOpenChange(false);
      },
      () => {
        // A failed write leaves the row where it is; the button is pressable again.
        setBusy((b) => {
          const n = new Set(b);
          n.delete(k);
          return n;
        });
      },
    );
  };
  // (Get it back) A piece removed by its own button leaves at once, and its count with it.
  const shownPieces = data?.pieces?.filter((p) => !gone.has(p.key));
  const removed = (data?.pieces?.length ?? 0) - (shownPieces?.length ?? 0);
  // The frame's table height: what the clicker said, then what really came; the two agree unless the ledger moved.
  const listLength = data ? (shownPieces ? shownPieces.length : rows.length) : 0;
  const shownRows = data ? Math.min(Math.max(listLength, 1), MAX_ROWS) : reserved;
  // A piece with a second line under its name stands taller than a plain row.
  const notedRows = data?.pieces?.slice(0, MAX_ROWS).filter((p) => p.note).length ?? 0;
  const bodyHeight = shownRows * ROW_PX + ROW_PX + notedRows * NOTE_PX; // + the column heads
  const noun = (n: number) => (n === 1 ? source.noun.one : source.noun.many);
  // The row editor is a sheet on top: while it is up the pop-up keeps its place behind it.
  const keepOpen = opened != null;

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => (keepOpen ? undefined : onOpenChange(o))}>
        <DialogContent
          data-testid="details-popup"
          className="flex w-[calc(100vw-2rem)] max-w-4xl flex-col gap-0 overflow-hidden p-0"
          onCloseAutoFocus={(e) => {
            // Focus goes back to the figure that opened this, not to the page's top.
            if (returnFocusTo?.isConnected) {
              e.preventDefault();
              returnFocusTo.focus();
            }
          }}
        >
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-6 pb-4 pr-14 pt-6">
            <div className="min-w-0">
              {source.back && onSwap ? (
                <button type="button" onClick={() => onSwap(source.back!)} className="press mb-1 block rounded-control text-micro font-medium text-brand-navy hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40" data-testid="details-back">
                  ‹ Back to {source.back.title}
                </button>
              ) : null}
              <DialogTitle ref={titleRef} tabIndex={-1} className="outline-none" data-testid="details-title">{source.title}</DialogTitle>
              <DialogDescription asChild>
                <div className="mt-2 flex items-baseline gap-2.5">
                  <span className="fig text-medium font-medium tracking-figure text-foreground" data-testid="details-figure">
                    {data ? (moneyFigure ? whole(data.total) : String(data.count - removed)) : <span className="inline-block h-7 w-24 align-middle skeleton" aria-hidden />}
                  </span>
                  {data ? (
                    <span className="fig text-label text-secondary-ink fade-swap" data-testid="details-count">{moneyFigure ? `${data.count - removed} ${noun(data.count - removed)}` : noun(data.count - removed)}</span>
                  ) : null}
                </div>
              </DialogDescription>
            </div>
            {pieces ? null : <ChoiceChips<Sort> ariaLabel="Order" options={SORTS} value={sort} onChange={setSort} />}
          </div>

          <div className="relative overflow-y-auto border-t border-brand-line" style={{ height: bodyHeight, maxHeight: "min(60vh, 28rem)" }} data-testid="details-body">
            {data ? (
              listLength === 0 ? (
                <p className="px-6 py-8 text-center text-body text-neutral-600" data-testid="details-empty">
                  {source.empty}
                </p>
              ) : data.pieces ? (
                <PiecesTable
                  pieces={shownPieces ?? []}
                  onRemoved={(key) => setGone((g) => new Set(g).add(key))}
                  labelHead={source.labelHead}
                  subHead={source.subHead}
                  sideHead={source.sideHead}
                  amountHead={source.amountHead}
                  rowPx={ROW_PX}
                  onDrill={(next) => onSwap?.(next.back ? next : { ...next, back: source })}
                />
              ) : (
                <table className="details-rows-in w-full border-collapse" data-testid="details-table">
                  <thead>
                    <tr>
                      <th className={`${th} pl-6`}>Date</th>
                      <th className={th}>Name</th>
                      <th className={`${th} hidden sm:table-cell`} data-testid="details-account-head">{rows.some((r) => r.kind !== "adjustment" && isBankAccount(r.accountName)) ? "Account" : "Card"}</th>
                      {source.hideCategory ? null : <th className={`${th} hidden md:table-cell`}>Category</th>}
                      <th className={cn(th, "text-right", action ? "" : "pr-6")}>Amount</th>
                      {action ? <th className={`${th} pr-6`}><span className="sr-only">{action.label}</span></th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <RowLine key={r.key ?? r.id} row={r} onOpen={() => setOpened(drawerRowOf(r, source))} action={action && r.kind !== "adjustment" ? { label: action.label, busy: busy.has(r.key ?? r.id), onPress: () => act(r) } : undefined} withActionCol={!!action} hideCategory={!!source.hideCategory} />
                    ))}
                  </tbody>
                </table>
              )
            ) : q.isError ? (
              <p className="px-6 py-8 text-center text-body text-neutral-600" role="alert" data-testid="details-error">
                These rows did not load.{" "}
                <button type="button" className="press font-medium text-brand-navy hover:underline" onClick={() => void q.refetch()}>
                  Try again
                </button>
              </p>
            ) : (
              <GhostDiv className="px-6 pt-2" aria-busy="true" data-testid="details-loading">
                {Array.from({ length: reserved }, (_, i) => (
                  <div key={i} className="flex items-center" style={{ height: ROW_PX }}>
                    <div className="skeleton h-3 w-full rounded-full" />
                  </div>
                ))}
              </GhostDiv>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-brand-line px-6 py-3 text-label" data-testid="details-footer">
            <span className="text-secondary-ink" data-testid="details-cap">
              {[data?.capped ? `Showing the largest ${(data.rows ?? []).filter((r) => !r.id.startsWith("adj:")).length} of ${data.count}` : null, data?.note].filter(Boolean).join(" · ")}
            </span>
            {data ? (
              <span className="fig font-medium text-foreground fade-swap" data-testid="details-total">
                {(moneyFigure ? `${data.count} ${data.count === 1 ? "row" : "rows"} · ${cents(data.total)}` : `${data.count} ${noun(data.count)}`)}
              </span>
            ) : <span aria-hidden>{"\u00a0"}</span>}
          </div>
        </DialogContent>
      </Dialog>
      <TxDrawer row={opened} onOpenChange={(o) => !o && setOpened(null)} />
    </>
  );
}

/** A checking or savings account (not a card): when any row is one, the column is "Account", not "Card". */
function isBankAccount(name: string | null | undefined): boolean {
  return /\b(checking|savings)\b/i.test(name ?? "");
}

function drawerRowOf(r: DetailsRow, source: RowsSource): DrawerRow {
  return {
    id: r.id,
    date: r.date,
    name: r.name,
    amount: String(source.rowSign * Number(r.amount)),
    pending: r.pending,
    accountLabel: nameWithMask(r.accountName, r.mask),
  };
}

function RowLine({
  row,
  onOpen,
  action,
  withActionCol = false,
  hideCategory = false,
}: {
  row: DetailsRow;
  onOpen: () => void;
  /** (On its way) The row's one action. */
  action?: { label: string; busy: boolean; onPress: () => void };
  withActionCol?: boolean;
  hideCategory?: boolean;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  if (row.kind === "adjustment") {
    // A labelled line that makes the rows add up: not a transaction, so no editor.
    return (
      <tr style={{ height: ROW_PX }} data-testid={`details-row-${row.key ?? row.id}`}>
        <td className={`${td} !py-1 pl-6`} />
        <td className={`${td} w-full min-w-[12rem] !py-1`}>
          <span className="block break-words text-secondary-ink">{row.name}</span>
        </td>
        <td className={`${td} hidden sm:table-cell`} />
        <td className={`${td} hidden md:table-cell`} />
        <td className={`${tdNum} whitespace-nowrap !py-1 ${withActionCol ? "" : "pr-6"}`} data-testid={`details-amount-${row.key ?? row.id}`}>
          {cents(row.amount)}
        </td>
        {withActionCol ? <td className={`${td} !py-1 pr-6`} /> : null}
      </tr>
    );
  }
  return (
    <tr className="hover:bg-chrome-hover" style={{ height: ROW_PX }} data-testid={`details-row-${row.key ?? row.id}`}>
      <td className={`${td} whitespace-nowrap !py-1 pl-6 text-secondary-ink`}>{shortDate(row.date)}</td>
      <td className={`${td} w-full min-w-[12rem] !py-1`}>
        <div className="flex min-w-0 items-center gap-2">
          {row.id.startsWith("adj:") ? (
            <span className="min-w-0 whitespace-normal break-words text-left font-medium text-secondary-ink" title={row.name}>
              {row.name}
            </span>
          ) : (
          <button
            ref={ref}
            type="button"
            onClick={onOpen}
            className="press min-w-0 whitespace-normal break-words text-left font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40"
            title={row.name}
            aria-label={`Open ${row.name}, ${cents(row.amount)}`}
          >
            {row.name}
          </button>
          )}
          {row.pending ? <Chip className="shrink-0">Pending</Chip> : null}
        </div>
      </td>
      <td className={`${td} hidden whitespace-nowrap !py-1 sm:table-cell`}>
        <Chip>{nameWithMask(row.accountName, row.mask)}</Chip>
      </td>
      {hideCategory ? null : <td className={`${td} hidden whitespace-nowrap !py-1 text-secondary-ink md:table-cell`}>{row.categoryName ?? "Not filed"}</td>}
      <td className={`${tdNum} whitespace-nowrap !py-1 ${withActionCol ? "" : "pr-6"}`} data-testid={`details-amount-${row.key ?? row.id}`}>
        {cents(row.amount)}
      </td>
      {withActionCol ? (
        <td className={`${td} whitespace-nowrap !py-1 pr-6 text-right`}>
          {action ? (
            <button
              type="button"
              className="press rounded-full px-3 py-1 text-label font-medium text-foreground hover:bg-chip-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40 disabled:pointer-events-none disabled:opacity-55"
              onClick={action.onPress}
              disabled={action.busy}
              data-testid={`details-action-${row.key ?? row.id}`}
            >
              {action.label}
            </button>
          ) : null}
        </td>
      ) : null}
    </tr>
  );
}
