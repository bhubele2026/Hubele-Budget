// ⭐ (Watch W1) THE WATCH PAGE — a second tab beside Overview. H2 looks at the budget every hour and every time the
// bank sends something new; this page shows when it last looked, what it found, this week's lines, and the
// day-by-day record. It reads what the look stored (`GET /watch`, `GET /watch/record`): no figure is computed here,
// no chart library is loaded (the sparklines are hand-drawn), and the page is a lazy chunk off the landing path.
import { rowExitRef } from "@/lib/motion-page";
import { GlideHeight } from "@/components/collapse";
import { GhostDiv } from "@/components/ui/skeleton";
import { Suspense, useMemo, useState } from "react";
import { lazyWithPreload } from "@/lib/lazyWithPreload";
import { importWatchAsk, importWatchMorning } from "@/lib/routePrefetch";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  useAnswerWatchFinding,
  useGetWatch,
  useGetWatchRecord,
  useRunWatch,
  type WatchFinding,
} from "@workspace/api-client-react/features";
import { Sparkline } from "@/components/viz/Sparkline";
import Brain from "./brain/Brain";
import WeekReview from "./WeekReview";
import CardPlan from "./CardPlan";
import { Clickable } from "@/components/details/Clickable";
import { useDetails } from "@/components/details/useDetails";
import { piecesSource } from "@/components/details/piecesSource";
import { watchWeekRowsSource } from "@/components/details/watchRowsSource";
import { recordSpentPieces } from "@/lib/clickIn/watch";

// This morning and Ask H2 ride the page's own chunk graph, never the landing path; each is its own small lazy piece.
// (PERF) `lazyWithPreload` over the shared importers: they are loaded WITH the page (routePrefetch.importWatch), so neither pops in.
const MorningRead = lazyWithPreload(importWatchMorning);
const AskBox = lazyWithPreload(importWatchAsk);
import { useOwner } from "@/hooks/useOwner";
import { OWN_INVALIDATION } from "@/lib/mutationInvalidation";
import { householdToday } from "@/lib/householdDay";
import { addDaysISO } from "@workspace/avalanche-core/householdTime";
import { shortDate } from "@/lib/dates";
import {
  bankAgeLine,
  lastLookLine,
  recordRowsNewestFirst,
  seenWords,
  seriesOf,
  debtSeriesOf,
  severityMark,
  SEVERITY_WORD,
} from "@/lib/watchView";
import { BigNumber, Card, ChoiceChips, GrowFill, Label, btnLink, btnSecondary, emptyNote, table, td, tdNum, th, whole } from "@/ui";

const MIN = 60_000;
const WATCH_CACHE = { staleTime: 2 * MIN, gcTime: 30 * MIN } as const;
const RECORD_CACHE = { staleTime: 10 * MIN, gcTime: 60 * MIN } as const;

type RecordSpan = "30" | "90";
const SPAN_OPTIONS = [
  { value: "30" as const, label: "30 days" },
  { value: "90" as const, label: "90 days" },
];

/** The small mark before a finding: filled orange when high, a ring when it is a watch, grey when it is only information. */
function SeverityDot({ severity }: { severity: string }) {
  const mark = severityMark(severity);
  const cls = mark === "high" ? "bg-bad" : mark === "watch" ? "bg-bad-bg ring-2 ring-bad" : "bg-track-fill";
  return <span aria-hidden className={`mt-1.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full ${cls}`} data-testid={`watch-severity-${mark}`} />;
}

/** The one "9 lines over, $3,410" finding (its facts carry `kind: "over_lines"`). */
function isOverLinesFinding(f: WatchFinding): boolean {
  return f.kind === "monthly_line" && (f.facts as Record<string, unknown> | null)?.kind === "over_lines";
}

function FindingRow({ f, onAnswer, busy }: { f: WatchFinding; onAnswer: (id: string, answer: "expected" | "dismiss") => void; busy: boolean }) {
  return (
    <li ref={rowExitRef} className="flex items-start gap-3 border-b border-brand-line py-3 last:border-b-0" data-testid={`watch-open-${f.id}`}>
      <SeverityDot severity={f.severity} />
      <div className="min-w-0 flex-1">
        <div className="text-body text-foreground">
          <span className="sr-only">{SEVERITY_WORD[severityMark(f.severity)]}. </span>
          {/* (Fix pass 3) Budget already lists every over line; the Watch keeps ONE line for them, and it opens Budget. */}
          {isOverLinesFinding(f) ? (
            <Link href="/budget" className="underline-offset-2 hover:underline" data-testid={`watch-open-budget-${f.id}`}>
              {f.summary}
            </Link>
          ) : (
            f.summary
          )}
        </div>
        <div className="mt-0.5 text-micro text-secondary-ink">
          {f.merchant ? `${f.merchant} · ` : ""}First seen {seenWords(f.firstSeen)}
        </div>
      </div>
      <div className="flex shrink-0 gap-2">
        <button type="button" className={`${btnLink} min-h-9`} disabled={busy} onClick={() => onAnswer(f.id, "expected")} data-testid={`watch-expected-${f.id}`}>
          Expected
        </button>
        <button type="button" className={`${btnLink} min-h-9`} disabled={busy} onClick={() => onAnswer(f.id, "dismiss")} data-testid={`watch-dismiss-${f.id}`}>
          Dismiss
        </button>
      </div>
    </li>
  );
}

export default function WatchPage() {
  const owner = useOwner();
  const watch = useGetWatch({ query: WATCH_CACHE as never });
  const today = householdToday(new Date());
  const [span, setSpan] = useState<RecordSpan>("30");
  const [showHandled, setShowHandled] = useState(false);
  const recordParams = useMemo(() => ({ from: addDaysISO(today, -(Number(span) - 1)), to: today }), [today, span]);
  const record = useGetWatchRecord(recordParams, { query: RECORD_CACHE as never });
  // These two writes move only the Watch and the findings list, so they opt out of the global write rule and mark
  // exactly those stale.
  const queryClient = useQueryClient();
  const refresh = () => {
    void queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(watch|agent\/findings)/.test(String(q.queryKey[0])) });
  };
  const answer = useAnswerWatchFinding({ mutation: { meta: OWN_INVALIDATION, onSuccess: refresh } });
  const run = useRunWatch({ mutation: { meta: OWN_INVALIDATION, onSuccess: refresh } });

  const data = watch.data;
  const open = data?.open ?? [];
  const closed = data?.closed ?? [];
  const lastRun = data?.runs[0] ?? null;
  // The weekly strip is the latest look's own lines (`GET /watch` `week`): the same look the findings came from.
  const days = record.data?.days ?? [];
  const weekLines = data?.week?.lines ?? null;
  const weekSpent = weekLines ? weekLines.reduce((t, l) => t + Math.round(l.spent * 100), 0) / 100 : null;
  const weekCap = weekLines ? weekLines.reduce((t, l) => t + Math.round(l.amount * 100), 0) / 100 : null;
  const rows = recordRowsNewestFirst(days, Number(span));
  // ⭐ No figure has two values on one page: the headline Checking and Debt, and today's row, are the latest look's own
  // figures (the same look the findings came from). Earlier days are the daily record's, each dated in its row.
  const lookChecking = data?.bank?.balance ?? null;
  const lookDebt = data?.bank?.debtTotal ?? null;
  const lookAvalanche = data?.bank?.avalancheMtd ?? null;
  const rowsShown = rows.map((d) => (d.date === today && data?.bank ? { ...d, bankBalance: lookChecking ?? d.bankBalance, debtTotal: lookDebt ?? d.debtTotal, weeklySpent: weekSpent ?? d.weeklySpent, avalancheMtd: lookAvalanche ?? d.avalancheMtd } : d));
  // With no look figure, the headline falls back to the record's latest value and says which day it is from.
  const latestWith = (pick: (d: (typeof days)[number]) => number | null | undefined) => [...days].sort((a, b) => b.date.localeCompare(a.date)).find((d) => typeof pick(d) === "number") ?? null;
  const bankFallback = lookChecking == null ? latestWith((d) => d.bankBalance) : null;
  const debtFallback = lookDebt == null ? latestWith((d) => d.debtTotal) : null;
  const bankSeries = seriesOf(days, (d) => (d.date === today && lookChecking != null ? lookChecking : d.bankBalance));
  const debtSeries = debtSeriesOf(days, (d) => (d.date === today && lookDebt != null ? lookDebt : d.debtTotal));

  const onAnswer = (id: string, a: "expected" | "dismiss") => answer.mutate({ id, data: { answer: a } });

  // ⭐ Click-in 2b: a week figure opens the rows the look STORED it from (same window, same rule, `GET /watch/week-rows`; the server dates "since the look" by the run that stored the week); a
  // record day's spent-this-week opens that day's recorded lines. Read-only.
  const details = useDetails();
  const weekSource = (title: string, figure: number, categoryIds: readonly string[]) =>
    data?.week ? watchWeekRowsSource({ title, start: data.week.start, end: data.week.end, figure, categoryIds }) : null;

  return (
    <div className="grid-12" data-testid="page-watch">
      <Card className="span-12" data-testid="watch-head">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <Label>Last look</Label>
            <div className="mt-1 text-title font-medium text-foreground" data-testid="watch-last-look">
              {watch.isLoading ? "Looking…" : watch.isError ? "H2 could not read the last look." : lastLookLine(lastRun, open.length)}
            </div>
            <div className="mt-1 min-h-5 text-label text-secondary-ink" data-testid="watch-bank-age">
              {data ? bankAgeLine(lastRun) : ""}
            </div>
          </div>
          {owner === true ? (
            <button
              type="button"
              className={`${btnSecondary} min-h-9`}
              disabled={run.isPending}
              onClick={() => run.mutate()}
              data-testid="watch-look-now"
            >
              {run.isPending ? "Looking…" : "Look now"}
            </button>
          ) : null}
        </div>
        {run.isError ? <div className="mt-3 text-label text-bad-ink">That did not go through. Try again.</div> : null}
      </Card>

      <GlideHeight className="span-12 empty:hidden">
        <Suspense fallback={<GhostDiv className="skeleton h-[150px] w-full rounded-card" aria-busy="true" />}>
          <MorningRead />
        </Suspense>
      </GlideHeight>

      <Card title="Open" aside={open.length > 0 ? `${open.length}` : undefined} className="span-12" data-testid="watch-open">
        <GlideHeight>
        {open.length === 0 ? (
          <div className="py-2 text-body text-secondary-ink" data-testid="watch-open-none">
            Nothing open.
          </div>
        ) : (
          <ul>
            {open.map((f) => (
              <FindingRow key={f.id} f={f} onAnswer={onAnswer} busy={answer.isPending} />
            ))}
          </ul>
        )}
        </GlideHeight>
        {answer.isError ? <div className="mt-2 text-label text-bad-ink">That did not go through. Try again.</div> : null}
      </Card>

      <CardPlan />

      <Card
        title="This week"
        aside={
          weekLines && weekSpent != null && weekCap != null ? (
            <>
              <Clickable
                label={`Show the charges behind the ${whole(weekSpent)} spent this week`}
                onOpen={(el) => details.open(weekSource("Spent this week", weekSpent, weekLines.map((l) => l.categoryId))!, el)}
                onWarm={() => details.warm(weekSource("Spent this week", weekSpent, weekLines.map((l) => l.categoryId))!)}
                className="!min-h-0 !min-w-0 -mr-1 px-1.5"
                data-testid="watch-week-total-open"
              >
                {whole(weekSpent)}
              </Clickable>{" "}
              of {whole(weekCap)}
            </>
          ) : undefined
        }
        className="span-12"
        data-testid="watch-week"
      >
        <GlideHeight>
        {weekLines && weekLines.length > 0 ? (
          <ul className="grid gap-x-8 gap-y-3 md:grid-cols-2">
            {weekLines.map((l, i) => {
              const pct = l.amount > 0 ? Math.min(100, (l.spent / l.amount) * 100) : l.spent > 0 ? 100 : 0;
              const over = l.spent > l.amount;
              return (
                <li key={l.categoryId} data-testid={`watch-week-${l.categoryId}`}>
                  <div className="flex items-baseline justify-between gap-3 text-body">
                    <span className="text-foreground">{l.name}</span>
                    <span className={`fig text-label ${over ? "text-bad" : "text-secondary-ink"}`}>
                      <Clickable
                        label={`Show the charges behind ${l.name}, ${whole(l.spent)} this week`}
                        onOpen={(el) => details.open(weekSource(`${l.name}, this week`, l.spent, [l.categoryId])!, el)}
                        onWarm={() => details.warm(weekSource(`${l.name}, this week`, l.spent, [l.categoryId])!)}
                        className="!min-h-0 !min-w-0 -mr-0.5 inline-flex px-1"
                        data-testid={`watch-week-open-${l.categoryId}`}
                      >
                        {whole(l.spent)}
                      </Clickable>{" "}
                      of {whole(l.amount)}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full rounded-full bg-track" role="img" aria-label={over ? "Over" : "Within"}>
                    <GrowFill pct={pct} index={i} className={over ? "bg-bad" : "bg-brand-fill"} />
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="py-2 text-body text-secondary-ink" data-testid="watch-week-none">
            {!data?.week ? "Waiting for the first look." : "No weekly split is set."}
          </div>
        )}
        </GlideHeight>
      </Card>

      <WeekReview />

      <GlideHeight className="span-12">
        <Suspense fallback={<GhostDiv className="skeleton h-[144px] w-full rounded-card" aria-busy="true" />}>
          <AskBox />
        </Suspense>
      </GlideHeight>

      <Brain />

      {days.length > 0 ? (
      <Card
        title="Record"
        aside={<ChoiceChips value={span} onChange={(v) => setSpan(v === "90" ? "90" : "30")} options={SPAN_OPTIONS} ariaLabel="Record length" className="[&>button]:min-h-9" />}
        className="span-12"
        data-testid="watch-record"
      >
        <GlideHeight>
        <>
            <div className="mb-4 grid gap-6 md:grid-cols-2">
              <div data-testid="watch-spark-bank">
                <Label>{bankFallback ? `Checking · ${shortDate(bankFallback.date)}` : "Checking"}</Label>
                <BigNumber size="medium" value={lookChecking != null ? whole(lookChecking) : bankFallback ? whole(bankFallback.bankBalance as number) : "—"} />
                <Sparkline data={bankSeries} variant="area" height={44} className="mt-2" />
              </div>
              <div data-testid="watch-spark-debt">
                <Label>{debtFallback ? `Debt · ${shortDate(debtFallback.date)}` : "Debt"}</Label>
                <BigNumber size="medium" value={lookDebt != null ? whole(lookDebt) : debtFallback ? whole(debtFallback.debtTotal as number) : "—"} />
                <Sparkline data={debtSeries} variant="area" height={44} className="mt-2" />
              </div>
            </div>
            <div className="-mx-5 overflow-x-auto md:-mx-6">
              <table className={`${table} max-sm:[&_td]:px-1.5 max-sm:[&_th]:whitespace-normal max-sm:[&_th]:px-1.5 max-sm:[&_th]:leading-tight max-sm:[&_td:first-child]:pl-5 max-sm:[&_th:first-child]:pl-5 max-sm:[&_td:last-child]:pr-5 max-sm:[&_th:last-child]:pr-5 md:[&_td:first-child]:pl-6 md:[&_th:first-child]:pl-6 md:[&_td:last-child]:pr-6 md:[&_th:last-child]:pr-6`} data-testid="watch-record-table">
                <thead>
                  <tr>
                    <th className={th}>Date</th>
                    <th className={`${th} text-right`}>Checking</th>
                    <th className={`${th} text-right`}>Spent this week</th>
                    <th className={`${th} text-right`}>Debt</th>
                    <th className={`${th} text-right`}>Avalanche this month</th>
                    <th className={`${th} text-right`}>Needs you</th>
                  </tr>
                </thead>
                <tbody>
                  {rowsShown.map((d) => (
                    <tr key={d.date} data-testid={`watch-day-${d.date}`}>
                      <td className={`${td} whitespace-nowrap`}>{shortDate(d.date)}</td>
                      <td className={tdNum}>{d.bankBalance != null ? whole(d.bankBalance) : "—"}</td>
                      <td className={tdNum}>
                        {d.weeklySpent != null ? (
                          (() => {
                            const lines = d.date === today && weekLines ? weekLines : d.weeklyLines;
                            const parts = recordSpentPieces(lines, d.weeklySpent);
                            const src = () =>
                              piecesSource({
                                id: `watch-record-spent-${d.date}`,
                                title: `Spent this week, ${shortDate(d.date)}`,
                                noun: { one: "line", many: "lines" },
                                empty: "No weekly lines.",
                                pieces: parts ?? [],
                                labelHead: "Line",
                                subHead: "Weekly amount",
                              });
                            return parts ? (
                              <Clickable
                                label={`Show the weekly lines behind ${whole(d.weeklySpent)} spent, ${shortDate(d.date)}`}
                                onOpen={(el) => details.open(src(), el)}
                                onWarm={() => details.warm(src())}
                                className="!min-h-0 !min-w-0 -mr-1 inline-flex px-1"
                                data-testid={`watch-day-spent-open-${d.date}`}
                              >
                                {whole(d.weeklySpent)}
                              </Clickable>
                            ) : (
                              whole(d.weeklySpent)
                            );
                          })()
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className={tdNum}>{d.debtTotal != null ? whole(d.debtTotal) : "—"}</td>
                      <td className={tdNum}>{d.avalancheMtd != null ? whole(d.avalancheMtd) : "—"}</td>
                      <td className={tdNum}>{d.needsYou != null ? d.needsYou : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
        </>
        </GlideHeight>
      </Card>
      ) : null}

      <Card
        title="Handled"
        aside={
          <button type="button" className={`${btnLink} min-h-9`} aria-expanded={showHandled} onClick={() => setShowHandled((v) => !v)} data-testid="watch-handled-toggle">
            <span className="inline-block min-w-[4.5rem] text-right">{showHandled ? "Hide" : `Show ${closed.length}`}</span>
          </button>
        }
        className="span-12"
        data-testid="watch-handled"
      >
        {!showHandled ? null : closed.length === 0 ? (
          <div className={emptyNote}>Nothing handled yet.</div>
        ) : (
          <ul>
            {closed.map((f) => (
              <li key={f.id} className="flex items-start gap-3 border-b border-brand-line py-3 last:border-b-0" data-testid={`watch-closed-${f.id}`}>
                <SeverityDot severity="info" />
                <div className="min-w-0 flex-1 text-body text-secondary-ink">{f.summary}</div>
                <div className="shrink-0 text-micro text-secondary-ink">
                  {f.answer === "expected" ? "Expected" : f.answer === "dismiss" ? "Dismissed" : "Cleared"}
                  {f.closedAt ? ` · ${seenWords(f.closedAt)}` : ""}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {details.node}
    </div>
  );
}
