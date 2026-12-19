// (Fix pass 3, item 3 and S11) When two days' debt totals are on one basis.
import { describe, it, expect } from "vitest";
import { debtBasisLabels, type BasisDay } from "@workspace/avalanche-core";

const d = (date: string, ids: string[] | null, owing: string[] | null = ids, debtSet: string | null = null): BasisDay => ({ date, ids, owing, debtSet });

describe("debtBasisLabels", () => {
  it("the same debts every day is one basis", () => {
    expect(debtBasisLabels([d("1", ["a", "b"]), d("2", ["a", "b"]), d("3", ["a", "b"])])).toEqual(["b1", "b1", "b1"]);
  });
  it("a debt ADDED starts a new basis", () => {
    expect(debtBasisLabels([d("1", ["a"]), d("2", ["a", "n"]), d("3", ["a", "n"])])).toEqual(["b1", "b2", "b2"]);
  });
  it("a debt removed while it still owed starts a new basis", () => {
    expect(debtBasisLabels([d("1", ["a", "g"]), d("2", ["a"])])).toEqual(["b1", "b2"]);
  });
  it("a debt PAID OFF (it owed nothing on its last day) leaves the basis unbroken: the drop is real", () => {
    expect(debtBasisLabels([d("1", ["a", "p"], ["a"]), d("2", ["a"])])).toEqual(["b1", "b1"]);
  });
  it("a day with nothing noted is on no basis; the line starts at the first marked day", () => {
    expect(debtBasisLabels([d("1", null, null), d("2", null, null), d("3", ["a"]), d("4", ["a"])])).toEqual([null, null, "b1", "b1"]);
  });
  it("a row with only the older fingerprint: equal fingerprints are one basis, different ones are not guessed at", () => {
    expect(debtBasisLabels([d("1", null, null, "x"), d("2", null, null, "x"), d("3", null, null, "y")])).toEqual(["b1", "b1", "b2"]);
    // the first day with ids against an older fingerprint-only day: the basis starts there unless the fingerprints agree
    expect(debtBasisLabels([d("1", null, null, "x"), d("2", ["a"], ["a"], "y")])).toEqual(["b1", "b2"]);
    expect(debtBasisLabels([d("1", null, null, "x"), d("2", ["a"], ["a"], "x")])).toEqual(["b1", "b1"]);
  });
});
