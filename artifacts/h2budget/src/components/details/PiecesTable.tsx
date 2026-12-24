import { useState } from "react";
import { td, tdNum, th, cents } from "@/ui";
import type { DetailsPiece, RowsSource } from "./types";
import "./details.css";

/**
 * ⭐ (click-in 2b) The table of a PIECES pop-up: what a balance or a plan figure is made of. Same row height and column
 * heads as the transaction table, drawn by the same frame, so the two pop-ups read as one. A piece is not a
 * transaction: it has no editor, so its row is plain; a piece with rows behind it (`drill`) is a button that opens them.
 * A long name wraps (never cut); the row grows to hold it.
 */
export function PiecesTable({
  pieces,
  labelHead = "Name",
  subHead = "",
  sideHead = "",
  amountHead = "Amount",
  rowPx,
  onDrill,
  onRemoved,
}: {
  pieces: ReadonlyArray<DetailsPiece>;
  labelHead?: string;
  subHead?: string;
  sideHead?: string;
  amountHead?: string;
  rowPx: number;
  onDrill?: (source: RowsSource) => void;
  /** A piece whose action landed: the frame takes it off the list. */
  onRemoved?: (key: string) => void;
}) {
  // Pieces with no dollars at all (a list of rules) draw no amount column of dashes.
  const noAmounts = pieces.length > 0 && pieces.every((p) => p.value == null);
  const actions = pieces.some((p) => p.action);
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <table className="details-rows-in w-full border-collapse" data-testid="details-pieces">
      <thead>
        <tr>
          <th className={`${th} pl-6 ${noAmounts ? "pr-6" : ""}`}>{labelHead}</th>
          <th className={`${th} ${subHead ? "" : "hidden sm:table-cell"}`}>{subHead}</th>
          {sideHead ? <th className={`${th} text-right`}>{sideHead}</th> : null}
          {noAmounts ? null : <th className={`${th} ${actions ? "" : "pr-6"} text-right`}>{amountHead}</th>}
          {actions ? <th className={`${th} pr-4`}><span className="sr-only">Remove</span></th> : null}
        </tr>
      </thead>
      <tbody>
        {pieces.map((p) => (
          <tr key={p.key} className="hover:bg-chrome-hover" style={{ minHeight: rowPx, height: rowPx }} data-testid={`details-piece-${p.key}`}>
            <td className={`${td} w-full min-w-[12rem] !py-1 pl-6 ${noAmounts ? "pr-6" : ""}`}>
              {p.drill && onDrill ? (
                <button
                  type="button"
                  onClick={() => onDrill(p.drill!)}
                  className="press min-w-0 max-w-full whitespace-normal break-words text-left font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40"
                  title={p.label}
                  aria-label={`Show the rows behind ${p.label}`}
                >
                  {p.label}
                </button>
              ) : (
                <span className="block whitespace-normal break-words font-medium leading-snug text-foreground">{p.label}</span>
              )}
              {p.note ? <span className="block break-words text-micro text-secondary-ink">{p.note}</span> : null}
            </td>
            <td className={`${td} whitespace-nowrap !py-1 text-secondary-ink ${subHead ? "" : "hidden sm:table-cell"}`}>{p.sub ?? ""}</td>
            {sideHead ? <td className={`${tdNum} whitespace-nowrap !py-1 text-secondary-ink`}>{p.side == null ? "" : cents(p.side)}</td> : null}
            {noAmounts ? null : (
              <td className={`${tdNum} whitespace-nowrap !py-1 ${actions ? "" : "pr-6"}`} data-testid={`details-piece-amount-${p.key}`}>
                {p.value == null ? "—" : cents(p.value)}
              </td>
            )}
            {actions ? (
              <td className={`${td} !py-1 pr-4 text-right`}>
                {p.action ? (
                  <button
                    type="button"
                    aria-label={p.action.label}
                    title="Remove"
                    disabled={busy === p.key}
                    onClick={() => {
                      setBusy(p.key);
                      void p.action!.run().then(
                        () => onRemoved?.(p.key),
                        () => setBusy(null),
                      );
                    }}
                    className="press inline-flex h-8 w-8 items-center justify-center rounded-full bg-chip-bg text-micro text-foreground hover:bg-chrome-press disabled:opacity-55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40"
                    data-testid={`details-remove-${p.key}`}
                  >
                    ✕
                  </button>
                ) : null}
              </td>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
