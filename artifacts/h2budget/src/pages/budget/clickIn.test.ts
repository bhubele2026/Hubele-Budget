import { describe, expect, it } from "vitest";
import { linePlanSource } from "./clickIn";
import { withRemainder } from "@/components/details/clickInSources";

// Made-up lines only.
describe("click-in 2 pieces tell the truth about a gap", () => {
  it("a pinned plan above its bills names the difference 'Held at this amount', and the pieces add up", () => {
    const line = {
      categoryId: "c1", categoryName: "Utilities", plannedAmount: "120.00", plannedSource: { kind: "pinned", bills: [{ id: "b1", name: "Power", amount: "100.00", frequency: "monthly", eventCount: 1 }] },
    } as never;
    const a = linePlanSource("2026-12-01", line).query.initialData!;
    expect(a.pieces!.map((p) => [p.label, p.amount])).toEqual([["Power", "100.00"], ["Held at this amount", "20.00"]]);
    expect(a.total).toBe("120.00");
  });
  it("withRemainder adds nothing when the parts already add up, and one named piece when they do not", () => {
    const p = [{ id: "a", label: "A", amount: "10.00" }, { id: "b", label: "B", amount: null }];
    expect(withRemainder(p, "10.00", "Gap")).toHaveLength(2);
    expect(withRemainder(p, "12.50", "Gap").at(-1)).toMatchObject({ label: "Gap", amount: "2.50" });
  });
});
