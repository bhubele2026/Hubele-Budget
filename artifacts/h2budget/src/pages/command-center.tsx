import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useCloseForecastMonth,
  useListPlaidItems,
  useReopenForecastMonth,
  useUpsertForecastResolution,
} from "@workspace/api-client-react";
import {
  getGetBankingReviewQueryKey,
  undoForecastResolution,
  useGetBankingReview,
  type BankingReview,
  type GetBankingReviewParams,
} from "@workspace/api-client-react/features";
import { scoped } from "@/lib/queryState";
import { QueryRefreshBanner } from "@/components/query-refresh-banner";
import { toastWithActions } from "@/components/ui/action-toast";
import { toast } from "@/hooks/use-toast";
import { useUrlState, type UrlCodec } from "@/hooks/useUrlState";
import { householdToday } from "@/lib/householdDay";
import { txnRoute } from "@/lib/accountRoute";
import { accountViewOf, buildEntries } from "@/pages/next/accounts/entries";
import { cn } from "@/lib/utils";
import { BigNumber, Card, Chip, GrowFill, Label, MediumNumber, cents, table, td, th, useHero, whole } from "@/ui";
import { Collapse } from "@/components/collapse";
import { useRise } from "@/lib/motion";
import { useSpine } from "@/hooks/useSpine";
import { bankMatches, offAmount } from "@/lib/bankMatches";
import { shortDateOfInstant } from "@/lib/dates";
import { useReadyMark } from "@/lib/perfMarks";
import { isDay, presetOf, presetRange, PRESETS, sanitizeRange, type Preset } from "./banking/reviewDates";
import { bankingBase, bankingSummaryParams } from "./banking/reviewParams";
import { NeedsYou } from "./banking/NeedsYou";
import { PickMainBank } from "./banking/PickMainBank";
import { useMainBank } from "@/lib/newBankApi";
import { needsPick } from "@/lib/mainBankView";
import { CheckExplain } from "./banking/CheckExplain";
import { dayWords } from "./banking/words";
import { mask as maskOf, nameWithMask } from "@/lib/accountIdentity";
import OnItsWayChip from "@/components/on-its-way/OnItsWayChip";
import { Clickable } from "@/components/details/Clickable";
import { useDetails } from "@/components/details/useDetails";
import { flowRowsSource, plannedSource } from "@/components/details/clickInSources";
import type { RowsSource } from "@/components/details/types";

/** (click-in 2) The page's one opener, as a pair a figure can use. */
type Opener = { open: (s: RowsSource, t?: HTMLElement | null) => void; warm: (s: RowsSource) => void };

/**
 * ⭐ BANKING › RECONCILE (Stage 3) — one page that answers "does H2 agree with the bank, and what is left for us?".
 *
 *   top      Bank and H2, to the cent, `=` when they match, and the month's money in and out
 *   left     the one inbox (`NeedsYou`): every row H2 is not sure about, an answer in the row, `OK`, `OK the N sure`
 *   right    Planned this month: done of total, what is late (`Skip`), `Close <month>`
 *   below    "Planned items": every planned item as a plain list (date, item, amount, state; Move, Mark missed, Skip,
 *            Undo), opened in place. Matching a bank row happens only in Needs you.
 *
 * Every figure is the server's string: `GET /banking/review` (the two balances, money in and out, planned this month).
 * Nothing here adds up money. The one Needs-you count is the spine's, read through `useReviewInboxCount`.
 */
const str: UrlCodec<string> = { read: (raw) => (raw ? raw : null), write: (v) => v || null };
const dayCodec: UrlCodec<string> = { read: (raw) => (isDay(raw) ? raw : null), write: (v) => v || null };
const MIN = 60_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// "Why this number?" (the existing popover and its body, in its own chunk) opens from the figures and the chip.
const BankBalanceWhy = lazy(() => import("@/components/bank-balance-why").then((m) => ({ default: m.BankBalanceWhy })));

/** A button around a figure or chip: the first press mounts the existing "Why this number?" popover, open, on it. */
function Why({ children, testId, onReviewDifference, className }: { children: ReactNode; testId: string; onReviewDifference?: () => void; className?: string }) {
  const [opened, setOpened] = useState(false);
  const hero = useHero();
  const button = (
    <button
      type="button"
      className={cn("press rounded-control text-left focus-visible:outline-none focus-visible:ring-2", hero ? "focus-visible:ring-hero-ink/60" : "focus-visible:ring-brand-navy/40", className)}
      aria-label="Why this number?"
      data-testid={testId}
      onClick={opened ? undefined : () => setOpened(true)}
    >
      {children}
    </button>
  );
  return opened ? (
    <Suspense fallback={button}>
      <BankBalanceWhy defaultOpen trigger={button} onReviewDifference={onReviewDifference} />
    </Suspense>
  ) : (
    button
  );
}

// Every planned item, as a plain list, stays one click away, in place (lazy: it loads only when it is opened).
const PlannedItems = lazy(() => import("./banking/PlannedList"));

/** "Dec 1 – 17" (one month) from two days. */
function spanWords(from: string, to: string): string {
  const m = (iso: string) => MONTHS[Number(iso.slice(5, 7)) - 1];
  const d = (iso: string) => Number(iso.slice(8, 10));
  return from.slice(0, 7) === to.slice(0, 7) ? `${m(from)} ${d(from)} – ${d(to)}` : `${m(from)} ${d(from)} – ${m(to)} ${d(to)}`;
}

/** A money figure: the one 48 px step, weight 500, its cents a step dimmer (BigNumber), white inside the hero. */
function BigMoney({ value, testId }: { value: string | null | undefined; testId?: string }) {
  return <BigNumber value={value == null ? "—" : cents(value)} data-testid={testId} />;
}

function TopSkeleton() {
  return (
    <div aria-busy="true" data-testid="br-loading" className="space-y-4">
      <div className="skeleton h-56 w-full rounded-card" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="skeleton h-72 w-full rounded-card" />
        <div className="skeleton h-72 w-full rounded-card" />
      </div>
    </div>
  );
}

/** Bank and H2: two big figures, `=` between them when they match, the month's money in and out beside them. */
function BankAndH2({
  d,
  range,
  pending,
  today,
  onRange,
  banks,
  onAccount,
  account,
  details,
}: {
  account: string;
  details: Opener;
  d: BankingReview;
  range: { from: string; to: string };
  pending: number | null;
  today: string;
  onRange: (r: { from: string; to: string }) => void;
  /** The linked bank accounts (checking, savings): a second one makes the account chip a picker. */
  banks: Array<{ id: string; label: string }>;
  onAccount: (id: string) => void;
}) {
  const [explainOpen, setExplainOpen] = useState(false);
  const check = d.balanceCheck;
  const bank = d.balance.reading ?? check.bank?.balance ?? null;
  const h2 = d.balance.today ?? check.h2?.balance ?? null;
  const known = bank != null && h2 != null;
  const verdict = bankMatches({ status: check.status, difference: check.difference, checkedAt: check.checkedAt, bank, h2 });
  const same = verdict.state === "matches";
  const ownDiff = verdict.state === "off" && verdict.difference != null ? offAmount(verdict.difference) : null;
  const identity = [d.account.institution, maskOf(d.account.mask) || null].filter(Boolean).join(" ");
  const span = spanWords(range.from, range.to).toUpperCase();
  const reviewDiff = check.status === "off_by" && !check.stale ? () => setExplainOpen(true) : undefined;
  return (
    <Card hero data-testid="br-summary" className="md:p-8">
      <div className="flex flex-col gap-6 lg:flex-row lg:items-stretch lg:justify-between lg:gap-10">
        <div className="min-w-0">
          <div className="flex flex-col items-start gap-x-6 gap-y-3 sm:flex-row sm:flex-wrap sm:items-center md:gap-x-8">
            <div>
              <Label>Bank</Label>
              <div className="mt-2"><Why testId="br-why-bank" onReviewDifference={reviewDiff}><BigMoney value={bank} testId="br-bank" /></Why></div>
            </div>
            <span
              aria-label={same ? "Matches" : ownDiff != null ? `Does not match, off ${ownDiff}` : "Does not match"}
              data-testid="br-equal"
              className={cn("grid size-11 shrink-0 place-items-center rounded-full text-title font-medium", same ? "bg-hero-chip text-hero-ink" : "bg-bad-bg text-bad-ink")}
            >
              {same ? "=" : "≠"}
            </span>
            <div>
              <Label>H2</Label>
              <div className="mt-2"><Why testId="br-why-h2" onReviewDifference={reviewDiff}><BigMoney value={h2} testId="br-balance" /></Why></div>
            </div>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-2" data-testid="br-chips">
            {same ? (
              <Why testId="br-why-chip" onReviewDifference={reviewDiff}><Chip tone="good" data-testid="br-tie">Matches</Chip></Why>
            ) : ownDiff != null ? (
              <Why testId="br-why-chip" onReviewDifference={reviewDiff}><Chip tone="bad" data-testid="br-tie">Off {ownDiff}</Chip></Why>
            ) : (
              <Why testId="br-why-chip" onReviewDifference={reviewDiff}><Chip data-testid="br-tie">{known ? "Differs" : "Not checked"}</Chip></Why>
            )}
            {/* The hold is against the main checking account only. */}
            {d.account.isForecastAccount ? <OnItsWayChip data-testid="br-on-its-way" /> : null}
            {banks.length > 1 ? (
              <select
                aria-label="Account"
                className="press h-7 max-w-[14rem] cursor-pointer appearance-none truncate rounded-full border-0 bg-hero-chip px-3 text-micro font-medium text-hero-ink hover:bg-hero-track focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hero-ink/60 [&>option]:bg-white [&>option]:text-hero-on-ink"
                value={banks.find((b) => b.id === d.account.id)?.id ?? ""}
                onChange={(e) => onAccount(e.target.value)}
                data-testid="br-account"
              >
                {banks.map((b) => (
                  <option key={b.id} value={b.id}>{b.label}</option>
                ))}
              </select>
            ) : identity ? <Chip>{identity}</Chip> : null}
            {pending != null && pending > 0 ? <Chip data-testid="br-pending">{pending} pending</Chip> : null}
            {verdict.history ? (
              <span className="text-micro text-hero-ink" data-testid="br-check-history">
                Earlier check{verdict.history.checkedAt ? ` ${shortDateOfInstant(verdict.history.checkedAt)}` : ""}: off {offAmount(verdict.history.difference)}
              </span>
            ) : null}
            {check.status === "off_by" && !check.stale ? <CheckExplain open={explainOpen} onOpenChange={setExplainOpen} triggerClassName="text-micro text-hero-ink" /> : null}
          </div>
        </div>
        <div className="flex flex-col gap-3 border-t border-hero-grid pt-5 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
          <select
            aria-label="Period"
            className="press h-7 cursor-pointer appearance-none self-end rounded-full bg-hero-chip px-3 text-micro font-medium text-hero-ink hover:bg-hero-track focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hero-ink/60 [&>option]:bg-white [&>option]:text-hero-on-ink"
            value={presetOf(range, today) ?? ""}
            onChange={(e) => onRange(presetRange(e.target.value as Preset, today))}
            data-testid="br-period"
          >
            {presetOf(range, today) === null ? <option value="">Custom</option> : null}
            {PRESETS.map((p) => (
              <option key={p.key} value={p.key}>{p.label}</option>
            ))}
          </select>
          <div className="flex gap-8">
          {(["in", "out"] as const).map((dir) => {
            const make = () => flowRowsSource({ account: account || undefined, from: range.from, to: range.to, dir, title: dir === "in" ? `Money in · ${spanWords(range.from, range.to)}` : `Money out · ${spanWords(range.from, range.to)}` });
            const figure = dir === "in" ? d.cashFlow.moneyIn : d.cashFlow.moneyOut;
            return (
              <div key={dir} data-testid={`br-${dir}-cell`}>
                <Label>{dir === "in" ? "In" : "Out"} · {span}</Label>
                <div className="mt-2">
                  <Clickable
                    label={`Show the ${dir === "in" ? "deposits" : "payments"} behind it`}
                    onOpen={(t) => details.open(make(), t)}
                    onWarm={() => details.warm(make())}
                    className="-mx-2 min-h-0 min-w-0 px-2 hover:bg-hero-chip focus-visible:ring-hero-ink/70"
                    data-testid={`br-${dir}-button`}
                  >
                    <MediumNumber as="span" value={whole(figure)} />
                  </Clickable>
                </div>
              </div>
            );
          })}
          </div>
        </div>
      </div>
    </Card>
  );
}

/**
 * The planned-items bar: done, upcoming and late, side by side in the track. The segments share the row by flex-grow
 * (their counts), so they always fit whatever the gaps take; a segment with anything in it keeps at least 3 px so a
 * single late item is never clipped; what the three do not cover (skipped, not in) is left as empty track. Each fill
 * still grows from zero once.
 */
export function PlannedBar({ done, upcoming, late, total }: { done: number; upcoming: number; late: number; total: number }) {
  const segs = [
    { n: done, cls: "bg-brand-fill", key: "done" },
    { n: upcoming, cls: "bg-track-fill", key: "upcoming" },
    { n: late, cls: "bg-bad", key: "late" },
  ].filter((x) => x.n > 0);
  const rest = Math.max(0, total - done - upcoming - late);
  return (
    <div className="mt-5 flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full bg-track" role="img" aria-label={`${done} of ${total} done`} data-testid="br-planned-bar">
      {segs.map((x, i) => (
        <span key={x.key} data-seg={x.key} className="block h-full min-w-[3px]" style={{ flex: `${x.n} 1 0%` }}>
          <GrowFill pct={100} index={i} className={x.cls} />
        </span>
      ))}
      {rest > 0 ? <span aria-hidden className="block h-full min-w-0" style={{ flex: `${rest} 1 0%` }} /> : null}
    </div>
  );
}

/** Planned this month: done of total, what is late with Skip, Close <month>. */
function PlannedCard({ d, account, to, details }: { d: BankingReview; account: string; to: string; details: Opener }) {
  const pm = d.plannedMonth;
  const qc = useQueryClient();
  const write = useUpsertForecastResolution();
  const close = useCloseForecastMonth();
  const reopen = useReopenForecastMonth();
  const [closed, setClosed] = useState(false);
  const [gone, setGone] = useState<Set<string>>(() => new Set());
  const monthName = pm ? LONG_MONTHS[Number(pm.month.slice(5, 7)) - 1]! : "";
  const refreshAll = () => void qc.invalidateQueries();

  const skip = async (l: { key: string; itemId: string; occurrenceDate: string; label: string }) => {
    setGone((s) => new Set(s).add(l.key));
    try {
      const r = await write.mutateAsync({ data: { status: "skipped", recurringItemId: l.itemId, occurrenceDate: l.occurrenceDate } });
      refreshAll();
      toastWithActions({
        title: `Skipped ${l.label}`,
        duration: 15_000,
        actions: [
          {
            label: "Undo",
            altText: `Undo skip: ${l.label}`,
            onClick: () => {
              void undoForecastResolution(r.id, { restore: r.replaced ?? [] }).then(() => {
                setGone((s) => {
                  const n = new Set(s);
                  n.delete(l.key);
                  return n;
                });
                refreshAll();
              });
            },
            "data-testid": "pm-undo",
          },
        ],
      });
    } catch {
      setGone((s) => {
        const n = new Set(s);
        n.delete(l.key);
        return n;
      });
      toast({ title: "Couldn't skip that one.", variant: "destructive" });
    }
  };

  const toggleMonth = () => {
    if (!pm) return;
    if (closed) {
      reopen.mutate(
        { monthKey: pm.month },
        { onSuccess: () => { setClosed(false); refreshAll(); toast({ title: `Reopened ${monthName}` }); } },
      );
    } else {
      close.mutate(
        { data: { monthKey: pm.month, gap: null, forecastEnd: null, bankEnd: null, pending: null, reconciled: null } },
        { onSuccess: () => { setClosed(true); refreshAll(); toast({ title: `Closed ${monthName}` }); } },
      );
    }
  };

  const bucketSource = (bucket: "done" | "skipped" | "notIn" | "late", title: string) =>
    plannedSource({ account: account || undefined, to, bucket, title, expectedCount: pm ? pm[bucket] : undefined });
  const late = (pm?.lateItems ?? []).filter((l) => !gone.has(l.key));
  const shown = late.slice(0, 5);
  return (
    <Card data-testid="br-planned">
      <div className="flex items-start justify-between gap-3">
        <Label>Planned{pm ? ` · ${monthName}` : ""}</Label>
        {pm ? (
          <button type="button" className="press rounded-full bg-chip-bg px-4 py-2 text-label font-medium text-foreground hover:bg-track disabled:pointer-events-none disabled:opacity-55" onClick={toggleMonth} disabled={close.isPending || reopen.isPending} data-testid="br-close-month">
            {closed ? `Reopen ${monthName}` : `Close ${monthName}`}
          </button>
        ) : null}
      </div>
      {pm ? (
        <>
          <div className="mt-3" data-testid="br-planned-done">
            <Clickable
              label={"Show the planned items that are done"}
              onOpen={(t) => details.open(bucketSource("done", `Done · ${monthName}`), t)}
              onWarm={() => details.warm(bucketSource("done", `Done · ${monthName}`))}
              className="-mx-2 min-h-0 min-w-0 px-2"
              data-testid="br-done-button"
            >
              <BigNumber as="span" value={String(pm.done)} unit={`of ${pm.total} done`} />
            </Clickable>
          </div>
          <PlannedBar done={pm.done} upcoming={pm.upcoming} late={pm.late} total={pm.total} />
          <div className="mt-3 flex flex-wrap gap-2" data-testid="br-planned-chips">
            {(
              [
                { key: "skipped", word: "Skipped", n: pm.skipped, bad: false, testId: "br-skipped" },
                { key: "notIn", word: "Not in", n: pm.notIn, bad: pm.notIn > 0, testId: "br-notin" },
                { key: "late", word: "Late", n: pm.late, bad: pm.late > 0, testId: "br-late" },
              ] as const
            ).map((c) => (
              <Clickable
                key={c.key}
                label={`Show the planned ${c.n === 1 ? "item" : "items"}`}
                onOpen={(t) => details.open(bucketSource(c.key, `${c.word} · ${monthName}`), t)}
                onWarm={() => details.warm(bucketSource(c.key, `${c.word} · ${monthName}`))}
                className="min-h-0 min-w-0 rounded-full hover:bg-transparent hover:ring-2 hover:ring-brand-navy/25"
              >
                <Chip tone={c.bad ? "bad" : "plain"} data-testid={c.testId}>{c.word} {c.n}</Chip>
              </Clickable>
            ))}
          </div>
          {shown.length > 0 ? (
            <table className={cn(table, "mt-5 table-fixed")} data-testid="br-late-table">
              <thead>
                <tr>
                  <th className={cn(th, "px-0 text-left")}>Late</th>
                  <th className={cn(th, "w-20 text-left")}>Due</th>
                  <th className={cn(th, "w-28 text-right")}>Amount</th>
                  <th className={cn(th, "w-20")}><span className="sr-only">Skip</span></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((l) => (
                  <tr key={l.key} data-testid="br-late-row">
                    <td className={cn(td, "max-w-0 truncate px-0 text-body font-medium text-foreground")} title={l.label}>{l.label}</td>
                    <td className={cn(td, "whitespace-nowrap text-secondary-ink")}>{dayWords(l.dueDate)}</td>
                    <td className={cn(td, "fig text-right font-medium", l.planned != null && Number(l.planned) > 0 ? "text-chip-good-ink" : "text-foreground")}>
                      {l.planned == null ? "—" : cents(l.planned, { signed: true })}
                    </td>
                    <td className={cn(td, "pr-0 text-right")}>
                      <button type="button" className="press rounded-full px-3 py-1 text-label font-medium text-foreground hover:bg-chip-bg" onClick={() => void skip(l)} disabled={write.isPending} data-testid={`br-skip-${l.key}`}>
                        Skip
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {late.length > shown.length ? <p className="mt-2 text-micro text-secondary-ink" data-testid="br-late-more">+{late.length - shown.length} more below</p> : null}
        </>
      ) : (
        <p className="mt-3 text-label text-secondary-ink" data-testid="br-planned-none">—</p>
      )}
    </Card>
  );
}

export default function BankingReconcilePage() {
  const today = useMemo(() => householdToday(new Date()), []);
  const [accountParam, setAccount] = useUrlState<string>("account", str, "");
  const [fromParam, setFrom] = useUrlState<string>("from", dayCodec, "");
  const [toParam, setTo] = useUrlState<string>("to", dayCodec, "");
  const [fixesParam] = useUrlState<string>("fixes", str, "");

  const range = sanitizeRange(fromParam, toParam, today);
  const base: GetBankingReviewParams = bankingBase(accountParam, range);
  // ONE first call, as the nav's warm-up asks it.
  const summaryParams = bankingSummaryParams(base);
  // Two bank accounts and none chosen: no balance is read or shown, only the choice (never a guessed account's figure).
  const mainBank = useMainBank();
  const picking = needsPick(mainBank.data) && accountParam === "";
  const q = useGetBankingReview(summaryParams, { query: { queryKey: getGetBankingReviewQueryKey(summaryParams), staleTime: MIN, enabled: !picking } });
  const d = picking ? undefined : scoped(q, (r) => r.period.to === range.to).data;
  useReadyMark("h2:page-ready:/banking", d !== undefined || picking);

  const items = useListPlaidItems({ query: { staleTime: MIN } as never });
  const entries = useMemo(() => buildEntries(items.data), [items.data]);
  const entriesKnown = items.data !== undefined;
  const banks = useMemo(
    () => entries.filter((e) => accountViewOf(e) === "bank").map((e) => ({ id: e.rowId, label: nameWithMask(e.identity.label, e.identity.mask4) })),
    [entries],
  );
  const hrefOfTx = (t: { id: string; occurredOn: string; plaidAccountId?: string | null; source?: string | null }) =>
    txnRoute({ id: t.id, occurredOn: t.occurredOn, plaidAccountId: t.plaidAccountId ?? null, source: t.source ?? null }, entries, { entriesKnown }).href;

  // "N pending" is the account's, through today (the figure the overview says), from the spine for the forecast account.
  const spine = useSpine();
  const pending = !d ? null : d.account.isForecastAccount ? (spine.data?.bankConfidence?.pendingCount ?? 0) : d.cashFlow.pendingCount;

  // `/banking#needs-you` (the bar's pill, the overview's tile) lands on the inbox.
  useEffect(() => {
    const go = () => {
      if (window.location.hash === "#needs-you") document.getElementById("needs-you")?.scrollIntoView?.({ block: "start" });
    };
    go();
    window.addEventListener("hashchange", go);
    window.addEventListener("pushState", go);
    return () => {
      window.removeEventListener("hashchange", go);
      window.removeEventListener("pushState", go);
    };
  }, []);
  const [scrolledToFixes, setScrolledToFixes] = useState(false);
  useEffect(() => {
    if (fixesParam !== "1" || scrolledToFixes || !d) return;
    setScrolledToFixes(true);
    document.getElementById("proposed-fixes")?.scrollIntoView?.({ block: "start" });
  }, [fixesParam, scrolledToFixes, d]);

  const [itemsOpen, setItemsOpen] = useState(false);
  // The native <details> stays open while the glide plays shut, then closes (Collapse's onClosed).
  const [itemsShown, setItemsShown] = useState(false);
  const rise = useRise();
  const details = useDetails();

  return (
    <div className="space-y-4" data-testid="banking-review">
      <QueryRefreshBanner q={q} data-testid="br-error" />
      {picking ? <PickMainBank /> : null}
      {picking ? null : d === undefined ? (
        q.isError ? null : <TopSkeleton />
      ) : (
        <BankAndH2
          d={d}
          range={range}
          pending={pending}
          today={today}
          onRange={(r) => {
            setFrom(r.from);
            setTo(r.to);
          }}
          banks={banks}
          onAccount={setAccount}
          account={accountParam}
          details={details}
        />
      )}
      {picking || (d === undefined && !q.isError) ? null : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-4">
            <NeedsYou planned={d?.planned} hrefOfTx={hrefOfTx} />
          </div>
          {d ? <PlannedCard d={d} account={accountParam} to={range.to} details={details} /> : null}
        </div>
      )}
      {d ? (
        <details
          className={cn("group/items card-bleed surface relative overflow-hidden rounded-card ring-1 ring-brand-line", rise.className)}
          style={rise.style}
          data-testid="br-planned-items"
          open={itemsShown}
        >
          <summary
            className="press flex min-h-14 cursor-pointer list-none items-center gap-2.5 px-5 text-title font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40 md:px-6 [&::-webkit-details-marker]:hidden"
            aria-expanded={itemsOpen}
            onClick={(e) => {
              e.preventDefault();
              if (itemsOpen) setItemsOpen(false);
              else {
                setItemsShown(true);
                setItemsOpen(true);
              }
            }}
          >
            <ChevronRight aria-hidden className={cn("size-4 shrink-0 text-secondary-ink [transition:transform_var(--dur-in)_var(--ease-out)]", itemsOpen && "rotate-90")} />
            Planned items
          </summary>
          <Collapse open={itemsOpen} onClosed={() => setItemsShown(false)}>
            <div className="border-t border-brand-line p-3 md:p-4" data-testid="br-planned-items-body">
              <Suspense fallback={<div className="skeleton h-40 w-full rounded-card" aria-busy="true" />}>
                <PlannedItems />
              </Suspense>
            </div>
          </Collapse>
        </details>
      ) : null}
      {details.node}
    </div>
  );
}
