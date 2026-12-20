import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// Made-up numbers only. One card, one source: the weekly plan for a weekly household.
const wk: { current: unknown } = { current: undefined };
vi.mock("@workspace/api-client-react/features", () => ({
  useGetAvalancheWeekly: () => ({ data: wk.current }),
}));
const cadence: { current: "weekly" | "monthly" } = { current: "weekly" };
vi.mock("./usePayoffPlan", () => ({
  usePayoffPlan: () => ({
    debts: [{ id: "a" }],
    settings: { extraCadence: cadence.current },
    activeDebts: [{ id: "a", balance: 900 }],
    payoffPct: 40,
    totalBalance: 900,
    sim: { ranOutOfTime: false, debtFreeDate: new Date(2028, 8, 15), totalInterestPaid: 777 },
    lineData: [
      { month: "Jan 2027", balance: 900 },
      { month: "Sep 2028", balance: 0 },
    ],
  }),
}));
const line: { current: Array<{ month: string; balance: number }> } = { current: [] };
vi.mock("./PayoffLine", () => ({
  default: ({ data }: { data: Array<{ month: string; balance: number }> }) => {
    line.current = data;
    return <div data-testid="line" />;
  },
}));

import { DebtPaidOffCard, weeklyLine } from "./DebtPaidOffCard";

const plan = (over: Record<string, unknown> = {}) => ({
  weeks: [
    { date: "2999-01-08", owedAfter: 800 },
    { date: "2999-01-15", owedAfter: 500 },
  ],
  debtFreeDate: "2999-02-03",
  ranOutOfTime: false,
  totalInterest: 42,
  ...over,
});
const wrap = () => render(<QueryClientProvider client={new QueryClient()}><DebtPaidOffCard /></QueryClientProvider>);

beforeEach(() => {
  cleanup();
  cadence.current = "weekly";
  wk.current = plan();
  line.current = [];
});

describe("DebtPaidOffCard", () => {
  it("weekly: chip, interest and line all come from the weekly plan", async () => {
    wrap();
    expect(screen.getByTestId("avalanche-debt-free-hint").textContent).toBe("Debt-free Feb 2999");
    expect(screen.getByTestId("avalanche-interest-left").textContent).toBe("Interest left $42");
    await screen.findByTestId("line");
    expect(line.current[0]).toMatchObject({ balance: 900 });
    expect(line.current.slice(1)).toEqual([
      { month: "2999-01-08", balance: 800 },
      { month: "2999-01-15", balance: 500 },
      { month: "2999-02-03", balance: 0 },
    ]);
  });

  it("weekly, plan out of time: draws what exists, claims no end and no interest", async () => {
    wk.current = plan({ debtFreeDate: null, ranOutOfTime: true });
    wrap();
    expect(screen.getByTestId("avalanche-debt-free-hint").textContent).toBe("No payoff date");
    expect(screen.queryByTestId("avalanche-interest-left")).toBeNull();
    await screen.findByTestId("line");
    expect(line.current[line.current.length - 1]).toEqual({ month: "2999-01-15", balance: 500 });
  });

  it("weekly, no payoff date and weeks with no balance figure: no point with a missing balance ever reaches the line (no NaN)", async () => {
    wk.current = plan({ debtFreeDate: null, ranOutOfTime: true, weeks: [{ date: "2999-01-08" }, { date: "2999-01-15" }] as never });
    wrap();
    expect(screen.getByTestId("avalanche-debt-free-hint").textContent).toBe("No payoff date");
    // the one real point (today's total) is fewer than two: the line's box is empty, nothing is handed to the chart
    expect(screen.queryByTestId("line")).toBeNull();
    expect(line.current.every((p) => Number.isFinite(p.balance))).toBe(true);
  });

  it("weekly: shows no chip while the plan loads", () => {
    wk.current = undefined;
    wrap();
    expect(screen.queryByTestId("avalanche-debt-free-hint")).toBeNull();
  });

  it("monthly: the shared simulation, unchanged", async () => {
    cadence.current = "monthly";
    wrap();
    expect(screen.getByTestId("avalanche-debt-free-hint").textContent).toBe("Debt-free Sep 2028");
    expect(screen.getByTestId("avalanche-interest-left").textContent).toBe("Interest left $777");
    await screen.findByTestId("line");
    expect(line.current[0]).toEqual({ month: "Jan 2027", balance: 900 });
  });
});

describe("weeklyLine", () => {
  it("ends at 0 on the payment day that is the debt-free day (no duplicate point)", () => {
    const pts = weeklyLine({ weeks: [{ date: "2999-01-08", owedAfter: 0 }], debtFreeDate: "2999-01-08", ranOutOfTime: false }, 100, true);
    expect(pts.map((p) => p.month)).toEqual([pts[0]!.month, "2999-01-08"]);
    expect(pts[1]!.balance).toBe(0);
  });
  it("is empty without debts or weeks", () => {
    expect(weeklyLine({ weeks: [], debtFreeDate: null, ranOutOfTime: false }, 0, true)).toEqual([]);
    expect(weeklyLine({ weeks: [{ date: "2999-01-08", owedAfter: 5 }], debtFreeDate: null, ranOutOfTime: true }, 0, false)).toEqual([]);
  });
});
