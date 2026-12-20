import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

/**
 * ⭐ STAGE 2: the Overview (the landing). It shows nothing of its own: each card is rendered here from fixtures, with the
 * owning page's figures. All names and numbers are made up.
 */

const h = vi.hoisted(() => ({
  navigate: vi.fn(),
  warm: vi.fn(),
  spine: { state: "loaded", data: undefined as unknown, refetch: vi.fn(), updatedAt: "2030-01-10T12:00:00Z", isFetching: false, older: false, olderWords: null as string | null },
  cash: { data: undefined as unknown, isError: false },
  settings: { cadence: "weekly" as "weekly" | "monthly" },
  month: { data: undefined as unknown, isError: false },
  split: { weeklyItemId: null as string | null },
  amex: { data: undefined as unknown, isError: false },
  txns: [] as unknown[],
  plan: undefined as unknown,
  onWay: undefined as undefined | { total: string; count: number },
}));

vi.mock("wouter", () => ({
  useLocation: () => ["/home", h.navigate],
  Link: (p: { href: string; children?: ReactNode; className?: string; "data-testid"?: string }) => (
    <a href={p.href} className={p.className} data-testid={p["data-testid"]}>{p.children}</a>
  ),
}));
vi.mock("@/hooks/useSpine", () => ({ useSpine: () => h.spine }));
vi.mock("@/hooks/useLandingWarmup", () => ({ useLandingWarmup: () => h.warm() }));
vi.mock("./dashboard/queries", () => ({ useCashSignalQ: () => h.cash }));
// The cards: the Debt page's own, stubbed (their pages' tests cover their states).
vi.mock("@/pages/debt/DebtPaidOffCard", () => ({ DebtPaidOffCard: () => <div data-testid="avalanche-hero">Debt paid off</div> }));
vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useGetAvalancheSettings: () => ({ data: { extraCadence: h.settings.cadence, extraWeekday: 5 } }),
  useListDebts: () => ({ data: [{ id: "card-a", name: "Card A", apr: "0.2999", balance: "100", minPayment: "10", status: "active" }] }),
  useGetBudgetMonth: () => h.month,
  useGetWeeklySplit: () => ({ data: h.split }),
  useListTransactions: () => ({ data: h.txns }),
}));
vi.mock("@workspace/api-client-react/features", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useGetAvalancheWeekly: () => ({ data: h.plan, isLoading: false, isError: false }),
  usePayAvalancheWeek: () => ({ mutate: vi.fn(), isPending: false }),
  useUndoAvalancheWeekPay: () => ({ mutate: vi.fn(), isPending: false }),
  useGetAmexSummary: () => h.amex,
  useGetOnItsWay: () => ({ data: h.onWay ? { ...h.onWay, capped: false, limit: 100, rows: [] } : undefined }),
  useSetNotFromChecking: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/lib/invalidateForecast", () => ({ invalidateForecastFamily: () => {} }));

import DashboardPage from "./Dashboard";
import { makeBudgetMonth, makeLine } from "../__test-helpers__/budget-month";
import { _resetPerfMarksForTests, hasMark } from "@/lib/perfMarks";
import { dropLastKnown, LAST_KNOWN_KEY, seedLastKnown } from "@/lib/lastKnown";

const wrap = (n: ReactNode) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{n}</QueryClientProvider>);
};

const bank = {
  balance: "2275.40", asOfDate: "2030-01-10T12:00:00Z", source: "plaid", lastContactAt: null, lastFailureAt: null, stale: false, staleReason: null,
  snapshot: { balance: "2275.40", at: "2030-01-10T12:00:00Z", source: "plaid" }, sinceSnapshot: { net: "0.00", count: 0, through: "2030-01-10" }, account: null,
};
const spine = (o: Record<string, unknown> = {}) => ({
  asOf: "2030-01-10T12:00:00Z", bank, spentMonth: 0, spentWeek: 0, nextBill: null, billsDueCount: 0,
  forecast: { lowPoint: "750.00", lowPointDate: "2030-01-27", runwayDays: null, cashBuffer: "750.00", status: "tight" },
  debt: { payoffPct: 7, nextMilestone: null, paidDownMtd: 0, confirmedPaymentsMtd: 0, newChargesMtd: 0 },
  reviewCount: 0, position: {}, monthAllowance: {}, savings: null,
  bankConfidence: {
    fetchedAt: "2030-01-10T12:00:00Z", bankBalance: "2275.40", bankAsOf: "2030-01-10T12:00:00Z", h2Balance: "2275.40", pendingCount: 0,
    check: { status: "matches", reason: null, stale: false, staleReason: null, checkedAt: "2030-01-10T12:00:00Z", difference: "0.00", direction: null },
  },
  ...o,
});
const days = (n: number) => Array.from({ length: n }, (_, i) => ({ date: `2030-01-${String(10 + i).padStart(2, "0")}`, balance: String(2000 + ((i * 137) % 900)) }));
const cashSignal = () => ({
  status: "tight", cashBuffer: "750.00", lowestProjected: "750.00", lowestDate: "2030-01-27", horizonDays: 90,
  daily: days(15),
  payday: { date: "2030-01-16", itemId: "pay", label: "Paycheck", amount: "1900.00" },
  events: [
    { date: "2030-01-12", label: "Rent", amount: "-1200.00" },
    { date: "2030-01-16", label: "Paycheck", amount: "1900.00" },
  ],
});
const week = (over: Record<string, unknown> = {}) => ({
  date: "2030-01-11", planned: 100, room: 1881.47, due: 1881.47, paid: 1881.47, basis: "curve", answered: false,
  nextTarget: { debtId: "card-a", name: "Card A" }, targets: [{ debtId: "card-a", name: "Card A", amount: 1881.47, paidOff: false }], paidOff: [], ...over,
});
const weekly = () => ({ cadence: "weekly", weekday: 5, weeks: [week()], payoffs: [], debtFreeDate: "2031-10-29", ranOutOfTime: false, lastPaid: null });

const L = (o: Parameters<typeof makeLine>[0]) => makeLine({ id: `l-${o?.categoryId}`, ...o });
const budgetMonth = () =>
  makeBudgetMonth({
    monthStart: "2030-01-01",
    lines: [
      L({ categoryId: "pay", categoryName: "Paycheck", kind: "income", planSource: "income", plannedAmount: "3000", actualAmount: "1500" }),
      L({ categoryId: "c-rent", categoryName: "Rent", planSource: "bills", plannedAmount: "1000", actualAmount: "1000" }),
      L({ categoryId: "c-shop", categoryName: "Shopping", planSource: "unbacked", plannedAmount: "0", actualAmount: "300" }),
      L({ categoryId: "c-fun", categoryName: "Fun", planSource: "unbacked", plannedAmount: "50", actualAmount: "20" }),
      L({ categoryId: "c-dine", categoryName: "Dining", planSource: "unbacked", plannedAmount: "200", actualAmount: "260" }),
      L({ categoryId: "c-card", categoryName: "Card A", planSource: "debts", plannedAmount: "100", actualAmount: "130" }),
    ],
  });

const amexSummary = () => ({
  scope: {
    kind: "all", accountId: null, name: null, mask: null, institution: null,
    cards: [
      { accountId: "k1", name: "Blue Card", mask: "7731", owed: "4462.00" },
      { accountId: "k2", name: "Plat Card", mask: "4410", owed: "8741.00" },
      { accountId: "k3", name: "Gold Card", mask: "3003", owed: null },
    ],
  },
  period: { from: "2030-01-06", to: "2030-01-12", timezone: "America/Chicago" },
  owed: { current: "13203.00", statement: null, asOf: "2030-01-10T12:00:00Z", source: "plaid", tracked: null },
  purchases: { amount: "1604.00", count: 4 },
  purchasesByDay: [],
});
const tx = (id: string, description: string, amount: string, o: Record<string, unknown> = {}) => ({
  id, description, displayName: null, amount, occurredOn: "2030-01-09", isTransfer: false, source: "plaid:amex", ...o,
});

beforeEach(() => {
  _resetPerfMarksForTests();
  h.navigate.mockClear();
  h.warm.mockClear();
  h.spine = { ...h.spine, state: "loaded", data: spine(), older: false, olderWords: null };
  h.cash = { data: cashSignal(), isError: false };
  h.settings.cadence = "weekly";
  h.onWay = undefined;
  h.month = { data: budgetMonth(), isError: false };
  h.split = { weeklyItemId: null };
  h.amex = { data: amexSummary(), isError: false };
  h.txns = [tx("t1", "BIG ORDER", "-980.00"), tx("t2", "SMALL ORDER", "-44.00"), tx("t3", "MID ORDER", "-444.00"), tx("t4", "A REFUND", "20.00"), tx("t5", "CARD PAYMENT", "-3000.00", { isTransfer: true })];
  h.plan = weekly();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2030-01-10T18:00:00Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Overview: the five cards, in the mockup's order", () => {
  it("draws Checking, Debt paid off, the Friday row, Over budget, Cards", async () => {
    wrap(<DashboardPage />);
    await waitFor(() => expect(screen.getByTestId("overview-cards-owed")).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId("pay-friday-row")).toBeTruthy());
    const ids = Array.from(screen.getByTestId("page-next-dashboard").querySelectorAll("[data-testid]"), (e) => e.getAttribute("data-testid"));
    const order = ["overview-checking", "overview-debt", "overview-friday", "overview-over", "overview-cards"].map((i) => ids.indexOf(i));
    expect(order.every((n) => n >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // (PERF) the idle warm-up of the other pages is the shell's now (components/layout.tsx), not the Overview's.
    expect(h.warm).not.toHaveBeenCalled();
    // labels only: no page title, no version line, no sentences.
    expect(screen.queryByTestId("dash-today")).toBeNull();
    expect(screen.queryByTestId("dash-version")).toBeNull();
    expect(document.querySelector("h1")).toBeNull();
  });

  it("Checking: today's balance from the spine in whole dollars, the matches chip, low day, payday", () => {
    wrap(<DashboardPage />);
    expect(screen.getByTestId("overview-checking-value").textContent).toBe("$2,275today");
    expect(screen.getByTestId("overview-matches").textContent).toBe("Matches bank");
    expect(screen.getByTestId("overview-low").textContent).toBe("Low $750 · Jan 27");
    expect(screen.getByTestId("overview-payday").textContent).toBe("Payday Jan 16");
  });

  it("Checking: one chip under the balance, 'On its way −$X', only while a card payment is held; the balance is the spine's own", async () => {
    wrap(<DashboardPage />);
    expect(screen.queryByTestId("overview-on-its-way")).toBeNull();
    cleanup();
    h.onWay = { total: "-770.50", count: 2 };
    wrap(<DashboardPage />);
    expect((await screen.findByTestId("overview-on-its-way")).textContent).toMatch(/^On its way −\$771\b/);
    expect(screen.getByTestId("overview-checking-chips").contains(screen.getByTestId("overview-on-its-way"))).toBe(true);
    expect(screen.getByTestId("overview-checking-value").textContent).toBe("$2,275today");
    // A click on the chip opens its rows and never takes the card to the Forecast.
    fireEvent.click(screen.getByTestId("overview-on-its-way"));
    expect(h.navigate).not.toHaveBeenCalled();
  });

  it("Checking: a difference reads Off $N, an unchecked bank reads Not checked (the Banking chip's own words)", () => {
    const off = spine();
    (off.bankConfidence as { check: Record<string, unknown> }).check = { status: "off_by", reason: null, stale: false, staleReason: null, checkedAt: "2030-01-10T12:00:00Z", difference: "35.00", direction: "bank_lower" };
    off.bankConfidence.bankBalance = "2240.40";
    h.spine = { ...h.spine, data: off };
    wrap(<DashboardPage />);
    expect(screen.getByTestId("overview-matches").textContent).toBe("Off $35.00");
    cleanup();
    const none = spine();
    none.bankConfidence.bankBalance = null as unknown as string;
    (none.bankConfidence as { check: Record<string, unknown> }).check = { status: "not_checked", reason: "never", stale: false, staleReason: null, checkedAt: null, difference: null, direction: null };
    h.spine = { ...h.spine, data: none };
    wrap(<DashboardPage />);
    expect(screen.getByTestId("overview-matches").textContent).toBe("Not checked");
  });

  it("Debt paid off is the Debt page's own card", async () => {
    wrap(<DashboardPage />);
    await waitFor(() => expect(within(screen.getByTestId("overview-debt")).getByTestId("avalanche-hero")).toBeTruthy());
  });

  it("Pay this Friday is the Debt page's own row: amount to the cent, which debt", async () => {
    wrap(<DashboardPage />);
    await waitFor(() => expect(screen.getByTestId("pay-friday-amount").textContent).toBe("$1,881.47"));
    expect(screen.getByTestId("pay-friday-debt").textContent).toBe("Card A");
    expect(screen.getByText("We paid it")).toBeTruthy();
  });

  it("a monthly household has no Friday row, and no placeholder for it", async () => {
    h.settings.cadence = "monthly";
    h.plan = undefined;
    wrap(<DashboardPage />);
    await waitFor(() => expect(screen.getByTestId("overview-cards-owed")).toBeTruthy());
    expect(screen.queryByTestId("pay-friday-row")).toBeNull();
    expect(screen.getByTestId("overview-friday").children.length).toBe(0);
  });

  it("Over budget: the envelope rule's overs, biggest first, with the month's spent of plan; the rest is 'N more'", async () => {
    // eight overs: the first seven are drawn, the eighth is "1 more"
    const lines = [
      ...Array.from({ length: 8 }, (_, i) => L({ categoryId: `e${i}`, categoryName: `Env ${i}`, planSource: "unbacked", plannedAmount: "10", actualAmount: String(100 + i * 10) })),
    ];
    h.month = { data: makeBudgetMonth({ monthStart: "2030-01-01", lines }), isError: false };
    wrap(<DashboardPage />);
    await waitFor(() => expect(screen.getByTestId("overview-over-list")).toBeTruthy());
    const rows = within(screen.getByTestId("overview-over-list")).getAllByTestId(/^overview-over-e/).map((r) => r.getAttribute("data-testid"));
    expect(rows).toEqual(["e7", "e6", "e5", "e4", "e3", "e2", "e1"].map((i) => `overview-over-${i}`));
    expect(screen.getByTestId("overview-over-more").textContent).toBe("1 more");
    expect(screen.getByTestId("overview-over-more").getAttribute("href")).toBe("/budget");
  });

  it("Cards: owed per card and the total from the Cards page's summary, the week's biggest charges, a missing balance stays a dash", async () => {
    wrap(<DashboardPage />);
    await waitFor(() => expect(screen.getByTestId("overview-cards-owed")).toBeTruthy());
    const owed = screen.getByTestId("overview-cards-owed").textContent!;
    expect(owed).toContain("Plat Card ••4410");
    expect(owed).toContain("$8,741");
    expect(owed).toContain("$4,462");
    expect(within(screen.getByTestId("overview-card-k3")).getByText("—")).toBeTruthy();
    expect(screen.getByTestId("overview-cards").textContent).toContain("owed · $13,203");
    expect(screen.getByTestId("overview-cards-week").textContent).toBe("Jan 6 – 12 · $1,604");
    // transfers, credits are not charges; biggest first
    const charges = screen.getByTestId("overview-cards-charges").textContent!;
    expect(charges.indexOf("BIG ORDER")).toBeLessThan(charges.indexOf("MID ORDER"));
    expect(charges).toContain("$980");
    expect(charges).not.toContain("CARD PAYMENT");
    expect(charges).not.toContain("REFUND");
  });
});

describe("Overview: each card opens its page", () => {
  it.each([
    ["overview-checking", "/forecast"],
    ["overview-debt", "/debt"],
    ["overview-over", "/budget"],
    ["overview-cards", "/amex"],
  ])("%s goes to %s on click and on Enter", async (id, href) => {
    wrap(<DashboardPage />);
    await waitFor(() => expect(screen.getByTestId("overview-cards-owed")).toBeTruthy());
    fireEvent.click(screen.getByTestId(id));
    expect(h.navigate).toHaveBeenLastCalledWith(href);
    h.navigate.mockClear();
    fireEvent.keyDown(screen.getByTestId(id), { key: "Enter" });
    expect(h.navigate).toHaveBeenCalledWith(href);
  });

  it("a press on a button inside the Friday row does not navigate", async () => {
    wrap(<DashboardPage />);
    await waitFor(() => expect(screen.getByText("We paid it")).toBeTruthy());
    fireEvent.click(screen.getByText("We paid it"));
    expect(h.navigate).not.toHaveBeenCalled();
  });
});

describe("Overview: honest when a read fails or has not come", () => {
  it("no spine: a dash, never $0; no chips, no figure", () => {
    h.spine = { ...h.spine, data: undefined, state: "failed" };
    h.cash = { data: undefined, isError: true };
    wrap(<DashboardPage />);
    expect(screen.getByTestId("overview-checking-value").textContent).toBe("—");
    expect(screen.queryByTestId("overview-matches")).toBeNull();
    expect(screen.queryByTestId("overview-low")).toBeNull();
    expect(screen.getByTestId("dash-refresh-banner")).toBeTruthy();
    // (the chart's own "$0" axis tick is a scale, not a figure; with no signal there is no chart)
    expect(screen.getByTestId("page-next-dashboard").textContent).not.toMatch(/\$0(?!\d)/);
  });

  it("failed month and card reads: dashes, never $0", async () => {
    h.month = { data: undefined, isError: true };
    h.amex = { data: undefined, isError: true };
    wrap(<DashboardPage />);
    await waitFor(() => expect(screen.getByTestId("overview-cards")).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId("overview-cards").textContent).toContain("owed · —"));
    expect(screen.getByTestId("overview-over").textContent).toContain("—");
    for (const id of ["overview-over", "overview-cards"]) expect(screen.getByTestId(id).textContent).not.toMatch(/\$0(?!\d)/);
  });

  it("a failed refresh says so, with Retry", () => {
    h.spine = { ...h.spine, state: "refresh-failed" };
    wrap(<DashboardPage />);
    fireEvent.click(screen.getByTestId("dash-refresh-banner").querySelector("button")!);
    expect(h.spine.refetch).toHaveBeenCalled();
  });
});

describe("Overview: last-known paint and Updating…", () => {
  afterEach(() => dropLastKnown());

  it("a copy painted from the device says Updating… beside the balance, and the real-numbers mark waits for the fresh spine", () => {
    const t = Date.parse("2030-01-09T12:00:00Z");
    localStorage.setItem(LAST_KNOWN_KEY, JSON.stringify({ u: "user-1", t, s: spine() }));
    seedLastKnown(new QueryClient(), ["/api/spine"]);
    h.spine = { ...h.spine, updatedAt: new Date(t).toISOString() };
    wrap(<DashboardPage />);
    expect(screen.getByTestId("overview-checking-value").textContent).toBe("$2,275Updating…");
    expect(hasMark("h2:home-numbers-shown")).toBe(true);
    expect(hasMark("h2:home-numbers-ready")).toBe(false);
  });

  it("an earlier bank reading says Updating… too", () => {
    h.spine = { ...h.spine, older: true, olderWords: "Earlier reading" };
    wrap(<DashboardPage />);
    expect(screen.getByTestId("overview-checking-value").textContent).toBe("$2,275Updating…");
  });

  it("a fresh spine says today and leaves the Home marks", () => {
    wrap(<DashboardPage />);
    expect(screen.getByTestId("overview-checking-value").textContent).toContain("today");
    expect(hasMark("h2:home-numbers-ready")).toBe(true);
  });
});
