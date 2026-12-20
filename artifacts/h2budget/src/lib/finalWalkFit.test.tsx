import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { offAmount, bankMatches } from "@/lib/bankMatches";
import { CategoryChooser } from "@/components/category-chooser";

vi.mock("@/hooks/use-category-picker-data", () => ({
  useCategoryPickerData: () => ({ meta: new Map(), ctx: { weeklyIds: [], lines: [], weeklyItemId: null, debts: [] }, candidates: [] }),
}));
afterEach(cleanup);

describe("final walk: fit and naming", () => {
  it("a long category name keeps its whole name in a title, on the control and on each option", () => {
    const name = "Home and garden supplies, repairs and seasonal maintenance";
    render(<CategoryChooser value="c1" categories={[{ id: "c1", name }]} onChange={() => {}} />);
    const trig = screen.getByRole("combobox", { name: "Category" });
    expect(trig.querySelector("span[title]")?.getAttribute("title")).toBe(name);
    fireEvent.click(trig);
    expect(screen.getByRole("option", { name }).getAttribute("title")).toBe(name);
    const box = screen.getByTestId("category-chooser-list");
    expect(box.className).toContain("w-max");
    expect(box.className).toContain("content-available-width");
  });

  it("one figure, one format: a reconcile difference under a dollar prints in cents everywhere", () => {
    const r = bankMatches({ status: "off_by", difference: "6.50", bank: "100.00", h2: "106.50" });
    expect(r.state).toBe("off");
    expect(offAmount(r.difference as number)).toBe("$6.50");
    expect(offAmount(0.4)).toBe("$0.40");
  });
});
