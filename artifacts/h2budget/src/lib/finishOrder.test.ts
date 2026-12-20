import { describe, expect, it } from "vitest";
import { finishOrder, isoDayNumber } from "@workspace/avalanche-core";

// Made up.
const d = (name: string, apr: number, day: number | null) => ({ name, apr, day });
const order = (xs: ReturnType<typeof d>[]) => finishOrder(xs, (x) => x.day).map((x) => x.name);

describe("finishOrder", () => {
  it("soonest first", () => {
    expect(order([d("B", 0.1, 30), d("A", 0.1, 10), d("C", 0.1, 20)])).toEqual(["A", "C", "B"]);
  });
  it("a tie goes to the higher rate, then to the name", () => {
    expect(order([d("Fir", 0.18, 5), d("Birch", 0.25, 5), d("Alder", 0.25, 5)])).toEqual(["Alder", "Birch", "Fir"]);
  });
  it("a debt the plan never finishes goes last, by rate then name", () => {
    expect(order([d("Never lo", 0.05, null), d("Soon", 0.01, 9), d("Never hi", 0.3, null)])).toEqual(["Soon", "Never hi", "Never lo"]);
  });
  it("same day, rate and name: the id decides, whatever the input order", () => {
    const a = { id: "a-1", name: "Twin card", apr: 0.2, day: 5 };
    const b = { id: "b-2", name: "Twin card", apr: 0.2, day: 5 };
    const c = { id: "c-3", name: "Twin card", apr: 0.2, day: 5 };
    for (const input of [[a, b, c], [c, b, a], [b, c, a]]) expect(finishOrder(input, (x) => x.day).map((x) => x.id)).toEqual(["a-1", "b-2", "c-3"]);
  });
  it("does not touch its input", () => {
    const xs = [d("B", 0.1, 2), d("A", 0.1, 1)];
    finishOrder(xs, (x) => x.day);
    expect(xs.map((x) => x.name)).toEqual(["B", "A"]);
  });
  it("isoDayNumber counts calendar days", () => {
    expect(isoDayNumber("2030-01-19") - isoDayNumber("2030-01-18")).toBe(1);
    expect(isoDayNumber("2030-03-01") - isoDayNumber("2030-02-28")).toBe(1);
  });
});
