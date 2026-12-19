import { lazy, Suspense } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { preloadImporter } from "@/lib/lazyWithPreload";
import { PageGrid } from "@/components/next";
import { RefreshBanner } from "@/components/data-state";
import { useGetAvalancheSettings } from "@workspace/api-client-react";
import { useSpine } from "@/hooks/useSpine";
import { useLandingWarmup } from "@/hooks/useLandingWarmup";
import { lastKnown } from "@/lib/lastKnown";
import { useReadyMark } from "@/lib/perfMarks";
import OverviewChecking from "./dashboard/OverviewChecking";
import { CardSkeleton, GoCard } from "./dashboard/overviewParts";

// ⭐ STAGE 2: THE OVERVIEW. It shows nothing of its own: every card is the owning page's code and figures.
//   Checking     the spine + the cash signal (OverviewChecking), opens /forecast
//   Debt paid    the Debt page's own `<DebtPaidOffCard />`, opens /debt
//   Pay Friday   the Debt page's own `PayThisFridayRow` (nothing for a monthly household)
//   Over budget  the Budget page's own month read and envelope rule, opens /budget
//   Cards        the Cards page's own summary and week list, opens /amex
// Everything that reads the `features` module or draws a chart is a lazy chunk behind a same-size placeholder, so the
// landing weight cap holds. Last-known paint and "Updating…" ride on the spine (`lib/lastKnown.ts`).
const DebtPaidOffCard = lazy(() => import("@/pages/debt/DebtPaidOffCard").then((m) => ({ default: m.DebtPaidOffCard })));
const importPayFriday = () => import("./dashboard/PayFridayMount");
const PayFriday = lazy(importPayFriday);
const OverBudgetCard = lazy(() => import("./dashboard/OverBudgetCard"));
const CardsCard = lazy(() => import("./dashboard/CardsCard"));

/**
 * (perf) Start the weekly plan at the open, beside the spine (App.tsx, landing only): the chunk that holds the Debt
 * page's "Pay this Friday" row, then its plan, so the row has its answer as it mounts. A failed chunk is the row's own
 * lazy load and error boundary's to handle.
 */
export function warmPayThisWeek(qc: QueryClient): void {
  void preloadImporter(importPayFriday).then(
    () =>
      import("./dashboard/warmWeekly").then((m) => m.warmWeekly(qc)),
    () => {
      /* a failed chunk: the row's own lazy load takes it from here */
    },
  );
}

/** A failed refresh keeps the last good numbers on screen, so the page says so, with Retry. */
function OverviewRefreshBanner() {
  const spine = useSpine();
  if (spine.state !== "refresh-failed" && spine.state !== "failed") return null;
  return (
    <div className="span-12">
      <RefreshBanner state={spine.state} updatedAt={spine.updatedAt} onRetry={spine.refetch} refreshing={spine.isFetching} data-testid="dash-refresh-banner" />
    </div>
  );
}

export default function DashboardPage() {
  // Warm the other pages' chunks (and the forecast data) on idle, after the open has paid for itself.
  useLandingWarmup();
  const spine = useSpine();
  const s = spine.data;
  const lk = lastKnown();
  const updating = !!s && !!lk && spine.updatedAt === new Date(lk.t).toISOString();
  useReadyMark("h2:home-numbers-shown", !!s);
  // The REAL, fresh numbers (not the device's last copy).
  useReadyMark("h2:home-numbers-ready", !!s && !updating);
  // A weekly household gets a same-size placeholder for the Friday row; a monthly one gets nothing (the row is absent).
  const settings = useGetAvalancheSettings();
  const weekly = settings.data?.extraCadence === "weekly";
  return (
    <div data-testid="page-next-dashboard">
      <PageGrid>
        <OverviewRefreshBanner />
        <OverviewChecking />
        <GoCard href="/debt" label="Debt paid off" className="span-6" data-testid="overview-debt">
          <Suspense fallback={<CardSkeleton className="h-full min-h-[22rem]" />}>
            <DebtPaidOffCard className="h-full" />
          </Suspense>
        </GoCard>
        <div className="span-12 empty:hidden" data-testid="overview-friday">
          <Suspense fallback={weekly ? <CardSkeleton className="h-[5.25rem]" /> : null}>
            <PayFriday />
          </Suspense>
        </div>
        <Suspense fallback={<CardSkeleton className="span-6 min-h-[263px]" />}>
          <OverBudgetCard />
        </Suspense>
        <Suspense fallback={<CardSkeleton className="span-6 min-h-[263px]" />}>
          <CardsCard />
        </Suspense>
      </PageGrid>
    </div>
  );
}
