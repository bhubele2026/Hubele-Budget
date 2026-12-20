import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Debt } from "@workspace/api-client-react";

// Made-up debts and history. The history read is the only network the Paid off table makes.
const history: { rows: Array<{ debtId: string; recordedOn: string; balance: string }> } = { rows: [] };
vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useListDebtBalanceHistory: () => ({ data: history.rows }),
  useListPlaidLiabilityAccounts: () => ({ data: [], isError: false }),
  getListPlaidLiabilityAccountsQueryKey: () => ["liabs"],
}));
vi.mock("@/hooks/use-card-names", () => ({
  useCardNames: () => ({ debtName: (d: { name: string }) => d.name, savedName: (n: string) => n, prefs: { names: {}, brands: {} } }),
}));

import { ClosedList } from "./../avalanche";
import { useClosedDebts } from "./closedDebts";

afterEach(cleanup);

const debt = (over: Partial<Debt>): Debt =>
  ({ id: "x", name: "X", apr: "0.2", balance: "0", originalBalance: "500", minPayment: "10", status: "archived", plaidAccountId: null, ...over }) as unknown as Debt;

function Table({ debts }: { debts: Debt[] }) {
  const closed = useClosedDebts(debts);
  return <ClosedList debts={closed.paidOff} closed={closed} kind="paid" onRestore={() => {}} />;
}
const wrap = (debts: Debt[]) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><Table debts={debts} /></QueryClientProvider>);
};
const monthOf = (id: string) => within(document.querySelector(`[data-testid="debt-card-paid-off"][data-debt-id="${id}"]`) as HTMLElement).getByTestId("debt-card-paid-off-month").textContent;

describe("the Paid off table's month", () => {
  it("a debt added and set to $0 on one day (only $0 rows, opening balance above zero) shows that month; one created at $0 shows none", () => {
    history.rows = [
      { debtId: "same-day", recordedOn: "2026-12-19", balance: "0.00" },
      { debtId: "born-zero", recordedOn: "2026-12-19", balance: "0.00" },
      { debtId: "normal", recordedOn: "2026-10-30", balance: "500.00" },
      { debtId: "normal", recordedOn: "2026-11-12", balance: "0.00" },
    ];
    wrap([
      debt({ id: "same-day", name: "Fir loan", originalBalance: "500" }),
      debt({ id: "born-zero", name: "Ash card", originalBalance: null }),
      debt({ id: "normal", name: "Oak card" }),
    ]);
    expect(screen.getAllByTestId("debt-card-paid-off")).toHaveLength(3);
    expect(monthOf("same-day")).toBe("Dec 2026");
    expect(monthOf("born-zero")).toBe("");
    expect(monthOf("normal")).toBe("Nov 2026");
  });
});
