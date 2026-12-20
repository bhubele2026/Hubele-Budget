import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { AllRow } from "./rows";
import { envelopeRow } from "@/lib/envelopeOver";
import { paidSource } from "./clickIn";

vi.mock("@/hooks/use-card-names", () => ({ useCardNames: () => ({ savedName: (n: string) => n, inLabel: (n: string) => n, debtName: (n: string) => n }) }));
afterEach(cleanup);

// Made-up figures only. A debt line (group "debt") is never over and never "No budget"; here planned 25, spent 0, paid 120.
const row = envelopeRow({ id: "c-card", name: "Linked Card", group: "debt", plan: "25.00", spent: "0.00" });

describe("a payment to a linked card shows as paid on its debt line", () => {
  it("the row reads Paid $120, is not over, not 'No budget', and the paid figure opens its rows", () => {
    const open = vi.fn();
    render(
      <AllRow row={row} open={false} onToggle={() => {}} paid={120} paidFig={{ label: "Show the payments to Linked Card", open }} />,
    );
    const chip = screen.getByTestId("paid-c-card");
    expect(chip.textContent).toBe("Paid $120");
    expect(screen.queryByText("No budget")).toBeNull();
    expect(row.over).toBe(0);
    expect(row.noBudget).toBe(false);
    // the figure opens the rows: it sits inside a real button, not inside the row's own button
    const btn = chip.closest("button")!;
    expect(btn.getAttribute("data-testid")).not.toBe("row-c-card");
    fireEvent.click(btn);
    expect(open).toHaveBeenCalledTimes(1);
    // the spent figure still reads what was counted ($0), unchanged
    expect(screen.getByTestId("row-c-card").textContent).toContain("$0");
  });

  it("no payment, no chip", () => {
    render(<AllRow row={row} open={false} onToggle={() => {}} paid={0} />);
    expect(screen.queryByTestId("paid-c-card")).toBeNull();
  });

  it("the paid figure's rows are the left-out payments for that line and month", () => {
    const src = paidSource("2026-12-01", "c-card", "Linked Card");
    expect(src.id).toContain('"cardPaid":"1"');
    expect(src.id).toContain("c-card");
    expect(src.title).toBe("Linked Card this month");
  });
});
