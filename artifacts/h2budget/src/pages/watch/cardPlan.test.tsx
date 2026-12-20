import React from "react";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render as rtlRender, screen, cleanup, within, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { persistable } from "@/lib/queryPersist";

// (Watch: card plan) The "Card plan" card from a mocked hook: the four lists, a broken line's rows open, the empty and
// no-rules states. Invented household.

let data: unknown;
vi.mock("@workspace/api-client-react/features", () => ({
  useGetWatchCardPlan: () => ({ data, isLoading: false, isError: false }),
  getGetWatchCardPlanRowsQueryKey: (p: unknown) => ["/api/watch/card-plan/rows", p],
  getWatchCardPlanRows: async () => ({ total: "42.50", count: 1, capped: false, rows: [] }),
}));

import CardPlan from "./CardPlan";

const line = (over: Record<string, unknown>) => ({ check: "wrong_account", key: "k", text: "", ruleRef: null, txnIds: [], flag: false, severity: "info", ...over });
const report = {
  date: "2026-12-20",
  broken: [line({ key: "wrong:groceries", text: "Corner Grocer: 1 charge, $43, on Harbor Bank Everyday ··1234. The plan says Lakeside Rewards Card ··5678.", txnIds: ["00000000-0000-4000-8000-000000000001"], flag: true })],
  comingUp: [line({ check: "credit", key: "credit:dining", text: "Dining credit: $10 credit not used this month. Ends Dec 31, 11 days left." })],
  followed: [line({ check: "cap", key: "cap:g", text: "Grocery rewards cap: $300 of the $1,000 cap so far this year (30%)." })],
  cannotSee: [line({ check: "not_linked", key: "not_linked:ghost", text: "Ghost credit: Ghost Card ··0000 is not linked: cannot see.", accountKey: "ghost", accountLabel: "Ghost Card ··0000", ruleLabel: "Ghost credit" })],
};

beforeEach(() => {
  data = { hasRules: true, report, text: "" };
});
afterEach(cleanup);

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ({ children }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider> });

describe("Card plan card", () => {
  it("draws the four lists from the report, with the broken count beside the title", () => {
    render(<CardPlan />);
    const card = screen.getByTestId("watch-card-plan");
    expect(within(card).getByText("Card plan")).toBeTruthy();
    expect(card.textContent).toContain("1 broken");
    expect(screen.getByTestId("card-plan-broken").textContent).toContain("Corner Grocer: 1 charge");
    expect(screen.getByTestId("card-plan-coming").textContent).toContain("Dining credit");
    expect(screen.getByTestId("card-plan-followed").textContent).toContain("30%");
    // (Polish Q2) One row per unlinked card: its name, "not linked", and how many of the plan's lines it holds.
    expect(screen.getByTestId("card-plan-unlinked-open-ghost").textContent).toContain("Ghost Card ··0000 · not linked · 1");
  });

  it("(Polish Q2) eleven not-linked lines on three cards are three rows, most lines first, and a click lists the rules", async () => {
    const mk = (acct: string, label: string, n: number) =>
      Array.from({ length: n }, (_, i) => line({ check: "not_linked", key: `not_linked:${acct}-${i}`, text: `${label} rule ${i + 1}: ${label} ··9999 is not linked: cannot see.`, accountKey: acct, accountLabel: label, ruleLabel: `${label} rule ${i + 1}` }));
    data = { hasRules: true, report: { ...report, cannotSee: [...mk("silver", "Silver", 3), ...mk("gold", "Gold", 5), ...mk("bronze", "Bronze", 3)] }, text: "" };
    render(<CardPlan />);
    const rows = Array.from(screen.getByTestId("card-plan-cannot").querySelectorAll("li"));
    expect(rows).toHaveLength(3);
    const words = (el: Element) => (el.querySelector("button")!.firstChild?.textContent ?? "").replace(/\s+/g, " ").trim();
    // 5 first; the two 3s by name.
    expect(rows.map(words)).toEqual(["Gold · not linked · 5", "Bronze · not linked · 3", "Silver · not linked · 3"]);
    fireEvent.click(screen.getByTestId("card-plan-unlinked-open-silver"));
    await waitFor(() => expect(screen.getByTestId("details-pieces")).toBeTruthy());
    expect(screen.getByTestId("details-title").textContent).toBe("Silver");
    expect(Array.from(screen.getByTestId("details-pieces").querySelectorAll("tbody tr")).map((r) => r.textContent)).toEqual(["Silver rule 1", "Silver rule 2", "Silver rule 3"]);
    // Rules carry no dollars: no column of dashes, and the footer counts them.
    expect(screen.queryByTestId("details-piece-amount-not_linked:silver-0")).toBeNull();
    expect(screen.getByTestId("details-total").textContent).toBe("3 rules");
  });

  it("a line with rows behind it has a button that opens them; one without has none", () => {
    render(<CardPlan />);
    const open = screen.getByTestId("card-plan-open-wrong:groceries");
    expect(open.textContent).toContain("1 row");
    expect(screen.queryByTestId("card-plan-open-credit:dining")).toBeNull();
    fireEvent.click(open);
  });

  it("says None for an empty list, On plan with nothing broken, and draws nothing without rules", () => {
    data = { hasRules: true, report: { ...report, broken: [], comingUp: [] }, text: "" };
    render(<CardPlan />);
    expect(screen.getByTestId("watch-card-plan").textContent).toContain("On plan");
    expect(screen.getByTestId("card-plan-broken").textContent).toContain("None.");
    cleanup();
    data = { hasRules: false, report, text: "" };
    render(<CardPlan />);
    expect(screen.queryByTestId("watch-card-plan")).toBeNull();
  });
});

describe("Card plan card: no pop-in", () => {
  it("source: the answer is kept on disk, warmed with the page, and held through a refetch", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const card = readFileSync(path.join(here, "CardPlan.tsx"), "utf8");
    expect(card).toContain("placeholderData");
    expect(persistable(["/api/watch/card-plan"])).toBe(true);
    expect(persistable(["/api/watch/card-plan/rows", {}])).toBe(false);
  });
  it("a household with no rules reserves nothing; a kept answer paints the whole frame at once", () => {
    data = { hasRules: false, report, text: "" };
    const none = render(<CardPlan />);
    expect(none.container.innerHTML).toBe("");
    cleanup();
    data = { hasRules: true, report, text: "" };
    render(<CardPlan />);
    expect(screen.getByTestId("watch-card-plan")).toBeTruthy();
  });
});

describe("Card plan card: no pop-in", () => {
  it("source: the answer is kept on disk and held through a refetch", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    expect(readFileSync(path.join(here, "CardPlan.tsx"), "utf8")).toContain("placeholderData");
    expect(persistable(["/api/watch/card-plan"])).toBe(true);
    expect(persistable(["/api/watch/card-plan/rows", {}])).toBe(false);
  });
  it("a household with no rules reserves nothing; a kept answer paints the whole frame at once", () => {
    data = { hasRules: false, report, text: "" };
    const none = render(<CardPlan />);
    expect(none.container.innerHTML).toBe("");
    cleanup();
    data = { hasRules: true, report, text: "" };
    render(<CardPlan />);
    expect(screen.getByTestId("watch-card-plan")).toBeTruthy();
  });
});
