import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";

// The pop-up itself is pinned in bankBalanceWhyExtra.test.tsx; here its `extra` lines are what counts.
vi.mock("@/components/bank-balance-why", () => ({
  BankBalanceWhy: ({ trigger, extra }: { trigger?: React.ReactNode; extra?: React.ReactNode }) => (
    <>
      {trigger}
      <div data-testid="bank-why">{extra}</div>
    </>
  ),
}));

import { CheckingChips } from "./CheckingChips";
import type { MatchResult } from "@/lib/bankMatches";

// jsdom has no layout: give the row a width and each chip the width it would have (made up), by test id.
const room = { w: 800 };
const WIDTH: Record<string, number> = { "overview-matches-open": 110, "overview-check-history": 190, "overview-low": 120, "overview-on-its-way": 130 };
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return (this as HTMLElement).hasAttribute("data-chip-row") ? room.w : 0; } });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get() {
      const el = this as HTMLElement;
      if (el.dataset.leaver === "payday") return 100;
      return WIDTH[el.dataset.testid ?? ""] ?? 0;
    },
  });
});
afterEach(() => {
  cleanup();
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetWidth;
});

const match: MatchResult = { state: "matches", difference: null, history: { checkedAt: "2030-01-03T12:00:00Z", difference: 35 } };
const row = (m: MatchResult | null = match, payday: string | null = "Jan 16") => (
  <CheckingChips match={m} onItsWay={<span data-testid="overview-on-its-way" data-leaver="" />} low={{ value: 750, day: "Jan 27" }} payday={payday} />
);
const inRow = (id: string) => screen.getByTestId("overview-checking-chips").contains(screen.queryByTestId(id));
// all four chips and the three gaps of 8: 110 + 130 + 190 + 120 + 100 + 4 * 8 = 682

describe("the Checking chips stay on one line", () => {
  it("a wide row keeps every chip, the earlier check among them", () => {
    room.w = 800;
    render(row());
    expect(inRow("overview-check-history")).toBe(true);
    expect(inRow("overview-payday")).toBe(true);
    expect(screen.getByTestId("overview-checking-chips").className).toContain("flex-nowrap");
    expect(screen.getByTestId("overview-checking-chips").className).not.toContain("flex-wrap");
  });

  it("too narrow: the earlier check leaves the row first and is in the pop-up from the matches chip", async () => {
    room.w = 600;
    render(row());
    expect(screen.queryByTestId("overview-check-history")).toBeNull();
    expect(inRow("overview-payday")).toBe(true);
    fireEvent.click(screen.getByTestId("overview-matches-open"));
    await waitFor(() => expect(screen.getByTestId("bank-why")).toBeTruthy());
    expect(screen.getByTestId("overview-check-history-why").textContent).toBe("Earlier check Jan 3: off $35.00");
    expect(screen.queryByTestId("overview-payday-why")).toBeNull();
  });

  it("still too narrow: the payday leaves next, into the same pop-up", async () => {
    room.w = 400;
    render(row());
    expect(screen.queryByTestId("overview-check-history")).toBeNull();
    expect(screen.queryByTestId("overview-payday")).toBeNull();
    expect(inRow("overview-low")).toBe(true);
    fireEvent.click(screen.getByTestId("overview-matches-open"));
    await waitFor(() => expect(screen.getByTestId("overview-payday-why").textContent).toBe("Payday Jan 16"));
    expect(screen.getByTestId("overview-check-history-why")).toBeTruthy();
  });

  it("the pop-up always holds the earlier check, even when the row has room for it", async () => {
    room.w = 800;
    render(row());
    fireEvent.click(screen.getByTestId("overview-matches-open"));
    await waitFor(() => expect(screen.getByTestId("overview-check-history-why")).toBeTruthy());
    expect(screen.queryByTestId("overview-payday-why")).toBeNull();
  });

  it("the matches chip is a click-in in every state, and the chip keeps its words", () => {
    room.w = 800;
    for (const [m, words] of [
      [{ state: "matches", difference: null, history: null }, "Matches bank"],
      [{ state: "off", difference: 35, history: null }, "Off $35.00"],
      [{ state: "unknown", difference: null, history: null }, "Not checked"],
    ] as Array<[MatchResult, string]>) {
      render(row(m));
      expect(screen.getByTestId("overview-matches").textContent).toBe(words);
      expect(screen.getByTestId("overview-matches-open").getAttribute("aria-label")).toBe("Why this number?");
      cleanup();
    }
  });

  it("nothing to hold a chip that leaves: with no matches chip, nothing leaves", () => {
    room.w = 100;
    render(row(null));
    expect(inRow("overview-payday")).toBe(true);
  });
});
