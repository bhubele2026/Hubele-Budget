import type { GetItBack } from "@workspace/api-client-react/features";
import { Card } from "@/ui";
import { cardOf, listSource, rateWords, rowsSource, type CardId } from "./model";
import { Bones, CardChip, Fig } from "./parts";

export function WhichCard({ data, ids }: { data: GetItBack | undefined; ids: Map<string, CardId> }) {
  const label = (k: string) => cardOf(ids, k).label;
  return (
    <Card title="Which card for what" data-testid="gib-which">
      {!data ? (
        <Bones rows={6} height={40} />
      ) : data.whichCard.length === 0 ? (
        <p className="py-4 text-body text-secondary-ink body-in">No card picks yet.</p>
      ) : (
        <ul className="body-in">
          {data.whichCard.map((w) => {
            const source = () =>
              w.earnRef
                ? rowsSource({ rowKey: `earn:${w.earnRef}`, year: data.year, title: w.label, cardLabel: label, amountHead: "Earned" })
                : listSource({
                    id: `which-${w.ref}`,
                    title: w.label,
                    one: "card",
                    many: "cards",
                    empty: "No card.",
                    pieces: [{ key: w.cardKey, label: label(w.cardKey), sub: rateWords(w.rate, w.rewardKind), value: null }],
                    subHead: "Rate",
                    figure: "count",
                  });
            return (
              <li key={w.ref} className="border-t border-brand-line first:border-t-0">
                <Fig label={`Show the rows for ${w.label}`} source={source} className="grid w-full grid-cols-[minmax(0,1fr)_3.5rem] items-center justify-start gap-x-3 gap-y-1 px-1 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,9rem)_3.5rem]" data-testid={`gib-which-${w.ref}`}>
                  <span className="truncate text-body text-foreground" title={w.label}>
                    {w.label}
                  </span>
                  <span className="col-start-1 row-start-2 flex min-w-0 sm:col-start-2 sm:row-start-1">
                    <CardChip card={cardOf(ids, w.cardKey)} />
                  </span>
                  <span className="fig col-start-2 row-span-2 row-start-1 text-right text-title sm:col-start-3 sm:row-span-1 font-medium text-foreground">{rateWords(w.rate, w.rewardKind)}</span>
                </Fig>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
