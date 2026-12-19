import { useQueryClient } from "@tanstack/react-query";
import {
  getGetWatchFixesQueryKey,
  getGetWatchLearnedQueryKey,
  useForgetWatchExpected,
  useGetWatchFixes,
  useGetWatchLearned,
} from "@workspace/api-client-react/features";
import { relativeTime } from "@/lib/dates";
import { invalidateWatchLearned, OWN_INVALIDATION } from "@/lib/mutationInvalidation";
import { dataState, hasData } from "@/lib/queryState";
import { Card, Label, btnLink, emptyNote, td, tdNum, th, whole } from "@/ui";

/**
 * (Watch W3) WHAT H2 HAS LEARNED — one section for the Watch page, mounted by the page (not here).
 *
 * No props. It reads, with generated hooks and an explicit `staleTime`: `GET /watch/learned` (how much H2 has a normal for, and the "expected" rules) and `GET /watch/fixes`
 * (the ranked cuts). The one write, "Forget", moves no money: it refreshes these two reads and nothing else.
 *
 * Every figure here arrives computed by the server; nothing is calculated in this file.
 */

const LEARNED_CACHE = { staleTime: 5 * 60_000, gcTime: 30 * 60_000 } as const;

/** "Apr 2029" for a YYYY-MM month. */
export function monthWords(ym: string | null | undefined): string {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return "";
  return new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

/** How much sooner, in words: days, or "out of debt" for a plan that never finished. */
export function soonerWords(f: { daysSooner: number | null; getsOutOfDebt: boolean }): string {
  if (f.getsOutOfDebt) return "Gets you out of debt";
  if (f.daysSooner === null) return "";
  if (f.daysSooner <= 0) return "Same month";
  return `${f.daysSooner} days sooner`;
}

export function Learned() {
  const qc = useQueryClient();
  const learned = useGetWatchLearned({ query: { queryKey: getGetWatchLearnedQueryKey(), ...LEARNED_CACHE } });
  const fixes = useGetWatchFixes({ query: { queryKey: getGetWatchFixesQueryKey(), ...LEARNED_CACHE } });
  const forget = useForgetWatchExpected({ mutation: { meta: OWN_INVALIDATION } });

  const l = learned.data;
  const state = dataState(learned);
  const known = l ? l.counts.merchants + l.counts.categories + l.counts.lines : 0;

  return (
    <div className="span-12 grid gap-4" data-testid="watch-learned">
      <Card title="What H2 has learned" aside={l?.computedAt ? `Learned ${relativeTime(l.computedAt)}` : undefined} data-testid="watch-learned-counts">
        {hasData(state) && l && known > 0 ? (
          <div className="grid grid-cols-3 gap-4">
            <div>
              <Label>Stores</Label>
              <div className="fig text-medium" data-testid="learned-stores">{l.counts.merchants}</div>
            </div>
            <div>
              <Label>Categories</Label>
              <div className="fig text-medium" data-testid="learned-categories">{l.counts.categories}</div>
            </div>
            <div>
              <Label>Weeks</Label>
              <div className="fig text-medium" data-testid="learned-weeks">{l.weeksCovered}</div>
            </div>
          </div>
        ) : (
          <p className={emptyNote}>Nothing learned yet. H2 learns overnight.</p>
        )}
      </Card>

      <Card title="Expected" data-testid="watch-learned-expected">
        {l && l.expected.length > 0 ? (
          <div className="-mx-5 overflow-x-auto md:-mx-6">
            <table className="w-full">
            <tbody>
              {l.expected.map((r) => (
                <tr key={r.id} data-testid="expected-rule">
                  <td className={td}>{r.line}</td>
                  <td className={`${td} text-right`}>
                    <button
                      type="button"
                      className={btnLink}
                      disabled={forget.isPending}
                      onClick={() => forget.mutate({ id: r.id }, { onSuccess: () => invalidateWatchLearned(qc) })}
                    >
                      Forget
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
            </table>
          </div>
        ) : (
          <p className={emptyNote}>Nothing marked expected.</p>
        )}
      </Card>

      <Card title="Best cut" aside={fixes.data?.debtFreeMonth ? `Debt-free ${monthWords(fixes.data.debtFreeMonth)}` : undefined} data-testid="watch-learned-fixes">
        {fixes.data && fixes.data.fixes.length > 0 ? (
          <div className="-mx-5 overflow-x-auto md:-mx-6">
            <table className="w-full">
            <thead>
              <tr>
                <th className={th}>What</th>
                <th className={`${th} text-right`}>A month</th>
                <th className={`${th} text-right`}>Debt-free</th>
              </tr>
            </thead>
            <tbody>
              {fixes.data.fixes.map((f) => (
                <tr key={f.id} data-testid="ranked-fix">
                  <td className={td}>{f.name}</td>
                  <td className={tdNum}>{whole(f.monthly)}</td>
                  <td className={tdNum}>{soonerWords(f)}</td>
                </tr>
              ))}
            </tbody>
            </table>
          </div>
        ) : (
          <p className={emptyNote}>{fixes.data?.skipped ? "Nothing to rank yet." : "No cut stands out."}</p>
        )}
      </Card>

    </div>
  );
}
