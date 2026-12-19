// ⭐ (Watch W7) "LAST WEEK": the Sunday review of the last full week (Sunday to Saturday), small, on the Watch page after
// "This week". Each weekly line's spent against its amount, the week total, the debt change, the wins the data shows
// (or "No wins") and the one plan line for next week. Everything is the stored review (`GET /watch/review`): no figure is
// computed here, no chart library is loaded (the bars are CSS). Hidden until the first review exists.
import { useGetWatchReview } from "@workspace/api-client-react/features";
import { shortDate } from "@/lib/dates";
import { Card, GrowFill, Label, whole } from "@/ui";
import { debtWords, planWords, winWords } from "./weekReviewView";
import { Clickable } from "@/components/details/Clickable";
import { useDetails } from "@/components/details/useDetails";
import { watchWeekRowsSource } from "@/components/details/watchRowsSource";

const MIN = 60_000;
const REVIEW_CACHE = { staleTime: 10 * MIN, gcTime: 60 * MIN } as const;

export default function WeekReview() {
  const q = useGetWatchReview({ query: REVIEW_CACHE as never });
  const r = q.data?.review ?? null;
  // ⭐ Click-in 2b: the week's total, and each line's spend, open the charges the stored review was made from (`GET /watch/week-rows`,
  // the review's own week; a line is asked for by its place in the stored review).
  const details = useDetails();
  if (!r) return null;
  const source = (title: string, figure: number, reviewLine: string) => watchWeekRowsSource({ title, start: r.weekStart, end: r.weekEnd, figure, reviewLine });
  const over = r.total ? r.total.spent > r.total.amount : false;
  const debt = debtWords(r);
  return (
    <Card
      title="Last week"
      aside={
        r.total ? (
          <>
            <Clickable
              label={`Show the charges behind the ${whole(r.total.spent)} spent last week`}
              onOpen={(el) => details.open(source("Spent last week", r.total!.spent, "all"), el)}
              onWarm={() => details.warm(source("Spent last week", r.total!.spent, "all"))}
              className="!min-h-0 !min-w-0 -mr-1 px-1.5"
              data-testid="watch-review-total-open"
            >
              {whole(r.total.spent)}
            </Clickable>{" "}
            of {whole(r.total.amount)}
          </>
        ) : undefined
      }
      className="span-12"
      data-testid="watch-review"
    >
      <div className="mb-3 text-micro text-secondary-ink" data-testid="watch-review-range">
        {shortDate(r.weekStart)} to {shortDate(r.weekEnd)}
        {r.total ? (over ? ` · ${whole(r.total.spent - r.total.amount)} over` : ` · ${whole(r.total.amount - r.total.spent)} under`) : ""}
      </div>
      {r.lines.length > 0 ? (
        <ul className="grid gap-x-8 gap-y-3 md:grid-cols-2" data-testid="watch-review-lines">
          {r.lines.map((l, i) => {
            const pct = l.amount > 0 ? Math.min(100, (l.spent / l.amount) * 100) : l.spent > 0 ? 100 : 0;
            const isOver = l.spent > l.amount;
            return (
              <li key={`${l.name}-${i}`} data-testid={`watch-review-line-${i}`}>
                <div className="flex items-baseline justify-between gap-3 text-body">
                  <span className="min-w-0 truncate text-foreground">{l.name}</span>
                  <span className={`fig shrink-0 text-label ${isOver ? "text-bad" : "text-secondary-ink"}`}>
                    <Clickable
                      label={`Show the charges behind ${l.name}, ${whole(l.spent)} last week`}
                      onOpen={(el) => details.open(source(`${l.name}, last week`, l.spent, String(i)), el)}
                      onWarm={() => details.warm(source(`${l.name}, last week`, l.spent, String(i)))}
                      className="!min-h-0 !min-w-0 -mr-0.5 inline-flex px-1"
                      data-testid={`watch-review-line-open-${i}`}
                    >
                      {whole(l.spent)}
                    </Clickable>{" "}
                    of {whole(l.amount)}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full rounded-full bg-track" role="img" aria-label={isOver ? "Over" : "Within"}>
                  <GrowFill pct={pct} index={i} className={isOver ? "bg-bad" : "bg-brand-fill"} />
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
      <dl className="mt-4 grid gap-3 border-t border-brand-line pt-4 text-body md:grid-cols-[8rem_1fr]" data-testid="watch-review-notes">
        {debt ? (
          <>
            <dt><Label>Debt</Label></dt>
            <dd className="text-foreground" data-testid="watch-review-debt">{debt}</dd>
          </>
        ) : null}
        <dt><Label>Wins</Label></dt>
        <dd className="text-foreground" data-testid="watch-review-wins">
          {r.wins.length === 0 ? (
            "No wins last week."
          ) : (
            <ul className="grid gap-1">
              {r.wins.map((w, i) => (
                <li key={`${w.kind}-${i}`}>{winWords(w)}</li>
              ))}
            </ul>
          )}
        </dd>
        {r.plan ? (
          <>
            <dt><Label>Next week</Label></dt>
            <dd className="text-foreground" data-testid="watch-review-plan">{planWords(r.plan)}</dd>
          </>
        ) : null}
      </dl>
      {details.node}
    </Card>
  );
}
