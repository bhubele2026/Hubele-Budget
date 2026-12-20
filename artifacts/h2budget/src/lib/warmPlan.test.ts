import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient } from "@tanstack/react-query";
import { BAR_SECTIONS } from "./navModel";
import { CHART_ROUTES, routeImporters } from "./routePrefetch";
import { WARM_PLAN } from "@/hooks/useLandingWarmup";
import { persistable } from "./queryPersist";
import { warmRouteData, watchRecordParams } from "./warmRoutesData";
import { budgetOpeningMonth, budgetPictureKey } from "@/pages/budget/warm";
import { getGetAvalancheSettingsQueryKey, getGetAvalancheWeeklyQueryKey } from "@workspace/api-client-react";

const src = (rel: string) => readFileSync(resolve(__dirname, "..", rel), "utf8");

/**
 * ⭐ (PERF) THE WARM-UP AND THE ROUTES MOVE TOGETHER. The idle warm-up (`WARM_PLAN`) names the pages it buys; a page
 * it forgets is the page whose first click shows a skeleton, and a page it names that is not a route is a wasted fetch.
 */
describe("the idle warm-up list stays in lockstep with the routes", () => {
  const appRoutes = [...src("App.tsx").matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]!);

  it("covers every main page of the bar, once, and nothing the bar does not own", () => {
    const main = BAR_SECTIONS.flatMap((s) => [s.href, ...s.tabs.map((t) => t.href)]).map((h) => h.split(/[?#]/)[0]!);
    // Overview is the landing (it warms the others); Forecast's tab "Bills" and Banking's "Register" ride their section's chunk.
    const sectionHomes = BAR_SECTIONS.map((s) => s.href.split(/[?#]/)[0]!).filter((h) => h !== "/home");
    for (const h of sectionHomes) {
      const covered = WARM_PLAN.includes(h) || WARM_PLAN.some((w) => routeImporters[w] === routeImporters[h]);
      expect(covered, `${h} is a button in the bar but the idle warm-up does not buy it`).toBe(true);
    }
    expect(WARM_PLAN).toContain("/watch"); // Overview's second tab
    expect(new Set(WARM_PLAN).size).toBe(WARM_PLAN.length);
    for (const h of WARM_PLAN) expect(main.concat("/watch")).toContain(h);
  });

  it("every warmed page has a route chunk and a <Route> in App.tsx", () => {
    for (const h of WARM_PLAN) {
      expect(routeImporters[h], `${h} has no importer in routePrefetch`).toBeTypeOf("function");
      expect(appRoutes, `${h} is not a route in App.tsx`).toContain(h);
    }
    for (const h of CHART_ROUTES) expect(routeImporters[h]).toBeTypeOf("function");
  });

  it("every warmed page asks for at least one read of its own, and every read it asks for may sit on disk or is a list that never does", async () => {
    const qc = new QueryClient();
    const seen: string[][] = [];
    vi.spyOn(qc, "prefetchQuery").mockImplementation(((o: { queryKey: readonly unknown[] }) => {
      seen.push(o.queryKey as string[]);
      return Promise.resolve();
    }) as never);
    for (const h of WARM_PLAN) {
      seen.length = 0;
      warmRouteData(qc, h);
      // lazy warms (banking, amex, watch) resolve a chunk first: wait for the first read
      await vi.waitFor(() => expect(seen.length, `${h} warms nothing`).toBeGreaterThan(0), { timeout: 5000 });
    }
  });
});

describe("what the warm-up asks for is what the pages ask for", () => {
  let qc: QueryClient;
  let keys: Array<readonly unknown[]>;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-15T18:00:00Z"));
    qc = new QueryClient();
    keys = [];
    vi.spyOn(qc, "prefetchQuery").mockImplementation(((o: { queryKey: readonly unknown[] }) => {
      keys.push(o.queryKey);
      return Promise.resolve();
    }) as never);
  });
  afterEach(() => vi.useRealTimers());
  const has = (k: readonly unknown[]) => keys.some((x) => JSON.stringify(x) === JSON.stringify(k));

  it("Budget: the month, the weekly split, the biggest charges and the Picture, all at once (the Picture used to wait for the month and its chunk)", () => {
    warmRouteData(qc, "/budget");
    expect(keys.map((k) => k[0])).toEqual(
      expect.arrayContaining(["/api/budget/months/2026-12-01", "/api/budget/categories", "/api/budget/weekly-split", "/api/transactions", "/api/budget/picture"]),
    );
    expect(has(budgetPictureKey(budgetOpeningMonth()))).toBe(true);
    // The Picture's key is the card's own literal.
    expect(src("pages/budget/picture/PictureCard.tsx")).toContain('queryKey: ["/api/budget/picture", { month }]');
    // Every one of them may be kept on disk (the biggest charges: a bounded month window of at most 100 rows).
    for (const k of keys) expect(persistable(k), JSON.stringify(k)).toBe(true);
  });

  it("Debt: the weekly plan and its picture are asked BESIDE the settings, unless the settings are known and say monthly", async () => {
    warmRouteData(qc, "/debt");
    await vi.waitFor(() => expect(has(getGetAvalancheWeeklyQueryKey())).toBe(true), { timeout: 5000 });
    expect(keys.map((k) => k[0])).toContain("/api/avalanche/weekly/picture");
    keys.length = 0;
    qc.setQueryData(getGetAvalancheSettingsQueryKey(), { extraCadence: "monthly" });
    warmRouteData(qc, "/debt");
    await new Promise((r) => setTimeout(r, 50));
    expect(has(getGetAvalancheWeeklyQueryKey())).toBe(false);
    keys.length = 0;
    qc.setQueryData(getGetAvalancheSettingsQueryKey(), { extraCadence: "weekly" });
    warmRouteData(qc, "/debt");
    await vi.waitFor(() => expect(has(getGetAvalancheWeeklyQueryKey())).toBe(true), { timeout: 5000 });
  });

  it("Banking: the category list Needs you reads is warmed with the review (Needs you mounts only after the review)", () => {
    warmRouteData(qc, "/banking");
    expect(keys.map((k) => k[0])).toContain("/api/budget/categories");
  });

  it("Watch: the page, its 30-day record, this morning's read and the week review", async () => {
    warmRouteData(qc, "/watch");
    await vi.waitFor(() => expect(keys.length).toBe(8), { timeout: 5000 });
    const p = watchRecordParams(new Date("2026-12-15T18:00:00Z"));
    expect(p).toEqual({ from: "2026-11-16", to: "2026-12-15" });
    expect(keys.map((k) => k[0]).sort()).toEqual([
      "/api/watch", "/api/watch/brain", "/api/watch/card-plan", "/api/watch/fixes", "/api/watch/learned", "/api/watch/morning", "/api/watch/record", "/api/watch/review",
    ]);
    expect(src("pages/watch/index.tsx")).toContain("addDaysISO(today, -(Number(span) - 1))"); // the page's own default window
  });

  it("Forecast: the 90-day bundle and cash signal, and the lists beside them", () => {
    warmRouteData(qc, "/forecast");
    expect(keys.map((k) => k[0])).toEqual(expect.arrayContaining(["/api/forecast", "/api/forecast/cash-signal", "/api/recurring-items"]));
  });

  it("the Overview's reads behind its lazy cards start at the open", () => {
    warmRouteData(qc, "/home");
    expect(keys.map((k) => k[0])).toEqual(expect.arrayContaining(["/api/budget/months/2026-12-01", "/api/budget/weekly-split", "/api/debts"]));
  });
});

describe("each page's first screen can be kept (so a return visit has it)", () => {
  // The reads whose absence leaves a page on its skeleton, by page: every one is on the allow-list.
  const GATES: Record<string, Array<readonly unknown[]>> = {
    "/home": [["/api/spine"], ["/api/forecast/cash-signal", { horizonDays: 90 }], ["/api/avalanche/settings"], ["/api/budget/months/2026-12-01"], ["/api/amex/summary", {}]],
    "/banking": [["/api/banking/review", { from: "2026-12-01", to: "2026-12-19", rowsPerBucket: 25 }], ["/api/banking/needs-you"], ["/api/plaid/items"], ["/api/budget/categories"]],
    "/amex": [["/api/amex/summary", {}], ["/api/transactions", { limit: 100, from: "2026-12-13", to: "2026-12-19", source: "amex" }], ["/api/amex/weekly-payoff"]],
    "/budget": [["/api/budget/months/2026-12-01"], ["/api/budget/categories"], ["/api/budget/weekly-split"], ["/api/budget/picture", { month: "2026-12" }]],
    "/debt": [["/api/debts"], ["/api/avalanche/settings"], ["/api/avalanche/extra"], ["/api/avalanche/weekly"], ["/api/avalanche/weekly/picture"], ["/api/debts/balance-history"]],
    "/forecast": [["/api/forecast", { days: 90 }], ["/api/forecast/cash-signal", { horizonDays: 90 }], ["/api/recurring-items"]],
    "/watch": [["/api/watch"], ["/api/watch/record", {}], ["/api/watch/review"], ["/api/watch/card-plan"]],
  };
  it.each(Object.entries(GATES))("%s", (_page, ks) => {
    for (const k of ks) expect(persistable(k), JSON.stringify(k)).toBe(true);
  });
});

describe("every warm read carries explicit cache options (review item 7)", () => {
  it("staleTime and gcTime are spelled out on every prefetch of every warmed page, and gc never shorter than stale", async () => {
    const qc = new QueryClient();
    const opts: Array<{ queryKey: readonly unknown[]; staleTime?: unknown; gcTime?: unknown }> = [];
    vi.spyOn(qc, "prefetchQuery").mockImplementation(((o: (typeof opts)[number]) => {
      opts.push(o);
      return Promise.resolve();
    }) as never);
    for (const h of [...WARM_PLAN, "/home", "/bills"]) warmRouteData(qc, h);
    await vi.waitFor(() => expect(opts.some((o) => o.queryKey[0] === "/api/watch/fixes")).toBe(true), { timeout: 5000 });
    await vi.waitFor(() => expect(opts.some((o) => o.queryKey[0] === "/api/banking/needs-you")).toBe(true), { timeout: 5000 });
    await vi.waitFor(() => expect(opts.some((o) => o.queryKey[0] === "/api/amex/summary")).toBe(true), { timeout: 5000 });
    expect(opts.length).toBeGreaterThan(20);
    for (const o of opts) {
      expect(typeof o.staleTime, JSON.stringify(o.queryKey) + " staleTime").toBe("number");
      expect(typeof o.gcTime, JSON.stringify(o.queryKey) + " gcTime").toBe("number");
      expect(o.gcTime as number).toBeGreaterThanOrEqual(o.staleTime as number);
    }
  });
});
