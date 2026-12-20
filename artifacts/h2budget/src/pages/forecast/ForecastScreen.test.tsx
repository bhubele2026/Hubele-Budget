import React from "react";
import { cleanup, fireEvent, render as rtlRender, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Stage 7 Forecast screen: every figure is the ctx's own (the forecast and cash-signal the page already
 * fetched); this file proves the screen shows them, links Late to Banking, and keeps the chart controls.
 * Invented household, invented names.
 */
vi.mock("./ProjectedBalanceChart", () => ({
  ProjectedBalanceChart: (p: Record<string, unknown>) => (
    <div data-testid="chart-stub" data-show-bills={String(p.showBills)} data-selected={String(p.selectedDate)} />
  ),
}));
vi.mock("@/lib/householdDay", async (orig) => ({ ...(await orig<typeof import("@/lib/householdDay")>()), householdToday: () => "2026-11-10" }));
vi.mock("@/hooks/useSpine", () => ({
  useSpine: () => ({ data: { savings: { goalId: "g1", name: "Trip fund", held: 120 } } }),
}));
vi.mock("../next/dashboard/SavingsPanel", () => ({ default: () => <div data-testid="savings-panel-stub" /> }));
const late = vi.hoisted(() => ({ review: undefined as unknown, onWay: undefined as unknown }));
vi.mock("@workspace/api-client-react/features", async (orig) => ({
  ...(await orig<typeof import("@workspace/api-client-react/features")>()),
  useGetBankingReview: () => ({ data: late.review }),
  useGetOnItsWay: () => ({ data: late.onWay }),
}));
vi.mock("wouter", () => ({
  Link: ({ children, href, ...rest }: { children?: React.ReactNode; href?: string; [k: string]: unknown }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

import { ForecastScreen } from "./ForecastScreen";

const DAYS = ["2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-17", "2026-12-01", "2027-02-08"];
const BAL = [2475.9, 2341.9, 2290.9, 4120.9, 3500.9, 542.9, 1676.9];

function signal(over: Record<string, unknown> = {}) {
  return {
    status: "tight",
    bankToday: "2475.90",
    startingBalance: "2482.40",
    lowestProjected: "542.90",
    lowestDate: "2026-12-01",
    cashBuffer: "500.00",
    endingBalance: "1676.90",
    endingDate: "2027-02-08",
    projectedIncome: "28430.00",
    projectedExpenses: "29235.50",
    acceptedImpact: "0.00",
    fromDate: "2026-11-10",
    toDate: "2027-02-08",
    horizonDays: 90,
    maxSafeExtra: "0.00",
    account: { rowId: "r1", externalId: "e1", name: "Everyday Checking", mask: "4821", subtype: "checking", via: "pointer" },
    daily: DAYS.map((date, i) => ({ date, balance: BAL[i].toFixed(2) })),
    events: [],
    payday: { date: "2026-11-13", itemId: "pay-j", label: "Paycheck · Jordan", amount: "2450.00" },
    dayItems: [
      { date: "2026-11-10", kind: "bank_row", amount: "-6.50", txnId: "t-coffee" },
      { date: "2026-11-11", kind: "expense", amount: "-64.00", label: "Water & Sewer", itemId: "water", originalDate: "2026-11-01" },
      { date: "2026-11-11", kind: "expense", amount: "-70.00", label: "Internet · Ridgeway Fiber", itemId: "net" },
      { date: "2026-11-12", kind: "expense", amount: "-51.00", label: "Phone · Brightline", itemId: "phone" },
      { date: "2026-11-13", kind: "income", amount: "2450.00", label: "Paycheck · Jordan", itemId: "pay-j" },
      { date: "2026-11-13", kind: "expense", amount: "-620.00", label: "Avalanche payment → Maple Rewards Card", itemId: "avalanche:extra" },
      { date: "2026-11-17", kind: "expense", amount: "-620.00", label: "Groceries reserve", itemId: "groc" },
      { date: "2026-12-01", kind: "expense", amount: "-2450.00", label: "Rent · Elm Street", itemId: "rent" },
    ],
    ...over,
  };
}

function ctx(proj: ReturnType<typeof signal>) {
  return {
    mode: "overall",
    horizonDays: 90,
    horizonControls: <div />,
    draggingCard: null,
    bankGrid: null,
    registerBlock: null,
    monthBlock: null,
    proj,
    projReady: proj.status !== "no_data",
    dailySeries: proj.daily.map((d) => ({ date: d.date.slice(5), rawDate: d.date, balance: Number(d.balance) })),
    cashBufferNum: Number(proj.cashBuffer),
    lowestPoint: { x: proj.lowestDate, y: Number(proj.lowestProjected), rawDate: proj.lowestDate },
    bigBillMarkers: [],
    eventsByDate: new Map(),
    partialPlanKeys: new Set(),
    jumpToPlan: () => {},
    onMarkMissed: () => {},
    onSkipDraggingPlan: () => {},
    openSettings: () => {},
    cashProjectionLoading: false,
    bankBalance: proj.bankToday,
    bankReadAt: null,
    bankReading: { balance: "2482.40", at: "2026-11-10T03:05:00.000Z", source: "plaid" },
    bankSince: { net: "-6.50", count: 1 },
    bankOlder: null,
    hasCheckingLink: true,
    bankAccountName: "Everyday Checking",
    bankAccountMask: "4821",
    debtLinks: new Map(),
    bankLabel: (id: string) => (id === "t-coffee" ? "COFFEE CORNER" : null),
    listCounts: { unpaid: 1, incomeNotArrived: 0, olderUnpaid: 0 },
    inboxCount: 0,
    fromDate: "2026-11-10",
    lookbackOpen: false,
    highlightedPlanKey: null,
    reconciledNow: false,
    dateBalance: <section data-testid="forecast-date-balance">date balance</section>,
  } as never;
}


function make(over: Record<string, unknown> = {}, proj = signal()) {
  const c = ctx(proj) as unknown as Record<string, unknown>;
  const horizonApi = {
    options: [{ days: 30, label: "30 days" }, { days: 90, label: "90 days" }],
    set: vi.fn(), pending: false, lookbackOpen: false, toggleLookback: vi.fn(),
    from: "2026-11-10", setFrom: vi.fn(), fromPending: false, minFrom: "2026-01-01", maxFrom: "2026-11-10",
  };
  return { ...c, horizonApi, ...over } as never;
}
function show(over: Record<string, unknown> = {}, selectedDate: string | null = null, setSel: (d: string | null) => void = () => {}) {
  return render(<ForecastScreen ctx={make(over)} selectedDate={selectedDate} setSelectedDate={setSel} />);
}
const text = (id: string) => screen.getByTestId(id).textContent ?? "";

beforeEach(() => {
  try { localStorage.clear(); } catch { /* jsdom has it */ }
  late.review = { plannedMonth: { late: 4 } };
  late.onWay = undefined;
});
afterEach(() => cleanup());


// The pop-ups use the page's query client, as in the app.
const render = (ui: React.ReactElement, opts?: Parameters<typeof rtlRender>[1]) =>
  rtlRender(ui, { wrapper: ({ children }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>, ...opts });

describe("ForecastScreen", () => {
  it("the Next days card title names the span the picked chip shows", () => {
    show();
    const panel = screen.getByTestId("next-days-panel");
    const on = () => within(panel).getAllByRole("button").filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent);
    expect(panel.textContent).toContain("Next 14 days");
    expect(on()).toEqual(["14 days"]);
    fireEvent.click(within(panel).getByRole("button", { name: "30 days" }));
    expect(panel.textContent).toContain("Next 30 days");
    expect(on()).toEqual(["30 days"]);
  });
  it("head shows the ctx figures: lowest and its day, today, payday, ends", () => {
    show();
    expect(text("forecast-lowest")).toContain("$543");
    expect(text("forecast-lowest")).toContain("Dec 1");
    expect(text("chip-today")).toContain("$2,476");
    expect(text("chip-payday")).toContain("$2,450");
    expect(text("chip-ends")).toContain("$1,677");
  });

  it("the payday chip names the next paycheck with its own amount, not a day's one-time deposits", () => {
    const sig = signal({
      payday: { date: "2026-11-25", itemId: "pay-j", label: "Paycheck · Jordan", amount: "1500.00" },
      dayItems: [
        { date: "2026-11-11", kind: "income", amount: "900.00", label: "Sold item A", itemId: "s1", oneTime: true },
        { date: "2026-11-11", kind: "income", amount: "372.00", label: "Sold item B", itemId: "s2", oneTime: true },
        { date: "2026-11-25", kind: "income", amount: "1500.00", label: "Paycheck · Jordan", itemId: "pay-j" },
      ],
    });
    render(<ForecastScreen ctx={make({}, sig)} selectedDate={null} setSelectedDate={() => {}} />);
    expect(text("chip-payday")).toContain("Nov 25");
    expect(text("chip-payday")).toContain("$1,500");
    expect(text("chip-payday")).not.toContain("1,272");
    expect(text("chip-payday")).not.toContain("Nov 11");
  });

  it("this Friday's avalanche payment, taken by the curve on the next bank day, is one row there: named with its due date, never 'Carried'", () => {
    const sig = signal({
      dayItems: [
        { date: "2026-11-13", kind: "expense", amount: "-620.00", label: "Avalanche payment → Maple Rewards Card", itemId: "avalanche:extra", originalDate: "2026-11-10", assumption: "due_today_not_posted" },
        { date: "2026-11-13", kind: "expense", amount: "-50.00", label: "Other bill", itemId: "other", originalDate: "2026-11-10", assumption: "due_today_not_posted" },
      ],
    });
    render(<ForecastScreen ctx={make({}, sig)} selectedDate={null} setSelectedDate={() => {}} />);
    const today = screen.queryAllByTestId("next-day-2026-11-10").map((n) => n.textContent ?? "").join(" ");
    expect(today).not.toContain("Avalanche");
    const monday = screen.getAllByTestId("next-day-2026-11-13").map((n) => n.textContent ?? "").join(" ");
    expect(screen.getAllByTestId(/^next-day-2026-/).filter((r) => (r.textContent ?? "").includes("Maple Rewards Card"))).toHaveLength(1);
    expect(monday).toContain("Maple Rewards CardExtra");
    expect(monday).not.toContain("Avalanche");
    expect(monday).toContain("· due Nov 10");
    expect(monday).toContain("Other bill");
    expect(text("next-days-list")).not.toContain("Carried");
    expect(text("next-days-list")).not.toContain("Due today");
  });

  it("the next-days table lists each item with the day's closing balance on its last row", () => {
    show();
    expect(screen.getAllByTestId("next-day-2026-11-11")).toHaveLength(2);
    expect(text("next-day-balance-2026-11-11")).toContain("$2,341.90");
    expect(text("next-day-balance-2026-11-13")).toContain("$4,120.90");
    expect(text("next-days-list")).toContain("Internet");
  });

  // (ON ITS WAY) Card payments the bank has not matched, listed on their dates and marked; the curve is not touched by them.
  const held = (id: string, date: string, amount: string, name = "Online Payment - Thank You") => ({
    id, key: id, date, name, description: name, accountName: "Harbor Card", mask: "1111", categoryId: null, categoryName: null, pending: false, amount,
  });
  it("(on its way) the held payments show on their dates, marked 'On its way', with no balance of their own", () => {
    late.onWay = { total: "-770.50", count: 2, capped: false, limit: 100, rows: [held("h1", "2026-11-09", "-650.00"), held("h2", "2026-11-10", "-120.50", "Card Payment")] };
    show();
    const list = screen.getByTestId("next-days-list");
    const yesterday = screen.getAllByTestId("next-day-2026-11-09");
    expect(yesterday).toHaveLength(1);
    // each payment is named by its card and last digits (two payments never look the same); the bank's words are the hover
    expect(yesterday[0]!.textContent).toContain("Harbor Card ••1111");
    expect(yesterday[0]!.textContent).not.toContain("Online Payment");
    expect(yesterday[0]!.querySelector("[title]")?.getAttribute("title")).toBe("Online Payment - Thank You");
    expect(yesterday[0]!.textContent).toContain("On its way");
    expect(yesterday[0]!.textContent).toContain("−$650.00");
    expect(yesterday[0]!.getAttribute("data-held")).toBe("true");
    expect(screen.queryByTestId("next-day-balance-2026-11-09")).toBeNull();
    // Dated today it joins today's rows, before them, and today's close is still the curve's own.
    const today = screen.getAllByTestId("next-day-2026-11-10");
    expect(today).toHaveLength(2);
    expect(today[0]!.textContent).toContain("Harbor Card ••1111");
    expect(today[0]!.textContent).toContain("On its way");
    expect(today[1]!.textContent).toContain("COFFEE CORNER");
    expect(text("next-day-balance-2026-11-10")).toContain("$2,475.90");
    // The days after are untouched.
    expect(text("next-day-balance-2026-11-13")).toContain("$4,120.90");
    expect(list.querySelectorAll("[data-held='true']")).toHaveLength(2);
  });

  it("(on its way) nothing on its way: no mark, the same rows", () => {
    late.onWay = { total: "0.00", count: 0, capped: false, limit: 100, rows: [] };
    show();
    expect(screen.getByTestId("next-days-list").textContent).not.toContain("On its way");
    expect(screen.getAllByTestId("next-day-2026-11-10")).toHaveLength(1);
  });

  it("biggest ahead ranks outflows by size and clicking a row selects its day", () => {
    const sel = vi.fn();
    show({}, null, sel);
    const rows = screen.getByTestId("biggest-ahead");
    expect(rows.textContent).toContain("Rent");
    fireEvent.click(rows.querySelector("button")!);
    expect(sel).toHaveBeenCalled();
  });

  it("money in and out are the signal's totals", () => {
    show();
    expect(text("in-out")).toContain("$28,430");
    expect(text("in-out")).toContain("$29,236");
  });

  it("the ON card follows the selected day and reads that day's balance", () => {
    show({}, "2026-11-12");
    expect(text("forecast-date-balance-figure")).toBe("$2,291");
  });

  it("Late is Reconcile's own count (plannedMonth.late), titled Late, and links to Banking", () => {
    late.review = { plannedMonth: { late: 4 } };
    show({ listCounts: { unpaid: 2, incomeNotArrived: 0, olderUnpaid: 1 } });
    expect(text("forecast-late-count")).toBe("4");
    expect(text("forecast-late")).toContain("Late");
    expect(text("forecast-late")).not.toContain("off the line");
    late.review = undefined;
    expect(screen.getByTestId("link-reconcile").getAttribute("href")).toBe("/banking");
    cleanup();
    late.review = undefined;
    show();
    expect(text("forecast-late-count")).toBe("—");
  });

  it("horizon chips and look back call the ctx api", () => {
    const set = vi.fn();
    const toggleLookback = vi.fn();
    const base = make() as unknown as { horizonApi: Record<string, unknown> };
    show({ horizonApi: { ...base.horizonApi, set, toggleLookback } });
    fireEvent.click(within(screen.getByTestId("horizon-tabs")).getByText("30 days"));
    expect(set).toHaveBeenCalledWith(30);
    fireEvent.click(screen.getByTestId("toggle-forecast-lookback"));
    expect(toggleLookback).toHaveBeenCalled();
  });

  it("Show bills toggles and persists", () => {
    show();
    expect(screen.getByTestId("chart-stub").getAttribute("data-show-bills")).toBe("false");
    fireEvent.click(screen.getByTestId("chart-show-bills"));
    expect(screen.getByTestId("chart-stub").getAttribute("data-show-bills")).toBe("true");
  });

  it("the cushion chip opens settings", () => {
    const openSettings = vi.fn();
    show({ openSettings });
    fireEvent.click(screen.getByTestId("chip-cushion"));
    expect(openSettings).toHaveBeenCalled();
  });

  it("a selected day stays selected when the signal refetches", () => {
    const { rerender } = show({}, "2026-11-12");
    rerender(<ForecastScreen ctx={make({}, signal({ bankToday: "2475.90" }))} selectedDate="2026-11-12" setSelectedDate={() => {}} />);
    expect(screen.getByTestId("chart-stub").getAttribute("data-selected")).toBe("2026-11-12");
  });

  it("Savings shows what is held", () => {
    show();
    expect(screen.getByTestId("forecast-savings")).toBeTruthy();
    expect(screen.getByTestId("savings-use")).toBeTruthy();
  });
});

// The card namer reads app-wide queries this file does not mount; names pass through unchanged here.
vi.mock("@/hooks/use-card-names", () => ({
  useCardNames: () => ({ prefs: { names: {}, brands: {} }, debtName: (d: { name: string }) => d.name, savedName: (n: string) => n, inLabel: (l: string) => l }),
}));


// ── Words and formatting pass (item numbers are the owner's list for the page) ──────────────────────────
describe("ForecastScreen words and formatting", () => {
  const busy = () =>
    signal({
      dayItems: [
        { date: "2026-11-11", kind: "income", amount: "660.00", label: "Sold items deposit 2", itemId: "s2" },
        { date: "2026-11-11", kind: "income", amount: "612.00", label: "Sold items deposit 1", itemId: "s1" },
        { date: "2026-11-11", kind: "expense", amount: "-350.00", label: "Weekly Spend", itemId: "wk" },
        { date: "2026-11-11", kind: "expense", amount: "-12.95", label: "Northwind Card minimum", itemId: "debt:d1" },
        { date: "2026-11-13", kind: "expense", amount: "-620.00", label: "Avalanche payment → A + B + C + D + E", itemId: "avalanche:extra" },
        { date: "2026-11-17", kind: "expense", amount: "-47.00", label: "A Very Long Debt Name Here (Affirm Plus Extra) minimum", itemId: "debt:d2" },
      ],
    });
  const open = (over: Record<string, unknown> = {}) => render(<ForecastScreen ctx={make(over, busy())} selectedDate={null} setSelectedDate={() => {}} />);
  const rowsOf = (date: string) => screen.getAllByTestId(`next-day-${date}`);

  it("1: a day is printed once, on its first row; the repeats keep it for a screen reader only", () => {
    open();
    const rows = rowsOf("2026-11-11");
    expect(rows).toHaveLength(4);
    const cell = (r: HTMLElement) => r.querySelector("td")!;
    expect(cell(rows[0]!).querySelector(".sr-only")).toBeNull();
    expect(cell(rows[0]!).textContent).toContain("Wed Nov 11");
    for (const r of rows.slice(1)) {
      expect(cell(r).querySelector(".sr-only")?.textContent).toBe("Wed Nov 11");
    }
  });

  it("1: the last row of each day carries the stronger rule between days", () => {
    open();
    const rows = rowsOf("2026-11-11");
    expect(rows.map((r) => r.className.includes("border-b-input"))).toEqual([false, false, false, true]);
  });

  it("2: one end-of-day balance per day, on the last row, in the secondary ink, nothing on the other rows", () => {
    open();
    const rows = rowsOf("2026-11-11");
    const bal = (r: HTMLElement) => r.querySelectorAll("td")[3]!;
    expect(rows.slice(0, 3).map((r) => bal(r).textContent)).toEqual(["", "", ""]);
    expect(bal(rows[3]!).textContent).toBe("$2,341.90");
    expect(bal(rows[3]!).className).toContain("text-secondary-ink");
    expect(bal(rows[3]!).className).toContain("text-right");
    expect(text("next-days-list")).not.toMatch(/—|–/);
    expect(within(screen.getByTestId("next-days-list")).getAllByRole("columnheader").map((h) => h.textContent)).toContain("Balance");
  });

  it("3: a minimum and an extra payment show the plain name and one small tag, never the word as well", () => {
    open();
    const day = rowsOf("2026-11-11").at(-1)!;
    expect(day.textContent).toContain("Northwind Card");
    expect(day.textContent).not.toContain("minimum");
    expect(day.querySelector('[data-testid="kind-tag"]')?.textContent).toBe("Min");
    const extra = rowsOf("2026-11-13")[0]!;
    expect(extra.textContent).toContain("5 debts");
    expect(extra.textContent).not.toContain("Avalanche");
    expect(extra.querySelector('[data-testid="kind-tag"]')?.textContent).toBe("Extra");
    // the whole name is on hover
    expect(extra.querySelector("[title]")?.getAttribute("title")).toBe("Avalanche → A + B + C + D + E");
    // a plain row has no tag
    expect(rowsOf("2026-11-11")[2]!.querySelector('[data-testid="kind-tag"]')).toBeNull();
  });

  it("3: a long name is cut at a word, with the whole name on hover", () => {
    open();
    const row = rowsOf("2026-11-17")[0]!;
    const name = row.querySelector("[title]")!;
    expect(name.textContent).toBe("A Very Long Debt Name Here…");
    expect(name.getAttribute("title")).toBe("A Very Long Debt Name Here (Affirm Plus Extra) minimum");
    expect(row.querySelector('[data-testid="kind-tag"]')?.textContent).toBe("Min");
  });

  it("4: (Polish Q2) the list has no inner scroll and no height cap, at 14 days and at 30; the card grows with it", () => {
    open();
    const noCap = () => {
      const panel = screen.getByTestId("next-days-panel");
      expect(screen.getByTestId("forecast-lower").className).toContain("lg:items-start");
      expect(screen.queryByTestId("next-days-scroll")).toBeNull();
      for (const el of [panel, ...Array.from(panel.querySelectorAll<HTMLElement>("*"))]) {
        expect(el.className, el.tagName).not.toMatch(/overflow-y-|overflow-auto|max-h-/);
        expect(el.style.maxHeight).toBe("");
        expect(el.style.overflowY).toBe("");
      }
      expect(screen.getByTestId("next-days-list")).toBeTruthy();
      // The header row is the table's own; with no scroller it never leaves the card.
      expect(screen.getByTestId("next-days-list").querySelector("thead")).toBeTruthy();
    };
    noCap();
    fireEvent.click(within(screen.getByTestId("next-days-panel")).getByRole("button", { name: "30 days" }));
    expect(screen.getByTestId("next-days-panel").textContent).toContain("Next 30 days");
    noCap();
    expect(screen.getByTestId("forecast-side")).toBeTruthy();
  });

  it("4: even with a tall column beside it the list is not capped to that column", () => {
    const box = (h: number) => ({ height: h, top: 0, bottom: h, left: 0, right: 100, width: 100, x: 0, y: 0, toJSON: () => ({}) });
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return box(this.getAttribute("data-testid") === "forecast-side" ? 700 : 0);
    });
    try {
      open();
      expect(screen.getByTestId("next-days-panel").querySelector("[style*='max-height']")).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it("5: Biggest ahead is three fixed columns: name, date, amount right-aligned", () => {
    open();
    const row = screen.getAllByTestId("biggest-ahead-row")[0]!;
    expect(row.className).toContain("grid-cols-[minmax(0,1fr)_3.25rem_4.5rem]");
    const [, date, amount] = Array.from(row.children) as HTMLElement[];
    expect(date!.textContent).toBe("Nov 13");
    expect(amount!.className).toContain("text-right");
    expect(amount!.className).toContain("fig");
    expect(row.querySelector('[data-testid="kind-tag"]')?.textContent).toBe("Extra");
    expect(row.textContent).not.toContain("Avalanche");
  });

  it("6: the balance on a day is one card: title Balance, the date field beside it, the figure under; it follows a picked day", () => {
    render(<ForecastScreen ctx={make({}, busy())} selectedDate="2026-11-12" setSelectedDate={() => {}} />);
    const card = screen.getByTestId("forecast-date-balance");
    expect(card.querySelector("h2")?.textContent).toBe("Balance");
    const input = within(card).getByLabelText("Balance on") as HTMLInputElement;
    expect(input.type).toBe("date");
    expect(input.value).toBe("2026-11-12");
    expect(input.className).toContain("ring-input");
    expect(text("forecast-date-balance-figure")).toBe("$2,291");
    fireEvent.change(input, { target: { value: "2026-11-13" } });
    expect(text("forecast-date-balance-figure")).toBe("$4,121");
  });

  it("7: Late says Late with the count and a Reconcile link, no arrow typed in the words", () => {
    open();
    const card = screen.getByTestId("forecast-late");
    expect(card.querySelector("h2")?.textContent).toBe("Late");
    expect(text("forecast-late-count")).toBe("4");
    const link = screen.getByTestId("link-reconcile");
    expect(link.textContent).toBe("Reconcile");
    expect(link.getAttribute("href")).toBe("/banking");
    expect(card.textContent).not.toMatch(/→|off the line/);
  });

  it("8: the small cards share one title style and the Use it control stays", () => {
    open();
    for (const id of ["forecast-date-balance", "forecast-late", "forecast-savings", "in-out", "biggest-ahead"]) {
      const h = screen.getByTestId(id).querySelector("h2")!;
      expect(h.className).toContain("text-title");
    }
    expect(screen.getByTestId("savings-use").textContent).toBe("Use it");
    expect(screen.getByTestId("forecast-figures").children).toHaveLength(2);
  });
});
