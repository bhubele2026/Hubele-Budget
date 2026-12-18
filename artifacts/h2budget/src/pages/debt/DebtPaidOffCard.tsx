// ⭐ STAGE 6 — THE "DEBT PAID OFF" CARD, shared by the Debt page and the Overview.
//
// Percent (the spine's `debt.payoffPct`, never recomputed), what is left (the one
// shared sum, `lib/debtBalance`), the debt-free month, and the payoff line.
// Fed by the existing hooks through `usePayoffPlan`; the page that owns the
// weekly plan may hand in the server's debt-free day (`debtFreeDate`), else the
// plan's own simulated month is shown, as the page always did.
//
// Landing-safe: only core hooks and the (small) shared simulator. The chart is a
// separate lazy chunk behind `Suspense`, so recharts never reaches a landing chunk.

import { lazy, Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { fmtMonth } from "@/lib/avalanche";
import { BigNumber, Card, Chip, Label, whole } from "@/ui";
import { usePayoffPlan, type PayoffPlan } from "./usePayoffPlan";

const PayoffLine = lazy(() => import("./PayoffLine"));

const PAID_OFF_EPSILON = 0.005;

/** "2028-01-15" → "Jan 2028" (a calendar month, no timezone shift). */
export function monthOfIso(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

export function DebtPaidOffCard({
  plan: given,
  debtFreeDate,
  className,
}: {
  /** The page's own plan (so it is read once); omitted, the card reads it. */
  plan?: PayoffPlan;
  /** The server's debt-free day (`/avalanche/weekly`), when the caller has it. */
  debtFreeDate?: string | null;
  className?: string;
}) {
  const own = usePayoffPlan();
  const p = given ?? own;
  const open = p.activeDebts.filter((d) => d.balance > PAID_OFF_EPSILON).length;
  const free = debtFreeDate ? monthOfIso(debtFreeDate) : p.sim.ranOutOfTime ? null : p.sim.debtFreeDate ? fmtMonth(p.sim.debtFreeDate) : null;
  const interest = p.sim.ranOutOfTime ? null : p.sim.totalInterestPaid;
  const pct = p.payoffPct;

  return (
    <Card className={className} data-testid="avalanche-hero">
      <Label>Debt paid off</Label>
      <div className="mt-2 flex items-baseline gap-2.5">
        <span data-testid="avalanche-payoff-pct">
          <BigNumber value={pct != null ? `${Math.round(pct)}%` : "—"} />
        </span>
        {p.debts ? (
          <span className="text-label text-secondary-ink" data-testid="avalanche-left">
            {whole(p.totalBalance)} left
          </span>
        ) : null}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Chip data-testid="avalanche-debt-free-hint">{free ? `Debt-free ${free}` : "No payoff date"}</Chip>
        <Chip>{open} {open === 1 ? "debt" : "debts"}</Chip>
        {interest != null ? <Chip>Interest left {whole(interest)}</Chip> : null}
      </div>
      <div className="mt-5">
        {p.lineData.length > 1 ? (
          <Suspense fallback={<Skeleton className="h-[220px] w-full" />}>
            <PayoffLine data={p.lineData} />
          </Suspense>
        ) : null}
      </div>
    </Card>
  );
}
