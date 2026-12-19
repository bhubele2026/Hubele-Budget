import { useQueryClient } from "@tanstack/react-query";
import {
  getGetWatchFixesQueryKey,
  getGetWatchLearnedQueryKey,
  useForgetWatchExpected,
  useGetWatchFixes,
  useGetWatchLearned,
  type WatchExpectedRule,
} from "@workspace/api-client-react/features";
import { shortDateOfInstant } from "@/lib/dates";
import { invalidateWatchLearned, OWN_INVALIDATION } from "@/lib/mutationInvalidation";
import { Label, btnLink, td, tdNum, th, whole } from "@/ui";

/**
 * (Watch W3) WHAT H2 HAS LEARNED: the pieces the one "What H2 knows about us" section (the Brain's) draws, so the page
 * has ONE section and says nothing twice. Nothing here is a card of its own:
 *   - `useLearned()`: the learning stats as one line ("Learned from 12 weeks: 14 stores, 9 categories") and the
 *     "expected" rules, from `GET /watch/learned`;
 *   - `<BestCut />`: the ranked cuts from `GET /watch/fixes`; it renders nothing without a row;
 *   - `<ExpectedRule />`: one "do not flag this" row with its Forget (the one write; it moves no money and refreshes
 *     these two reads only).
 * Every figure arrives computed by the server; nothing is calculated in this file.
 */

const LEARNED_CACHE = { staleTime: 5 * 60_000, gcTime: 30 * 60_000 } as const;

/** "Apr 2029" for a YYYY-MM month. */
export function monthWords(ym: string | null | undefined): string {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return "";
  return new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

/** How much sooner, in words: days, or "out of debt" for a plan that never finished. */
export function soonerWords(f: { monthsSooner: number | null; getsOutOfDebt: boolean }): string {
  if (f.getsOutOfDebt) return "Gets you out of debt";
  if (f.monthsSooner === null) return "";
  if (f.monthsSooner <= 0) return "Same month";
  return `${f.monthsSooner} ${f.monthsSooner === 1 ? "month" : "months"} sooner`;
}

/** "Learned from 12 weeks: 14 stores, 9 categories"; null when nothing is learned yet. */
export function learnedLine(l: { counts: { merchants: number; categories: number }; weeksCovered: number } | undefined): string | null {
  if (!l || l.counts.merchants + l.counts.categories === 0) return null;
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  return `Learned from ${n(l.weeksCovered, "week", "weeks")}: ${n(l.counts.merchants, "store", "stores")}, ${n(l.counts.categories, "category", "categories")}`;
}

export function useLearned() {
  const q = useGetWatchLearned({ query: { queryKey: getGetWatchLearnedQueryKey(), ...LEARNED_CACHE } });
  return { line: learnedLine(q.data), expected: q.data?.expected ?? [] };
}

/** One expected rule as a "do not flag this" row: what it covers, where it came from, and its own Forget. */
export function ExpectedRule({ rule }: { rule: WatchExpectedRule }) {
  const qc = useQueryClient();
  const forget = useForgetWatchExpected({ mutation: { meta: OWN_INVALIDATION } });
  return (
    <li className="flex items-start gap-3 border-b border-brand-line py-3 last:border-b-0" data-testid="expected-rule">
      <div className="min-w-0 flex-1">
        <div className="break-words text-label text-foreground">{rule.line}</div>
        <div className="mt-0.5 text-micro text-secondary-ink">You answered Expected · {shortDateOfInstant(rule.createdAt)}</div>
      </div>
      <button type="button" className={`${btnLink} min-h-9`} disabled={forget.isPending} onClick={() => forget.mutate({ id: rule.id }, { onSuccess: () => invalidateWatchLearned(qc) })}>
        Forget
      </button>
    </li>
  );
}

/** The ranked cuts: renders only with at least one row. */
export function BestCut() {
  const fixes = useGetWatchFixes({ query: { queryKey: getGetWatchFixesQueryKey(), ...LEARNED_CACHE } });
  const d = fixes.data;
  if (!d || d.fixes.length === 0) return null;
  return (
    <section className="border-t border-brand-line pt-4" data-testid="watch-learned-fixes">
      <div className="flex items-baseline justify-between gap-3">
        <Label>Best cut</Label>
        {d.debtFreeMonth ? <span className="text-micro text-secondary-ink">Debt-free {monthWords(d.debtFreeMonth)}</span> : null}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full [&_td:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:first-child]:pl-0 [&_th:last-child]:pr-0">
          <thead>
            <tr>
              <th className={th}>What</th>
              <th className={`${th} text-right`}>A month</th>
              <th className={`${th} text-right`}>Debt-free</th>
            </tr>
          </thead>
          <tbody>
            {d.fixes.map((f) => (
              <tr key={f.id} data-testid="ranked-fix">
                <td className={td}>{f.name}</td>
                <td className={tdNum}>{whole(f.monthly)}</td>
                <td className={tdNum}>{soonerWords(f)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
