import React from "react";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WATCH_FIXES_KEY, WATCH_LEARNED_KEY } from "@/lib/mutationInvalidation";

// (Watch W3) The "What H2 has learned" section, with the generated hooks mocked: it draws what the server sent, forgets
// a rule through the one write, and shows only the habit and trend findings it was handed.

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

import { Learned, monthWords, soonerWords } from "./Learned";

const finding = (id: string, kind: string, summary: string) => ({ id, kind, severity: "info", summary, facts: {}, merchant: null, firstSeen: "", lastSeen: "", closedAt: null, answer: null });

function mount(findings: unknown[] = []) {
  const qc = new QueryClient();
  const spy = vi.spyOn(qc, "invalidateQueries");
  render(
    <QueryClientProvider client={qc}>
      <Learned findings={findings as never} />
    </QueryClientProvider>,
  );
  return spy;
}

beforeEach(() => {
  forgetMutate.mockReset();
  learnedData = {
    counts: { merchants: 42, categories: 11, lines: 3, repeatMerchants: 4, yearly: 1 },
    computedAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
    weeksCovered: 8,
    loweredKinds: [],
    expected: [{ id: "r1", kind: "big_charge", line: "A big charge: CEDAR PHARMACY, about $75 is expected.", createdAt: "2026-12-16T12:00:00Z" }],
  };
  fixesData = {
    debtFreeMonth: "2029-04",
    skipped: null,
    fixes: [
      { id: "f1", kind: "repeat_charge", name: "HARBOR GAS", monthly: 277, daysSooner: 122, getsOutOfDebt: false, interestSaved: 410.5, debtFreeMonth: "2028-12" },
      { id: "f2", kind: "line_overshoot", name: "Line C", monthly: 36.08, daysSooner: 0, getsOutOfDebt: false, interestSaved: 21, debtFreeMonth: "2029-04" },
    ],
  };
});
afterEach(cleanup);

describe("<Learned />", () => {
  it("says how much H2 has a normal for, and when it learned it", () => {
    mount();
    expect(screen.getByTestId("learned-stores").textContent).toBe("42");
    expect(screen.getByTestId("learned-categories").textContent).toBe("11");
    expect(screen.getByTestId("learned-weeks").textContent).toBe("8");
    expect(screen.getByTestId("watch-learned-counts").textContent).toMatch(/Learned 3 hours? ago/);
  });

  it("lists each expected rule as one line with Forget, which calls the delete and refreshes the two reads", () => {
    const spy = mount();
    const row = screen.getByTestId("expected-rule");
    expect(within(row).getByText("A big charge: CEDAR PHARMACY, about $75 is expected.")).toBeTruthy();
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
    expect(rows[0]!.textContent).toContain("122 days sooner");
    expect(rows[1]!.textContent).toContain("Same month");
    expect(screen.getByTestId("watch-learned-fixes").textContent).toContain("Debt-free Apr 2029");
  });

  it("draws only the habit and trend findings as plain lines", () => {
    mount([
      finding("a", "line_habit", "Line C ended over in 5 of the last 6 weeks."),
      finding("b", "category_trend", "Fuel has crept up."),
      finding("c", "weekly_line", "Not a habit."),
      finding("d", "big_charge", "Not a trend."),
    ]);
    const lines = screen.getAllByTestId("habit-line").map((x) => x.textContent);
    expect(lines).toEqual(["Line C ended over in 5 of the last 6 weeks.", "Fuel has crept up."]);
  });

  it("says so, in few words, when nothing is learned, expected or ranked", () => {
    learnedData = { counts: { merchants: 0, categories: 0, lines: 0, repeatMerchants: 0, yearly: 0 }, computedAt: null, weeksCovered: 0, loweredKinds: [], expected: [] };
    fixesData = { debtFreeMonth: null, skipped: "no debt is in the plan", fixes: [] };
    mount();
    expect(screen.getByText("Nothing learned yet. H2 learns overnight.")).toBeTruthy();
    expect(screen.getByText("Nothing marked expected.")).toBeTruthy();
    expect(screen.getByText("Nothing to rank yet.")).toBeTruthy();
    expect(screen.queryByTestId("watch-learned-habits")).toBeNull();
  });

  it("words: months, and days sooner", () => {
    expect(monthWords("2029-04")).toBe("Apr 2029");
    expect(monthWords(null)).toBe("");
    expect(soonerWords({ daysSooner: 61, getsOutOfDebt: false })).toBe("61 days sooner");
    expect(soonerWords({ daysSooner: null, getsOutOfDebt: true })).toBe("Gets you out of debt");
  });
});
