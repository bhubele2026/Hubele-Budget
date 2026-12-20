import { describe, it, expect, vi, beforeEach } from "vitest";
const cad = vi.hoisted(() => ({ cadence: "weekly" as "weekly" | "monthly", schedule: 0 }));
// The card-config panel below the plan is not what this file tests.
vi.mock("@/components/avalanche-card-config", () => ({ AvalancheCardConfig: () => null }));
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import type { Debt } from "@workspace/api-client-react";

// Radix Slider relies on ResizeObserver, which jsdom does not implement.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as { ResizeObserver: typeof ResizeObserverStub }).ResizeObserver =
  ResizeObserverStub;

// Made up. Three cards are gone on the same day (Birch and Alder at the same rate, Fir lower), a loan later.
// The input order is deliberately NOT the finishing order.
const RAW = [
  { id: "fir", name: "Fir card", apr: "0.1800", balance: "100", minPayment: "100", dueDay: 10 },
  { id: "birch", name: "Birch card", apr: "0.2500", balance: "100", minPayment: "100", dueDay: 5 },
  { id: "alder", name: "Alder card", apr: "0.2500", balance: "100", minPayment: "100", dueDay: 8 },
  { id: "slow", name: "Slow loan", apr: "0.0500", balance: "3000", minPayment: "120", dueDay: 12 },
];
const SEEDED_DEBTS: Debt[] = RAW.map((d, i) => ({
  ...d,
  payment: d.minPayment,
  status: "active",
  sortOrder: i + 1,
  balanceSource: "manual",
  aprSource: "manual",
  minPaymentSource: "manual",
})) as unknown as Debt[];
const PAYOFFS = [
  { debtId: "slow", name: "Slow loan", date: "2030-03-01", freedWeekly: 1 },
  { debtId: "fir", name: "Fir card", date: "2030-01-18", freedWeekly: 1 },
  { debtId: "birch", name: "Birch card", date: "2030-01-18", freedWeekly: 1 },
  { debtId: "alder", name: "Alder card", date: "2030-01-18", freedWeekly: 1 },
];
const EXPECTED = ["alder", "birch", "fir", "slow"];

vi.mock("wouter", () => ({
  useSearch: () => "",
  // The shared kit (`@/ui`) imports Link for its breadcrumb trail. This page
  // never renders one, but the named import still has to resolve or vi.mock
  // throws on the missing export.
  Link: () => null,
}));
// The hero's "% paid" is read from the shared spine snapshot, never recomputed
// on the page. These tests assert the plan and the table, not the headline, so
// the snapshot is simply absent — the hero renders its em-dash placeholder.
// avalancheHeroPayoff.test.tsx is where the number itself is pinned.
vi.mock("@/hooks/useSpine", () => ({
  useSpine: () => ({ data: undefined, isLoading: false }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/debt-plaid-link", () => ({
  DebtPlaidActions: () => null,
  DebtPlaidIndicator: () => null,
  DebtLastSynced: () => null,
  DebtPlaidSource: () => null,
  DebtReauthBanner: () => null,
}));
// One shared stub, so a page picking up another recharts primitive does not
// break four test files at once. See src/test-recharts-stub.tsx.
vi.mock("recharts", () => import("@/test-recharts-stub"));
vi.mock("@workspace/api-client-react", () => {
  const noop = () => {};
  const asyncNoop = async () => undefined;
  const mutation = { mutate: noop, mutateAsync: asyncNoop, isPending: false };
  const mutation2 = () => mutation;
  return {
    useListDebts: () => ({ data: SEEDED_DEBTS, isLoading: false }),
    useListDebtBalanceHistory: () => ({ data: [] }),
    useListPlaidLiabilityAccounts: () => ({ data: undefined, isError: false }),
    getListPlaidLiabilityAccountsQueryKey: () => ["liabs"],
    useCreateDebt: () => mutation,
    useUpdateDebt: () => mutation,
    useDeleteDebt: () => mutation,
    useGetAvalancheSettings: () => ({
      data: {
        manualExtra: "0",
        extraSource: "manual",
        budgetMode: "budgeted",
        extraBudgetCategoryId: null,
        extraCadence: cad.cadence,
        extraWeekday: 5,
      },
    }),
    useUpdateAvalancheSettings: () => mutation,
    useSyncDebtMinimums: () => mutation,
    useGetAvalancheExtra: () => ({
      data: { amount: "0", source: "manual", availableMoney: 1000 },
    }),
    useCreateDebtPayment: () => mutation,
    useListCategories: () => ({ data: [] }),
    useGetSettings: () => ({ data: undefined }),
    useListPlaidItems: () => ({ data: undefined }),
    useGetForecastAvalancheSchedule: () => {
      cad.schedule += 1;
      return { data: undefined, isLoading: false };
    },
    useGetMe: () => ({ data: { isOwner: true } }),
    useUpdateSettings: mutation2,
    useBulkCreateDebtsFromPlaidAccounts: mutation2,
    getGetSettingsQueryKey: () => ["settings"],
    getListDebtsQueryKey: () => ["debts"],
    getGetAvalancheSettingsQueryKey: () => ["av-settings"],
    getGetAvalancheExtraQueryKey: () => ["av-extra"],
    getGetBillsSummaryQueryKey: () => ["bills-summary"],
    getGetForecastQueryKey: () => ["forecast"],
    getGetBudgetMonthQueryKey: () => ["budget-month"],
  };
});

// The weekly plan comes from the lazy features module.
vi.mock("@workspace/api-client-react/features", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useGetAvalancheWeekly: (opts?: { query?: { enabled?: boolean } }) => ({
    data:
      opts?.query?.enabled === false
        ? undefined
        : {
            cadence: "weekly",
            weekday: 5,
            monthlyTarget: 0,
            targetWeekly: 0,
            cashBuffer: 500,
            weeks: [
              {
                date: "2030-01-04",
                planned: 0,
                room: 350,
                due: 350,
                paid: 350,
                basis: "curve",
                answered: false,
                nextTarget: { debtId: "slow", name: "Slow loan" },
                targets: [
                  { debtId: "slow", name: "Slow loan", amount: 50, paidOff: false },
                  { debtId: "fir", name: "Fir card", amount: 100, paidOff: true },
                  { debtId: "birch", name: "Birch card", amount: 100, paidOff: true },
                  { debtId: "alder", name: "Alder card", amount: 100, paidOff: true },
                ],
                paidOff: [],
              },
            ],
            payoffs: PAYOFFS,
            debtFreeDate: "2031-10-29",
            curveThrough: "2030-12-06",
            ranOutOfTime: false,
          },
    isLoading: false,
  }),
}));

import AvalanchePage from "./avalanche";
import { buildPicture, buildWeeklyPicture, type WeeklyPictureInput } from "./debt/picture/pictureData";
import { Race } from "./debt/picture/Race";
import { PictureTable } from "./debt/picture/PicturePanel";
import { useClock } from "./debt/picture/useClock";
import { weekTargetPieces, weeklyFinishRank, payoffOrderPieces } from "@/lib/clickIn/debt";
import { debtToSim } from "@/lib/debtBalance";
import { simulateWithSolvableFallback } from "@/lib/avalanche";

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AvalanchePage />
    </QueryClientProvider>,
  );
}
const tableOrder = () =>
  [...document.querySelectorAll("[data-testid^='row-debt-']")].map((r) => r.getAttribute("data-testid")!.replace("row-debt-", ""));
const info = new Map(SEEDED_DEBTS.map((d) => [d.id, { name: d.name, apr: Number(d.apr) }]));
const WEEKLY_INPUT: WeeklyPictureInput = {
  today: "2030-01-04",
  weeks: ["2030-01-11", "2030-01-18", "2030-03-01"],
  debts: SEEDED_DEBTS.map((d) => {
    const p = PAYOFFS.find((x) => x.debtId === d.id)!;
    return { debtId: d.id, name: d.name, apr: Number(d.apr), balance: Number(d.balance), owed: [50, 0, 0], firstExtraWeek: 0, payoffDate: p.date };
  }),
  debtFreeDate: "2030-03-01",
  ranOutOfTime: false,
};
const laneNames = (p: NonNullable<ReturnType<typeof buildPicture>>) => {
  function R() {
    return <Race p={p} clock={useClock(p)} label="race" />;
  }
  const { unmount } = render(<R />);
  const names = [...document.querySelectorAll(".dp-lane")].map((l) => l.getAttribute("aria-label")!.split(":")[0]!);
  unmount();
  return names;
};
const victimNames = (p: NonNullable<ReturnType<typeof buildPicture>>) => {
  const { unmount } = render(<PictureTable p={p} view="bubbles" />);
  const names = [...document.querySelectorAll("[data-testid=picture-table-grid] tbody tr")].map((r) => (r.querySelector("th") ?? r.querySelectorAll("td")[0]!).textContent);
  unmount();
  return names;
};

describe("one payoff order everywhere (weekly)", () => {
  beforeEach(() => {
    cleanup();
    cad.cadence = "weekly";
  });
  it("the table's #, the picture's victim numbers, the Race lanes and the Pay this Friday list are the same order", () => {
    const want = EXPECTED.map((id) => SEEDED_DEBTS.find((d) => d.id === id)!.name);
    renderPage();
    expect(tableOrder()).toEqual(EXPECTED);
    const first = [...document.querySelectorAll("[data-testid^='row-debt-'] td:first-child")].map((t) => t.textContent);
    expect(first).toEqual(["1", "2", "3", "4"]);
    cleanup();
    const p = buildWeeklyPicture(WEEKLY_INPUT, info)!;
    expect(p.debts.map((d) => d.name)).toEqual(want);
    expect(laneNames(p)).toEqual(want);
    expect(victimNames(p).map((t, i) => t!.startsWith(want[i]!))).toEqual([true, true, true, true]);
    // The pop-up: the week's own targets are listed Slow, Fir, Birch, Alder; the list follows the finishing order.
    const rank = weeklyFinishRank(SEEDED_DEBTS, { payoffs: PAYOFFS }, (d) => d.name);
    const week = [
      { debtId: "slow", name: "Slow loan", amount: 50, paidOff: false },
      { debtId: "fir", name: "Fir card", amount: 100, paidOff: true },
      { debtId: "birch", name: "Birch card", amount: 100, paidOff: true },
      { debtId: "alder", name: "Alder card", amount: 100, paidOff: true },
    ];
    expect(weekTargetPieces(week, 350, (s) => s, rank).map((x) => x.label)).toEqual(want);
    // The payoff-order pop-up reads the same rule from the same days.
    const gone = (id: string) => PAYOFFS.find((x) => x.debtId === id)?.date ?? null;
    expect(payoffOrderPieces(SEEDED_DEBTS, gone, (d) => d.name).map((x) => x.label)).toEqual(want);
  });
});

describe("one payoff order everywhere (monthly)", () => {
  beforeEach(() => {
    cleanup();
    cad.cadence = "monthly";
  });
  it("the table follows the simulator's months through the same rule as the picture", () => {
    renderPage();
    expect(tableOrder()).toEqual(EXPECTED);
    cleanup();
    const sim = simulateWithSolvableFallback({ debts: SEEDED_DEBTS.map(debtToSim), extraPerMonth: 0 }).sim;
    const p = buildPicture(sim, info)!;
    expect(p.debts.map((d) => d.id)).toEqual(EXPECTED);
    expect(laneNames(p)).toEqual(p.debts.map((d) => d.name));
  });
});
