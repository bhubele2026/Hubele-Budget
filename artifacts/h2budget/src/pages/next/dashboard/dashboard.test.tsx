import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, within, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

// Every query the panels read is one entry in `Q`; a test sets what it needs.
const h = vi.hoisted(() => ({
  Q: {} as Record<string, unknown>,
  horizons: [] as number[],
  spine: { data: undefined as unknown, state: "loaded", refetch: () => {} },
}));
const ok = (data: unknown) => ({ data, isError: false, isLoading: false, refetch: () => {} });
const loading = { data: undefined, isError: false, isLoading: true, refetch: () => {} };

const get = (k: string) => (h.Q[k] ?? loading);

vi.mock("./queries", () => ({
  useCashSignalQ: (d: number) => { h.horizons.push(d); return get("cash"); },
  useMoneyPositionQ: () => get("pos"),
  usePlaidItemsQ: () => get("items"),
}));
vi.mock("./queriesLazy", () => ({
  useBudgetMonthQ: () => get("budget"),
}));
vi.mock("@/components/data-state", () => ({ FreshnessLine: () => <span>fresh</span> }));
vi.mock("@/hooks/useSpine", () => ({ useSpine: () => h.spine }));

import SpendingPanel from "./SpendingPanel";
import { BELOW_FOLD } from "./belowFoldSizes";

// (WP1) The spine's bank carries the snapshot under the balance, what rolled
// since (4,180.50 + 20.00 = 4,200.50) and the account with its ids (row c1).
const spineBank = {
  balance: "4200.50", asOfDate: "2026-10-07T20:00:00Z", source: "plaid", lastContactAt: null, lastFailureAt: null, stale: false, staleReason: null,
  snapshot: { balance: "4180.50", at: "2026-10-07T20:00:00Z", source: "plaid" },
  sinceSnapshot: { net: "20.00", count: 0, through: "2026-10-08" },
  account: { rowId: "c1", externalId: "p-c1", name: "Total Checking", mask: "5526", subtype: "checking", via: "sole checking" },
};
const spine = (o: Record<string, unknown> = {}) => ({
  asOf: "2026-10-08T15:00:00Z",
  bank: spineBank,
  spentMonth: 900, spentWeek: 120,
  nextBill: { name: "Rent", amount: "1200.00", dueDate: "2026-10-10" },
  billsDueCount: 2,
  forecast: { lowPoint: "350.00", lowPointDate: "2026-10-20", runwayDays: null, cashBuffer: "500.00", status: "not_yet" },
  debt: { payoffPct: 41.6, nextMilestone: { label: "Visa paid off", estimatedMonth: "2027-03" }, paidDownMtd: 300, confirmedPaymentsMtd: 320, newChargesMtd: 80 },
  reviewCount: 3,
  position: { safeToSpendNow: "210.00", remainingWeek: "210.00", knownWeek: "90.00", unresolvedWeek: "0.00", provisional: false, remainingWeekKnown: "210.00", availableUntilPayday: "400.00", paydayDate: "2026-10-16", horizonKind: "payday", withinPlan: "yes", confidence: "firm", degraded: false, weekAdjustment: null },
  ...o,
});
/** (WP6) A day with nothing to say: no review, and a low point well above the buffer (no "runs short" item). */
const calmSpine = () => spine({ reviewCount: 0, forecast: { lowPoint: "1500.00", lowPointDate: "2026-10-20", runwayDays: null, cashBuffer: "500.00", status: "ready" } });

const wrap = (n: ReactNode) => render(<div>{n}</div>);
const cashAcct = { name: "Total Checking", mask: "5526", subtype: "checking", via: "sole checking" };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-08T17:00:00Z"));
  h.Q = {}; h.horizons = []; h.spine = { data: spine(), state: "loaded", refetch: () => {} };
});
afterEach(() => { cleanup(); vi.useRealTimers(); });


describe("spending pace", () => {
  beforeEach(() => {
    h.Q.pos = ok({ spentWeekDiscretionary: "80.00", knownWeek: "80.00", unresolvedWeek: "0.00", provisional: false, remainingWeekKnown: "120.00", weekCap: "200.00", remainingWeek: "120.00", paceAllowedToday: "142.86", weekStart: "2026-10-04", weekEnd: "2026-10-10" });
    h.Q.budget = ok({ summary: { expenses: { budget: "3000.00", actual: "3200.00" } } });
  });
  it("week vs plan and month vs budget, each with its period, scope and an even-pace tick", () => {
    wrap(<SpendingPanel />);
    expect(screen.getByTestId("dash-week-meter").textContent).toContain("$80.00");
    // (Q5) A glossary name, not "discretionary spending".
    expect(screen.getByTestId("dash-week-meter-scope").textContent).not.toMatch(/discretionary/i);
    expect(screen.getByTestId("dash-week-meter-scope").textContent).toBe("Sun Oct 4 – Sat Oct 10 · counts toward plan");
    expect(screen.getByTestId("dash-week-meter-status").textContent).toBe("$120.00 left in the plan");
    expect(screen.getByTestId("dash-month-meter-scope").textContent).toBe(
      "Oct 1–31 · everything filed to a budgeted expense category, every account (card and debt payments count here)",
    );
    expect(screen.getByTestId("dash-month-meter-status").textContent).toBe("$200.00 over");
    expect(screen.getAllByTestId("meter-pace")).toHaveLength(2);
  });
  it("the week's words come from the position's remainingWeekKnown, the same figure the summary quotes", () => {
    h.Q.pos = ok({ spentWeekDiscretionary: "80.00", knownWeek: "240.00", unresolvedWeek: "0.00", provisional: false, remainingWeekKnown: "-40.00", weekCap: "200.00", remainingWeek: "-40.00", paceAllowedToday: "142.86", weekStart: "2026-10-04", weekEnd: "2026-10-10" });
    wrap(<SpendingPanel />);
    expect(screen.getByTestId("dash-week-meter-status").textContent).toBe("$40.00 over the plan");
  });
  it("(Final W4) known over while the week is not final: the meter reads rust, the same as the tile", () => {
    h.Q.pos = ok({ spentWeekDiscretionary: "80.00", knownWeek: "240.00", unresolvedWeek: "30.00", provisional: true, remainingWeekKnown: "-40.00", weekCap: "200.00", remainingWeek: "-70.00", paceAllowedToday: "142.86", weekStart: "2026-10-04", weekEnd: "2026-10-10" });
    wrap(<SpendingPanel />);
    expect(screen.getByTestId("dash-week-meter-status").className).toContain("text-bad-ink");
  });
  it("(Q5) the bar is what counts toward the plan; unconfirmed is said beside it and 'so far' marks a provisional week", () => {
    h.Q.pos = ok({ spentWeekDiscretionary: "1595.16", knownWeek: "279.76", unresolvedWeek: "1315.40", provisional: true, remainingWeekKnown: "20.24", weekCap: "300.00", remainingWeek: "-1295.16", paceAllowedToday: "142.86", weekStart: "2026-10-04", weekEnd: "2026-10-10" });
    wrap(<SpendingPanel />);
    expect(screen.getByTestId("dash-week-meter").textContent).toContain("$279.76");
    expect(screen.getByTestId("dash-week-meter").textContent).not.toContain("1,595");
    expect(screen.getByTestId("dash-week-meter-status").textContent).toBe("$20.24 left in the plan so far · Unconfirmed $1,315.40");
  });
  it("says no plan set instead of inventing one", () => {
    h.Q.pos = ok({ spentWeekDiscretionary: "80.00", knownWeek: "80.00", unresolvedWeek: "0.00", provisional: false, remainingWeekKnown: null, weekCap: null, remainingWeek: null, paceAllowedToday: null, weekStart: "2026-10-04", weekEnd: "2026-10-10" });
    wrap(<SpendingPanel />);
    expect(screen.getByTestId("dash-week-meter-status").textContent).toBe("No weekly plan set");
  });
  it("quotes purchases so far from the spine, named by what they count, and links the detail that moved off the dashboard", () => {
    wrap(<SpendingPanel />);
    expect(screen.getByTestId("dash-household-spent").textContent).toContain("Purchases so far");
    expect(screen.getByTestId("dash-purchases-scope").textContent).toBe(
      "Oct 1–today · card payments, debt payments, transfers and reimbursables left out · refunds netted",
    );
    expect(screen.getByTestId("dash-spent-week").textContent).toBe("$120.00");
    expect(screen.getByTestId("dash-spent-month").textContent).toBe("$900.00");
    expect(screen.getByTestId("dash-link-allowances").getAttribute("href")).toBe("/allowances");
    expect(screen.getByTestId("dash-link-biggest").getAttribute("href")).toBe("/spending/month?open=details");
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/budget");
  });
});

describe("(WP6) why the two month totals differ", () => {
  const rec = (o: Record<string, unknown> = {}) => ({
    budgetActual: "5511.84", householdSpendToDate: "3485.99", through: "2026-10-08", difference: "2025.85", unexplained: "0.00",
    terms: {
      futureDated: "0.00", cardPayments: "1450.00", debtPayments: "620.00", excludedNames: "0.00", reimbursable: "0.00", bankNoise: "0.00",
      splitsOutsideLines: "-12.40", uncategorized: "74.25", parkedUncategorized: "0.00", refundsNetted: "42.50",
    },
    ...o,
  });
  beforeEach(() => {
    h.Q.pos = ok({ spentWeekDiscretionary: "80.00", knownWeek: "80.00", unresolvedWeek: "0.00", provisional: false, remainingWeekKnown: "120.00", weekCap: "200.00", remainingWeek: "120.00", paceAllowedToday: "142.86", weekStart: "2026-10-04", weekEnd: "2026-10-10" });
    h.Q.budget = ok({ summary: { expenses: { budget: "6000.00", actual: "5511.84" } }, spendingReconciliation: rec() });
  });
  it("one bridge line from the server's terms, and 'Why these differ' opens every term with its sign", async () => {
    wrap(<SpendingPanel />);
    // (T4) The sentence lives in the popover only: the page face carries the link, not the words.
    expect(screen.queryByTestId("dash-spend-bridge-words")).toBeNull();
    expect(screen.getByTestId("dash-spend-bridge").textContent).not.toContain("card payments and");
    fireEvent.click(screen.getByTestId("dash-spend-why"));
    const body = await screen.findByTestId("dash-spend-why-body");
    expect(body.textContent).toContain("Budget, Oct 1–end$5,511.84");
    expect(body.textContent).toContain("Purchases, Oct 1–today$3,485.99");
    expect(body.textContent).toContain("Difference$2,025.85");
    const terms = within(screen.getByTestId("dash-spend-why-terms")).getAllByRole("definition").map((d) => d.textContent);
    // Only the terms that are not zero, in order; the ones purchases count and the Budget does not take away.
    expect(terms).toEqual(["+$1,450.00", "+$620.00", "−$12.40", "−$74.25", "+$42.50"]);
    expect(screen.queryByTestId("dash-spend-why-unexplained")).toBeNull();
    expect(screen.getByTestId("dash-spend-why-link").getAttribute("href")).toBe("/budget");
  });
  it("an unexplained remainder is said, never hidden", async () => {
    h.Q.budget = ok({ summary: { expenses: { budget: "6000.00", actual: "5511.84" } }, spendingReconciliation: rec({ unexplained: "3.10" }) });
    wrap(<SpendingPanel />);
    fireEvent.click(screen.getByTestId("dash-spend-why"));
    expect((await screen.findByTestId("dash-spend-why-unexplained")).textContent).toBe("$3.10 of the difference is not explained by these lines.");
  });
  it("no reconciliation for the month (before tracking): no bridge line", () => {
    h.Q.budget = ok({ summary: { expenses: { budget: "6000.00", actual: "5511.84" } }, spendingReconciliation: null });
    wrap(<SpendingPanel />);
    expect(screen.queryByTestId("dash-spend-bridge")).toBeNull();
  });
});

// ── Debt progress ─────────────────────────────────────────────────────────

// ── Sizes: the real panels carry the skeletons' minimum heights ───────────
describe("lazy panels match their skeletons", () => {
  it("each lazy panel wears its BELOW_FOLD span and minimum height", () => {
    h.Q.cash = ok({ status: "no_data", events: [], daily: [], account: cashAcct });
    h.Q.pos = ok({ spentWeekDiscretionary: "0", knownWeek: "0.00", unresolvedWeek: "0.00", provisional: false, remainingWeekKnown: null, weekCap: null, remainingWeek: null, paceAllowedToday: null, weekStart: "2026-10-04", weekEnd: "2026-10-10" });
    h.Q.budget = ok({ summary: { expenses: { budget: "0", actual: "0" } } });
    h.Q.cash = h.Q.cash ?? ok({ account: cashAcct, events: [] });
    h.Q.findings = ok({ findings: [] });
    h.Q.queue = ok({ total: 0 }); h.Q.dups = ok({ duplicateCount: 0 });
    h.Q.txns = ok([]); h.Q.items = ok([]); h.Q.cats = ok([]); h.Q.recurring = ok([]); h.Q.debts = ok([]);
    h.Q.weekly = loading;
    wrap(<SpendingPanel />);
    const ids: Record<string, string> = { spending: "dash-spending" };
    for (const [k, v] of Object.entries(BELOW_FOLD).filter(([key]) => key === "spending")) {
      const el = screen.getByTestId(ids[k]!);
      expect(el.className, k).toContain(`span-${v.span}`);
      expect(el.className, k).toContain(v.minH);
      expect(el.className, k).not.toContain("panel-link");
    }
  });
});
