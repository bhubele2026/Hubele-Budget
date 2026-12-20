import { describe, expect, it } from "vitest";
import { allChipLabel, cardChipOptions } from "./cardsLayout";

const card = (n: number) => ({ accountId: `c${n}`, name: `Card ${n}`, mask: n === 3 ? "2044" : n === 2 ? "2044" : `10${n}0` });

describe("the Cards page with more than two cards", () => {
  it("the everything chip reads Both for two cards and All otherwise", () => {
    expect(allChipLabel(2)).toBe("Both");
    expect(allChipLabel(3)).toBe("All");
    expect(allChipLabel(4)).toBe("All");
    expect(allChipLabel(7)).toBe("All");
  });
  it("one chip per card, however many, in the order given", () => {
    for (const n of [2, 3, 4, 6]) {
      const opts = cardChipOptions(Array.from({ length: n }, (_, i) => card(i + 1)));
      expect(opts).toHaveLength(n + 1);
      expect(opts[0]).toEqual({ value: "all", label: n === 2 ? "Both" : "All" });
      expect(opts.slice(1).map((o) => o.value)).toEqual(Array.from({ length: n }, (_, i) => `c${i + 1}`));
    }
  });
  it("two cards sharing a last four stay two chips with different names", () => {
    const opts = cardChipOptions([card(1), card(2), card(3), card(4)]);
    expect(opts.map((o) => o.label)).toEqual(["All", "Card 1", "Card 2", "Card 3", "Card 4"]);
  });
  it("nothing is built for exactly two cards: five cards work the same way", () => {
    expect(cardChipOptions(Array.from({ length: 5 }, (_, i) => card(i + 1))).map((o) => o.label)[0]).toBe("All");
  });
});
