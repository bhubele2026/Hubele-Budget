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

describe("invalidateAfterWrite — the money position and the ways back (F7)", () => {
  it("marks both stale, so a filed charge or a carry-over never leaves them old", () => {
    const qc = new QueryClient();
    qc.setQueryData(["/api/money/position"], { seeded: true });
    qc.setQueryData(["/api/money/ways-back"], { seeded: true });
    qc.setQueryData(UNRELATED, { seeded: true });
    invalidateAfterWrite(qc);
    expect(invalidated(qc, ["/api/money/position"])).toBe(true);
    expect(invalidated(qc, ["/api/money/ways-back"])).toBe(true);
    expect(invalidated(qc, UNRELATED)).toBe(false);
  });
  it("the literal keys are the generated client's", async () => {
    const f = await import("@workspace/api-client-react/features");
    const { MONEY_POSITION_KEY, WAYS_BACK_KEY } = await import("./mutationInvalidation");
    expect([...MONEY_POSITION_KEY]).toEqual(f.getGetMoneyPositionQueryKey());
    expect([...WAYS_BACK_KEY]).toEqual(f.getGetWaysBackQueryKey());
    const { PERIOD_BREAKDOWN_KEY, AMEX_SUMMARY_KEY } = await import("./mutationInvalidation");
    expect([...PERIOD_BREAKDOWN_KEY]).toEqual(f.getGetPeriodBreakdownQueryKey());
    expect([...AMEX_SUMMARY_KEY]).toEqual((await import("@workspace/api-client-react")).getGetAmexSummaryQueryKey());
    const { CASH_SIGNAL_KEY } = await import("./mutationInvalidation");
    expect([...CASH_SIGNAL_KEY]).toEqual((await import("@workspace/api-client-react")).getGetForecastCashSignalQueryKey());
    const { AVALANCHE_WEEKLY_KEY } = await import("./mutationInvalidation");
    expect([...AVALANCHE_WEEKLY_KEY]).toEqual((await import("@workspace/api-client-react")).getGetAvalancheWeeklyQueryKey());
  });
});

describe("invalidateAfterWrite — Spending and the Amex summary (T4)", () => {
  it("marks every period breakdown and every Amex summary stale, whatever their params", () => {
    const qc = new QueryClient();
    const wk = ["/api/money/period-breakdown", { period: "week", start: "2026-10-11", rowsPerGroup: 50 }];
    const acct = ["/api/money/period-breakdown", { period: "month", start: "2026-10-01", account: "a1" }];
    const amex = ["/api/amex/summary", { mode: "week" }];
    for (const k of [wk, acct, amex, UNRELATED]) qc.setQueryData(k, { seeded: true });
    invalidateAfterWrite(qc);
    for (const k of [wk, acct, amex]) expect(invalidated(qc, k)).toBe(true);
    expect(invalidated(qc, UNRELATED)).toBe(false);
  });
});
