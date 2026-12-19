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
}));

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
  useAnswerWatchFinding: () => ({ mutate: (v: { id: string; data: { answer: string } }) => h.answered.push(v), isPending: false, isError: false }),
  useRunWatch: () => ({ mutate: () => (h.ran += 1), isPending: false, isError: false }),
}));

import WatchPage from "./index";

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
  h.watch = {
    runs: [{ id: "r1", ranAt: "2026-12-19T21:05:00.000Z", trigger: "hourly", bankDataAsOf: "2026-12-19T19:00:00.000Z", checksRun: 16, findingsNew: 1, findingsOpen: 2 }],
    open: [finding("f1"), finding("f2", { severity: "watch", summary: "Line B: $17 spent of $20 this week.", merchant: "HOLLOW CAFE" })],
    closed: [finding("c1", { closedAt: "2026-12-18T16:00:00.000Z", answer: "expected", summary: "A charge of $120 on 2026-12-18 is on no plan." })],
    texts: { mode: "off" },
  };
  h.record = { from: "2026-11-20", to: "2026-12-19", days: [day("2026-12-18", { bankBalance: 2300, needsYou: null }), day("2026-12-19"), day("2026-12-17", { version: 1, bankBalance: null, weeklySpent: null, weeklyLines: null, avalancheMtd: null })] };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the Watch page", () => {
  it("head card: when it last looked and whether it was clear, the bank data age, and Look now for the owner", () => {
    render(<WatchPage />);
    expect(screen.getByTestId("watch-last-look").textContent).toBe("Looked 3:05 PM. 2 open.");
    expect(screen.getByTestId("watch-bank-age").textContent).toMatch(/^Bank data /);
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

  it("This week: each line with spent of amount, from the newest day that has lines", () => {
    render(<WatchPage />);
    const a = screen.getByTestId("watch-week-ca");
    expect(a.textContent).toContain("Line A");
    expect(a.textContent).toContain("$52 of $40");
    expect(screen.getByTestId("watch-week-cb").textContent).toContain("$17 of $20");
    expect(screen.getByTestId("watch-week").textContent).toContain("$69 of $70");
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
