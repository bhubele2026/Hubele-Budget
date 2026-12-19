// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/**
 * ⭐ (click-in 2) The Budget Picture's marks open what is behind their figure: a funnel layer and a river node open their lines,
 * a box its charges, a calendar day its rows and a week its days. Made-up household; the endpoints are stubbed to answer with the
 * figure the mark shows, so these tests read the TIE (footer = the mark's figure = the pieces' sum), the open/close and the focus.
 */
const state = vi.hoisted(() => ({ asked: [] as Array<{ what: string; params: unknown }> }));

const L = (categoryId: string, name: string, group: string, plan: string, actual: string, o: Record<string, unknown> = {}) => ({
  categoryId, name, kind: "expense", groupName: name, sourceKind: "manual", planSource: "bills", group, plan, actual,
  over: Math.max(0, Number(actual) - Number(plan)).toFixed(2), noBudget: false, weekly: group === "weekly", extraToDebt: false, inPlan: true, ...o,
});
const days = (start: string, spends: Array<string | null>) =>
  spends.map((spend, i) => {
    const d = new Date(`${start}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return { date: d.toISOString().slice(0, 10), inMonth: true, spend };
  });
const PICTURE = {
  monthStart: "2026-12-01",
  monthEnd: "2026-12-31",
  today: "2026-12-16",
  takeHome: { amount: "5000.00", paychecks: [{ categoryId: "p1", name: "Paycheck one", amount: "3000.00" }, { categoryId: "p2", name: "Paycheck two", amount: "2000.00" }] },
  funnel: {
    takeHome: "5000.00", planTotal: "2000.00", leftOver: "3000.00", toCardsAndLoans: "400.00",
    layers: [
      { key: "bills", lineCount: 1, plan: "1200.00", paid: "1260.00", over: "60.00", leftAfter: "3800.00" },
      { key: "minimums", lineCount: 1, plan: "100.00", paid: "100.00", over: "0.00", leftAfter: "3700.00" },
      { key: "everyday", lineCount: 0, plan: "0.00", paid: "0.00", over: "0.00", leftAfter: "3700.00" },
      { key: "weekly", lineCount: 1, plan: "400.00", paid: "300.00", over: "0.00", leftAfter: "3300.00" },
      { key: "extra", lineCount: 1, plan: "300.00", paid: "300.00", over: "0.00", leftAfter: "3000.00" },
    ],
  },
  lines: [
    L("c-rent", "Rent", "bills", "1200.00", "1260.00"),
    L("c-groc", "Groceries", "weekly", "400.00", "300.00"),
    L("c-card", "Store card", "cards", "100.00", "100.00", { planSource: "debts" }),
    L("c-extra", "Avalanche payment", "cards", "300.00", "300.00", { planSource: "debts", extraToDebt: true }),
  ],
  calendar: {
    weeklyAmount: "350.00",
    weeks: [
      { start: "2026-12-13", end: "2026-12-19", started: true, complete: false, total: "150.00", target: "350.00", diff: "-200.00", days: days("2026-12-13", ["50.00", "0.00", "100.00", null, null, null, null]) },
    ],
  },
};
vi.mock("@workspace/api-client-react", () => ({
  useGetBudgetPicture: () => ({ data: PICTURE, isError: false }),
  useGetSettings: () => ({ data: { preferences: { amexCardNames: {}, amexCardBrands: {} } } }),
  useListDebts: () => ({ data: [] }),
  useListPlaidItems: () => ({ data: [] }),
  useListCategories: () => ({ data: [] }),
  useUpdateTransaction: () => ({ mutateAsync: async () => undefined, isPending: false }),
  getListTransactionsQueryKey: (p?: unknown) => ["/api/transactions", p],
  getListCategoriesQueryKey: () => ["/api/categories"],
  getListCategorizationReviewQueryKey: () => ["/api/categorization-review"],
  useListTransactions: () => ({ data: [], isLoading: false }),
}));
const rowOf = (id: string, name: string, amount: string) => ({ id, key: id, date: "2026-12-14", name, description: name, accountName: "Card", mask: "0001", categoryId: "c", categoryName: "Cat", pending: false, amount });
vi.mock("@workspace/api-client-react/features", () => ({
  getGetBudgetMonthRowsQueryKey: (m: string, p: unknown) => [`/api/budget/months/${m}/rows`, p],
  getBudgetMonthRows: async (m: string, params: { categoryIds?: string }) => {
    state.asked.push({ what: "rows", params });
    return { total: "1260.00", count: 2, capped: false, rows: [rowOf("a", "Landlord", "1200.00"), rowOf("b", "Late fee", "60.00")] };
  },
  getGetBudgetPictureDayRowsQueryKey: (p: unknown) => ["/api/budget/picture/day-rows", p],
  getBudgetPictureDayRows: async (params: { date: string }) => {
    state.asked.push({ what: "day", params });
    return params.date === "2026-12-15" ? { total: "0.00", count: 0, capped: false, rows: [] } : { total: "100.00", count: 2, capped: false, rows: [rowOf("d1", "Corner Cafe", "60.00"), rowOf("d2", "Green Grocer", "40.00")] };
  },
  getGetBudgetLayerLinesQueryKey: (p: unknown) => ["/api/budget/picture/layer-lines", p],
  getBudgetLayerLines: async (params: { layer: string }) => {
    state.asked.push({ what: "layer", params });
    return { monthStart: "2026-12-01", layer: params.layer, count: 1, plan: "1200.00", paid: "1260.00", pieces: [{ categoryId: "c-rent", name: "Rent", plan: "1200.00", paid: "1260.00", over: "60.00", noBudget: false }] };
  },
}));
vi.mock("@/components/details/TxSheet", () => ({ default: () => null }));
// jsdom has no layout: give every chart a width so its marks draw.
vi.mock("./shared", async (orig) => ({ ...(await orig<typeof import("./shared")>()), useWidth: () => [{ current: null }, 1000] }));

import PictureCard from "./PictureCard";

const renderCard = (view: string) => {
  window.localStorage.setItem("h2:budget-picture-view", view);
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PictureCard monthStart="2026-12-01" />
    </QueryClientProvider>,
  );
};
const cents = (t: string | null) => Math.round(Number((t ?? "").replace(/[\u2212\u2013]/g, "-").replace(/[$,]/g, "")) * 100);
const pieceSum = () => screen.getAllByTestId(/^details-piece-amount-/).reduce((t, c) => t + cents(c.textContent), 0);
const closeIt = async () => {
  fireEvent.keyDown(screen.getByTestId("details-popup"), { key: "Escape" });
  await waitFor(() => expect(screen.queryByTestId("details-popup")).toBeNull());
};

describe("Budget Picture: click into every mark (click-in 2)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    state.asked.length = 0;
  });
  afterEach(cleanup);

  it("a funnel layer opens its lines; the footer is the layer's plan; Escape closes and focus returns; Enter opens it too", async () => {
    const { container } = renderCard("funnel");
    const band = container.querySelector<HTMLElement>('[data-stage="bills"]')!;
    expect(band.getAttribute("role")).toBe("button");
    band.focus();
    fireEvent.keyDown(band, { key: "Enter" });
    await waitFor(() => expect(screen.getByTestId("details-pieces")).toBeTruthy());
    expect(state.asked[0]).toMatchObject({ what: "layer", params: { month: "2026-12", layer: "bills" } });
    expect(screen.getByTestId("details-title").textContent).toBe("Bills");
    expect(screen.getByTestId("details-figure").textContent).toBe("$1,200");
    expect(screen.getByTestId("details-total").textContent).toBe("1 row · $1,200.00");
    expect(pieceSum()).toBe(120_000);
    // A line opens its charges; Back returns.
    fireEvent.click(within(screen.getByTestId("details-popup")).getByRole("button", { name: "Show the rows behind Rent" }));
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    expect(screen.getByTestId("details-figure").textContent).toBe("$1,260");
    fireEvent.click(screen.getByTestId("details-back"));
    await waitFor(() => expect(screen.getByTestId("details-title").textContent).toBe("Bills"));
    await closeIt();
    expect(document.activeElement).toBe(band);
    // A layer with no plan and nothing paid has no glass, so nothing to click.
    expect(container.querySelector('[data-stage="everyday"]')).toBeNull();
  });

  it("river: the picture is a group of buttons, and only a mark with a source is a button", () => {
    const { container } = renderCard("river");
    expect(container.querySelector('svg[aria-label^="Flow of"]')!.getAttribute("role")).toBe("group");
    const buttons = [...container.querySelectorAll('svg [role="button"]')];
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) expect(b.hasAttribute("data-click-in")).toBe(true);
  });

  it("sweeping the calendar fetches nothing: the rows load on the click", async () => {
    const { container } = renderCard("calendar");
    for (const d of container.querySelectorAll<HTMLElement>("[data-day]")) fireEvent.pointerEnter(d);
    await new Promise((r) => setTimeout(r, 50));
    expect(state.asked).toHaveLength(0);
    fireEvent.click(container.querySelector<HTMLElement>('[data-day="2026-12-13"]')!);
    await waitFor(() => expect(state.asked.length).toBe(1));
  });

  it("a river group, the take-home and the left-over each open pieces that add up to the figure on the node", async () => {
    renderCard("river");
    const node = (label: string) => screen.getAllByRole("button", { name: label })[0]!;
    fireEvent.click(node("Bills: $1,200"));
    await waitFor(() => expect(screen.getByTestId("details-pieces")).toBeTruthy());
    expect(screen.getByTestId("details-figure").textContent).toBe("$1,200");
    expect(pieceSum()).toBe(120_000);
    await closeIt();
    fireEvent.click(node("Take-home: $5,000"));
    await waitFor(() => expect(screen.getByTestId("details-pieces")).toBeTruthy());
    expect(screen.getByTestId("details-figure").textContent).toBe("$5,000");
    expect(pieceSum()).toBe(500_000);
    await closeIt();
    fireEvent.click(node("Cards and loans: $400"));
    await waitFor(() => expect(screen.getByTestId("details-pieces")).toBeTruthy());
    expect(pieceSum()).toBe(40_000);
    await closeIt();
    fireEvent.click(node("Left over: $3,000")); // the group node and the end node share the name; the first is enough
    await waitFor(() => expect(screen.getByTestId("details-pieces")).toBeTruthy());
    expect(screen.getByTestId("details-figure").textContent).toBe("$3,000");
    expect(pieceSum()).toBe(300_000);
  });

  it("a box opens the charges on its line, and the footer is the box's spent figure", async () => {
    const { container } = renderCard("boxes");
    const box = container.querySelector<HTMLElement>('[data-box="Rent"]')!;
    fireEvent.click(box);
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    expect(state.asked[0]).toMatchObject({ what: "rows", params: { categoryIds: "c-rent" } });
    expect(screen.getByTestId("details-figure").textContent).toBe("$1,260");
    expect(screen.getByTestId("details-total").textContent).toBe("2 rows · $1,260.00");
    await closeIt();
    expect(document.activeElement).toBe(box);
  });

  it("a day opens its rows; a $0 day says so; a day to come is not a button", async () => {
    const { container } = renderCard("calendar");
    const day = container.querySelector<HTMLElement>('[data-day="2026-12-15"]')!;
    const first = container.querySelector<HTMLElement>('[data-day="2026-12-13"]')!;
    expect(container.querySelector('[data-day="2026-12-16"]')!.getAttribute("role")).toBe("img");
    fireEvent.click(day);
    await waitFor(() => expect(screen.getByTestId("details-empty")).toBeTruthy());
    expect(screen.getByTestId("details-figure").textContent).toBe("$0");
    await closeIt();
    fireEvent.click(container.querySelector<HTMLElement>('[data-day="2026-12-15"]')!);
    await closeIt();
    fireEvent.click(first);
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    expect(state.asked.some((a) => a.what === "day" && (a.params as { date: string }).date === "2026-12-13")).toBe(true);
    expect(screen.getByTestId("details-total").textContent).toBe("2 rows · $100.00");
  });

  it("a week's total opens its days (they add up to the week); a day opens its rows, and Back returns", async () => {
    renderCard("calendar");
    fireEvent.click(screen.getByTestId("week-2026-12-13"));
    await waitFor(() => expect(screen.getByTestId("details-pieces")).toBeTruthy());
    expect(screen.getByTestId("details-figure").textContent).toBe("$150");
    expect(screen.getByTestId("details-total").textContent).toBe("3 rows · $150.00");
    expect(pieceSum()).toBe(15_000);
    fireEvent.click(within(screen.getByTestId("details-popup")).getByRole("button", { name: /Show the rows behind Sun, Dec 13/ }));
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    fireEvent.click(screen.getByTestId("details-back"));
    await waitFor(() => expect(screen.getByTestId("details-pieces")).toBeTruthy());
  });
});
