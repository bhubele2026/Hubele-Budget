import { td, tdNum, th, cents } from "@/ui";
import type { DetailsPiece } from "./types";
import "./details.css";

/**
 * ⭐ (click-in 2b) The table of a PIECES pop-up: what a balance or a plan figure is made of. Same row height and column
 * heads as the transaction table, drawn by the same frame, so the two pop-ups read as one. A piece is not a
 * transaction: it has no editor, so its row is plain.
 */
export function PiecesTable({
  pieces,
  labelHead = "Name",
  subHead = "",
  amountHead = "Amount",
  rowPx,
}: {
  pieces: ReadonlyArray<DetailsPiece>;
  labelHead?: string;
  subHead?: string;
  amountHead?: string;
  rowPx: number;
}) {
  return (
    <table className="details-rows-in w-full border-collapse" data-testid="details-pieces">
      <thead>
        <tr>
          <th className={`${th} pl-6`}>{labelHead}</th>
          <th className={`${th} ${subHead ? "" : "hidden sm:table-cell"}`}>{subHead}</th>
          <th className={`${th} pr-6 text-right`}>{amountHead}</th>
        </tr>
      </thead>
      <tbody>
        {pieces.map((p) => (
          <tr key={p.key} style={{ height: rowPx }} data-testid={`details-piece-${p.key}`}>
            <td className={`${td} w-full max-w-0 !py-1 pl-6`}>
              <div className="line-clamp-2 whitespace-normal break-words font-medium leading-snug text-foreground" title={p.label}>
                {p.label}
              </div>
            </td>
            <td className={`${td} whitespace-nowrap !py-1 text-secondary-ink`}>{p.sub ?? ""}</td>
            <td className={`${tdNum} whitespace-nowrap !py-1 pr-6`} data-testid={`details-piece-amount-${p.key}`}>
              {cents(p.value)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
