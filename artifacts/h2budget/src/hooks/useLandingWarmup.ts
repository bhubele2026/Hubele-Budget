import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { CHART_ROUTES, prefetchRouteSpeculatively } from "@/lib/routePrefetch";
import { warmRouteData } from "@/lib/warmRoutes";
import { markReady } from "@/lib/perfMarks";
import { whenForegroundIdle } from "@/lib/speculative";

/**
 * ⭐ THE LANDING BUYS THE NEXT CLICK, AFTER IT HAS PAID FOR ITS OWN.
 *
 * The landing paid for its own panels. That leaves the browser idle while the
 * owner reads them and decides where to go — so we spend that idle time warming the area pages' chunks AND their data, staggered so the
 * warm-up can never contend with the open it is supposed to make feel fast.
 *
 * ⚠️ THE KEYS HERE MUST BE THE PAGES' OWN KEY BUILDERS, NOT HAND-WRITTEN
 * STRINGS. A warmed key that differs by one argument from what the page asks
 * for is worse than no warm-up at all: it pays the full cost of the request and
 * the page still shows a skeleton, while the cache quietly holds two copies of
 * the same data under two keys. Every entry below calls the same generated
 * builder + fetcher the destination page calls. (`/forecast` asks
 * `useGetForecast({ days: 90 })` at its default horizon: the key below, exactly.)
 *
 * (perf phase 2) WHEN: only after Home's real numbers are on screen (the
 * `h2:home-numbers-ready` and `h2:weekly-pay-ready` marks), no query or lazy
 * chunk is in flight and the network has been quiet for `WARMUP_QUIET_MS` —
 * never on Save-Data, a 2G/3G link or a ≤ 2 GB device (`lib/speculative.ts`).
 * If the marks never come (a failed read), after `WARMUP_GIVE_UP_MS` they are
 * no longer waited for; the quiet and device rules still are. Leaving Home
 * cancels whatever has not started. Each later stage runs 300 ms behind.
 *
 * WHAT: the likely next clicks, not every section. A page whose chunk would
 * bring the chart library is warmed only once a chart on screen has loaded it
 * (`prefetchRouteSpeculatively`); its data is warmed either way.
 */

/**
 * ⭐ (PERF) WHAT THE IDLE WARM-UP BUYS, IN ORDER: every main page's chunk and its first reads, under the pages' own keys
 * (`warmRoute`'s data half), so a click on any of the six buttons paints real content from memory. The order is the
 * likely next click first (the work page, then the plan, then the cards); the page the person is on is skipped. A
 * page that draws a chart is warmed for DATA at once but its chunk (which carries the chart library) only after the
 * speculative rule allows it (`prefetchRouteSpeculatively`), and the chart chunks get their own last stage, still
 * under every idle rule: they are never imported by the landing route, only fetched here.
 *
 * ⚠️ THIS LIST AND THE ROUTES MOVE TOGETHER: `warmPlan.test.ts` fails when a main page of the nav (`lib/navModel.ts`)
 * is missing from it, when an entry has no route chunk, or when a href is not a route in App.tsx.
 */
export const WARM_PLAN: readonly string[] = ["/banking", "/budget", "/amex", "/debt", "/forecast", "/watch"];
/** Pages whose chunk statically carries the chart library: preloaded last, on idle only. */
export const WARM_CHART_STAGE = "charts";

/** After this long the warm-up stops waiting for the real-number marks (the quiet and device rules still hold). */
export const WARMUP_GIVE_UP_MS = 15_000;
/** How long the foreground (queries, chunks, the network) must stay quiet before the warm-up starts. */
export const WARMUP_QUIET_MS = 400;
/** The marks that say Home's real numbers are on screen. */
export const HOME_MARKS = ["h2:home-numbers-ready", "h2:weekly-pay-ready"] as const;
export const STAGE_GAP_MS = 300;

// Once per document: a re-mounted landing (a theme repaint, Back to Home) does not warm twice.
let warmed = false;

export function useLandingWarmup(): void {
  const qc = useQueryClient();
  const [location] = useLocation();
  const here = location.split(/[?#]/)[0]!;
  const onHome = here === "/home" || here === "/";
  useEffect(() => {
    if (warmed || typeof window === "undefined") return;
    const timers: number[] = [];
    const cancel = whenForegroundIdle(
      qc,
      // Home's own numbers first (its marks); any other page has only the quiet rule (nothing in flight, nothing loading).
      { marks: onHome ? HOME_MARKS : undefined, quietMs: WARMUP_QUIET_MS, giveUpMs: WARMUP_GIVE_UP_MS },
      () => {
        warmed = true;
        markReady("h2:warmup-start"); // (PERF-0) when the warm-up began, for traces
        const stages = WARM_PLAN.filter((h) => h !== here);
        stages.forEach((href, i) => {
          timers.push(
            window.setTimeout(() => {
              // Not while a write is in flight (its answer could be read before the write lands): the write's own
              // invalidation and the next page that reads it ask again.
              if (qc.isMutating() > 0) return;
              prefetchRouteSpeculatively(href);
              warmRouteData(qc, href);
            }, i * STAGE_GAP_MS),
          );
        });
        // The chart library's chunks, last: they are the heaviest and the least likely to matter before the data is in.
        timers.push(
          window.setTimeout(() => {
            // The speculative rule still holds: a chart page's chunk comes only once a chart is on screen.
            for (const href of CHART_ROUTES) prefetchRouteSpeculatively(href);
          }, stages.length * STAGE_GAP_MS),
        );
      },
    );
    // Unmounting the shell cancels the wait and every stage not yet run.
    return () => {
      cancel();
      for (const t of timers) window.clearTimeout(t);
    };
    // Once per document: the wait is planned from the first page the shell shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qc]);
}

/** Tests only. */
export function _resetLandingWarmupForTests(): void {
  warmed = false;
}
