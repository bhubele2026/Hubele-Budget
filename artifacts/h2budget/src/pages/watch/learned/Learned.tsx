import { useQueryClient } from "@tanstack/react-query";
import {
  getGetWatchFixesQueryKey,
  getGetWatchLearnedQueryKey,
  useForgetWatchExpected,
  useGetWatchFixes,
  useGetWatchLearned,
  type WatchFinding,
} from "@workspace/api-client-react/features";
import { relativeTime } from "@/lib/dates";
import { invalidateWatchLearned, OWN_INVALIDATION } from "@/lib/mutationInvalidation";
import { dataState, hasData } from "@/lib/queryState";
import { Card, Label, btnLink, emptyNote, td, tdNum, th, whole } from "@/ui";

/**
 * (Watch W3) WHAT H2 HAS LEARNED — one section for the Watch page, mounted by the page (not here).
 *
 * Props: `findings`, the page's open findings (`GET /watch` → `open`), so the section draws its habit and trend lines
 * from the one query the page already makes. Everything else it reads itself, with generated hooks and an explicit
 * `staleTime`: `GET /watch/learned` (how much H2 has a normal for, and the "expected" rules) and `GET /watch/fixes`
 * (the ranked cuts). The one write, "Forget", moves no money: it refreshes these two reads and nothing else.
 *
 * Every figure here arrives computed by the server; nothing is calculated in this file.
 */

const LEARNED_CACHE = { staleTime: 5 * 60_000, gcTime: 30 * 60_000 } as const;
/** The finding kinds that say a habit or a trend rather than a one-off. */
export const LEARNED_FINDING_KINDS: readonly string[] = ["line_habit", "category_trend", "price_creep", "renewal_ahead"];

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

export function Learned(props: { findings: readonly WatchFinding[] }) {
  const qc = useQueryClient();
  const learned = useGetWatchLearned({ query: { queryKey: getGetWatchLearnedQueryKey(), ...LEARNED_CACHE } });
  const fixes = useGetWatchFixes({ query: { queryKey: getGetWatchFixesQueryKey(), ...LEARNED_CACHE } });
  const forget = useForgetWatchExpected({ mutation: { meta: OWN_INVALIDATION } });
  const lines = props.findings.filter((f) => LEARNED_FINDING_KINDS.includes(f.kind));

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

      <Card title="Expected" bare data-testid="watch-learned-expected">
        {l && l.expected.length > 0 ? (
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
        ) : (
          <p className={emptyNote}>Nothing marked expected.</p>
        )}
      </Card>

      <Card title="Best cut" aside={fixes.data?.debtFreeMonth ? `Debt-free ${monthWords(fixes.data.debtFreeMonth)}` : undefined} bare data-testid="watch-learned-fixes">
        {fixes.data && fixes.data.fixes.length > 0 ? (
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
        ) : (
          <p className={emptyNote}>{fixes.data?.skipped ? "Nothing to rank yet." : "No cut stands out."}</p>
        )}
      </Card>

      {lines.length > 0 ? (
        <Card title="Habits and trends" data-testid="watch-learned-habits">
          <ul className="grid gap-2">
            {lines.map((f) => (
              <li key={f.id} className="text-body" data-testid="habit-line">
                {f.summary}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
