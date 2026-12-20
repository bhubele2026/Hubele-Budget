// Small truths T4.5: a pill never cuts a name that would fit. A name is cut only when the arrangement does not hold with it whole. Made-up names only.
import { describe, expect, it } from "vitest";
import { bubbleLayout, bubbleDebts, nextToPop, perf } from "./bubbleLayout";
import { weeklyBook } from "./fillFixture";

const cutLabels = (W: number, H: number, paid?: string[], names?: string[]) => {
  const p = weeklyBook(60, paid, names);
  perf.packs = 0;
  const a = bubbleLayout(p, p.xs[0]!, W, H);
  const all = bubbleDebts(p);
  const pills = a.clusters.filter((c) => c.pill);
  return { pills, cut: pills.filter((c) => c.label !== all.find((d) => d.id === c.id)!.name), packs: perf.packs };
};

describe("a pill's name is cut only for lack of room", () => {
  it("names of 12 to 16 letters stand whole in a crowded frame (the cut never starts under 18)", () => {
    const names = ["Alder cart plan", "Birch tv plan", "Cypress desk loan", "Dogwood bike pay", "Elm sofa loan", "Fir couch plan", "Gum lamp plan", "Hazel boat loan", "Ivy fridge plan"].map((n) => n.slice(0, 16));
    const { pills, cut } = cutLabels(1120, 500, ["Lark piano loan", "Mulberry sofa pay", "Nettle truck loan"], names);
    expect(pills.length).toBeGreaterThan(8);
    expect(cut.map((c) => c.label)).toEqual([]);
  });

  it("a name longer than the floor stays whole where the frame has room beside it", () => {
    // where the frame has room nothing is cut; where it is short, the shortest of the cut names come back first (the floor used to cut all ten)
    for (const [W, H] of [[1512, 560], [1120, 620], [1402, 688]] as const) expect(cutLabels(W, H).cut, `${W}x${H}`).toHaveLength(0);
    for (const [W, H] of [[1365, 635], [1450, 650]] as const) expect(cutLabels(W, H).cut.length, `${W}x${H}`).toBeLessThanOrEqual(8);
  });

  it("every plan point still has its Next tag where names were brought back (the room a pill keeps includes the tag's)", () => {
    for (const [W, H] of [[1120, 500], [1280, 500], [1280, 620], [1400, 480], [1365, 635]] as const) {
      const p = weeklyBook();
      p.xs.forEach((x) => {
        const a = bubbleLayout(p, x, W, H);
        if (nextToPop(p, x)) expect(a.tag, `${W}x${H} at ${x}`).not.toBeNull();
      });
    }
  });

  it("a name still cuts when the room is short (the crowded frame), at a word, with its ellipsis", () => {
    const { cut } = cutLabels(1120, 500);
    expect(cut.length).toBeGreaterThan(0);
    for (const c of cut) expect(c.label).toMatch(/[^ ,(]\u2026/);
  });

  it("the extra packing is bounded: a count, never a clock, and not per plan point", () => {
    expect(cutLabels(1120, 500).packs).toBeLessThanOrEqual(20);
  });
});
