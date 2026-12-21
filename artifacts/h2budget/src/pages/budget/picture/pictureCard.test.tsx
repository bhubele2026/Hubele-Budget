// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render as plainRender, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";

// ⭐ One name for a card (fix pass 3, item 6): a picture line that is a bank-linked card debt's saved name prints its card
// title. Invented card; the household's nickname wins over the bank's product name.
const state = vi.hoisted(() => ({ picture: undefined as unknown, nick: undefined as string | undefined }));
const DEBT = { id: "d1", name: "Harbor Platinum Card® ••4410", type: "credit_card", plaidAccountId: "row-1", plaidAccount: { id: "row-1", name: "PLATINUM CARD®", mask: "4410", institutionName: "Harbor Bank", institutionSlug: "harbor" } };
vi.mock("@workspace/api-client-react", () => ({
  useGetBudgetPicture: () => ({ data: state.picture, isError: state.picture === undefined }),
  useGetSettings: () => ({ data: { preferences: { amexCardNames: state.nick ? { "ext-1": state.nick } : {}, amexCardBrands: {} } } }),
  useListDebts: () => ({ data: [DEBT] }),
  useListPlaidItems: () => ({ data: [{ institutionName: "Harbor Bank", institutionSlug: "harbor", accounts: [{ id: "row-1", accountId: "ext-1", name: "PLATINUM CARD®", officialName: null, mask: "4410" }] }] }),
}));

import PictureCard from "./PictureCard";

// The card opens pop-ups through the query client (click-in 2), so it renders inside one.
const render = (ui: ReactElement) => plainRender(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

describe("PictureCard switch", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(cleanup);

  it("defaults to Funnel, marks the pressed view, and remembers the choice", () => {
    render(<PictureCard monthStart="2026-11-01" />);
    expect(screen.getByTestId("picture-view-funnel").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByTestId("picture-view-calendar"));
    expect(screen.getByTestId("picture-view-calendar").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("picture-view-funnel").getAttribute("aria-pressed")).toBe("false");
    expect(window.localStorage.getItem("h2:budget-picture-view")).toBe("calendar");
    cleanup();
    render(<PictureCard monthStart="2026-11-01" />);
    expect(screen.getByTestId("picture-view-calendar").getAttribute("aria-pressed")).toBe("true");
  });

  it("every view prints a card by its one name, and a saved nickname wins", () => {
    const line = (categoryId: string, name: string, actual: string) => ({ categoryId, name, kind: "expense", groupName: "x", sourceKind: "auto_debts", planSource: "debts", group: "cards", plan: "300.00", actual, over: "0.00", noBudget: false, weekly: false, extraToDebt: false, inPlan: true });
    state.picture = { monthStart: "2026-11-01", lines: [line("c1", DEBT.name, "300.00"), line("c2", "Cedar Hollow", "120.00")], takeHome: { paychecks: [] }, funnel: { layers: [] }, calendar: { weeks: [] } };
    window.localStorage.setItem("h2:budget-picture-view", "river");
    render(<PictureCard monthStart="2026-11-01" />);
    const table = () => screen.getByTestId("picture-river-table").textContent ?? "";
    expect(table()).toContain("Platinum Card ••4410");
    expect(table()).not.toContain("Harbor Platinum Card");
    expect(table()).toContain("Cedar Hollow");
    cleanup();
    state.nick = "Joint Platinum";
    render(<PictureCard monthStart="2026-11-01" />);
    expect(table()).toContain("Joint Platinum ••4410");
    state.nick = undefined;
  });

  it("⭐ the funnel table reads 'Short after' for a chain below zero, never a bare negative", () => {
    const line = (categoryId: string, name: string, group: string, plan: string, actual: string) => ({ categoryId, name, kind: "expense", groupName: "x", sourceKind: "manual", planSource: "bills", group, plan, actual, over: "0.00", noBudget: false, weekly: false, extraToDebt: false, inPlan: true });
    state.picture = {
      monthStart: "2026-11-01", monthEnd: "2026-11-30", today: "2026-11-10",
      lines: [line("c1", "Rent", "bills", "1200.00", "1200.00"), line("c2", "Food", "everyday", "500.00", "100.00")],
      takeHome: { amount: "1400.00", paychecks: [] },
      funnel: { takeHome: "1400.00", planTotal: "1700.00", leftOver: "-300.00", toCardsAndLoans: "0.00", layers: [
        { key: "bills", lineCount: 1, plan: "1200.00", paid: "1200.00", over: "0.00", leftAfter: "200.00" },
        { key: "minimums", lineCount: 0, plan: "0.00", paid: "0.00", over: "0.00", leftAfter: "200.00" },
        { key: "everyday", lineCount: 1, plan: "500.00", paid: "100.00", over: "0.00", leftAfter: "-300.00" },
        { key: "extra", lineCount: 0, plan: "0.00", paid: "0.00", over: "0.00", leftAfter: "-300.00" },
      ] },
      calendar: { weeklyAmount: null, weeks: [] },
    };
    window.localStorage.setItem("h2:budget-picture-view", "funnel");
    render(<PictureCard monthStart="2026-11-01" />);
    const t = screen.getByTestId("picture-funnel-table").textContent ?? "";
    expect(t).toContain("Short after $300.00");
    expect(t).toContain("$200.00");
    expect(t).not.toContain("-$");
    expect(t).not.toContain("-300");
  });
});
