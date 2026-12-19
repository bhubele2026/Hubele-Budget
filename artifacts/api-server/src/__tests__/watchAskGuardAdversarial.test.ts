// (W5) The figure guard against someone writing a figure AROUND it. Every case here passed the first guard.
// Made-up figures only.
import { describe, it, expect } from "vitest";
import { Builder } from "../watch/ask/figures";
import { checkAnswer, knownOf } from "../watch/ask/guard";

function known() {
  const b = new Builder("week_standing", "2026-12-18");
  const spent = b.m(7100); // $71
  const left = b.m(7900); // $79
  const over = b.m(4000); // $40
  b.m(15000); // $150, other
  b.m(123456); // $1,235 / $1,234.56, other
  b.d("2026-12-28");
  b.mo("2027-03");
  b.n(3);
  b.p(25);
  b.p(34.5);
  b.name("Harbor Market");
  b.name("7-Eleven");
  b.name("Kiosk 14500 West");
  return knownOf([b.finish({ weekly: { spent, left, over, amount: { cents: 15000, display: "$150" } }, other: { cents: 123456, display: "$1,235" } })]);
}
const K = known();
const bad = (s: string) => expect(checkAnswer(s, K).ok, s).toBe(false);
const good = (s: string) => expect(checkAnswer(s, K).ok, s).toBe(true);

describe("1. unicode digits", () => {
  it("refuses digits that are not 0-9 after NFKC", () => {
    bad("You have $\u0661\u0662\u0663 left."); // Arabic-Indic
    bad("3 bills, \u06f4 late."); // Extended Arabic-Indic
    bad("Due \u0967\u0968 Dec"); // Devanagari
  });
  it("normalises full-width forms first, so they are checked like the ASCII they stand for", () => {
    bad("You have \uff04\uff11\uff12\uff13 left."); // full-width $123 -> $123, not a figure
    good("You have \uff04\uff17\uff11 spent."); // full-width $71 is the real figure
    bad("a \u00bd of it"); // the half glyph
  });
  it("refuses invisible characters that split a number", () => {
    bad("You have $1\u200b234.56");
    bad("You have 3\u00ad000 left");
  });
});

describe("2. a digit run touching a letter", () => {
  it("refuses 1200k, 1234USD, USD1234, 450dollars, 1.2k", () => {
    for (const s of ["It is 1200k.", "Owed 1234USD.", "Owed USD1234.", "Spent 450dollars.", "About 1.2k a month.", "That is 3x more.", "Bill is $50M"]) bad(s);
  });
  it("allows H2, and an ordinal only when it is a day-of-month of a returned date", () => {
    good("H2 has $71 spent.");
    good("Due on the 28th.");
    bad("Due on the 15th.");
    bad("It is the 1st bill.");
  });
});

describe("3. number words", () => {
  it("refuses them from two upward, in every form", () => {
    for (const s of ["two bills", "Twenty bills", "twenty-one bills", "a hundred", "one hundred", "three thousand", "a million", "a dozen charges", "thirty", "forty-two", "twice as much", "double", "triple", "half of it", "a quarter of it", "three quarters", "a third of it", "a couple of bills", "ten"]) bad(s);
  });
  it("lets one stand only where it is plainly not a count", () => {
    good("This is the one thing to do.");
    bad("one more payment of $50");
    bad("one hundred");
    bad("one late bill");
    bad("Only one bill is late.");
  });
});

describe("4. percent", () => {
  it("12 percent and 12% must be a returned percent, never a count", () => {
    good("25 percent paid.");
    good("25% paid.");
    bad("3 percent paid."); // 3 is a count
    bad("3% paid.");
    bad("12 percent paid.");
  });
});

describe("5. names", () => {
  it("a tool-produced name is cut out, in the form the model was shown", () => {
    good("You spent $71 at 7-Eleven.");
    good("You spent $71 at Harbor Market.");
    good("Kiosk ### West sold it."); // the masked form
  });
  it("a name with 3+ digits is not cut out raw: the digits would be read as a figure", () => {
    bad("Kiosk 14500 West sold $9999 of it.");
    bad("Spent at Kiosk 14500 West.");
  });
  it("a made-up store or text with a number in it is not a name", () => {
    bad("Spent about 1450 there.");
  });
});

describe("6. a figure next to the wrong label", () => {
  it("refuses a different one of spent / left / over / owed next to a figure that has one label", () => {
    good("Spent $71.");
    good("$79 left.");
    good("Over by $40.");
    bad("Over $71 so far."); // $71 is spent
    bad("$71 left this week."); // $71 is spent
    bad("You have $40 left."); // $40 is over
    bad("$79 over budget."); // $79 is left
    bad("You owed $79."); // $79 is left
  });
  it("does not judge a figure that has more than one meaning in the results", () => {
    good("Spent $150."); // $150 is the weekly amount, no single label
  });
});
