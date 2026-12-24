import { describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import {
  getGetSpineQueryKey,
  getGetForecastBankBalanceExplainQueryKey,
  getListGoalMovesQueryKey,
  getListGoalSpendCandidatesQueryKey,
} from "@workspace/api-client-react";
import {
  getGetTransactionsBalancesQueryKey,
  getGetTransactionsLedgerInfiniteQueryKey,
} from "@workspace/api-client-react/ledger";
import {
  OWN_INVALIDATION,
  invalidateAfterWrite,
  invalidateBankLedgerLists,
  onWriteSuccess,
  shouldInvalidateAfterWrite,
} from "./mutationInvalidation";

/**
 * The rule `App.tsx`'s `mutationCache` applies after every successful write.
 * Each key it must mark stale is pinned here, so dropping one fails a test.
 */

const SPINE = getGetSpineQueryKey();
const EXPLAIN = getGetForecastBankBalanceExplainQueryKey();
const REPORTS = ["/api/reports/spending-facts", { from: "2026-09-01", to: "2026-09-30" }];
const UNRELATED = ["/api/debts"];
// (PR14) The Chase list's pages and the balances behind its charts.
const LEDGER_PAGES = getGetTransactionsLedgerInfiniteQueryKey({ from: "2026-09-06", to: "2026-09-11", limit: 50 });
const LEDGER_BALANCES = getGetTransactionsBalancesQueryKey({ dates: "2026-09-05,2026-09-11" });
// (T1) The banking review, as `getGetBankingReviewQueryKey(params)` builds it (literal: the features module stays off the entry path).
const REVIEW = ["/api/banking/review", { from: "2026-10-01", to: "2026-10-15", rowsPerBucket: 10 }];
// (C5) The cash signal, as `getGetForecastCashSignalQueryKey(params)` builds it, at two horizons.
const SIGNAL_30 = ["/api/forecast/cash-signal", { horizonDays: 30 }];
const SIGNAL_90 = ["/api/forecast/cash-signal", { horizonDays: 90 }];

function seeded() {
  const qc = new QueryClient();
  for (const key of [SPINE, EXPLAIN, REPORTS, UNRELATED, LEDGER_PAGES, LEDGER_BALANCES, REVIEW, SIGNAL_30, SIGNAL_90]) {
    qc.setQueryData(key, { seeded: true });
  }
  return qc;
}

const invalidated = (qc: QueryClient, key: readonly unknown[]) =>
  qc.getQueryState(key)?.isInvalidated ?? false;

describe("invalidateAfterWrite", () => {
  it("(SAVINGS) marks the goal's moves and spend candidates stale, and the weekly plan with the spine", () => {
    const qc = seeded();
    const moves = getListGoalMovesQueryKey("g1", { limit: 20 });
    const cands = getListGoalSpendCandidatesQueryKey("g1");
    const weekly = ["/api/avalanche/weekly", {}];
    for (const k of [moves, cands, weekly]) qc.setQueryData(k, { seeded: true });
    invalidateAfterWrite(qc);
    expect(invalidated(qc, moves)).toBe(true);
    expect(invalidated(qc, cands)).toBe(true);
    expect(invalidated(qc, weekly)).toBe(true);
    expect(invalidated(qc, SIGNAL_90)).toBe(true);
  });

  it("(on its way) marks the held card payments stale: a bank row that arrives can release one", () => {
    const qc = seeded();
    const held = ["/api/forecast/on-its-way", { limit: 100 }];
    qc.setQueryData(held, { seeded: true });
    invalidateAfterWrite(qc);
    expect(invalidated(qc, held)).toBe(true);
  });

  it("marks the spine stale", () => {
    const qc = seeded();
    invalidateAfterWrite(qc);
    expect(invalidated(qc, SPINE)).toBe(true);
  });

  it("marks 'Why this number?' stale, so it is never older than the tile", () => {
    const qc = seeded();
    invalidateAfterWrite(qc);
    expect(invalidated(qc, EXPLAIN)).toBe(true);
  });

  it("marks every /api/reports/ aggregate stale", () => {
    const qc = seeded();
    invalidateAfterWrite(qc);
    expect(invalidated(qc, REPORTS)).toBe(true);
  });

  it("(PR14) marks the Chase ledger's pages and balances stale: review counts and balances move with any write", () => {
    const qc = seeded();
    invalidateAfterWrite(qc);
    expect(invalidated(qc, LEDGER_PAGES)).toBe(true);
    expect(invalidated(qc, LEDGER_BALANCES)).toBe(true);
  });

  it("(T1) marks the banking review stale: its balance and check are the spine's", () => {
    const qc = seeded();
    invalidateAfterWrite(qc);
    expect(invalidated(qc, REVIEW)).toBe(true);
  });

  it("(C5) marks the cash signal stale at every horizon: a plan set on Spending flips the Forecast's reserve", () => {
    const qc = seeded();
    invalidateAfterWrite(qc);
    expect(invalidated(qc, SIGNAL_30)).toBe(true);
    expect(invalidated(qc, SIGNAL_90)).toBe(true);
  });

  it("(AVAL-W) marks the weekly avalanche stale: each week pays what the forecast says is safe", () => {
    const qc = new QueryClient();
    for (const k of [["/api/avalanche/weekly"], UNRELATED]) qc.setQueryData(k, { seeded: true });
    invalidateAfterWrite(qc);
    expect(invalidated(qc, ["/api/avalanche/weekly"])).toBe(true);
    expect(invalidated(qc, UNRELATED)).toBe(false);
  });
  it("(2026-11-12) marks Banking's Needs you stale: a category or match written anywhere can settle one of its rows", () => {
    const qc = new QueryClient();
    for (const k of [["/api/banking/needs-you"], UNRELATED]) qc.setQueryData(k, { seeded: true });
    invalidateAfterWrite(qc);
    expect(invalidated(qc, ["/api/banking/needs-you"])).toBe(true);
    expect(invalidated(qc, UNRELATED)).toBe(false);
  });
  it("leaves unrelated queries alone", () => {
    const qc = seeded();
    invalidateAfterWrite(qc);
    expect(invalidated(qc, UNRELATED)).toBe(false);
  });
});

describe("(PR14 review M3) writes that invalidate what they move themselves", () => {
  it("OWN_INVALIDATION opts a write out of the rule; any other write runs it", () => {
    expect(shouldInvalidateAfterWrite(undefined)).toBe(true);
    expect(shouldInvalidateAfterWrite({})).toBe(true);
    expect(shouldInvalidateAfterWrite(OWN_INVALIDATION)).toBe(false);
    const skipped = seeded();
    onWriteSuccess(skipped, { meta: OWN_INVALIDATION });
    for (const key of [SPINE, EXPLAIN, REPORTS, LEDGER_PAGES, LEDGER_BALANCES]) {
      expect(invalidated(skipped, key)).toBe(false);
    }
    const ran = seeded();
    onWriteSuccess(ran, {});
    expect(invalidated(ran, SPINE)).toBe(true);
    expect(invalidated(ran, LEDGER_PAGES)).toBe(true);
  });

  it("a review refreshes the Chase list pages only: not balances, the spine or reports", () => {
    const qc = seeded();
    void invalidateBankLedgerLists(qc);
    expect(invalidated(qc, LEDGER_PAGES)).toBe(true);
    for (const key of [LEDGER_BALANCES, SPINE, EXPLAIN, REPORTS, UNRELATED]) {
      expect(invalidated(qc, key)).toBe(false);
    }
  });
});

describe("invalidateAfterWrite — the literal keys", () => {
  it("the literal keys are the generated client's", async () => {
    const { AMEX_SUMMARY_KEY } = await import("./mutationInvalidation");
    expect([...AMEX_SUMMARY_KEY]).toEqual((await import("@workspace/api-client-react")).getGetAmexSummaryQueryKey());
    const { CASH_SIGNAL_KEY } = await import("./mutationInvalidation");
    expect([...CASH_SIGNAL_KEY]).toEqual((await import("@workspace/api-client-react")).getGetForecastCashSignalQueryKey());
    const { AVALANCHE_WEEKLY_KEY } = await import("./mutationInvalidation");
    expect([...AVALANCHE_WEEKLY_KEY]).toEqual((await import("@workspace/api-client-react")).getGetAvalancheWeeklyQueryKey());
    const { BUDGET_PICTURE_KEY } = await import("./mutationInvalidation");
    expect([...BUDGET_PICTURE_KEY]).toEqual((await import("@workspace/api-client-react")).getGetBudgetPictureQueryKey().slice(0, 1));
    const { MAIN_BANK_KEY } = await import("./mutationInvalidation");
    expect([...MAIN_BANK_KEY]).toEqual((await import("@workspace/api-client-react")).getGetMainBankQueryKey());
  });

  it("any write marks the main-bank answer stale (a choice moves Banking, Forecast, Overview, Pay this Friday and Watch)", () => {
    const qc = new QueryClient();
    qc.setQueryData(["/api/forecast/main-bank"], { state: "ok" });
    invalidateAfterWrite(qc);
    expect(qc.getQueryState(["/api/forecast/main-bank"])?.isInvalidated).toBe(true);
  });
});

describe("invalidateAfterWrite — the Budget Picture", () => {
  it("marks every month of the Picture card stale on any write", () => {
    const qc = new QueryClient();
    qc.setQueryData(["/api/budget/picture", { month: "2026-12" }], { x: 1 });
    qc.setQueryData(["/api/budget/picture", { month: "2026-11" }], { x: 2 });
    qc.setQueryData(["/api/unrelated"], { x: 3 });
    invalidateAfterWrite(qc);
    expect(qc.getQueryState(["/api/budget/picture", { month: "2026-12" }])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(["/api/budget/picture", { month: "2026-11" }])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(["/api/unrelated"])?.isInvalidated).toBe(false);
  });
});

describe("invalidateAfterWrite — the Watch (W1)", () => {
  it("marks the Watch and its record stale, and leaves an unrelated key alone", () => {
    const qc = new QueryClient();
    const watch = ["/api/watch"];
    const record = ["/api/watch/record", { from: "2026-12-01", to: "2026-12-19" }];
    for (const k of [watch, record, UNRELATED]) qc.setQueryData(k, { seeded: true });
    invalidateAfterWrite(qc);
    expect(invalidated(qc, watch)).toBe(true);
    expect(invalidated(qc, record)).toBe(true);
    expect(invalidated(qc, UNRELATED)).toBe(false);
  });
  it("the keys are the generated client's", async () => {
    const api = await import("@workspace/api-client-react/features");
    expect(api.getGetWatchQueryKey()).toEqual(["/api/watch"]);
    expect(api.getGetWatchRecordQueryKey()[0]).toBe("/api/watch/record");
  });
});

describe("invalidateAfterWrite — the Amex summary (T4)", () => {
  it("marks every Amex summary stale, whatever its params", () => {
    const qc = new QueryClient();
    const amex = ["/api/amex/summary", { mode: "week" }];
    for (const k of [amex, UNRELATED]) qc.setQueryData(k, { seeded: true });
    invalidateAfterWrite(qc);
    expect(invalidated(qc, amex)).toBe(true);
    expect(invalidated(qc, UNRELATED)).toBe(false);
  });
});

describe("invalidateAfterWrite — the rows behind the Amex figures (click-in)", () => {
  it("marks every pop-up's rows stale, whatever the card, period, bucket or day", async () => {
    const qc = new QueryClient();
    const rows = ["/api/amex/summary/rows", { accountId: "all", from: "2026-10-04", to: "2026-10-10", bucket: "purchases", day: "2026-10-06" }];
    for (const k of [rows, UNRELATED]) qc.setQueryData(k, { seeded: true });
    invalidateAfterWrite(qc);
    expect(invalidated(qc, rows)).toBe(true);
    expect(invalidated(qc, UNRELATED)).toBe(false);
  });
  it("the literal key is the generated client's", async () => {
    const { AMEX_ROWS_KEY } = await import("./mutationInvalidation");
    const api = await import("@workspace/api-client-react");
    expect([...AMEX_ROWS_KEY]).toEqual(api.getGetAmexSummaryRowsQueryKey().slice(0, 1));
  });
});

describe("invalidateAfterWrite — the Brain (W6)", () => {
  it("marks what H2 knows stale after any write, and leaves an unrelated key alone", () => {
    const qc = new QueryClient();
    const brain = ["/api/watch/brain"];
    for (const k of [brain, UNRELATED]) qc.setQueryData(k, { seeded: true });
    invalidateAfterWrite(qc);
    expect(invalidated(qc, brain)).toBe(true);
    expect(invalidated(qc, UNRELATED)).toBe(false);
  });
  it("the key is the generated client's", async () => {
    const { WATCH_BRAIN_KEY } = await import("./mutationInvalidation");
    expect([...WATCH_BRAIN_KEY]).toEqual((await import("@workspace/api-client-react/features")).getGetWatchBrainQueryKey());
  });
});

describe("Best cut follows the plan (Polish Q1)", () => {
  const fixes = ["/api/watch/fixes"];
  it("any write marks the Best cut stale, and an unrelated key stays", () => {
    const qc = new QueryClient();
    for (const k of [fixes, UNRELATED]) qc.setQueryData(k, { seeded: true });
    invalidateAfterWrite(qc);
    expect(invalidated(qc, fixes)).toBe(true);
    expect(invalidated(qc, UNRELATED)).toBe(false);
  });
  it("a write that moves the forecast (the weekly plan's curve: a payment, an extra, a debt) marks it stale too", async () => {
    const { invalidateForecastFamily } = await import("./invalidateForecast");
    const qc = new QueryClient();
    for (const k of [fixes, UNRELATED]) qc.setQueryData(k, { seeded: true });
    invalidateForecastFamily(qc);
    expect(invalidated(qc, fixes)).toBe(true);
    expect(invalidated(qc, UNRELATED)).toBe(false);
  });
  it("the key is the generated client's", async () => {
    const { WATCH_FIXES_KEY } = await import("./mutationInvalidation");
    expect([...WATCH_FIXES_KEY]).toEqual((await import("@workspace/api-client-react/features")).getGetWatchFixesQueryKey());
  });
});

describe("(Get it back)", () => {
  it("marks the page and the rows behind its figures stale after a write", () => {
    const qc = seeded();
    const page = ["/api/cards/get-it-back", { year: 2026 }];
    const rows = ["/api/cards/get-it-back/rows", { key: "summary:credits", year: 2026 }];
    for (const k of [page, rows]) qc.setQueryData(k, { seeded: true });
    invalidateAfterWrite(qc);
    expect(invalidated(qc, page)).toBe(true);
    expect(invalidated(qc, rows)).toBe(true);
  });
});
