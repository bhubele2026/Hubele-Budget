import type { GetItBack, GetItBackDoNow } from "@workspace/api-client-react/features";
import { Card, Chip, cents } from "@/ui";
import { shortDate } from "@/lib/dates";
import { cardOf, rowsSource, type CardId } from "./model";
import { Bones, CardChip, Fig } from "./parts";

/** Days at or under this take the attention accent. */
export const SOON_DAYS = 5;

export function DoNow({
  data,
  ids,
  onUsed,
  canMark,
  pending,
}: {
  data: GetItBack | undefined;
  ids: Map<string, CardId>;
  onUsed: (ref: string) => void;
  /** A use is dated today, so it can only be marked on the current year. */
  canMark: boolean;
  /** Rules whose mark is on its way. */
  pending: ReadonlySet<string>;
}) {
  const label = (k: string) => cardOf(ids, k).label;
  const source = (d: GetItBackDoNow) => () => rowsSource({ rowKey: `credit:${d.ref}:${d.periodStart}`, year: data!.year, title: d.label, cardLabel: label });
  return (
    <Card title="Do now" aside={data && data.doNow.length > 0 ? String(data.doNow.length) : undefined} data-testid="gib-donow">
      {!data ? (
        <Bones rows={5} height={56} />
      ) : data.doNow.length === 0 ? (
        <p className="py-4 text-body text-secondary-ink body-in" data-testid="gib-donow-empty">
          Nothing to use right now.
        </p>
      ) : (
        <ul className="body-in">
          {data.doNow.map((d) => {
            const soon = d.daysLeft <= SOON_DAYS;
            return (
              <li key={`${d.ref}:${d.periodStart}`} className="flex items-center gap-2 border-t border-brand-line first:border-t-0">
                <Fig
                  label={`Show the rows for ${d.label}`}
                  source={source(d)}
                  className="grid min-w-0 flex-1 grid-cols-[5rem_minmax(0,1fr)] items-center justify-start gap-x-3 px-1 py-2.5"
                  data-testid={`gib-donow-${d.ref}`}
                >
                  <span className="fig self-start text-right text-title font-medium text-foreground">{cents(d.left)}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-body font-medium text-foreground" title={d.label}>
                      {d.label}
                    </span>
                    {d.how ? (
                      <span className="block truncate text-micro text-secondary-ink" title={d.how}>
                        {d.how}
                      </span>
                    ) : null}
                    <span className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5">
                      <CardChip card={cardOf(ids, d.cardKey)} className="sm:max-w-[10rem]" />
                      <span
                        className={`fig inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-micro font-medium ${soon ? "bg-bad-bg text-bad-ink" : "bg-chip-bg text-foreground"}`}
                        data-soon={soon || undefined}
                        title={`Ends ${shortDate(d.periodEnd)}`}
                      >
                        {d.daysLeft} {d.daysLeft === 1 ? "day" : "days"}
                      </span>
                      {d.needsEnroll ? <Chip className="!px-2.5 !py-0.5">Enroll</Chip> : null}
                    </span>
                  </span>
                </Fig>
                {canMark ? (
                  <button
                    type="button"
                    onClick={() => onUsed(d.ref)}
                    disabled={pending.has(d.ref)}
                    aria-label={`Mark used: ${d.label}`}
                    title="Mark used"
                    data-testid={`gib-donow-tick-${d.ref}`}
                    className="press disabled:opacity-55 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-chip-bg text-body text-foreground hover:bg-btn-primary hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40"
                  >
                    ✓
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
