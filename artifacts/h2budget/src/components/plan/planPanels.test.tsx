import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

/** (F11) The weekly-plan panel (Allowances). */

const m = vi.hoisted(() => ({
  plans: undefined as unknown,
  isOwner: true as boolean | undefined,
  members: [] as unknown[],
  update: vi.fn(),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@workspace/api-client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@workspace/api-client-react")>()),
  useGetMe: () => ({ data: m.isOwner === undefined ? undefined : { isOwner: m.isOwner }, isLoading: false }),
  useListMembers: () => ({ data: m.members }),
}));
vi.mock("@workspace/api-client-react/features", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@workspace/api-client-react/features")>()),
  useListAllowancePlans: () => ({ data: m.plans, isLoading: false, isError: false, refetch: vi.fn() }),
  useUpdateAllowancePlan: () => ({ mutate: m.update, isPending: false }),
}));

import { WeekPlanPanel } from "./WeekPlanPanel";

const mount = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
const plan = (id: string, memberUserId: string | null, period: string, amount: string, source = "owner") => ({
  id, memberUserId, period, amount, effectiveFrom: "2026-09-27", source, derivation: null, createdAt: "2026-09-27T00:00:00Z",
});
const suggested = (weekly = "350.00") => ({
  weekly,
  derivation: {
    takeHomeMonthly: "6000.00", committedMonthly: "2500.00", debtMinimumsMonthly: "800.00",
    extraMonthly: "300.00", goalsMonthly: "0.00", discretionaryMonthly: "2400.00",
  },
});

beforeEach(() => {
  m.isOwner = true;
  m.members = [{ id: "u1", isOwner: true, displayName: "Alex" }, { id: "u2", isOwner: false, displayName: "Sam" }];
  m.plans = { plans: [plan("p1", null, "weekly", "300.00"), plan("p2", null, "monthly", "1300.00"), plan("p3", "u2", "weekly", "40.00")], suggested: suggested() };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Weekly plan panel — a refused write (F4)", () => {
  it("a 409 plan_unsafe keeps the server's one-line reason on screen and turns the buttons off", () => {
    mount(<WeekPlanPanel />);
    m.update.mockImplementation((_a: unknown, opts: { onError: (e: unknown) => void }) =>
      opts.onError({ status: 409, data: { code: "plan_unsafe", reason: "Platinum has no payoff mode yet. Choose how it is paid first.", error: "x" } }),
    );
    fireEvent.click(screen.getByTestId("use-suggestion"));
    expect(screen.getByTestId("plan-refused").textContent).toBe("Platinum has no payoff mode yet. Choose how it is paid first.");
    expect((screen.getByTestId("save-own") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId("use-suggestion") ? (screen.getByTestId("use-suggestion") as HTMLButtonElement).disabled : true).toBe(true);
  });
});

describe("Weekly plan panel", () => {
  it("shows the limit, its source, the monthly figure and the server's ledger", () => {
    mount(<WeekPlanPanel />);
    expect(screen.getByTestId("plan-limit-figure").textContent).toBe("$300.00");
    expect(screen.getByTestId("limit-source-word").textContent).toBe("set by you");
    expect(screen.getByTestId("plan-limit").textContent).toContain("$1,300.00 a month");
    const rows = within(screen.getByTestId("suggestion-ledger")).getAllByRole("listitem");
    expect(rows).toHaveLength(7);
    expect(rows[6].textContent).toContain("$350.00");
  });

  it("'Use the suggestion' PUTs the plan to the suggested amount; hidden once it matches", () => {
    mount(<WeekPlanPanel />);
    fireEvent.click(screen.getByTestId("use-suggestion"));
    expect(m.update.mock.calls[0][0]).toEqual({ id: "p1", data: { amount: "350.00" } });
    cleanup();
    m.plans = { plans: [plan("p1", null, "weekly", "350.00")], suggested: suggested() };
    mount(<WeekPlanPanel />);
    expect(screen.queryByTestId("use-suggestion")).toBeNull();
    expect(screen.getByTestId("matches-suggestion")).toBeTruthy();
  });

  it("set your own: needs dollars above $0, then saves the shared plan", () => {
    mount(<WeekPlanPanel />);
    fireEvent.click(screen.getByTestId("save-own"));
    expect(screen.getByRole("alert").textContent).toContain("above $0");
    expect(m.update).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId("input-own"), { target: { value: "$425" } });
    fireEvent.click(screen.getByTestId("save-own"));
    expect(m.update.mock.calls[0][0]).toEqual({ id: "p1", data: { amount: "425.00" } });
  });

  it("per-member allowances save by their own plan id", () => {
    mount(<WeekPlanPanel />);
    const row = screen.getByTestId("member-plan");
    expect(row.textContent).toContain("Sam, a week");
    fireEvent.change(within(row).getByRole("textbox"), { target: { value: "55" } });
    fireEvent.click(within(row).getByRole("button", { name: "Save Sam's allowance" }));
    expect(m.update.mock.calls[0][0]).toEqual({ id: "p3", data: { amount: "55.00" } });
  });

  it("a member only reads: no inputs, no suggestion button, and who set it", () => {
    m.isOwner = false;
    mount(<WeekPlanPanel />);
    expect(screen.queryByTestId("input-own")).toBeNull();
    expect(screen.queryByTestId("use-suggestion")).toBeNull();
    expect(screen.getByTestId("limit-source-word").textContent).toBe("set by Alex");
    expect(screen.getByTestId("member-plan").querySelector("input")).toBeNull();
  });

  it("(Final W5) before /me answers, the source word is not 'set by you'", () => {
    m.isOwner = undefined;
    mount(<WeekPlanPanel />);
    expect(screen.getByTestId("limit-source-word").textContent).toBe("");
  });

  it("⭐ (C5) no shared weekly plan: the owner gets 'Set a weekly plan →' (Spending's dialog), a member reads 'Plan not set'", () => {
    m.plans = { plans: [plan("p3", "u2", "weekly", "40.00")], suggested: suggested() };
    mount(<WeekPlanPanel />);
    const link = screen.getByTestId("set-weekly-plan");
    expect(link.textContent).toBe("Set a weekly plan →");
    expect(link.getAttribute("href")).toBe("/spending/week?plan=1");
    // The field that could only change a plan is gone; nothing here writes one.
    expect(screen.queryByTestId("input-own")).toBeNull();
    expect(screen.queryByText("There is no weekly plan to change yet.")).toBeNull();
    expect(screen.getByTestId("plan-limit-figure").textContent).toBe("—");
    cleanup();
    m.isOwner = false;
    mount(<WeekPlanPanel />);
    expect(screen.queryByTestId("set-weekly-plan")).toBeNull();
    expect(screen.getByTestId("read-only").textContent).toBe("Plan not set");
    cleanup();
    m.isOwner = undefined;
    mount(<WeekPlanPanel />);
    expect(screen.getByTestId("owner-unknown")).toBeTruthy();
    expect(screen.queryByTestId("set-weekly-plan")).toBeNull();
  });

  it("a derived plan reads 'suggested'", () => {
    m.plans = { plans: [plan("p1", null, "weekly", "350.00", "derived")], suggested: suggested() };
    mount(<WeekPlanPanel />);
    expect(screen.getByTestId("limit-source-word").textContent).toBe("suggested");
  });
});
