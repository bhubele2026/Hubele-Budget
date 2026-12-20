import { Suspense } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { WhenLoaded, lazyWithPreload, preloadImporter } from "@/lib/lazyWithPreload";
import { PageGrid } from "@/components/next";
import { RefreshBanner } from "@/components/data-state";
import { useGetAvalancheSettings } from "@workspace/api-client-react";
import { useSpine } from "@/hooks/useSpine";
import { lastKnown } from "@/lib/lastKnown";
import { useReadyMark } from "@/lib/perfMarks";
import OverviewChecking, { importForecastLine, importOnItsWayChip } from "./dashboard/OverviewChecking";
import { CardSkeleton, GoCard } from "./dashboard/overviewParts";

// ⭐ STAGE 2: THE OVERVIEW. It shows nothing of its own: every card is the owning page's code and figures.
//   Checking     the spine + the cash signal (OverviewChecking), opens /forecast
//   Debt paid    the Debt page's own `<DebtPaidOffCard />`, opens /debt
//   Pay Friday   the Debt page's own `PayThisFridayRow` (nothing for a monthly household)
//   Over budget  the Budget page's own month read and envelope rule, opens /budget
//   Cards        the Cards page's own summary and week list, opens /amex
// Everything that reads the `features` module or draws a chart is a lazy chunk behind a same-size placeholder, so the
// landing weight cap holds. Last-known paint and "Updating…" ride on the spine (`lib/lastKnown.ts`).
// (PERF) `lazyWithPreload`, and every card's chunk is asked for at the open (`warmPayThisWeek`, below): on a return
// visit, whose numbers are already in memory, the cards then mount with their chunk in hand instead of showing a
// placeholder until it arrives.
const importDebtCard = () => import("@/pages/debt/DebtPaidOffCard").then((m) => ({ default: m.DebtPaidOffCard }));
/** The debt card's own line (a chunk of its own): asked for with the card. */
const importDebtLine = () => import("@/pages/debt/DebtPaidOffCard").then((m) => m.importPayoffLine());
const importPayFriday = () => import("./dashboard/PayFridayMount");
const importOverBudget = () => import("./dashboard/OverBudgetCard");
const importCards = () => import("./dashboard/CardsCard");
const DebtPaidOffCard = lazyWithPreload(importDebtCard);
const PayFriday = lazyWithPreload(importPayFriday);
const OverBudgetCard = lazyWithPreload(importOverBudget);
const CardsCard = lazyWithPreload(importCards);
/** Every lazy card on the Overview (the lockstep test reads this list). */
export const OVERVIEW_CARD_IMPORTERS = [importDebtCard, importPayFriday, importOverBudget, importCards, importForecastLine, importDebtLine, importOnItsWayChip] as const;

/**
 * (perf) Start the weekly plan at the open, beside the spine (App.tsx, landing only): the chunk that holds the Debt
 * page's "Pay this Friday" row, then its plan, so the row has its answer as it mounts. A failed chunk is the row's own
 * lazy load and error boundary's to handle.
 */
export function warmPayThisWeek(qc: QueryClient): void {
  // The other cards' chunks, beside it (small, from the HTTP cache on a return visit); a failure is each card's own lazy load.
  for (const imp of OVERVIEW_CARD_IMPORTERS) if (imp !== importPayFriday) void preloadImporter(imp as () => Promise<{ default: never }>).catch(() => {});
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
            <WhenLoaded importer={importDebtCard} fallback={<CardSkeleton className="h-full min-h-[22rem]" />}>
              <DebtPaidOffCard className="h-full" />
            </WhenLoaded>
          </Suspense>
        </GoCard>
        <div className="span-12 empty:hidden" data-testid="overview-friday">
          <Suspense fallback={weekly ? <CardSkeleton className="h-[5.25rem]" /> : null}>
            <WhenLoaded importer={importPayFriday} fallback={weekly ? <CardSkeleton className="h-[5.25rem]" /> : null}>
              <PayFriday />
            </WhenLoaded>
          </Suspense>
        </div>
        <Suspense fallback={<CardSkeleton className="span-6 min-h-[298px]" />}>
          <WhenLoaded importer={importOverBudget} fallback={<CardSkeleton className="span-6 min-h-[298px]" />}>
            <OverBudgetCard />
          </WhenLoaded>
        </Suspense>
        <Suspense fallback={<CardSkeleton className="span-6 min-h-[298px]" />}>
          <WhenLoaded importer={importCards} fallback={<CardSkeleton className="span-6 min-h-[298px]" />}>
            <CardsCard />
          </WhenLoaded>
        </Suspense>
      </PageGrid>
    </div>
  );
}
