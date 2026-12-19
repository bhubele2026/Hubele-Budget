// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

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
});
