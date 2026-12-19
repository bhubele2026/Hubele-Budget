import type { EnvelopeRow } from "@/lib/envelopeOver";
import { piecesSource } from "@/components/details/piecesSource";
import { monthWord } from "@/pages/budget/monthMath";
import { cardsOwedPieces, overLineBreakdown, overLinesPieces } from "./spending";
import { debtBalancePieces, payoffOrderPieces } from "./debt";

/**
 * (click-in 2b) The pop-up sources the Overview's cards open. One module the cards load on hover or click, so the landing path
 * carries only the buttons and none of the piece builders.
 */
type Owed = Parameters<typeof cardsOwedPieces>;
type Balances = Parameters<typeof debtBalancePieces>;
type Order = Parameters<typeof payoffOrderPieces>;

export function owedSource(...[cards, total, labelOf]: Owed) {
  return piecesSource({
    id: "overview-cards-owed",
    title: "Owed on the cards",
    noun: { one: "card", many: "cards" },
    empty: "No cards.",
    pieces: cardsOwedPieces(cards, total, labelOf),
    labelHead: "Card",
    amountHead: "Owed",
  });
}

export function overListSource(month: string, rows: readonly EnvelopeRow[], nameOf: (n: string) => string) {
  return piecesSource({
    id: `overview-over-${month}`,
    title: `Over budget in ${monthWord(month, "long")}`,
    noun: { one: "line", many: "lines" },
    empty: "Nothing over.",
    pieces: overLinesPieces(rows, nameOf),
    labelHead: "Line",
    subHead: "Spent of planned",
    amountHead: "Over",
  });
}

export function overLineSource(month: string, r: EnvelopeRow, nameOf: (n: string) => string) {
  return piecesSource({
    id: `overview-over-line-${month}-${r.id}`,
    title: `${nameOf(r.name)}, over`,
    noun: { one: "part", many: "parts" },
    empty: "Nothing over.",
    pieces: overLineBreakdown(r),
    labelHead: "Part",
  });
}

export function debtLeftSource(...[debts, nameOf]: Balances) {
  return piecesSource({
    id: "debt-left",
    title: "What is left, by debt",
    noun: { one: "debt", many: "debts" },
    empty: "Nothing left.",
    pieces: debtBalancePieces(debts, nameOf),
    labelHead: "Debt",
    subHead: "Rate",
    amountHead: "Left",
  });
}

export function debtOrderSource(weekly: boolean, ...[debts, ids, goneOn, nameOf]: Order) {
  return piecesSource({
    id: `debt-order-${weekly ? "w" : "m"}`,
    title: "The payoff order",
    noun: { one: "debt", many: "debts" },
    empty: "Nothing left.",
    pieces: payoffOrderPieces(debts, ids, goneOn, nameOf),
    labelHead: "Debt",
    subHead: "Gone",
    amountHead: "Left now",
  });
}
