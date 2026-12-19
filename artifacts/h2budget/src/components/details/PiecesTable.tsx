import { th, td, tdNum, cents } from "@/ui";
import type { DetailsPiece, RowsSource } from "./types";

/**
 * ⭐ (click-in 2) THE PIECES OF A FIGURE THAT IS NOT A SUM OF TRANSACTIONS (a plan, a balance, a day's weekly total): each piece
 * is named in a few plain words and carries its amount; they add up to the figure. A piece that has rows behind it is a button
 * that opens them (`drill`), and that pop-up has a Back to this one. Lives in the lazy pop-up chunk.
 */
export function PiecesTable({
  pieces,
  columns,
  onDrill,
}: {
  pieces: ReadonlyArray<DetailsPiece>;
  columns: { amount: string; side?: string };
  onDrill: (source: RowsSource) => void;
}) {
  const hasSide = columns.side != null;
  return (
    <table className="details-rows-in w-full border-collapse" data-testid="details-pieces">
      <thead>
        <tr>
          <th className={`${th} pl-6`}>Item</th>
          {hasSide ? <th className={`${th} text-right`}>{columns.side}</th> : null}
          <th className={`${th} pr-6 text-right`}>{columns.amount}</th>
        </tr>
      </thead>
      <tbody>
        {pieces.map((p) => (
          <tr key={p.id} className="hover:bg-chrome-hover" style={{ height: 44 }} data-testid={`details-piece-${p.id}`}>
            <td className={`${td} w-full min-w-[12rem] !py-1 pl-6`}>
              {p.drill ? (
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
                <span className="block break-words font-medium text-foreground">
                  {p.label}
                </span>
              )}
              {p.note ? <span className="block break-words text-micro text-secondary-ink">{p.note}</span> : null}
            </td>
            {hasSide ? <td className={`${tdNum} whitespace-nowrap !py-1 text-secondary-ink`}>{p.side == null ? "" : cents(p.side)}</td> : null}
            <td className={`${tdNum} whitespace-nowrap !py-1 pr-6`} data-testid={`details-piece-amount-${p.id}`}>
              {p.amount == null ? "—" : cents(p.amount)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
