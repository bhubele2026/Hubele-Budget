// (W5) The figure guard, alone: what an answer may say, given what the tools returned.
import { describe, it, expect } from "vitest";
import { Builder } from "../watch/ask/figures";
import { checkAnswer, knownOf } from "../watch/ask/guard";

function known() {
  const b = new Builder("t", "2026-12-18");
  b.m(123456); // $1,235 whole, $1,234.56 exact
  b.m(5000); // $50
  b.m(-4000); // $40 (a negative figure is read by its size)
  b.d("2027-03-05");
  b.mo("2027-06");
  b.n(3);
  b.p(34.5);
  b.name("7-Eleven");
  return knownOf([b.finish({})]);
}
const ok = (s: string) => checkAnswer(s, known());

describe("money", () => {
  it("accepts the exact cents and the whole-dollar rounding", () => {
    expect(ok("You have $1,234.56.").ok).toBe(true);
    expect(ok("You have $1,235 left.").ok).toBe(true);
    expect(ok("$50 and $40").ok).toBe(true);
    expect(ok("1,235 dollars").ok).toBe(true);
    expect(ok("Rent $1,235, water $50. Then $40.").ok).toBe(true); // sentence punctuation after a figure
  });
  it("refuses a floor, a made-up amount, a derived sum and a vague suffix", () => {
    expect(ok("You have $1,234 left.").missing).toEqual(["$1,234"]); // floor, not round
    expect(ok("You have $1,234.57.").ok).toBe(false);
    expect(ok("That is $90 together.").ok).toBe(false); // 50 + 40 is derived
    expect(ok("About $1.2k").ok).toBe(false);
    expect(ok("two hundred dollars").ok).toBe(false);
    expect(ok("Budget is $9999").ok).toBe(false);
  });
});

describe("dates, counts, percentages", () => {
  it("takes a date a tool gave and refuses one it did not", () => {
    expect(ok("Due Mar 5.").ok).toBe(true);
    expect(ok("Due 2027-03-05.").ok).toBe(true);
    expect(ok("Due Mar 6.").missing).toEqual(["Mar 6"]);
    expect(ok("Debt-free in Jun 2027.").ok).toBe(true);
    expect(ok("Debt-free in Sep 2027.").ok).toBe(false);
    expect(ok("Today is Dec 18.").ok).toBe(true);
  });
  it("checks counts, number words and percentages", () => {
    expect(ok("3 bills are late.").ok).toBe(true);
    expect(ok("4 bills are late.").missing).toEqual(["4"]);
    expect(ok("four bills are late.").ok).toBe(false);
    expect(ok("three bills are late.").ok).toBe(false); // number words are never accepted: the model writes digits
    expect(ok("34.5% paid.").ok).toBe(true);
    expect(ok("35% paid.").ok).toBe(true); // rounds to the whole percent
    expect(ok("36% paid.").ok).toBe(false);
  });
  it("lets a name carry digits, but not as a figure", () => {
    expect(ok("You spent at 7-Eleven.").ok).toBe(true);
    expect(ok("You spent $9999 at 7-Eleven.").ok).toBe(false);
  });
});
