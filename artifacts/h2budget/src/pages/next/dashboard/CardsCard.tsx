// ⭐ STAGE 2: CARDS (lazy chunk: it reads the `features` API module). Shows nothing of its own.
//   owed per card + the owed total : `GET /amex/summary`, "all" cards, this week: the Cards page's own first request
//                                    (same params builder, same key, so the page and this card share one answer)
//   charged this week              : the summary's `purchases.amount` (the server's week total)
//   the week's biggest charges     : the Cards page's own first list (this week, both cards, 100 rows at most),
//                                    ranked by size. A bounded read; never an unbounded pull.
// The spine never carries an amount owed; balances come from the summary, as on the Cards page.
import { useCardNames } from "@/hooks/use-card-names";
import { useMemo } from "react";
import { useListTransactions, getListTransactionsQueryKey } from "@workspace/api-client-react";
import { useGetAmexSummary, getGetAmexSummaryQueryKey } from "@workspace/api-client-react/features";
import { cardLabelOf } from "@/components/cards-parts";
import { displayAmount } from "@/lib/amountDisplay";
import { isCountedSpend } from "@/lib/countedRows";
import { cardsPeriodLabel } from "@/lib/cardsPeriod";
import { scoped, amexSummaryMatches } from "@/lib/queryState";
import { amexFirstParams } from "@/pages/amexQueries";
import { BarRow, Card, barGrid, whole } from "@/ui";
import { GhostDiv } from "@/components/ui/skeleton";
import { Clickable } from "@/components/details/Clickable";
import { useDetails } from "@/components/details/useDetails";
import { amexRowsSource } from "@/components/details/amexRowsSource";
import { piecesSource } from "@/components/details/piecesSource";
import { cardsOwedPieces } from "@/lib/clickIn/spending";
import { nameWithMask } from "@/lib/accountIdentity";
import { GoCard } from "./overviewParts";

/** The mockup lists three charges. */
export const CHARGES_SHOWN = 3;

export default function CardsCard() {
  const first = useMemo(() => amexFirstParams(), []);
  const raw = useGetAmexSummary(first.summary, { query: { queryKey: getGetAmexSummaryQueryKey(first.summary) } });
  const summary = scoped(raw, (s) => amexSummaryMatches(s, first.summary)).data;
  const listQ = useListTransactions(first.list, { query: { queryKey: getListTransactionsQueryKey(first.list) } });

  const cards = useMemo(
    () => [...(summary?.scope.cards ?? [])].sort((a, b) => (b.owed == null ? -1 : Number(b.owed)) - (a.owed == null ? -1 : Number(a.owed))),
    [summary],
  );
  const maxOwed = cards.reduce((m, c) => Math.max(m, c.owed == null ? 0 : Number(c.owed)), 0);

  const cardNames = useCardNames();
  const charges = useMemo(() => {
    const out: Array<{ id: string; name: string; amount: number; date: string; pending: boolean; accountId: string | null }> = [];
    for (const t of listQ.data ?? []) {
      if (t.isTransfer || !isCountedSpend(t)) continue;
      const a = displayAmount(t.amount, null, t.source);
      if (!(a < 0)) continue;
      out.push({ id: t.id, name: cardNames.inLabel(t.displayName || t.description), amount: -a, date: t.occurredOn.slice(0, 10), pending: t.pending === true, accountId: t.plaidAccountId ?? null });
    }
    return out.sort((x, y) => y.amount - x.amount).slice(0, CHARGES_SHOWN);
  }, [listQ.data, cardNames]);
  const maxCharge = charges[0]?.amount ?? 0;

  const period = cardsPeriodLabel("wk", first.summary);
  const owedTotal = summary?.owed.current ?? null;
  const weekTotal = summary?.purchases.amount ?? null;
  // ⭐ Click-in: the week total opens the rows it is made of (the Cards page's own pop-up); a charge opens that transaction.
  const details = useDetails();
  const weekSource = () =>
    amexRowsSource({ accountId: "all", period: first.summary, mode: "wk", bucket: "purchases", ...(summary ? { expectedCount: summary.purchases.count } : {}) });
  const weekCount = summary?.purchases.count ?? 0;
  // ⭐ Click-in 2b: what is owed opens the cards it is made of (each card's balance; the summary's own figures).
  const owedSource = () =>
    piecesSource({
      id: "overview-cards-owed",
      title: "Owed on the cards",
      noun: { one: "card", many: "cards" },
      empty: "No cards.",
      pieces: cardsOwedPieces(cards, owedTotal, cardLabelOf),
      labelHead: "Card",
      amountHead: "Owed",
    });
  const cardById = useMemo(() => new Map(cards.map((c) => [c.accountId, c] as const)), [cards]);

  return (
    <>
    <GoCard href="/amex" label="Cards" className="span-6" data-testid="overview-cards">
      <Card title="Cards" aside={
          owedTotal != null ? (
            <Clickable
              label="Show what is owed on each card"
              onOpen={(el) => details.open(owedSource(), el)}
              onWarm={() => details.warm(owedSource())}
              className="!min-h-0 !min-w-0 -mr-2 px-2"
              data-testid="overview-cards-owed-open"
            >
              owed · {whole(owedTotal)}
            </Clickable>
          ) : (
            "owed · —"
          )
        } className="h-full">
        {summary == null && !raw.isError ? (
          <GhostDiv className="skeleton h-24 w-full rounded-control" aria-busy="true" />
        ) : (
          <div data-testid="overview-cards-owed" className={`body-in ${barGrid}`}>
            {cards.map((c, i) => (
              <BarRow
                key={c.accountId}
                name={cardLabelOf(c)}
                value={c.owed == null ? 0 : Number(c.owed)}
                max={maxOwed}
                amount={whole(c.owed)}
                tone="money"
                index={i}
                shared
                data-testid={`overview-card-${c.accountId}`}
              />
            ))}
          </div>
        )}
        <div className="mt-5 border-t border-brand-line pt-5">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h3 className="text-title font-medium text-foreground">Charged this week</h3>
            <Clickable
              label={`Show the ${weekCount} ${weekCount === 1 ? "charge" : "charges"} this week`}
              onOpen={(el) => details.open(weekSource(), el)}
              onWarm={() => details.warm(weekSource())}
              className="-mr-2 px-2"
              data-testid="overview-cards-week-open"
            >
              <span className="fig text-micro text-secondary-ink" data-testid="overview-cards-week">
                {period} · {whole(weekTotal)}
              </span>
            </Clickable>
          </div>
          <div data-testid="overview-cards-charges" className={`body-in ${barGrid}`}>
            {charges.map((c, i) => (
              <BarRow
                key={c.id}
                name={c.name}
                value={c.amount}
                max={maxCharge}
                amount={whole(c.amount)}
                tone="ink"
                index={i}
                shared
                data-testid={`overview-charge-${c.id}`}
                onClick={() => {
                  const card = c.accountId ? cardById.get(c.accountId) : undefined;
                  details.openTx({
                    id: c.id,
                    date: c.date,
                    name: c.name,
                    amount: String(-c.amount),
                    pending: c.pending,
                    accountLabel: card ? nameWithMask(cardLabelOf(card), card.mask) : "Card",
                  });
                }}
              />
            ))}
          </div>
        </div>
      </Card>
    </GoCard>
    {/* Outside the card: a click inside the pop-up must never reach the card's own "go to Cards". */}
    {details.node}
    </>
  );
}
