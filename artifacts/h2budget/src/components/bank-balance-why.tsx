import { lazy, Suspense, useState, type ReactNode } from "react";
import { Info } from "lucide-react";
import {
  useGetForecastBankBalanceExplain,
  getGetForecastBankBalanceExplainQueryKey,
} from "@workspace/api-client-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { OutsideHero } from "@/ui";

// (WP3, bundle) The explanation itself is a lazy chunk: it draws only once the
// popover is open, and the summary row on the landing carries this trigger.
const Body = lazy(() => import("./bank-balance-why-body"));

/**
 * ⭐ WHY THIS NUMBER? The bank balance, explained by the server's own diagnostic.
 *
 * Every figure, day and reason comes from `/forecast/bank-balance-explain`,
 * which is read-only and makes no Plaid call. The component only compares those
 * figures to the cent. The prose lives one tap away, where the word diet allows
 * it.
 *
 * ⚠️ NEVER AN OLDER EXPLANATION THAN THE TILE. The query runs only while the
 * popover is open, and is always asked afresh (`staleTime: 0`). Sync and every
 * write invalidate it too. While that answer is on its way the popover says
 * "Loading…"; a failed refresh keeps the last answer under a banner that says
 * how old it is.
 *
 * ⚠️ NO EQUATION. `displayed.bankToday` is the cash signal's roll-forward;
 * `ledger.sinceAnchor.net` is what that roll-forward adds, by the same rule over
 * the same rows (PR4e), and is absent when the snapshot has no read time. The
 * server reads them a moment apart, so they stay separate lines, and a note says
 * so whenever they don't add up to the cent.
 */
// (F4) `trigger` replaces the corner icon with the caller's own button (the
// Banking review's "Investigate"); the popover and its body are the same.
// (T2) `onReviewDifference`: the check is off — the body offers "Review difference", which closes this
// popover and opens the investigation (the caller's dialog). Absent: no link.
// (Overview chips) `extra`: lines a hero tile had no room for (the earlier check, the payday), held above the explanation. It sits in a pop-up, so it
// never takes the hero's ink, and a click in it never reaches a card that navigates.
export function BankBalanceWhy({ trigger, onReviewDifference, defaultOpen = false, extra }: { trigger?: ReactNode; onReviewDifference?: () => void; defaultOpen?: boolean; extra?: ReactNode } = {}) {
  const [open, setOpen] = useState(defaultOpen);
  const query = useGetForecastBankBalanceExplain({
    query: {
      queryKey: getGetForecastBankBalanceExplainQueryKey(),
      enabled: open,
      staleTime: 0,
    },
  });

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {trigger ?? (
        <button
          type="button"
          className="press absolute right-1 top-1 rounded-control p-1 text-neutral-500 hover:text-brand-navy focus-visible:ring-2 focus-visible:ring-brand-navy/40"
          aria-label="Why this number?"
          title="Why this number?"
          data-testid="button-bank-why"
        >
          <Info className="h-4 w-4" />
        </button>
        )}
      </PopoverTrigger>
      {/* (Task 4, D) The rows can make it taller than a phone screen: it never outgrows the room it has, and scrolls inside. */}
      <PopoverContent
        className="w-80 max-h-[var(--radix-popover-content-available-height)] overflow-y-auto overscroll-contain p-3"
        collisionPadding={8}
        align="end"
        data-testid="bank-why"
        onClick={(e) => e.stopPropagation()}
      >
        {extra ? <OutsideHero><div className="mb-2 flex flex-col gap-1 text-micro text-secondary-ink" data-testid="bank-why-extra">{extra}</div></OutsideHero> : null}
        <Suspense fallback={<p className="text-micro text-neutral-500" data-testid="bank-why-chunk">Loading…</p>}>
          <Body
            query={query}
            onReviewDifference={
              onReviewDifference
                ? () => {
                    setOpen(false);
                    onReviewDifference();
                  }
                : undefined
            }
          />
        </Suspense>
      </PopoverContent>
    </Popover>
  );
}
