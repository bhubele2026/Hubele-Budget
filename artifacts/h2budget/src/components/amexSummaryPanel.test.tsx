import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";

/**
 * (Q6b round 2 → P1) The Summary panel: titled by its period, reserved height, focus. Synthetic figures.
 */
vi.mock("wouter", () => ({
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href: string; "data-testid"?: string }) => <a href={href} data-testid={rest["data-testid"]}>{children}</a>,
}));
import { AmexSummaryPanel, trackedDebtWords } from "./amex-summary";

const total = (amount: string, count: number) => ({ amount, count });
const summary = (over: Record<string, unknown> = {}) =>
  ({
    scope: { kind: "all", accountId: null, name: null, mask: null, institution: null, cards: [] },
    period: { from: "2026-09-01", to: "2026-09-30", timezone: "America/Chicago" },
    owed: { current: "100.00", statement: null, asOf: null, source: "plaid", tracked: null },
    purchases: { amount: "10.00", count: 1 },
    refunds: total("0.00", 0), payments: total("0.00", 0), otherCredits: total("0.00", 0), otherCharges: total("0.00", 0), notMine: total("0.00", 0),
    planLink: { kind: "weekly_hook", payoff: "0.00", payoffDate: "2026-09-30", basis: "plan", debtId: null, name: null, minimum: null, avalancheRank: null, status: null },
    limitations: [],
    ...over,
  }) as never;

type Props = Partial<React.ComponentProps<typeof AmexSummaryPanel>>;
const BASE = {
  failed: false,
  title: "September 2026",
  figure: null,
  onFigure: () => undefined,
  allCards: true,
};
const panel = (props: Props = {}) => render(<AmexSummaryPanel summary={summary()} {...BASE} {...props} />);

afterEach(() => cleanup());

describe("(P1) the title is the period; the card is named in the page's header", () => {
  it("a period title, loaded, loading or failed", () => {
    panel({ title: "This week · Oct 11 – 17" });
    expect(screen.getByRole("heading", { name: "This week · Oct 11 – 17" })).toBeTruthy();
    cleanup();
    panel({ summary: undefined, allCards: false });
    expect(screen.getByRole("heading", { name: "September 2026" })).toBeTruthy();
    expect(screen.getByTestId("amex-summary").textContent).not.toContain("All cards");
    cleanup();
    panel({ summary: undefined, failed: true, allCards: false });
    expect(screen.getByRole("heading", { name: "September 2026" })).toBeTruthy();
  });
  it("All cards shows its By card list; one card shows how it is paid, and the Owed figure links its history", () => {
    const onHistory = vi.fn();
    panel({ byCard: <div data-testid="by-card" />, payBlock: <div data-testid="pay-block" />, onOwedHistory: onHistory });
    expect(screen.getByTestId("by-card")).toBeTruthy();
    expect(screen.queryByTestId("pay-block")).toBeNull();
    expect(screen.queryByTestId("amex-owed-history-link")).toBeNull();
    cleanup();
    panel({ allCards: false, byCard: <div data-testid="by-card" />, payBlock: <div data-testid="pay-block" />, onOwedHistory: onHistory });
    expect(screen.queryByTestId("by-card")).toBeNull();
    expect(screen.getByTestId("pay-block")).toBeTruthy();
    fireEvent.click(screen.getByTestId("amex-owed-history-link"));
    expect(onHistory).toHaveBeenCalledTimes(1);
  });
  it("figures use the KPI step and readable labels", () => {
    panel();
    const owed = screen.getByTestId("amex-fig-owed");
    expect(owed.querySelector(".text-kpi")!.textContent).toBe("$100.00");
    // (2026-11-12) A figure's label is the 12 px label step (`figLabel`), medium weight.
    expect(within(owed).getByText("Owed").className).toContain("text-micro");
  });
});

describe("(Task 6, matrix) Owed is the card's figure; the payoff plan's own figure is said beside it when they differ", () => {
  const tracked = (balance: string, source: "plaid" | "manual") => ({ debtId: "d1", name: "Sample Card", balance, source, asOf: "2026-09-01T15:00:00.000Z" });
  it("a typed debt balance: both figures, where each comes from, and a link to the payoff plan", () => {
    const owed = { current: "1240.10", statement: null, asOf: null, source: "plaid", tracked: tracked("2875.40", "manual") };
    expect(trackedDebtWords(owed as never)).toBe("Payoff plan $2,875.40 · typed, not from the card");
    render(<AmexSummaryPanel summary={summary({ owed })} {...BASE} allCards={false} />);
    expect(screen.getByTestId("amex-fig-owed").textContent).toContain("$1,240.10");
    expect(screen.getByTestId("amex-owed-tracked").textContent).toBe("Payoff plan $2,875.40 · typed, not from the card · Payoff plan");
    expect(screen.getByTestId("amex-owed-tracked-link").getAttribute("href")).toBe("/avalanche");
  });
  it("the same figure, no debt, or an unknown Owed: nothing more is said", () => {
    expect(trackedDebtWords({ current: "1240.10", tracked: tracked("1240.10", "plaid") } as never)).toBeNull();
    expect(trackedDebtWords({ current: "1240.10", tracked: null } as never)).toBeNull();
    expect(trackedDebtWords({ current: null, tracked: tracked("10.00", "manual") } as never)).toBeNull();
    expect(trackedDebtWords({ current: "10.00", tracked: tracked("12.00", "plaid") } as never)).toBe("Payoff plan $12.00 · from the card's last sync");
    panel();
    expect(screen.queryByTestId("amex-owed-tracked")).toBeNull();
  });
});

describe("height while the next answer loads", () => {
  it("the skeleton keeps the height of the answer it replaces", () => {
    const desc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 312 });
    try {
      const r = panel();
      r.rerender(<AmexSummaryPanel summary={undefined} {...BASE} />);
      expect((screen.getByTestId("amex-summary-loading") as HTMLElement).style.height).toBe("312px");
    } finally {
      if (desc) Object.defineProperty(HTMLElement.prototype, "offsetHeight", desc);
    }
  });
});

describe("keyboard focus", () => {
  it("Retry keeps focus on the Summary heading", () => {
    const retry = vi.fn();
    panel({ summary: undefined, failed: true, onRetry: retry });
    fireEvent.click(screen.getByTestId("amex-summary-retry"));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "September 2026" }));
  });
});
