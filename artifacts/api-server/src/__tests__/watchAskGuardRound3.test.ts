// (W5) The figure guard, round 3: separators, opposite-meaning words, malformed money, numbers with no ASCII digit.
// Each case here was past the guard at 05801886. Made-up figures only.
import { describe, it, expect } from "vitest";
import { Builder } from "../watch/ask/figures";
import { checkAnswer, knownOf } from "../watch/ask/guard";

function known() {
  const b = new Builder("week_standing", "2026-12-18");
  const spent = b.m(7100); // $71
  const left = b.m(7900); // $79
  const over = b.m(4000); // $40
  b.m(15000);
  b.m(123456);
  b.d("2026-12-28");
  b.mo("2027-03");
  b.n(3);
  b.p(25);
  b.p(34.5);
  b.name("Harbor Market");
  b.name("MDC Supply");
  return knownOf([b.finish({ weekly: { spent, left, over, amount: { cents: 15000, display: "$150" } } })]);
}
const K = known();
const bad = (s: string) => expect(checkAnswer(s, K).ok, JSON.stringify(s)).toBe(false);
const good = (s: string) => expect(checkAnswer(s, K).ok, JSON.stringify(s)).toBe(true);

describe("A. a digit run touching punctuation is a figure the guard must still read", () => {
  it("underscore (markdown italics) and the cases from the probe", () => {
    for (const s of ["$71_000 left", "71_000", "_1450_ left", "1450_ left", "_3_ bills"]) bad(s);
  });
  it("closes the class: unknown numbers beside, around and inside every punctuation character", () => {
    const ascii = [..." !\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~"];
    const unicode = ["\u2013", "\u2014", "\u2010", "\u2011", "\u2212", "\u201c", "\u201d", "\u2018", "\u2019", "\u00ab", "\u00bb", "\u2022", "\u00b7", "\u00a0", "\u2009", "\u202f", "\u3000", "\u2026", "\u00d7", "\u00f7", "\u00b1", "\u00b0", "\u2030", "\u00a7", "\u00b6", "\u2192", "\u221e", "\u20ac", "\u00a3", "\u00a5"];
    let cases = 0;
    for (const c of [...ascii, ...unicode]) {
      for (const N of ["1450", "221", "7900"]) {
        const mid = Math.floor(N.length / 2);
        for (const s of [`${c}${N}`, `${N}${c}`, `${c}${N}${c}`, `${N.slice(0, mid)}${c}${N.slice(mid)}`]) {
          cases += 1;
          const r = checkAnswer(`Total ${s} spent`, K);
          // Splitting may leave only figures a tool gave; none of these N do.
          expect(r.ok, JSON.stringify(s)).toBe(false);
        }
      }
    }
    expect(cases).toBe((ascii.length + unicode.length) * 3 * 4);
    console.log(`round-3 A table: ${cases} generated cases`);
  });
  it("known figures still pass beside ordinary punctuation", () => {
    good("Spent $71.");
    good("(spent $71)");
    good("3 bills, 3 charges.");
  });
});

describe("B. opposite-meaning words beyond the first four", () => {
  it("refuses a word of the other meaning, in either order, through punctuation", () => {
    for (const s of ["$40 under.", "$40 remaining.", "$40 to spare.", "$79 short.", "left: $71.", "$71 (left)", "under by $40", "short by $79", "$79 behind.", "$40 available.", "$40 saved.", "$71 ahead.", "$79 overdrawn.", "$79 past due.", "remaining - $71", "spent $40.", "$79 spent."]) bad(s);
  });
  it("accepts the right word, and sentences that carry two figures", () => {
    for (const s of ["$79 left.", "left: $79.", "$79 remaining.", "$79 to spare.", "$40 over.", "$40 short.", "over by $40.", "Spent $71.", "$71 spent.", "Spent $71, left $79.", "$79 left, $71 spent.", "$79 left this week of $150. Spent $71.", "Over by $40 this week: spent $71 of $150."]) good(s);
  });
});

describe("C. malformed money", () => {
  it("refuses $71.000 and its kin", () => {
    for (const s of ["$71.000 spent.", "$71.5000 spent", "$1,2345 left", "71.000 dollars", "$71.0 spent."]) {
      if (s === "$71.0 spent.") good(s);
      else bad(s);
    }
  });
});

describe("D. numbers with no ASCII digit", () => {
  it("refuses CJK numerals, Roman glyphs, Roman tokens, emoji numbers", () => {
    for (const s of ["\u4e00\u5343\u56db\u767e\u4e94\u5341 left", "\u216b bills are late", "You have MCDL dollars left.", "\ud83d\udd1f bills are late", "\ud83d\udcaf percent", "II bills", "XII bills", "You have \u2460 bill", "\u03b1\u03b2 left", "\u0431\u043e\u043b\u044c\u0448\u0435 left"]) bad(s);
  });
  it("lets ordinary capitals and a tool-produced Roman-looking name through", () => {
    good("H2 has $71 spent.");
    good("You spent $71 at MDC Supply.");
    good("DIY and USA are fine, so is I.");
    good("Caf\u00e9 and na\u00efve are Latin.");
  });
});


describe("E. over a budget line and owed on a debt are different meanings", () => {
  it("refuses a debt word beside an over-budget figure", () => {
    bad("You are $40 owed.");
    bad("$40 past due.");
    bad("$40 overdrawn.");
    good("$40 over.");
    good("You are $40 short this week.");
  });
  it("refuses a budget word beside a debt balance", () => {
    const b = new Builder("debts", "2026-12-18");
    const total = b.m(1160000); // $11,600
    const D = knownOf([b.finish({ total })]);
    expect(checkAnswer("$11,600 owed across the debts.", D).ok).toBe(true);
    expect(checkAnswer("$11,600 over.", D).ok).toBe(false);
    expect(checkAnswer("$11,600 left.", D).ok).toBe(false);
  });
});
