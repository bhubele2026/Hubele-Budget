// (Watch: card plan) "CARD PLAN": the day's report on whether the household is following its own card plan. Four short
// lists (Broken, Coming up, Followed, Cannot see), each line fixed wording computed on the server from the household's
// rules and its stored rows. A line with rows behind it opens them (`GET /watch/card-plan/rows`). Hidden until the
// household has loaded rules.
import { useGetWatchCardPlan, type CardPlanLine } from "@workspace/api-client-react/features";
import { Card, Label } from "@/ui";
import { Clickable } from "@/components/details/Clickable";
import { useDetails } from "@/components/details/useDetails";
import { cardPlanRowsSource } from "@/components/details/cardPlanRowsSource";

const MIN = 60_000;
// `placeholderData` keeps the last answer on screen through a refetch, so the card's frame never leaves and "This week" never moves.
const PLAN_CACHE = { staleTime: 2 * MIN, gcTime: 30 * MIN, placeholderData: (prev: unknown) => prev } as const;

export default function CardPlan() {
  const q = useGetWatchCardPlan({ query: PLAN_CACHE as never });
  const details = useDetails();
  const data = q.data;
  if (!data || !data.hasRules) return null;
  const { report } = data;
  const source = (l: CardPlanLine) => cardPlanRowsSource({ title: l.text.split(":")[0] ?? "Rows", ids: l.txnIds });
  const section = (title: string, lines: CardPlanLine[], id: string) => (
    <section className="min-w-0" data-testid={`card-plan-${id}`}>
      <Label>{title}</Label>
      {lines.length === 0 ? (
        <div className="py-1 text-body text-secondary-ink">None.</div>
      ) : (
        <ul>
          {lines.map((l) => (
            <li key={l.key} className="flex items-baseline justify-between gap-3 border-b border-brand-line py-2 text-body text-foreground last:border-b-0" data-testid={`card-plan-line-${l.key}`}>
              <span className="min-w-0">{l.text}</span>
              {l.txnIds.length > 0 ? (
                <Clickable
                  label={`Show the ${l.txnIds.length} ${l.txnIds.length === 1 ? "row" : "rows"} behind this line`}
                  onOpen={(el) => details.open(source(l), el)}
                  onWarm={() => details.warm(source(l))}
                  className="!min-h-0 !min-w-0 shrink-0 px-1.5 text-label text-secondary-ink"
                  data-testid={`card-plan-open-${l.key}`}
                >
                  {l.txnIds.length} {l.txnIds.length === 1 ? "row" : "rows"}
                </Clickable>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
  return (
    <Card title="Card plan" aside={report.broken.length > 0 ? `${report.broken.length} broken` : "On plan"} className="span-12" data-testid="watch-card-plan">
      <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
        {section("Broken", report.broken, "broken")}
        {section("Coming up", report.comingUp, "coming")}
        {section("Followed", report.followed, "followed")}
        {section("Cannot see", report.cannotSee, "cannot")}
      </div>
      {details.node}
    </Card>
  );
}
