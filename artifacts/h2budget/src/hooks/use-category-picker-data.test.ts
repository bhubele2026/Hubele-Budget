import { describe, it, expect } from "vitest";
import { planCandidates } from "./use-category-picker-data";

describe("planCandidates: a debt's minimum files under the line that follows the debt, matched by id", () => {
  const cats = [
    { id: "c1", sourceKind: "auto_debts", debtId: "debt-1" }, // served under the card's one name, not the saved name
    { id: "c2", sourceKind: "auto_debts", debtId: "debt-2" },
    { id: "c3", sourceKind: "manual", debtId: null },
  ];
  it("finds each active debt's line by id; a debt with no line, or a paid one, names nothing", () => {
    const out = planCandidates(
      cats,
      [
        { id: "debt-1", status: "active", minPayment: "25.00" },
        { id: "debt-2", status: "paid", minPayment: "40.00" },
        { id: "debt-3", status: "active", minPayment: "60.00" },
      ],
      [{ amount: "90.00", categoryId: "c3" }],
    );
    expect(out).toEqual([
      { amount: "25.00", categoryId: "c1" },
      { amount: "60.00", categoryId: undefined },
      { amount: "90.00", categoryId: "c3" },
    ]);
  });
});
