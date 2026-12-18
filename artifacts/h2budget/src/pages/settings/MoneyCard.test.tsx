import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// Stage 8: Settings > Money writes through the existing mutations, unchanged. These pin which write each control sends,
// that the owner's switches stay the owner's, and that Categorize all is the same backlog run the old tab sent.

const m = vi.hoisted(() => ({
  forecast: vi.fn(),
  avalanche: vi.fn(),
  categorization: vi.fn(),
  run: vi.fn(),
  owner: true,
  loading: false,
  extraSource: "manual" as "manual" | "budget_net",
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("wouter", () => ({ Link: ({ children, ...rest }: { children: React.ReactNode; href: string }) => <a {...rest}>{children}</a> }));
vi.mock("@workspace/api-client-react", () => ({
  getGetAvalancheExtraQueryKey: () => ["avalanche-extra"],
  getGetAvalancheSettingsQueryKey: () => ["avalanche-settings"],
  getGetBillsSummaryQueryKey: () => ["bills-summary"],
  getGetForecastSettingsQueryKey: () => ["forecast-settings"],
  getGetMeQueryKey: () => ["me"],
  useGetMe: () => ({ data: { isOwner: m.owner } }),
  useGetForecastSettings: () => ({ data: { cashBuffer: "750.00" } }),
  useUpdateForecastSettings: () => ({ mutate: m.forecast, isPending: false }),
  useGetAvalancheSettings: () => ({ data: { extraSource: m.extraSource, manualExtra: "1200.00" } }),
  useGetAvalancheExtra: () => ({ data: { amount: "900.00", source: m.extraSource } }),
  useUpdateAvalancheSettings: () => ({ mutate: m.avalanche, isPending: false }),
}));
vi.mock("@workspace/api-client-react/features", () => ({
  getGetCategorizationSettingsQueryKey: () => ["categorization-settings"],
  useGetCategorizationSettings: () => ({
    data: m.loading ? undefined : { autoCategorize: true, backlog: { unfiled: 15, oldestUnfiledOn: "2026-10-01", provisional: 0 } },
  }),
  useUpdateCategorizationSettings: () => ({ mutate: m.categorization, isPending: false }),
  useRunCategorization: () => ({ mutate: m.run, isPending: false }),
}));

import { MoneyCard } from "./MoneyCard";

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MoneyCard />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  m.owner = true;
  m.loading = false;
  m.extraSource = "manual";
  for (const f of [m.forecast, m.avalanche, m.categorization, m.run]) f.mockClear();
});
afterEach(() => cleanup());

describe("Settings > Money", () => {
  it("shows the cushion, the extra to debt, auto-categorize and the backlog count from the existing reads", () => {
    renderCard();
    expect((screen.getByTestId("select-cushion") as HTMLSelectElement).value).toBe("750");
    expect((screen.getByTestId("select-extra-to-debt") as HTMLSelectElement).value).toBe("1200");
    expect(screen.getByTestId("backlog-line").textContent).toBe("15");
    expect(screen.getByTestId("auto-file").getAttribute("aria-checked")).toBe("true");
  });

  it("while the settings load, auto-categorize shows a dash, never a switch that reads off", () => {
    m.loading = true;
    renderCard();
    expect(screen.queryByTestId("auto-file")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByTestId("auto-file-loading").textContent).toBe("—");
  });

  it("the cushion writes cashBuffer alone; the extra writes manualExtra alone", () => {
    renderCard();
    fireEvent.change(screen.getByTestId("select-cushion"), { target: { value: "1000" } });
    expect(m.forecast.mock.calls[0]![0]).toEqual({ data: { cashBuffer: "1000.00" } });
    fireEvent.change(screen.getByTestId("select-extra-to-debt"), { target: { value: "1500" } });
    expect(m.avalanche.mock.calls[0]![0]).toEqual({ data: { manualExtra: "1500.00" } });
  });

  it("an extra taken from the budget is shown, not edited here (it links to Debt)", () => {
    m.extraSource = "budget_net";
    renderCard();
    expect(screen.queryByTestId("select-extra-to-debt")).toBeNull();
    expect(screen.getByTestId("link-extra-to-debt").textContent).toBe("$900.00 a month");
  });

  it("auto-categorize writes autoCategorize alone; Categorize all sends the whole-backlog run", () => {
    renderCard();
    fireEvent.click(screen.getByTestId("auto-file"));
    expect(m.categorization.mock.calls[0]![0]).toEqual({ data: { autoCategorize: false } });
    fireEvent.click(screen.getByTestId("backlog-run"));
    expect(m.run.mock.calls[0]![0]).toEqual({ data: { scope: "all" } });
  });

  it("a member cannot press either owner control", () => {
    m.owner = false;
    renderCard();
    expect((screen.getByTestId("backlog-run") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("auto-file") as HTMLButtonElement).disabled).toBe(true);
  });
});
