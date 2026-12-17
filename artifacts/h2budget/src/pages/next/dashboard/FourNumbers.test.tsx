import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { Router } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { memoryLocation } from "wouter/memory-location";

// ⭐ (Home is four numbers, 2026-11-11) Checking · Lowest · Spent this week ·
// Debt paid: one big number each, at most one short line, no status chip, and
// the link of the tile it stands for. (Home says less) Spent this week and Debt
// paid carry one thin bar; the week's line is "$X left" or "$X over". Every
// value below is invented.

const h = vi.hoisted(() => ({
  spine: { data: undefined as unknown, state: "loaded", refetch: vi.fn() } as { data: unknown; state: string; refetch: () => void; olderWords?: string | null },
}));
// (PERF) The four boxes read nothing but the spine: no second request is asked for.
vi.mock("./queries", () => ({
  useMoneyPositionQ: () => {
    throw new Error("Home's four numbers must not wait on /money/position");
  },
  useCashSignalQ: () => {
    throw new Error("Home's four numbers must not wait on /forecast/cash-signal");
  },
}));
vi.mock("@/hooks/useSpine", () => ({ useSpine: () => h.spine }));
vi.mock("@/lib/routePrefetch", () => ({ prefetchRoute: () => {} }));

import FourNumbers from "./FourNumbers";
import { FOUR_BOX_BAR } from "./tileParts";

const bank = {
  balance: "1234.00", asOfDate: "2026-11-10T20:00:00Z", source: "plaid", lastContactAt: null, lastFailureAt: null, stale: false, staleReason: null,
  snapshot: { balance: "1234.00", at: "2026-11-10T20:00:00Z", source: "plaid" },
  sinceSnapshot: { net: "0.00", count: 0, through: "2026-11-10" },
  account: { rowId: "c1", externalId: "p-c1", name: "Checking A", mask: "0001", subtype: "checking", via: "sole checking" },
};
const noBank = { ...bank, balance: "0.00", asOfDate: null, source: null, snapshot: null, sinceSnapshot: null, account: null };
const position = { safeToSpendNow: "100.00", remainingWeek: "160.00", knownWeek: "40.00", unresolvedWeek: "0.00", provisional: false, remainingWeekKnown: "160.00", availableUntilPayday: "500.00", paydayDate: "2026-11-13", horizonKind: "payday", withinPlan: "yes", confidence: "firm", degraded: false, weekAdjustment: null, weekCap: "200.00", weekForecastAmount: null };
const spine = (o: Record<string, unknown> = {}) => ({
  asOf: "2026-11-10T15:00:00Z", bank, spentMonth: 300, spentWeek: 40, nextBill: null, billsDueCount: 0,
  forecast: { lowPoint: "600.00", lowPointDate: "2026-11-16", runwayDays: null, cashBuffer: "500.00", status: "tight" },
  debt: { payoffPct: 25.4, nextMilestone: null, paidDownMtd: 300, confirmedPaymentsMtd: 300, newChargesMtd: 0 },
  reviewCount: 0,
  position,
  monthAllowance: { plan: "1000.00", actual: "300.00", status: "within", remaining: "700.00", over: "0.00" },
  ...o,
});

function setup(spineOver: Record<string, unknown> | null = {}) {
  h.spine.data = spineOver === null ? undefined : spine(spineOver);
  const mem = memoryLocation({ path: "/home", record: true });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><Router hook={mem.hook}><FourNumbers /></Router></QueryClientProvider>);
  return mem;
}
const text = (id: string) => screen.getByTestId(id).textContent?.replace(/\u00a0/g, " ");
const href = (id: string) => screen.getByTestId(`tile-${id}-link`).getAttribute("href");
const BOXES = ["four-checking", "four-lowest", "four-spent", "four-debt"];

beforeEach(() => {
  h.spine = { data: undefined, state: "loaded", refetch: vi.fn() };
});
afterEach(() => cleanup());

describe("four numbers", () => {
  it("four boxes in order, each ONE big number, a title, a whole-card link and no status chip", () => {
    setup();
    const grid = screen.getByTestId("dash-four");
    expect(Array.from(grid.children, (c) => c.getAttribute("data-testid"))).toEqual(BOXES.map((b) => `tile-${b}`));
    expect(Array.from(grid.querySelectorAll("h2"), (e) => e.textContent)).toEqual(["Checking", "Lowest cash · 90 days", "Spent this week", "Debt paid"]);
    for (const b of BOXES) {
      const box = screen.getByTestId(`tile-${b}`);
      expect(box.querySelectorAll(".text-kpi").length, b).toBe(1);
      expect(screen.queryByTestId(`tile-${b}-status`), b).toBeNull();
      expect(box.querySelector("details"), b).toBeNull(); // no "Why?"
    }
    // Two by two on a phone, one row of four on a desktop; never a six-tile span.
    expect(grid.className).toContain("grid-cols-2");
    expect(grid.className).toContain("lg:grid-cols-4");
    expect(grid.innerHTML).not.toContain("span-4");
  });

  it("links are the old tiles' own", () => {
    setup();
    expect(href("four-checking")).toBe("/banking?account=c1");
    expect(href("four-lowest")).toBe("/forecast?horizon=90");
    expect(href("four-spent")).toBe("/spending/week");
    expect(href("four-debt")).toBe("/avalanche");
  });

  it("loading: four skeleton boxes and no figure", () => {
    setup(null);
    const grid = screen.getByTestId("dash-four");
    expect(grid.children.length).toBe(4);
    expect(grid.querySelectorAll(".skeleton").length).toBe(4);
    // The only digits are the title's own "90 days": no figure before the numbers arrive.
    expect(grid.textContent!.replace("Lowest cash · 90 days", "")).not.toMatch(/[$%\d]/);
    // The two boxes that will carry a bar hold its height from the skeleton on.
    expect(Array.from(grid.children, (c) => c.className.includes(FOUR_BOX_BAR))).toEqual([false, false, true, true]);
  });

  it("(Motion pass) the numbers arrive in the SAME four boxes: no box is remounted, so none enters twice", () => {
    h.spine.data = undefined;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const mem = memoryLocation({ path: "/home", record: true });
    const tree = () => <QueryClientProvider client={qc}><Router hook={mem.hook}><FourNumbers /></Router></QueryClientProvider>;
    const r = render(tree());
    const before = Array.from(screen.getByTestId("dash-four").children);
    expect(before.length).toBe(4);
    const classes = before.map((b) => b.className);
    // (2026-11-12) No entrance animation at all now; the boxes must still be the same nodes.
    expect(classes.some((c) => c.includes("tile-in"))).toBe(false);
    h.spine = { ...h.spine, data: spine() };
    r.rerender(tree());
    const after = Array.from(screen.getByTestId("dash-four").children);
    // The very same elements (an entrance animation restarts only on a new one), with the same classes.
    after.forEach((el, i) => expect(el, BOXES[i]).toBe(before[i]));
    expect(after.map((b) => b.className)).toEqual(classes);
    expect(screen.getByTestId("dash-four").querySelectorAll(".skeleton").length).toBe(0);
    expect(text("four-checking-value")).toBe("$1,234.00");
    expect(text("four-spent-value")).toBe("$40.00");
  });

  it("a failed first load says so, with a way to try again", () => {
    h.spine.state = "failed";
    setup(null);
    expect(screen.queryByTestId("dash-four")).toBeNull();
    fireEvent.click(screen.getByText("Try again"));
    expect(h.spine.refetch).toHaveBeenCalled();
  });
});

describe("Checking", () => {
  it("the balance, and no line when nothing is waiting to be matched", () => {
    setup();
    expect(text("four-checking-value")).toBe("$1,234.00");
    expect(screen.queryByTestId("four-checking-line")).toBeNull();
  });
  it("'N to match' only when rows wait; one row is singular", () => {
    setup({ reviewCount: 3 });
    expect(text("four-checking-line")).toBe("3 need you");
    // (2026-11-12) With rows to match, the box lands on Banking's Needs you list.
    expect(href("four-checking")).toBe("/banking?account=c1#needs-you");
    cleanup();
    setup({ reviewCount: 1 });
    expect(text("four-checking-line")).toBe("1 needs you");
  });
  it("no balance: a dash and the old tile's words, never $0", () => {
    setup({ bank: noBank, reviewCount: 3 });
    expect(text("four-checking-value")).toBe("—");
    expect(text("four-checking-line")).toBe("No bank balance yet.");
    expect(href("four-checking")).toBe("/banking");
  });
});

describe("Lowest", () => {
  it("the forecast's low point and its day", () => {
    setup();
    expect(text("four-lowest-value")).toBe("$600.00");
    expect(text("four-lowest-line")).toBe("Mon Nov 16");
    expect(screen.getByTestId("four-lowest-value").className).not.toContain("text-bad-ink");
  });
  it("under the buffer but above zero is not an alarm", () => {
    setup({ forecast: { lowPoint: "40.00", lowPointDate: "2026-11-16", runwayDays: null, cashBuffer: "500.00", status: "not_yet" } });
    expect(text("four-lowest-line")).toBe("Mon Nov 16");
    expect(screen.getByTestId("four-lowest-value").className).not.toContain("text-bad-ink");
  });
  it("below zero: the number takes the rust, the line says so, and the link opens that day", () => {
    setup({ forecast: { lowPoint: "-40.00", lowPointDate: "2026-11-16", runwayDays: 6, cashBuffer: "500.00", status: "not_yet" } });
    expect(text("four-lowest-value")).toBe("-$40.00");
    expect(screen.getByTestId("four-lowest-value").className).toContain("text-bad-ink");
    expect(text("four-lowest-line")).toBe("Below zero · Mon Nov 16");
    expect(href("four-lowest")).toBe("/forecast?horizon=90&day=2026-11-16");
  });
  it("no projection: a dash and the old tile's words", () => {
    setup({ bank: noBank, forecast: { lowPoint: null, lowPointDate: null, runwayDays: null, cashBuffer: "500.00", status: "no_data" } });
    expect(text("four-lowest-value")).toBe("—");
    expect(text("four-lowest-line")).toBe("No bank balance yet, so no forecast");
  });
});

const overPosition = { ...position, knownWeek: "530.61", remainingWeekKnown: "-180.61", remainingWeek: "-180.61", withinPlan: "over" };
const fill = (id: string) => screen.getByTestId(id).querySelector(".bar-sweep") as HTMLElement;

describe("Spent this week", () => {
  it("under the plan: what is left (the spine's own remaining figure), and a navy bar of spent against the plan", () => {
    setup({ position: { ...position, weekForecastAmount: "150.00" } });
    expect(text("four-spent-value")).toBe("$40.00");
    expect(text("four-spent-line")).toBe("$160 left of the $200 planned for this week"); // the last words are for a screen reader only
    expect(screen.getByTestId("four-spent-line").querySelector(".sr-only")!.textContent).toBe(" of the $200 planned for this week");
    expect(screen.getByTestId("four-spent-line").parentElement!.className).not.toContain("text-bad-ink");
    // $40 of $200 is a fifth of the track.
    expect(fill("four-spent-bar").style.width).toBe("20%");
    expect(fill("four-spent-bar").className).toContain("bg-brand-fill");
    // (2026-11-12) No entrance sweep; a later change of width still tweens.
    expect(fill("four-spent-bar").className).toContain("bar-sweep");
    // The bar is a picture of words already in the box.
    expect(screen.getByTestId("four-spent-bar").firstElementChild!.getAttribute("aria-hidden")).toBe("true");
  });
  it("over the plan: how far over, in the alarm ink, and the bar takes the deep orange with a mark where the plan ran out", () => {
    setup({ position: overPosition });
    expect(text("four-spent-value")).toBe("$530.61");
    expect(screen.getByTestId("four-spent-line").firstChild!.textContent).toBe("$180.61 over");
    expect(screen.getByTestId("four-spent-line").parentElement!.className).toContain("text-bad-ink");
    const bar = screen.getByTestId("four-spent-bar").firstElementChild as HTMLElement;
    expect(bar.getAttribute("data-over")).toBe("true");
    expect(fill("four-spent-bar").style.width).toBe("100%");
    expect(fill("four-spent-bar").className).toContain("bg-brand-orange-deep");
    // The plan ($350) sits at 350 / 530.61 of the track.
    expect(parseFloat((bar.lastElementChild as HTMLElement).style.left)).toBeCloseTo((350 / 530.61) * 100, 3);
  });
  it("exactly on the plan: '$0 left', a full navy bar, no alarm", () => {
    setup({ position: { ...position, knownWeek: "200.00", remainingWeekKnown: "0.00" } });
    expect(screen.getByTestId("four-spent-line").firstChild!.textContent).toBe("$0 left");
    expect(screen.getByTestId("four-spent-line").parentElement!.className).not.toContain("text-bad-ink");
    expect(fill("four-spent-bar").style.width).toBe("100%");
    expect(fill("four-spent-bar").className).toContain("bg-brand-fill");
  });
  it("cents stay when the figure has them", () => {
    setup({ position: { ...position, knownWeek: "40.25", remainingWeekKnown: "159.75" } });
    expect(screen.getByTestId("four-spent-line").firstChild!.textContent).toBe("$159.75 left");
  });
  it("no plan: left or over against the forecast's own weekly amount (the first weekly occurrence), with a bar", () => {
    // The spine's weekForecastAmount: the earliest weekly reserve's stored amount (picked on the server, lib/cashSignal.ts).
    const noPlan = { ...position, weekCap: null, weekForecastAmount: "150.00", remainingWeekKnown: null, remainingWeek: null, withinPlan: null };
    setup({ position: noPlan });
    expect(text("four-spent-value")).toBe("$40.00");
    expect(screen.getByTestId("four-spent-line").firstChild!.textContent).toBe("$110 left");
    expect(screen.getByTestId("four-spent-line").querySelector(".sr-only")!.textContent).toBe(" of the $150 the forecast sets aside for this week");
    expect(screen.getByTestId("four-spent-bar")).not.toBeNull();
    cleanup();
    setup({ position: { ...noPlan, knownWeek: "626.66" } });
    expect(screen.getByTestId("four-spent-line").firstChild!.textContent).toBe("$476.66 over");
    expect(screen.getByTestId("four-spent-line").parentElement!.className).toContain("text-bad-ink");
  });
  it("no amount known (no plan, a forecast that holds a plan of $0, or nothing at all): no line and no bar", () => {
    const noPlan = { position: { ...position, weekCap: null, weekForecastAmount: null, remainingWeekKnown: null, remainingWeek: null, withinPlan: null } };
    setup(noPlan);
    expect(screen.queryByTestId("four-spent-line")).toBeNull();
    expect(screen.queryByTestId("four-spent-bar")).toBeNull();
  });
  it("the number, its line and its bar come from the spine alone (the queries above throw if asked)", () => {
    setup();
    expect(text("four-spent-value")).toBe("$40.00");
    expect(text("four-spent-line")).toBe("$160 left of the $200 planned for this week");
    expect(fill("four-spent-bar").style.width).toBe("20%");
  });
  it("a refresh that changes nothing keeps the same bar element: the sweep does not replay", () => {
    const mem = memoryLocation({ path: "/home", record: true });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    h.spine.data = spine();
    const ui = () => <QueryClientProvider client={qc}><Router hook={mem.hook}><FourNumbers /></Router></QueryClientProvider>;
    const { rerender } = render(ui());
    const before = [fill("four-spent-bar"), fill("four-debt-bar")];
    // A background refetch hands the page a new object with the same figures.
    h.spine.data = spine();
    rerender(ui());
    expect([fill("four-spent-bar"), fill("four-debt-bar")]).toEqual(before);
    expect(fill("four-spent-bar")).toBe(before[0]);
    expect(fill("four-debt-bar")).toBe(before[1]);
  });
});

describe("Debt paid", () => {
  it("the percent paid and what came off this month", () => {
    setup();
    expect(text("four-debt-value")).toBe("25%");
    expect(text("four-debt-line")).toBe("$300 this month");
  });
  it("a thin bar of the percent paid, out of 100", () => {
    setup();
    expect(fill("four-debt-bar").style.width).toBe("25.4%");
    expect(fill("four-debt-bar").className).toContain("bg-brand-fill");
  });
  it("no starting balance: a dash and the old tile's words", () => {
    setup({ debt: { payoffPct: null, nextMilestone: null, paidDownMtd: 0, confirmedPaymentsMtd: 0, newChargesMtd: 0 } });
    expect(text("four-debt-value")).toBe("—");
    expect(text("four-debt-line")).toBe("No debt has a starting balance yet.");
    expect(screen.queryByTestId("four-debt-bar")).toBeNull();
  });
});

describe("Checking with Savings held (synthetic figures)", () => {
  const sv = (o: Record<string, unknown> = {}) => ({ goalId: "g1", name: "Savings", held: "450.00", spendable: "784.00", short: "0.00", perPaycheck: "75.00", nextOn: "2026-11-13", ...o });
  it("null: the box is exactly as before", () => {
    setup({ savings: null, reviewCount: 2 });
    expect(text("four-checking-value")).toBe("$1,234.00");
    expect(text("four-checking-line")).toBe("2 need you");
  });
  it("a copy kept before Savings existed (no field) reads as before", () => {
    setup();
    expect(text("four-checking-value")).toBe("$1,234.00");
  });
  it("held: the big number is spendable and the line names what is held", () => {
    setup({ savings: sv() });
    expect(text("four-checking-value")).toBe("$784.00");
    expect(text("four-checking-line")).toBe("$450 in Savings");
  });
  it("held with rows waiting: both on the one line, the count kept", () => {
    setup({ savings: sv(), reviewCount: 3 });
    expect(text("four-checking-line")).toBe("$450 in Savings · 3 need you");
    expect(href("four-checking")).toBe("/banking?account=c1#needs-you");
  });
  it("short: the line says so in the bad tone and keeps the count", () => {
    setup({ savings: sv({ spendable: "-100.00", short: "100.00" }), reviewCount: 1 });
    expect(text("four-checking-line")).toBe("Savings short $100 · 1 needs you");
    expect(screen.getByTestId("four-checking-line").parentElement!.className).toContain("text-bad-ink");
  });
  it("no spendable figure: falls back to the bank balance", () => {
    setup({ savings: sv({ spendable: null, short: null }) });
    expect(text("four-checking-value")).toBe("$1,234.00");
    expect(text("four-checking-line")).toBe("$450 in Savings");
  });
  it("no bank reading: a dash and the old words, no Savings figure", () => {
    setup({ bank: noBank, savings: sv({ spendable: null, short: null }) });
    expect(text("four-checking-value")).toBe("—");
    expect(text("four-checking-line")).toBe("No bank balance yet.");
  });
  it("held is zero: as before", () => {
    setup({ savings: sv({ held: "0.00", spendable: "1234.00" }) });
    expect(screen.queryByTestId("four-checking-line")).toBeNull();
    expect(text("four-checking-value")).toBe("$1,234.00");
  });
});
