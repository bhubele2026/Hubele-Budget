import type { QueryKey } from "@tanstack/react-query";
import type { AmexSummaryRow } from "@workspace/api-client-react/features";

/**
 * ⭐ CLICK-IN (stage 1). One pop-up opens the rows behind any figure. A page plugs a figure in by handing the pop-up a
 * ROWS SOURCE: a title, and a query whose answer is `{ total, count, capped, rows }`. Nothing else: the pop-up draws
 * the table, the footer ("N rows · $total"), the cap wording, the sort and the row editor.
 *
 * The contract a source keeps (and its server endpoint tests, to the cent): `total` and `count` are for ALL the rows
 * behind the figure, `rows` are the largest of them, so `sum(rows) == total` unless `capped`.
 */
export type DetailsRow = Pick<
  AmexSummaryRow,
  "id" | "date" | "name" | "accountName" | "mask" | "categoryName" | "pending" | "amount"
>;

/**
 * ⭐ (click-in 2b) A PIECE: one part of a figure that is a balance or a plan number, not a sum of transactions. A few plain
 * words (`label`, an optional quiet `sub`) and its amount in dollars (signed). The pieces add up to the figure clicked.
 */
export interface DetailsPiece {
  key: string;
  label: string;
  /** A quiet second line or column: "Gone Mar 2028", "Dec 21", "29.99%". */
  sub?: string | null;
  /** Dollars, two decimals (signed: money out is negative). */
  value: string;
}

export interface DetailsAnswer {
  /** Dollars, two decimals, the sum of ALL the rows behind the figure. */
  total: string;
  count: number;
  capped: boolean;
  rows: ReadonlyArray<DetailsRow>;
  /** (click-in 2b) A balance or plan figure's parts; when present the pop-up draws these instead of transaction rows. */
  pieces?: ReadonlyArray<DetailsPiece>;
  /** (click-in 2b) One short line under the table ("2 charges came in since the look"). */
  note?: string | null;
}

export interface RowsSource {
  /** Stable identity of the figure (a re-click of the same figure reuses the open pop-up's answer). */
  id: string;
  /** What was clicked, in plain words: "Charged this week", "Charged Thursday, Dec 17". */
  title: string;
  /** What one row is called beside the count ("charge" → "37 charges"). */
  noun: { one: string; many: string };
  /** The empty state, e.g. "Nothing on this day." */
  empty: string;
  /** The row editor shows an amount with its own sign: -1 for money spent (a charge), 1 for money in (a payment, a refund). */
  rowSign: 1 | -1;
  /** How many rows the figure said it has, when the clicker knows: the frame reserves exactly that height before the rows land. */
  expectedCount?: number;
  /** The one query behind the figure (a react-query options object). */
  query: {
    queryKey: QueryKey;
    queryFn: () => Promise<DetailsAnswer>;
    staleTime?: number;
    gcTime?: number;
    /** (click-in 2b) A figure the page already holds opens at once, with no loading frame. */
    initialData?: DetailsAnswer;
  };
  /** (click-in 2b) The sort chips are for transaction rows; pieces keep the order they were given. */
  pieces?: boolean;
  /** (click-in 2b) The word for the amount column ("Balance", "Amount"); default "Amount". */
  amountHead?: string;
  /** (click-in 2b) The word for the label column; default "Name". */
  labelHead?: string;
  /** (click-in 2b) The word for the quiet column; default "" (no column). */
  subHead?: string;
}
