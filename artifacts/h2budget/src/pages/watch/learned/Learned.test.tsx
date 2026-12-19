import React from "react";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WATCH_FIXES_KEY, WATCH_LEARNED_KEY } from "@/lib/mutationInvalidation";

// (Watch W3) The pieces the one "What H2 knows about us" section draws (stats line, rules, best cut), with the generated
// hooks mocked: they draw what the server sent, forget a rule through the one write, and draw nothing when empty.

const forgetMutate = vi.fn();
let learnedData: unknown;
let fixesData: unknown;

vi.mock("@workspace/api-client-react/features", () => ({
  getGetWatchLearnedQueryKey: () => ["/api/watch/learned"],
  getGetWatchFixesQueryKey: () => ["/api/watch/fixes"],
  useGetWatchLearned: () => ({ data: learnedData, isLoading: false, isError: false, isFetching: false, status: "success" }),
  useGetWatchFixes: () => ({ data: fixesData, isLoading: false, isError: false, isFetching: false, status: "success" }),
  useForgetWatchExpected: () => ({ mutate: forgetMutate, isPending: false }),
}));

import { BestCut, ExpectedRule, learnedLine, monthWords, soonerWords, useLearned } from "./Learned";

function Probe() {
  const l = useLearned();
  return (
    <div>
      <div data-testid="line">{l.line ?? ""}</div>
      {l.expected.map((r) => (
        <ExpectedRule key={r.id} rule={r} />
      ))}
      <BestCut />
    </div>
  );
}

function mount() {
  const qc = new QueryClient();
  const spy = vi.spyOn(qc, "invalidateQueries");
  render(
    <QueryClientProvider client={qc}>
      <Probe />
    </QueryClientProvider>,
  );
  return spy;
}

beforeEach(() => {
  forgetMutate.mockReset();
  learnedData = {
    counts: { merchants: 14, categories: 9, lines: 3, repeatMerchants: 4, yearly: 1 },
    computedAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
    weeksCovered: 12,
    loweredKinds: [],
    expected: [{ id: "r1", kind: "big_charge", line: "A big charge: CEDAR PHARMACY, about $75 is expected.", createdAt: "2026-12-16T12:00:00Z" }],
  };
  fixesData = {
    debtFreeMonth: "2029-04",
    skipped: null,
    fixes: [
      { id: "f1", kind: "repeat_charge", name: "HARBOR GAS", monthly: 277, daysSooner: 122, monthsSooner: 4, getsOutOfDebt: false, interestSaved: 410.5, debtFreeMonth: "2028-12" },
      { id: "f2", kind: "line_overshoot", name: "Line C", monthly: 36.08, daysSooner: 0, monthsSooner: 0, getsOutOfDebt: false, interestSaved: 21, debtFreeMonth: "2029-04" },
    ],
  };
});
afterEach(cleanup);

describe("the learned pieces", () => {
  it("says what H2 has learned from as one line of text", () => {
    mount();
    expect(screen.getByTestId("line").textContent).toBe("Learned from 12 weeks: 14 stores, 9 categories");
    expect(learnedLine({ counts: { merchants: 1, categories: 1 }, weeksCovered: 1 })).toBe("Learned from 1 week: 1 store, 1 category");
    expect(learnedLine({ counts: { merchants: 0, categories: 0 }, weeksCovered: 0 })).toBeNull();
    expect(learnedLine(undefined)).toBeNull();
  });

  it("lists each expected rule as one row with where it came from and Forget, which calls the delete and refreshes the two reads", () => {
    const spy = mount();
    const row = screen.getByTestId("expected-rule");
    expect(within(row).getByText("A big charge: CEDAR PHARMACY, about $75 is expected.")).toBeTruthy();
    expect(row.textContent).toContain("You answered Expected");
    fireEvent.click(within(row).getByRole("button", { name: "Forget" }));
    expect(forgetMutate).toHaveBeenCalledTimes(1);
    expect(forgetMutate.mock.calls[0]![0]).toEqual({ id: "r1" });
    forgetMutate.mock.calls[0]![1].onSuccess();
    const keys = spy.mock.calls.map((c) => (c[0] as { queryKey: readonly unknown[] }).queryKey);
    expect(keys).toEqual([WATCH_LEARNED_KEY, WATCH_FIXES_KEY]);
  });

  it("shows the ranked cuts with dollars a month and how much sooner debt-free", () => {
    mount();
    const rows = screen.getAllByTestId("ranked-fix");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain("HARBOR GAS");
    expect(rows[0]!.textContent).toContain("$277");
    expect(rows[0]!.textContent).toContain("4 months sooner");
    expect(rows[1]!.textContent).toContain("Same month");
    expect(screen.getByTestId("watch-learned-fixes").textContent).toContain("Debt-free Apr 2029");
  });

  it("draws nothing for an empty state: no cut block without a row, no rule row without a rule", () => {
    learnedData = { counts: { merchants: 0, categories: 0, lines: 0, repeatMerchants: 0, yearly: 0 }, computedAt: null, weeksCovered: 0, loweredKinds: [], expected: [] };
    fixesData = { debtFreeMonth: null, skipped: "no debt is in the plan", fixes: [] };
    mount();
    expect(screen.queryByTestId("watch-learned-fixes")).toBeNull();
    expect(screen.queryByTestId("expected-rule")).toBeNull();
    expect(screen.getByTestId("line").textContent).toBe("");
  });

  it("words: months, and whole months sooner", () => {
    expect(monthWords("2029-04")).toBe("Apr 2029");
    expect(monthWords(null)).toBe("");
    expect(soonerWords({ monthsSooner: 5, getsOutOfDebt: false })).toBe("5 months sooner");
    expect(soonerWords({ monthsSooner: 1, getsOutOfDebt: false })).toBe("1 month sooner");
    expect(soonerWords({ monthsSooner: 0, getsOutOfDebt: false })).toBe("Same month");
    expect(soonerWords({ monthsSooner: null, getsOutOfDebt: true })).toBe("Gets you out of debt");
  });
});
