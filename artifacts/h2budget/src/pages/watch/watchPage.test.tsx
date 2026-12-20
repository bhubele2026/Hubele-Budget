import { syncStampTime } from "@/lib/syncStamp";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import React from "react";

// (Watch W1) The Watch page from mocked hooks: the head card, Open, This week, Record (30 / 90 days) and Handled. Every
// figure on screen is the server's; the page only picks and formats. Invented household, invented numbers.

const h = vi.hoisted(() => ({
  owner: true as boolean | "unknown",
  watch: undefined as unknown,
  record: undefined as unknown,
  answered: [] as Array<{ id: string; data: { answer: string } }>,
  ran: 0,
  recordParams: [] as unknown[],
  mutationOpts: [] as Array<{ mutation?: { meta?: unknown; onSuccess?: () => void } }>,
  invalidations: [] as Array<{ predicate?: (q: { queryKey: unknown[] }) => boolean }>,
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: (a: { predicate?: (q: { queryKey: unknown[] }) => boolean }) => h.invalidations.push(a) }),
}));

// (Watch W6) The Brain section has its own test (brain/brain.test.tsx); this page test does not render it.
vi.mock("./brain/Brain", async () => {
  const R = await import("react");
  return { default: () => R.createElement("section", { "data-testid": "watch-brain" }, "brain") };
});
vi.mock("./MorningRead", async () => {
  const R = await import("react");
  return { MorningRead: () => R.createElement("section", { "data-testid": "morning-read" }, "morning") };
});
vi.mock("./AskBox", async () => {
  const R = await import("react");
  return { default: () => R.createElement("section", { "data-testid": "ask-box" }, "ask") };
});
// (Watch W7) The "Last week" card has its own test (weekReview.test.tsx).
vi.mock("./WeekReview", () => ({ default: () => null }));
vi.mock("@/hooks/useOwner", () => ({ useOwner: () => h.owner }));
vi.mock("@/lib/householdDay", () => ({ householdToday: () => "2026-12-19" }));
vi.mock("@workspace/api-client-react/features", () => ({
  useGetWatch: (opts?: { query?: { staleTime?: number; gcTime?: number } }) => {
    expect(opts?.query?.staleTime).toBeGreaterThan(0);
    expect(opts?.query?.gcTime).toBeGreaterThan(0);
    return { data: h.watch, isLoading: !h.watch, isError: false };
  },
  useGetWatchRecord: (params: unknown, opts?: { query?: { staleTime?: number; gcTime?: number } }) => {
    expect(opts?.query?.staleTime).toBeGreaterThan(0);
    expect(opts?.query?.gcTime).toBeGreaterThan(0);
    h.recordParams.push(params);
    return { data: h.record, isLoading: false, isError: false };
  },
  useAnswerWatchFinding: (o: (typeof h.mutationOpts)[number]) => {
    h.mutationOpts.push(o);
    return { mutate: (v: { id: string; data: { answer: string } }) => h.answered.push(v), isPending: false, isError: false };
  },
  useRunWatch: (o: (typeof h.mutationOpts)[number]) => {
    h.mutationOpts.push(o);
    return { mutate: () => (h.ran += 1), isPending: false, isError: false };
  },
  // (Watch: card plan) A household with no card-plan rules: the card draws nothing.
  useGetWatchCardPlan: () => ({ data: { hasRules: false }, isLoading: false, isError: false }),
}));

import WatchPage from "./index";
import { OWN_INVALIDATION } from "@/lib/mutationInvalidation";

const finding = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: "weekly_line",
  severity: "high",
  summary: `Line ${id}: $52 spent of $40 this week, $12 over.`,
  facts: {},
  merchant: null,
  firstSeen: "2026-12-18T15:00:00.000Z",
  lastSeen: "2026-12-19T15:00:00.000Z",
  closedAt: null,
  answer: null,
  ...over,
});

const day = (date: string, over: Record<string, unknown> = {}) => ({
  date,
  version: 2,
  bankBalance: 2400.5,
  weeklySpent: 69,
  weeklyCap: 70,
  weeklyLines: [
    { categoryId: "ca", name: "Line A", spent: 52, amount: 40 },
    { categoryId: "cb", name: "Line B", spent: 17, amount: 20 },
  ],
  debtTotal: 18250,
  avalancheMtd: 120,
  avalanchePlanMonthly: 400,
  needsYou: 3,
  debtFreeMonth: "2029-04",
  ...over,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-19T22:00:00.000Z"));
  h.owner = true;
  h.answered = [];
  h.ran = 0;
  h.recordParams = [];
  h.mutationOpts = [];
  h.invalidations = [];
  h.watch = {
    week: {
      start: "2026-12-13",
      end: "2026-12-19",
      weeklyAmount: 70,
      lines: [
        { categoryId: "ca", name: "Line A", spent: 52, amount: 40 },
        { categoryId: "cb", name: "Line B", spent: 17, amount: 20 },
      ],
    },
    bank: { balance: 2400.5, asOf: "2026-12-19T19:00:00.000Z", debtTotal: 18250 },
    runs: [{ id: "r1", ranAt: "2026-12-19T21:05:00.000Z", trigger: "hourly", bankDataAsOf: "2026-12-19T19:00:00.000Z", checksRun: 10, findingsNew: 1, findingsOpen: 2, error: null }],
    open: [finding("f1"), finding("f2", { severity: "watch", summary: "Line B: $17 spent of $20 this week.", merchant: "HOLLOW CAFE" })],
    closed: [finding("c1", { closedAt: "2026-12-18T16:00:00.000Z", answer: "expected", summary: "A charge of $120 on Dec 18 is not in any budget line." })],
    texts: { mode: "off" },
  };
  h.record = { from: "2026-11-20", to: "2026-12-19", days: [day("2026-12-18", { bankBalance: 2300, needsYou: null }), day("2026-12-19"), day("2026-12-17", { version: 1, bankBalance: null, weeklySpent: null, weeklyLines: null, avalancheMtd: null })] };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the Watch page", () => {
  it("⭐ the page's order: Last look, This morning, Open, This week, Ask H2, What H2 knows, Record, Handled", async () => {
    render(<WatchPage />);
    await screen.findByTestId("ask-box");
    await screen.findByTestId("morning-read");
    const ids = ["watch-head", "morning-read", "watch-open", "watch-week", "ask-box", "watch-brain", "watch-record", "watch-handled"];
    const els = ids.map((id) => screen.getByTestId(id));
    for (let i = 1; i < els.length; i++) expect(els[i - 1]!.compareDocumentPosition(els[i]!) & Node.DOCUMENT_POSITION_FOLLOWING, `${ids[i - 1]} before ${ids[i]}`).toBeTruthy();
  });

  it("head card: when it last looked and whether it was clear, the bank data age, and Look now for the owner", () => {
    render(<WatchPage />);
    expect(screen.getByTestId("watch-last-look").textContent).toBe("Looked 3:05 PM. 2 open.");
    expect(screen.getByTestId("watch-bank-age").textContent).toBe(`Bank data from ${syncStampTime(new Date("2026-12-19T19:00:00.000Z"))}`);
    fireEvent.click(screen.getByTestId("watch-look-now"));
    expect(h.ran).toBe(1);
  });

  it("says All clear when nothing is open, and hides Look now from a member", () => {
    (h.watch as { open: unknown[] }).open = [];
    h.owner = false;
    render(<WatchPage />);
    expect(screen.getByTestId("watch-last-look").textContent).toBe("Looked 3:05 PM. All clear.");
    expect(screen.queryByTestId("watch-look-now")).toBeNull();
    expect(screen.getByTestId("watch-open-none").textContent).toBe("Nothing open.");
  });

  it("⭐ the ONE over-lines finding opens Budget (Budget already shows every over line)", () => {
    (h.watch as { open: unknown[] }).open = [finding("o1", { kind: "monthly_line", severity: "watch", summary: "9 lines over, $3,410", facts: { kind: "over_lines", count: 9, total: 3410 } }), finding("f2")];
    render(<WatchPage />);
    const link = screen.getByTestId("watch-open-budget-o1");
    expect(link.getAttribute("href")).toBe("/budget");
    expect(link.textContent).toBe("9 lines over, $3,410");
    // an ordinary finding is not a link
    expect(screen.queryByTestId("watch-open-budget-f2")).toBeNull();
  });

  it("Open: one row per finding with its mark, summary, first seen, and Expected / Dismiss calling the mutation", () => {
    render(<WatchPage />);
    const row = screen.getByTestId("watch-open-f1");
    expect(row.textContent).toContain("Line f1: $52 spent of $40 this week, $12 over.");
    expect(row.textContent).toContain("First seen Dec 18");
    expect(within(row).getByTestId("watch-severity-high")).toBeTruthy();
    expect(within(screen.getByTestId("watch-open-f2")).getByTestId("watch-severity-watch")).toBeTruthy();
    expect(screen.getByTestId("watch-open-f2").textContent).toContain("HOLLOW CAFE");
    fireEvent.click(screen.getByTestId("watch-expected-f1"));
    fireEvent.click(screen.getByTestId("watch-dismiss-f2"));
    expect(h.answered).toEqual([
      { id: "f1", data: { answer: "expected" } },
      { id: "f2", data: { answer: "dismiss" } },
    ]);
  });

  it("This week: each line with spent of amount, from the latest look's own lines (not the daily record)", () => {
    // The record says something else; the strip must follow the look the findings came from.
    h.record = { from: "2026-11-20", to: "2026-12-19", days: [day("2026-12-19", { weeklyLines: [{ categoryId: "ca", name: "Line A", spent: 1, amount: 40 }], weeklySpent: 1 })] };
    render(<WatchPage />);
    const a = screen.getByTestId("watch-week-ca");
    expect(a.textContent).toContain("Line A");
    expect(a.textContent).toContain("$52");
    expect(a.textContent).toContain("of $40");
    expect(screen.getByTestId("watch-week-cb").textContent).toContain("$17");
    expect(screen.getByTestId("watch-week-cb").textContent).toContain("of $20");
    expect(screen.getByTestId("watch-week").textContent).toContain("$69");
    expect(screen.getByTestId("watch-week").textContent).toContain("of $60");
  });

  it("This week: no lines before the first look", () => {
    (h.watch as { week: unknown }).week = null;
    render(<WatchPage />);
    expect(screen.getByTestId("watch-week-none")).toBeTruthy();
  });

  it("a page with no record days draws no Record card (an empty-state card is not shown)", () => {
    h.record = { from: "2026-11-20", to: "2026-12-19", days: [] };
    render(<WatchPage />);
    expect(screen.queryByTestId("watch-record")).toBeNull();
    expect(screen.queryByText("The record starts with the first look of the day.")).toBeNull();
  });

  it("Expected, Dismiss and Look now opt out of the global write rule and mark the Watch and the findings list stale", () => {
    render(<WatchPage />);
    expect(h.mutationOpts).toHaveLength(2);
    for (const o of h.mutationOpts) {
      expect(o.mutation?.meta).toBe(OWN_INVALIDATION);
      o.mutation?.onSuccess?.();
    }
    const keys = [["/api/watch"], ["/api/watch/record"], ["/api/agent/findings"], ["/api/spine"]];
    const hit = (k: string) => h.invalidations.some((i) => i.predicate?.({ queryKey: [k] }));
    expect(hit("/api/watch")).toBe(true);
    expect(hit("/api/watch/record")).toBe(true);
    expect(hit("/api/agent/findings")).toBe(true);
    expect(hit("/api/spine")).toBe(false);
    expect(keys).toHaveLength(4);
  });

  it("a look that could not be made says so", () => {
    (h.watch as { runs: unknown[] }).runs = [{ id: "r1", ranAt: "2026-12-19T21:05:00.000Z", trigger: "hourly", bankDataAsOf: null, checksRun: 0, findingsNew: 0, findingsOpen: 0, error: "boom" }];
    render(<WatchPage />);
    expect(screen.getByTestId("watch-last-look").textContent).toBe("Could not look at 3:05 PM.");
  });

  it("Record: newest first, whole dollars, a dash where a version-1 day has no value, two sparklines", () => {
    render(<WatchPage />);
    const dates = Array.from(screen.getByTestId("watch-record-table").querySelectorAll("tbody tr")).map((r) => (r as HTMLElement).dataset.testid);
    expect(dates).toEqual(["watch-day-2026-12-19", "watch-day-2026-12-18", "watch-day-2026-12-17"]);
    const first = screen.getByTestId("watch-day-2026-12-19").textContent!;
    expect(first).toContain("$2,401");
    expect(first).toContain("$18,250");
    expect(first).toContain("$120");
    expect(screen.getByTestId("watch-day-2026-12-17").textContent).toContain("—");
    expect(screen.getByTestId("watch-day-2026-12-18").textContent).toMatch(/—$/);
    expect(screen.getByTestId("watch-spark-bank").querySelector("svg")).toBeTruthy();
    expect(screen.getByTestId("watch-spark-debt").querySelector("svg")).toBeTruthy();
  });

  it("Record: a debt set that changes every day still draws the Debt line, one point per day, the way Checking is drawn", () => {
    h.record = {
      from: "2026-11-20",
      to: "2026-12-19",
      days: [
        day("2026-12-17", { debtTotal: 900, debtSet: "set-a" }),
        day("2026-12-18", { debtTotal: 880, debtSet: "set-b" }),
        day("2026-12-19", { debtTotal: 860, debtSet: "set-c" }),
      ],
    };
    render(<WatchPage />);
    expect(screen.getByTestId("watch-spark-bank").querySelector("svg path")).toBeTruthy();
    expect(screen.getByTestId("watch-spark-debt").querySelector("svg path")).toBeTruthy();
  });

  it("⭐ no figure has two values: the headline Checking and Debt, and today's row, are the latest look's; an older day keeps the record's, dated", () => {
    (h.watch as { bank: unknown }).bank = { balance: 2111, asOf: "2026-12-19T19:00:00.000Z", debtTotal: 17999 };
    render(<WatchPage />);
    expect(screen.getByTestId("watch-spark-bank").textContent).toContain("$2,111");
    expect(screen.getByTestId("watch-spark-debt").textContent).toContain("$17,999");
    const today = screen.getByTestId("watch-day-2026-12-19").textContent!;
    expect(today).toContain("$2,111");
    expect(today).toContain("$17,999");
    expect(today).not.toContain("$2,401");
    expect(screen.getByTestId("watch-day-2026-12-18").textContent).toContain("$2,300");
  });

  it("⭐ the bank time is the top bar's stamp format, never 'N hours ago'; no bank time says so", () => {
    (h.watch as { runs: Array<Record<string, unknown>> }).runs[0]!.bankDataAsOf = "2026-12-15T17:00:00.000Z";
    const { unmount } = render(<WatchPage />);
    expect(screen.getByTestId("watch-bank-age").textContent).toBe(`Bank data from ${syncStampTime(new Date("2026-12-15T17:00:00.000Z"))}`);
    expect(screen.getByTestId("watch-bank-age").textContent).not.toMatch(/ago/);
    unmount();
    (h.watch as { runs: Array<Record<string, unknown>> }).runs[0]!.bankDataAsOf = null;
    render(<WatchPage />);
    expect(screen.getByTestId("watch-bank-age").textContent).toBe("No bank data yet");
  });

  it("⭐ today's row never loses a column the record has: Avalanche is the look's, else the record's, and a dash only when neither holds one", () => {
    (h.watch as { bank: unknown }).bank = { balance: 2111, asOf: null, debtTotal: 17999, avalancheMtd: 260 };
    const { unmount } = render(<WatchPage />);
    expect(screen.getByTestId("watch-day-2026-12-19").textContent).toContain("$260");
    unmount();
    // The look holds none: the record's own figure for today stands ($120 in the fixture).
    (h.watch as { bank: unknown }).bank = { balance: 2111, asOf: null, debtTotal: 17999, avalancheMtd: null };
    const second = render(<WatchPage />);
    expect(screen.getByTestId("watch-day-2026-12-19").textContent).toContain("$120");
    second.unmount();
    // Neither holds one: a dash.
    const rec = h.record as { days: Array<{ date: string }> };
    h.record = { ...rec, days: rec.days.map((d) => (d.date === "2026-12-19" ? { ...d, avalancheMtd: null } : d)) };
    render(<WatchPage />);
    expect(screen.getByTestId("watch-day-2026-12-19").textContent).toMatch(/—/);
  });

  it("with no look figure the headline says which day it is from", () => {
    (h.watch as { bank: unknown }).bank = null;
    render(<WatchPage />);
    expect(screen.getByTestId("watch-spark-bank").textContent).toContain("Checking · Dec 19");
  });

  it("a valid split with no spend yet lists every line at $0 of its amount, and never says 'No weekly lines yet'", () => {
    (h.watch as { week: unknown }).week = { start: "2026-12-20", end: "2026-12-26", weeklyAmount: 60, lines: [{ categoryId: "ca", name: "Line A", spent: 0, amount: 40 }, { categoryId: "cb", name: "Line B", spent: 0, amount: 20 }] };
    render(<WatchPage />);
    expect(screen.getByTestId("watch-week-ca").textContent).toContain("$0");
    expect(screen.getByTestId("watch-week-ca").textContent).toContain("of $40");
    expect(screen.getByTestId("watch-week-cb").textContent).toContain("of $20");
    expect(screen.queryByTestId("watch-week-none")).toBeNull();
    expect(screen.getByTestId("watch-week").textContent).not.toContain("No weekly lines yet");
  });

  it("Record: 30 days by default, 90 days on the toggle", () => {
    render(<WatchPage />);
    expect(h.recordParams.at(-1)).toEqual({ from: "2026-11-20", to: "2026-12-19" });
    fireEvent.click(screen.getByText("90 days"));
    expect(h.recordParams.at(-1)).toEqual({ from: "2026-09-21", to: "2026-12-19" });
  });

  it("Handled: collapsed by default, then the closed ones with how they were closed", () => {
    render(<WatchPage />);
    expect(screen.queryByTestId("watch-closed-c1")).toBeNull();
    fireEvent.click(screen.getByTestId("watch-handled-toggle"));
    const c = screen.getByTestId("watch-closed-c1");
    expect(c.textContent).toContain("A charge of $120");
    expect(c.textContent).toContain("Expected");
  });

  it("uses no first person and no joke: short plain lines", () => {
    render(<WatchPage />);
    const text = screen.getByTestId("page-watch").textContent!;
    expect(text).not.toMatch(/\bI\b|\bI'm\b|oops|sorry/i);
  });
});
