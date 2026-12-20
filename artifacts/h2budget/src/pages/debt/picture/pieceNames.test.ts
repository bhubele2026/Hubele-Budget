import { describe, expect, it } from "vitest";
import { pieceName } from "./pieceNames";

const names = (n: number) => Array.from({ length: n }, (_, q) => pieceName(q, n));

describe("pieceName", () => {
  it("a debt drawn as one circle has no piece name", () => expect(names(1)).toEqual([null]));
  it("small counts", () => {
    expect(names(2)).toEqual(["First bite", "Last one"]);
    expect(names(3)).toEqual(["First bite", "Almost", "Last one"]);
    expect(names(4)).toEqual(["First bite", "Halfway", "Almost", "Last one"]);
    expect(names(5)).toEqual(["First bite", "Dent", "Halfway", "Almost", "Last one"]);
    expect(names(6)).toEqual(["First bite", "Dent", "Halfway", "Downhill", "Almost", "Last one"]);
    expect(names(7)).toEqual(["First bite", "Dent", "Chunk 3", "Halfway", "Downhill", "Almost", "Last one"]);
  });
  it("n = 1..12: first and last are fixed, no word repeats, each special word appears once from its count on", () => {
    for (let n = 2; n <= 12; n++) {
      const l = names(n) as string[];
      expect(l[0]).toBe("First bite");
      expect(l[n - 1]).toBe("Last one");
      expect(new Set(l).size).toBe(n);
      expect(l.filter((w) => w === "Halfway")).toHaveLength(n >= 4 ? 1 : 0);
      expect(l.filter((w) => w === "Dent")).toHaveLength(n >= 5 ? 1 : 0);
      expect(l.filter((w) => w === "Downhill")).toHaveLength(n >= 6 ? 1 : 0);
      expect(l.filter((w) => w === "Almost")).toHaveLength(n >= 3 ? 1 : 0);
      l.forEach((w, q) => {
        if (/^Chunk/.test(w)) expect(w).toBe(`Chunk ${q + 1}`);
      });
    }
  });
});
