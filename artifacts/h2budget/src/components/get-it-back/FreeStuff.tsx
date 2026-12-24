import type { GetItBack, GetItBackPerk } from "@workspace/api-client-react/features";
import { Card } from "@/ui";
import { shortDate } from "@/lib/dates";
import { cardOf, listSource, type CardId } from "./model";
import { Bones, CardChip, Fig } from "./parts";

const usesWords = (p: GetItBackPerk) => (p.count != null ? `${p.uses}/${p.count}` : `${p.uses}`);

export function FreeStuff({
  data,
  ids,
  onUsed,
  onRemoveMark,
  canMark,
  pending,
}: {
  data: GetItBack | undefined;
  ids: Map<string, CardId>;
  onUsed: (ref: string) => void;
  onRemoveMark: (id: string) => Promise<unknown>;
  /** A use is dated today, so it can only be marked on the current year. */
  canMark: boolean;
  /** Rules whose mark is on its way. */
  pending: ReadonlySet<string>;
}) {
  return (
    <Card title="Free stuff" data-testid="gib-free">
      {!data ? (
        <Bones rows={4} height={64} />
      ) : data.perks.length === 0 ? (
        <p className="py-4 text-body text-secondary-ink body-in">No perks yet.</p>
      ) : (
        <ul className="body-in">
          {data.perks.map((p) => {
            const full = p.count != null && p.uses >= p.count;
            const source = () =>
              listSource({
                id: `perk-${p.ref}-${data.year}`,
                title: p.label,
                one: "use",
                many: "uses",
                empty: "Not used yet.",
                pieces: p.marks.map((m) => ({ key: m.id, label: `Used ${shortDate(m.usedOn)}`, value: null })),
                figure: "count",
              });
            return (
              <li key={p.ref} className="border-t border-brand-line py-2.5 first:border-t-0" data-testid={`gib-perk-${p.ref}`}>
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-body font-medium text-foreground" title={p.label}>
                      {p.label}
                    </div>
                    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <CardChip card={cardOf(ids, p.cardKey)} className="sm:max-w-[10rem]" />
                      {p.periodEnd ? <span className="fig whitespace-nowrap text-micro text-secondary-ink">ends {shortDate(p.periodEnd)}</span> : null}
                    </div>
                  </div>
                  <Fig label={`Show the uses of ${p.label}`} source={source} className="shrink-0 px-2" data-testid={`gib-uses-${p.ref}`}>
                    <span className="fig text-medium font-medium text-foreground">{usesWords(p)}</span>
                  </Fig>
                  <button
                    type="button"
                    onClick={() => onUsed(p.ref)}
                    disabled={full || !canMark || pending.has(p.ref)}
                    aria-label={`Mark ${p.label} used today`}
                    title="Used today"
                    data-testid={`gib-tick-${p.ref}`}
                    className="press inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-btn-primary text-body text-white hover:bg-btn-primary-hover disabled:pointer-events-none disabled:bg-chip-bg disabled:text-secondary-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40"
                  >
                    ✓
                  </button>
                </div>
                {p.marks.length > 0 ? (
                  <div className="mt-1.5 flex flex-wrap gap-1.5" data-testid={`gib-marks-${p.ref}`}>
                    {p.marks.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => void onRemoveMark(m.id).catch(() => {})}
                        disabled={m.id.startsWith("temp-")}
                        aria-label={`Remove the use on ${shortDate(m.usedOn)}`}
                        title="Remove"
                        className="press fig inline-flex min-h-8 items-center gap-1.5 rounded-full bg-chip-bg px-3 text-micro font-medium text-foreground hover:bg-chrome-press disabled:opacity-55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40"
                      >
                        {shortDate(m.usedOn)}
                        <span aria-hidden className="text-secondary-ink">
                          ✕
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
