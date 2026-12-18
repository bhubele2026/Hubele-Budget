import { describe, expect, it } from "vitest";
import { actionWords } from "@/pages/banking/ProposedFixes";
import { rowChangeWords } from "@/pages/banking/fixWords";

// (F1 item 3) The words the "same payment" Fix row uses. The one-balance parity (Cards/Overview = Debt) is an
// API integration test: api-server/src/__tests__/f1b2Review.integration.test.ts.
describe("same payment words", () => {
  it("names the fix and what it does to each row", () => {
    const action = { code: "link_same_payment", target: { kind: "debt", id: "d", label: "Harbor Platinum", categoryId: null, categoryName: null } } as const;
    expect(actionWords(action as never)).toBe("Count as one payment toward Harbor Platinum");
    const row = { id: "r", before: { categoryId: null, isTransfer: false }, after: { categoryId: null, isTransfer: false }, resolution: null, resolutionSkipped: null };
    expect(rowChangeWords(row as never, { rows: [], action } as never)).toEqual(["Counted as one payment"]);
  });
});
