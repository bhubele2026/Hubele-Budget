import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

// Made-up numbers only. The weekly plan and the pay mutations come from the lazy features module.
const plan: { current: unknown } = { current: undefined };
const payMutate = vi.fn();
const undoMutate = vi.fn();
vi.mock("@workspace/api-client-react/features", () => ({
  useGetAvalancheWeekly: () => ({ data: plan.current, isLoading: false, isError: false }),
  usePayAvalancheWeek: () => ({ mutate: payMutate, isPending: false }),
  useUndoAvalancheWeekPay: () => ({ mutate: undoMutate, isPending: false }),
  getGetAvalancheWeeklyQueryKey: () => ["avalanche-weekly"],
}));
// The card's one name is pinned in lib/cardName.test.ts and cardNamesOneName.test.tsx; this file is about something else.
vi.mock("@/hooks/use-card-names", () => ({
  useCardNames: () => ({ prefs: { names: {}, brands: {} }, debtName: (d: { name: string }) => d.name, savedName: (n: string) => n }),
}));
// The pop-up itself is pinned elsewhere; here its source (the names it opens) is what counts.
const opened: { sources: Array<{ title: string; query: { initialData: { pieces: Array<{ label: string }> } } }> } = { sources: [] };
vi.mock("@/components/details/useDetails", () => ({
  useDetails: () => ({ open: (src: never) => { opened.sources.push(src); }, node: null }),
}));
const settings: { cadence: "weekly" | "monthly" } = { cadence: "weekly" };
vi.mock("@workspace/api-client-react", () => ({
  useGetAvalancheSettings: () => ({ data: { extraCadence: settings.cadence, extraWeekday: 5 } }),
  useListDebts: () => ({ data: [{ id: "card-a", name: "Card A", apr: "0.2999", balance: "100", minPayment: "10", status: "active" }] }),
  getListDebtsQueryKey: () => ["debts"],
  getGetAvalancheExtraQueryKey: () => ["av-extra"],
}));
vi.mock("@/lib/invalidateForecast", () => ({ invalidateForecastFamily: () => {} }));

import { PayThisFridayCard, PayThisFridayRow, shortDay } from "./PayThisFriday";

const week = (over: Record<string, unknown> = {}) => ({
  date: "2030-01-04",
  planned: 100,
  room: 1881.47,
  due: 1881.47,
  paid: 1881.47,
  basis: "curve",
  answered: false,
  nextTarget: { debtId: "card-a", name: "Card A" },
  targets: [{ debtId: "card-a", name: "Card A", amount: 1881.47, paidOff: false }],
  paidOff: [],
  ...over,
});
const weekly = (over: Record<string, unknown> = {}) => ({
  cadence: "weekly",
  weekday: 5,
  monthlyTarget: 1000,
  targetWeekly: 230,
  cashBuffer: 500,
  weeks: [week(), week({ date: "2030-01-11", paid: 500 }), week({ date: "2030-01-18", paid: 250 })],
  payoffs: [],
  debtFreeDate: "2031-10-29",
  curveThrough: "2030-12-06",
  ranOutOfTime: false,
  lastPaid: null,
  ...over,
});

function wrap(node: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>);
}

beforeEach(() => {
  cleanup();
  payMutate.mockReset();
  undoMutate.mockReset();
  settings.cadence = "weekly";
  plan.current = weekly();
});

describe("PayThisFridayRow (the Overview's row)", () => {
  it("shows the amount to the cent, which debt, and presses We paid it with this week's date", () => {
    wrap(<PayThisFridayRow />);
    expect(screen.getByTestId("pay-friday-amount").textContent).toBe("$1,881.47");
    expect(screen.getByTestId("pay-friday-debt").textContent).toBe("Card A");
    fireEvent.click(screen.getByText("We paid it"));
    expect(payMutate).toHaveBeenCalledWith({ data: { date: "2030-01-04" } });
  });

  it("a paid week shows the Paid chip and Undo; no We paid it, so no payment is claimed that did not happen", () => {
    plan.current = weekly({
      lastPaid: { id: "p1", date: "2030-01-04", total: 833.31, undoable: true, targets: [{ debtId: "card-a", name: "Card A", amount: 833.31, linked: false, paidOff: false }] },
    });
    wrap(<PayThisFridayRow />);
    expect(screen.getByTestId("pay-friday-paid-chip").textContent).toBe("Paid Jan 4 · $833.31");
    expect(screen.queryByText("We paid it")).toBeNull();
    fireEvent.click(screen.getByText("Undo"));
    expect(undoMutate).toHaveBeenCalledWith({ id: "p1" });
  });

  it("draws nothing for a monthly household", () => {
    settings.cadence = "monthly";
    plan.current = undefined;
    const { container } = wrap(<PayThisFridayRow />);
    expect(container.textContent).toBe("");
  });
});

describe("PayThisFridayCard", () => {
  it("lists the next payments (whole dollars) and expands to all", () => {
    wrap(<PayThisFridayCard chips={<span>chip</span>} monthly={null} />);
    expect(screen.getByTestId("avalanche-week-2030-01-11").textContent).toContain("$500");
    expect(screen.getByTestId("avalanche-week-2030-01-18").textContent).toContain("$250");
    // Only two next payments exist: no "All N" toggle.
    expect(screen.queryByText(/^All /)).toBeNull();
    expect(screen.getByTestId("pay-friday-amount").textContent).toContain("$1,881");
    expect(screen.getByTestId("pay-friday-amount").textContent).toContain(".47");
  });
});

// Small truths T4.6: Overview and Debt word the debts of a payment as the Forecast does ("11 debts") and open the names.
describe("a payment to many debts reads as a count, the names one click away", () => {
  const eleven = Array.from({ length: 11 }, (_, i) => ({ debtId: `d${i}`, name: `Card ${i + 1}`, amount: 10, paidOff: false }));
  const many = () => weekly({ weeks: [week({ targets: eleven, paid: 110 })] });

  it("the Overview row reads '11 debts' and a click lists every name", () => {
    plan.current = many();
    opened.sources = [];
    wrap(<PayThisFridayRow />);
    expect(screen.getByTestId("pay-friday-debt").textContent).toBe("11 debts");
    fireEvent.click(screen.getByTestId("pay-friday-debts-open"));
    expect(opened.sources).toHaveLength(1);
    expect(opened.sources[0]!.title).toBe("Pay this Friday");
    expect(opened.sources[0]!.query.initialData.pieces.map((p) => p.label)).toEqual(eleven.map((t) => t.name));
  });

  it("the Debt card reads '11 debts' too", () => {
    plan.current = many();
    wrap(<PayThisFridayCard chips={<span>chip</span>} monthly={null} />);
    expect(screen.getByTestId("pay-friday-debt").textContent).toBe("11 debts");
    expect(screen.getByTestId("pay-friday-debts-open")).toBeTruthy();
  });

  it("two debts or fewer keep their names, as the Forecast does", () => {
    plan.current = weekly({ weeks: [week({ targets: eleven.slice(0, 2), paid: 20 })] });
    wrap(<PayThisFridayRow />);
    expect(screen.getByTestId("pay-friday-debt").textContent).toBe("Card 1 + Card 2");
    expect(screen.queryByTestId("pay-friday-debts-open")).toBeNull();
  });
});

// The Next list: a row with more than two debts reads as a count, as the top figure does; the names open on a click.
describe("the Next list counts a row's debts", () => {
  const four = Array.from({ length: 4 }, (_, i) => ({ debtId: `d${i}`, name: `Card ${i + 1}`, amount: 25, paidOff: false }));
  it("a Next row with four debts reads '4 debts' and a click lists all four names", () => {
    plan.current = weekly({ weeks: [week(), week({ date: "2030-01-11", targets: four, paid: 100 })] });
    opened.sources = [];
    wrap(<PayThisFridayCard chips={<span>chip</span>} monthly={null} />);
    expect(screen.getByTestId("avalanche-week-debts-2030-01-11").textContent).toBe("4 debts");
    expect(screen.getByTestId("avalanche-week-2030-01-11").textContent).not.toContain("Card 1");
    fireEvent.click(screen.getByTestId("avalanche-week-debts-open-2030-01-11"));
    expect(opened.sources).toHaveLength(1);
    expect(opened.sources[0]!.query.initialData.pieces.map((p) => p.label)).toEqual(four.map((t) => t.name));
  });
  it("a two-debt Next row keeps both names", () => {
    plan.current = weekly({ weeks: [week(), week({ date: "2030-01-11", targets: four.slice(0, 2), paid: 50 })] });
    wrap(<PayThisFridayCard chips={<span>chip</span>} monthly={null} />);
    expect(screen.getByTestId("avalanche-week-2030-01-11").textContent).toContain("Card 1 + Card 2");
    expect(screen.queryByTestId("avalanche-week-debts-open-2030-01-11")).toBeNull();
  });
});

describe("shortDay", () => {
  it("is a household day with no timezone shift", () => {
    expect(shortDay("2026-12-25")).toBe("Dec 25");
  });
});
