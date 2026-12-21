import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CategoryChooser } from "@/components/category-chooser";
import { AVALANCHE_GROUP_NAME, type PickerCategory } from "@/lib/categoryGroups";

// The open list reads kind / group / weekly split / debts from the app's shared queries; here they are fixed.
const META: PickerCategory[] = [
  { id: "w1", name: "Groceries", kind: "expense", groupName: "Food" },
  { id: "w2", name: "Fuel", kind: "expense", groupName: "Transportation" },
  { id: "e1", name: "Pets", kind: "expense", groupName: "Kids & Pets" },
  { id: "b1", name: "Utilities", kind: "expense", groupName: "Housing & Utilities" },
  { id: "d0", name: "Avalanche payment", kind: "expense", groupName: AVALANCHE_GROUP_NAME },
  { id: "d1", name: "Harbor Card", kind: "expense", groupName: "Debt — Minimum Payments", sourceKind: "auto_debts", debtId: "debt-harbor" },
  { id: "d2", name: "Cedar Loan", kind: "expense", groupName: "Debt — Minimum Payments", sourceKind: "auto_debts" },
  { id: "s1", name: "Emergency Fund", kind: "expense", groupName: "Savings & Debt Payoff" },
  { id: "i1", name: "Pat's paycheck", kind: "income", groupName: "Income" },
  { id: "x1", name: "Uncategorized", kind: "expense", groupName: "Uncategorized", excludeFromBudget: true },
  { id: "x2", name: "Transfer", kind: "expense", groupName: "Transfer", excludeFromBudget: true },
];
vi.mock("@/hooks/use-category-picker-data", () => ({
  useCategoryPickerData: () => ({
    meta: new Map(META.map((c) => [c.id, c])),
    ctx: { weeklyIds: ["w2", "w1"], lines: [{ categoryId: "b1", categoryName: "Utilities", plannedAmount: "100", actualAmount: "0", kind: "expense", planSource: "bills" }], weeklyItemId: null, debts: [{ id: "debt-harbor", name: "Harbor Card", type: "credit_card" }, { name: "Cedar Loan", type: "loan" }] },
    candidates: [{ amount: "182.00", categoryId: "d2" }],
  }),
}));
const LIST = META.map(({ id, name }) => ({ id, name }));

afterEach(() => {
  cleanup();
});
const trigger = () => screen.getByRole("combobox", { name: "Category" });
const search = () => screen.getByRole("combobox", { name: "Search categories" });
const open = () => {
  fireEvent.click(trigger());
  return screen.findByRole("listbox");
};
const optionNames = () => within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.textContent);
const headings = () => Array.from(document.querySelectorAll('[data-testid^="category-chooser-heading-"]')).map((h) => h.textContent);

describe("CategoryChooser: the closed control", () => {
  it("reads 'Pick a category' with none chosen, the chosen name otherwise", () => {
    const { rerender } = render(<CategoryChooser value="" categories={LIST} onChange={() => {}} />);
    expect(trigger().textContent).toBe("Pick a category");
    rerender(<CategoryChooser value="w1" categories={LIST} onChange={() => {}} />);
    expect(trigger().textContent).toBe("Groceries");
  });
  it("is blank and disabled while the list loads", () => {
    render(<CategoryChooser value="w1" categories={undefined} onChange={() => {}} />);
    expect((trigger() as HTMLButtonElement).disabled).toBe(true);
    expect(trigger().textContent).toBe("");
  });
});

describe("CategoryChooser: the open list", () => {
  it("groups in order with small headings, each A to Z; the chosen entry is marked", async () => {
    render(<CategoryChooser value="e1" categories={LIST} onChange={() => {}} />);
    await open();
    expect(headings()).toEqual(["Weekly spending", "Everyday spending", "Bills", "Cards and loans", "Income", "Not spending"]);
    expect(optionNames()).toEqual([
      "Fuel", "Groceries", "Emergency Fund", "Pets", "Utilities", "Avalanche payment", "Harbor Card", "Cedar Loan", "Pat's paycheck", "Transfer", "Uncategorized",
    ]);
    const picked = within(screen.getByRole("listbox")).getAllByRole("option").filter((o) => o.getAttribute("aria-selected") === "true");
    expect(picked.map((o) => o.textContent)).toEqual(["Pets"]);
  });
  it("focus is in the search box on open", async () => {
    render(<CategoryChooser value="" categories={LIST} onChange={() => {}} />);
    await open();
    await waitFor(() => expect(document.activeElement).toBe(search()));
  });
  it("click picks: onChange gets exactly the id the old select gave, and the list closes", async () => {
    const f = vi.fn();
    render(<CategoryChooser value="" categories={LIST} onChange={f} />);
    await open();
    fireEvent.click(screen.getByRole("option", { name: "Cedar Loan" }));
    expect(f).toHaveBeenCalledTimes(1);
    expect(f).toHaveBeenCalledWith("d2");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
  });
  it("keyboard: ArrowDown opens, arrows and Home/End move, Enter picks", async () => {
    const f = vi.fn();
    render(<CategoryChooser value="" categories={LIST} onChange={f} />);
    trigger().focus();
    fireEvent.keyDown(trigger(), { key: "ArrowDown" });
    await screen.findByRole("listbox");
    await waitFor(() => expect(document.activeElement).toBe(search()));
    expect(search().getAttribute("aria-activedescendant")).toBe(within(screen.getByRole("listbox")).getAllByRole("option")[0]!.id);
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(f).toHaveBeenLastCalledWith("s1"); // Fuel, Groceries, Emergency Fund
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    fireEvent.keyDown(trigger(), { key: "ArrowUp" });
    await screen.findByRole("listbox");
    fireEvent.keyDown(search(), { key: "End" });
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(f).toHaveBeenLastCalledWith("x1"); // the last: Uncategorized
    fireEvent.keyDown(trigger(), { key: "ArrowDown" });
    await screen.findByRole("listbox");
    fireEvent.keyDown(search(), { key: "End" });
    fireEvent.keyDown(search(), { key: "Home" });
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(f).toHaveBeenLastCalledWith("w2"); // the first: Fuel
  });
  it("type to filter: any word, across groups; the first match is ready for Enter; 'No match' when empty", async () => {
    const f = vi.fn();
    render(<CategoryChooser value="" categories={LIST} onChange={f} />);
    await open();
    fireEvent.change(search(), { target: { value: "ca" } });
    expect(optionNames()).toEqual(["Harbor Card", "Uncategorized"]); // "ca" is in each name, groups kept in order
    fireEvent.change(search(), { target: { value: "pay" } });
    expect(optionNames()).toEqual(["Avalanche payment", "Pat's paycheck"]);
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(f).toHaveBeenCalledWith("d0");
    cleanup();
    render(<CategoryChooser value="" categories={LIST} onChange={f} />);
    await open();
    fireEvent.change(search(), { target: { value: "zzz" } });
    expect(screen.getByTestId("category-chooser-empty").textContent).toBe("No match");
    expect(within(screen.getByRole("listbox")).queryAllByRole("option")).toHaveLength(0);
  });
  it("typing a letter on the closed control opens the list already filtered", async () => {
    render(<CategoryChooser value="" categories={LIST} onChange={() => {}} />);
    trigger().focus();
    fireEvent.keyDown(trigger(), { key: "u" });
    await screen.findByRole("listbox");
    expect((search() as HTMLInputElement).value).toBe("u");
    expect(optionNames()).toContain("Utilities");
  });
  it("Escape closes without a change and focus goes back to the control", async () => {
    const f = vi.fn();
    render(<CategoryChooser value="w1" categories={LIST} onChange={f} />);
    trigger().focus();
    await open();
    fireEvent.keyDown(search(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(f).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
  });
  it("a disabled entry cannot be picked", async () => {
    const f = vi.fn();
    render(<CategoryChooser value="" categories={[...LIST, { id: "__ignore", name: "Ignore", excludeFromBudget: true, disabled: true }]} onChange={f} />);
    await open();
    fireEvent.click(screen.getByRole("option", { name: "Ignore" }));
    expect(f).not.toHaveBeenCalled();
    expect(screen.getByRole("listbox")).toBeTruthy();
  });
  it("Suggested leads when the app already named a category, or an amount equals exactly one planned amount", async () => {
    const f = vi.fn();
    render(<CategoryChooser value="" categories={LIST} suggestedIds={["w1"]} onChange={f} />);
    await open();
    expect(headings()[0]).toBe("Suggested");
    expect(optionNames()[0]).toBe("Groceries");
    cleanup();
    render(<CategoryChooser value="" categories={LIST} amount="-182.00" onChange={f} />);
    await open();
    expect(headings()[0]).toBe("Suggested");
    expect(optionNames()[0]).toBe("Cedar Loan");
    cleanup();
    render(<CategoryChooser value="" categories={LIST} amount="-12.00" onChange={f} />);
    await open();
    expect(headings()).not.toContain("Suggested");
  });
});

describe("CategoryChooser: money in and money out", () => {
  it("money in: Income and Not spending first, the rest under a closed row that opens on click", async () => {
    const f = vi.fn();
    render(<CategoryChooser value="" categories={LIST} direction="in" onChange={f} />);
    await open();
    expect(headings()).toEqual(["Income", "Not spending"]);
    expect(optionNames()).toEqual(["Pat's paycheck", "Transfer", "Uncategorized", "Spending and other"]);
    fireEvent.click(screen.getByTestId("category-chooser-fold-spending"));
    expect(headings()).toContain("Everyday spending");
    expect(optionNames()).toContain("Utilities");
    fireEvent.click(screen.getByRole("option", { name: "Utilities" }));
    expect(f).toHaveBeenCalledWith("b1");
  });
  it("money in: a search finds a folded category", async () => {
    const f = vi.fn();
    render(<CategoryChooser value="" categories={LIST} direction="in" onChange={f} />);
    await open();
    fireEvent.change(search(), { target: { value: "fuel" } });
    expect(optionNames()).toEqual(["Fuel"]);
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(f).toHaveBeenCalledWith("w2");
  });
  it("money out: Income is one closed row at the bottom", async () => {
    render(<CategoryChooser value="" categories={LIST} direction="out" onChange={() => {}} />);
    await open();
    expect(headings()).not.toContain("Income");
    expect(optionNames().at(-1)).toBe("Income");
    fireEvent.click(screen.getByTestId("category-chooser-fold-income"));
    expect(optionNames()).toContain("Pat's paycheck");
  });
});

describe("CategoryChooser: pinned rows", () => {
  it("a leading row gives its own value back; the clear row appears only with a pick made", async () => {
    const f = vi.fn();
    render(<CategoryChooser value="all" categories={LIST} leading={[{ value: "all", label: "All categories" }]} onChange={f} />);
    expect(trigger().textContent).toBe("All categories");
    await open();
    expect(optionNames()[0]).toBe("All categories");
    fireEvent.click(screen.getByRole("option", { name: "Fuel" }));
    expect(f).toHaveBeenCalledWith("w2");
    cleanup();
    render(<CategoryChooser value="" categories={LIST} clearLabel="No category" onChange={f} />);
    await open();
    expect(optionNames()).not.toContain("No category");
    cleanup();
    render(<CategoryChooser value="w1" categories={LIST} clearLabel="No category" onChange={f} />);
    await open();
    fireEvent.click(screen.getByRole("option", { name: "No category" }));
    expect(f).toHaveBeenLastCalledWith("");
  });
});

describe("CategoryChooser: a card's category is shown as the server serves it", () => {
  it("the closed control, the list and the search use the served name; two alike cards keep their saved names (one rule, on the server)", async () => {
    const served = [
      ...LIST.filter((c) => c.id !== "d1"),
      { id: "d1", name: "Platinum ••4410" }, // served under the card's one name
      { id: "t1", name: "Twin Card A" }, // two cards the one rule would call alike: the server kept their saved names
      { id: "t2", name: "Twin Card B" },
    ];
    render(<CategoryChooser value="d1" categories={served} onChange={() => {}} />);
    expect(trigger().textContent).toBe("Platinum ••4410");
    await open();
    expect(optionNames()).toEqual(expect.arrayContaining(["Platinum ••4410", "Twin Card A", "Twin Card B"]));
    expect(optionNames()).not.toContain("Harbor Card");
    fireEvent.change(search(), { target: { value: "4410" } });
    expect(optionNames()).toEqual(["Platinum ••4410"]);
  });
});
