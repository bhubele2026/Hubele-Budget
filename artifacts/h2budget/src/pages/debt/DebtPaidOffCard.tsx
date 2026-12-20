// ⭐ STAGE 6 — THE "DEBT PAID OFF" CARD, shared by the Debt page and the Overview.
//
// Percent (the spine's `debt.payoffPct`, never recomputed), what is left (the one
// shared sum, `lib/debtBalance`), the debt-free month, and the payoff line.
// Takes everything from the hooks itself, so the Debt page and the Overview show
// the identical card (no figure arrives as a prop).
//   - A WEEKLY household: the line, the debt-free chip, "Interest left" all come
//     from the weekly plan (`GET /avalanche/weekly`: each week's `owedAfter`,
//     `debtFreeDate`, `totalInterest`) - the same source as the Gone column.
//   - A MONTHLY household: the shared monthly simulation, as the page always ran.
//
// ⚠️ LAZY ONLY. It reads the weekly plan from `@workspace/api-client-react/features`,
// which must never ride on the landing chunk: the Overview loads this file with
// `React.lazy`, as it does `PayThisFridayRow`. The chart is a further lazy chunk.

import { Suspense } from "react";
import { WhenLoaded, lazyWithPreload } from "@/lib/lazyWithPreload";
import { Skeleton } from "@/components/ui/skeleton";
import { fmtMonth } from "@/lib/avalanche";
import { BigNumber, Card, Chip, Label, whole } from "@/ui";
import { useGetAvalancheWeekly } from "@workspace/api-client-react/features";
import { usePayoffPlan } from "./usePayoffPlan";
import { useCardNames } from "@/hooks/use-card-names";
import { Clickable } from "@/components/details/Clickable";
import { DetailsHost } from "@/components/details/DetailsHost";
import { useDetails } from "@/components/details/useDetails";
import { weeklyGoneOn } from "@/lib/clickIn/debt";

// (PERF) Loaded with the card (`WhenLoaded`): the line is in place the moment the card is, not a throttle later.
export const importPayoffLine = () => import("./PayoffLine");
const PayoffLine = lazyWithPreload(importPayoffLine);

const PAID_OFF_EPSILON = 0.005;

/** "2028-01-15" → "Jan 2028" (a calendar month, no timezone shift). */
export function monthOfIso(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

const MIN = 60_000;

/** Today as a household day (YYYY-MM-DD, local). */
function todayIso(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export function DebtPaidOffCard({
  draftManualExtra,
  className,
  hero = false,
}: {
  /** The Debt page's slider draft (monthly households preview it live); omitted elsewhere. */
  draftManualExtra?: number | null;
  className?: string;
  /** The Debt page's own navy hero tile (the Overview's is a light tile: its hero is Checking). */
  hero?: boolean;
}) {
  const p = usePayoffPlan(draftManualExtra);
  const weeklyOn = p.settings?.extraCadence === "weekly";
  const q = useGetAvalancheWeekly({ query: { enabled: weeklyOn, staleTime: 5 * MIN, gcTime: 30 * MIN } as never });
  const wk = weeklyOn ? q.data : undefined;
  const waiting = weeklyOn && !wk;
  const open = p.activeDebts.filter((d) => d.balance > PAID_OFF_EPSILON).length;

  // The weekly plan's own dates, interest and line; else the monthly simulation.
  let free: string | null;
  let interest: number | null;
  let line: Array<{ month: string; balance: number }>;
  if (weeklyOn) {
    const done = !!wk && !wk.ranOutOfTime && !!wk.debtFreeDate;
    free = done ? monthOfIso(wk!.debtFreeDate!) : null;
    interest = done ? wk!.totalInterest : null;
    line = wk ? weeklyLine(wk, p.totalBalance, p.debts != null) : [];
  } else {
    free = p.sim.ranOutOfTime ? null : p.sim.debtFreeDate ? fmtMonth(p.sim.debtFreeDate) : null;
    interest = p.sim.ranOutOfTime ? null : p.sim.totalInterestPaid;
    line = p.lineData;
  }
  // (no payoff date) a point whose balance is not a number is never drawn; fewer than two points draws nothing
  line = line.filter((pt) => Number.isFinite(pt.balance));
  const pct = p.payoffPct;

  // ⭐ Click-in 2b: "left" and the debt count open each debt's balance; the debt-free chip opens the plan's payoff order,
  // each debt with the month it is gone. Both lists add up to the same "left" figure (`remainingDebtTotal`).
  const details = useDetails();
  const names = useCardNames();
  const loadSources = () => import("@/lib/clickIn/overviewSources");
  const openLeft = (el: HTMLElement) => void loadSources().then((m) => details.open(m.debtLeftSource(p.debts, names.debtName, p.totalBalance), el));
  const openOrder = (el: HTMLElement) => {
    const monthIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-15`;
    const ids = weeklyOn ? (wk?.payoffs ?? []).map((x) => x.debtId) : p.payoffOrder.map((d) => d.id);
    const goneOn = weeklyOn ? weeklyGoneOn(wk) : (id: string) => (p.killById.get(id) ? monthIso(p.killById.get(id)!.date) : null);
    void loadSources().then((m) => details.open(m.debtOrderSource(!!weeklyOn, p.debts, ids, goneOn, names.debtName), el));
  };
  const chipBtn = `!min-h-0 !min-w-0 rounded-full p-0 hover:bg-transparent hover:opacity-80 ${hero ? "focus-visible:ring-hero-ink/60" : ""}`;

  return (
    <>
    <Card hero={hero} className={`flex flex-col ${className ?? ""}`} data-testid="avalanche-hero">
      <Label>Debt paid off</Label>
      <div className="mt-2 flex items-baseline gap-2.5">
        <span data-testid="avalanche-payoff-pct">
          <BigNumber value={pct != null ? `${Math.round(pct)}%` : "—"} />
        </span>
        {p.debts ? (
          <Clickable
            label="Show what is left on each debt"
            onOpen={openLeft}
            onWarm={() => void loadSources()}
            className={`!min-h-0 -mx-2 px-2 ${hero ? "hover:bg-hero-chip focus-visible:ring-hero-ink/60" : ""}`}
            data-testid="avalanche-left-open"
          >
            <span className={`text-label ${hero ? "text-hero-ink-2" : "text-secondary-ink"}`} data-testid="avalanche-left">
              {whole(p.totalBalance)} left
            </span>
          </Clickable>
        ) : null}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {waiting ? null : (
          <Clickable label="Show the order the plan pays the debts off" onOpen={openOrder} onWarm={() => void loadSources()} className={chipBtn} data-testid="avalanche-debt-free-open">
            <Chip data-testid="avalanche-debt-free-hint">{free ? `Debt-free ${free}` : "No payoff date"}</Chip>
          </Clickable>
        )}
        <Clickable label="Show what is left on each debt" onOpen={openLeft} onWarm={() => void loadSources()} className={chipBtn} data-testid="avalanche-debts-open">
          <Chip>{open} {open === 1 ? "debt" : "debts"}</Chip>
        </Clickable>
        {interest != null ? <Chip data-testid="avalanche-interest-left">Interest left {whole(interest)}</Chip> : null}
      </div>
      <div className="mt-5 min-h-[220px] flex-1">
        {waiting ? (
          <Skeleton className="h-full min-h-[220px] w-full" />
        ) : line.length > 1 ? (
          <Suspense fallback={<Skeleton className="h-full min-h-[220px] w-full" />}>
            <WhenLoaded importer={importPayoffLine} fallback={<Skeleton className="h-full min-h-[220px] w-full" />}>
              <PayoffLine data={line} height="100%" hero={hero} />
            </WhenLoaded>
          </Suspense>
        ) : null}
      </div>
    </Card>
    {/* In a card that navigates (the Overview's), a click inside the pop-up must never reach it. */}
    <DetailsHost node={details.node} />
    </>
  );
}

/**
 * The weekly line: today's total owed, then what is still owed after each payment
 * day, ending on the debt-free day at 0. A plan that runs out of time stops where
 * the plan stops (no end point, no claim).
 */
export function weeklyLine(
  wk: { weeks: Array<{ date: string; owedAfter: number }>; debtFreeDate: string | null; ranOutOfTime: boolean },
  totalOwed: number,
  haveDebts: boolean,
): Array<{ month: string; balance: number }> {
  if (!haveDebts || wk.weeks.length === 0) return [];
  const today = todayIso();
  const pts: Array<{ month: string; balance: number }> = [{ month: today, balance: Math.round(totalOwed) }];
  for (const w of wk.weeks) if (w.date > today) pts.push({ month: w.date, balance: Math.round(w.owedAfter) });
  const end = !wk.ranOutOfTime ? wk.debtFreeDate : null;
  if (end) {
    const last = pts[pts.length - 1]!;
    if (last.month === end) last.balance = 0;
    else if (end > last.month) pts.push({ month: end, balance: 0 });
  }
  return pts;
}
