import { useGetDebtPlan } from "@workspace/api-client-react/features";
import type { DebtPlan } from "@workspace/api-client-react";
import { Panel } from "@/components/next";
import { Help, emptyNote, fieldLabel } from "@/ui";
import { shortDate } from "@/lib/dates";
import { centsValue, fmtMoney, toAmount } from "@/lib/money";
import { monthWords } from "@/lib/planWords";

function Money({ value }: { value: string | number | null | undefined }) {
  const n = toAmount(value);
  if (n == null) return <span className="text-neutral-500">—</span>;
  return (
    <data value={centsValue(n)} className="fig">
      {fmtMoney(n)}
    </data>
  );
}

/**
 * ⭐ WHEN IT ENDS (F11) — the server's debt plan as a RANGE: "Debt-free around
 * Mar 2028 to Aug 2028", the projected interest range and the milestones.
 * Read-only: the extra is set above.
 *
 * ⚠️ NO ONE DATE. This panel never says "debt-free on <day>", and never shows
 * a balance (the plan carries none).
 */
export function DebtRangePanel() {
  const q = useGetDebtPlan({ query: { staleTime: 5 * 60_000, gcTime: 30 * 60_000 } as never });
  const p = q.data as DebtPlan | undefined;
  const range = p?.range;

  return (
    <Panel
      title="When it ends"
      sub="The server's plan, as a range"
      span={12}
      variant="static"
      data-testid="debt-range"
      actions={<Help>A range, never one date: it runs the plan three ways (as is, with half the extra, and with new charges) and shows the earliest and the latest.</Help>}
    >
      {!p ? (
        <div className={emptyNote} aria-busy={q.isLoading}>
          {q.isError ? (
            <>
              Couldn't load the debt plan.{" "}
              <button type="button" className="underline" onClick={() => void q.refetch()}>
                Try again
              </button>
            </>
          ) : (
            "Loading…"
          )}
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <section data-testid="range-section">
            <div className={fieldLabel}>Debt-free</div>
            {!range || range.earliestMonth == null ? (
              <p className="mt-1 text-body text-neutral-500">Not enough on file to project a finish yet.</p>
            ) : (
              <>
                <p className="mt-1 fig text-title font-semibold text-foreground" data-testid="range-line">
                  Debt-free around {monthWords(range.earliestMonth)}
                  {range.latestMonth ? ` to ${monthWords(range.latestMonth)}` : " or later"}
                </p>
                {range.interestLow != null && range.interestHigh != null && (
                  <p className="mt-1 text-body text-neutral-600" data-testid="interest-range">
                    Projected interest <Money value={range.interestLow} />
                    {" to "}
                    <Money value={range.interestHigh} />
                  </p>
                )}
                {range.assumptions.length > 0 && (
                  <details className="mt-3 text-micro text-neutral-500" data-testid="assumptions">
                    <summary className="cursor-pointer font-semibold">What this assumes</summary>
                    <ul className="mt-1 flex flex-col gap-1">
                      {range.assumptions.map((a) => (
                        <li key={a.key}>{a.text}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </>
            )}
          </section>

          <section data-testid="milestones-section">
            <div className={fieldLabel}>Milestones</div>
            {p.milestones.achieved.length === 0 && !p.milestones.next ? (
              <p className="mt-1 text-body text-neutral-500">Milestones show up here as you pay down.</p>
            ) : (
              <ul className="mt-1 flex flex-col gap-2 text-body">
                {p.milestones.achieved.map((m) => (
                  <li key={m.key} className="flex items-baseline justify-between gap-4" data-testid="milestone-achieved">
                    <span className="text-brand-navy">{m.label}</span>
                    <span className="text-micro text-neutral-500">reached {shortDate(m.achievedOn)}</span>
                  </li>
                ))}
                {p.milestones.next && (
                  <li className="flex items-baseline justify-between gap-4" data-testid="milestone-next">
                    <span className="text-brand-navy">Next: {p.milestones.next.label}</span>
                    <span className="text-micro text-neutral-500">around {monthWords(p.milestones.next.estimatedMonth)}</span>
                  </li>
                )}
              </ul>
            )}
          </section>
        </div>
      )}
    </Panel>
  );
}
