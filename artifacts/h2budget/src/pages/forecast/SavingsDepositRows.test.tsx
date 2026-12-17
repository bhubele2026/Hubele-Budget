import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { SavingsDepositRows } from "./SavingsDepositRows";

afterEach(() => cleanup());

describe("Savings deposit rows (synthetic)", () => {
  it("draws nothing without deposits", () => {
    const { container } = render(<SavingsDepositRows deposits={undefined} />);
    expect(container.innerHTML).toBe("");
    cleanup();
    expect(render(<SavingsDepositRows deposits={[]} />).container.innerHTML).toBe("");
  });
  it("lists each on its date, label and amount, with no action to take", () => {
    render(<SavingsDepositRows deposits={[{ date: "2026-12-19", amount: "75.00", label: "Raise to Savings" }, { date: "2027-01-02", amount: "75.00", label: "Raise to Savings" }]} />);
    const rows = screen.getAllByTestId("savings-deposit");
    expect(rows.map((r) => r.textContent)).toEqual(["Dec 19Raise to Savings+$75.00", "Jan 2Raise to Savings+$75.00"]);
    expect(screen.getByTestId("savings-deposits").querySelectorAll("button, a, input")).toHaveLength(0);
  });
});
