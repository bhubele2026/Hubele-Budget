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
> & {
  /** Unique in the list when `id` is not (a split row appears once per part). */
  key?: string;
  /** A labelled line that makes the rows add up. It is not a transaction: no editor. */
  kind?: "adjustment";
};

/**
 * ⭐ (click-in 2 / 2b) A PIECE: one part of a figure that is a balance or a plan number, not a sum of transactions. A few
 * plain words (`label`, an optional `note` line under it, an optional quiet `sub` column) and its amount in dollars
 * (signed). The pieces add up to the figure clicked. `drill` opens the rows behind that piece (a line's charges).
 */
export interface DetailsPiece {
  key: string;
  label: string;
  /** One quiet line under the label ("Due Dec 5", "paid so far"). */
  note?: string;
  /** A quiet second column: "Gone Mar 2028", "Dec 21", "29.99%". */
  sub?: string | null;
  /** Dollars, two decimals (signed). Null: the item has no amount, shown as a dash (never $0.00). */
  value: string | null;
  /** A second figure beside the amount (the plan beside what was paid; what was paid beside the plan). */
  side?: string | null;
  drill?: RowsSource;
  /** (Get it back) One write on this piece (removing a hand mark): a small x at the end of the row. */
  action?: { label: string; run: () => Promise<unknown> };
}

export interface DetailsAnswer {
  /** Dollars, two decimals, the sum of ALL the rows behind the figure. */
  total: string;
  count: number;
  capped: boolean;
  rows: ReadonlyArray<DetailsRow>;
  /** A balance or plan figure's parts; when present the pop-up draws these instead of transaction rows. */
  pieces?: ReadonlyArray<DetailsPiece>;
  /** One short line under the table ("2 charges came in since the look"). */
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
    /** A figure the page already holds opens at once, with no loading frame. */
    initialData?: DetailsAnswer;
  };
  /** The sort chips are for transaction rows; pieces keep the order they were given. */
  pieces?: boolean;
  /** (click-in 2) What the header's big figure is: the dollars (default) or the count (a chip that counts items). */
  figure?: "money" | "count";
  /** (click-in 2) The pop-up this one opened from: a "Back" button returns to it. */
  back?: RowsSource;
  /** The word for the amount column ("Balance", "Amount"); default "Amount". */
  amountHead?: string;
  /** The word for the label column; default "Name". */
  labelHead?: string;
  /** The word for the quiet column; default "" (no column). */
  subHead?: string;
  /** (click-in 2) The word for the side-figure column; none when pieces carry no `side`. */
  sideHead?: string;
  /**
   * (On its way) ONE action on each row ("Not from checking"). `run` resolves when the write has landed; the row then leaves
   * the list in place (the pop-up closes itself when the last row leaves). Absent: rows have no action.
   */
  /** Leave the Category column out of this pop-up (its rows have no category by design). */
  hideCategory?: boolean;
  rowAction?: { label: string; run: (row: DetailsRow) => Promise<unknown> };
}
