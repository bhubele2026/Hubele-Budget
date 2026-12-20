import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Chip } from "@/ui";

vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useGetForecastBankBalanceExplain: () => ({ data: undefined, isLoading: true, isError: false }),
}));
vi.mock("./bank-balance-why-body", () => ({ default: () => <p>body</p> }));

import { BankBalanceWhy } from "./bank-balance-why";

afterEach(cleanup);

describe("Why this number? holds the lines a hero tile had no room for", () => {
  it("shows the extra lines above the explanation, outside the hero's ink", () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <BankBalanceWhy defaultOpen trigger={<button type="button">t</button>} extra={<span>Earlier check Jan 3: off $35.00</span>} />
      </QueryClientProvider>,
    );
    const extra = screen.getByTestId("bank-why-extra");
    expect(extra.textContent).toBe("Earlier check Jan 3: off $35.00");
    expect(extra.className).toContain("text-secondary-ink");
    expect(extra.className).not.toContain("hero");
    expect(screen.getByTestId("bank-why").contains(extra)).toBe(true);
  });
  it("a chip inside the pop-up is not the hero's translucent chip", () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <BankBalanceWhy defaultOpen extra={<Chip data-testid="c">x</Chip>} />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("c").className).not.toContain("bg-hero-chip");
  });
});
