import { describe, it, expect } from "vitest";
import { reviewText, REVIEW_TEXT_MAX, planWords } from "../lib/watch/reviewWords";
import { winsOf, type ReviewLine, type WeekReviewFacts } from "../lib/watch/weekReview";

// (Watch W7) The Sunday text: fixed wording per tone, filled with the review's figures. At most 300 characters; H2
// never says "I", "me" or "my"; the snarky tone teases the spending, never the person; a win appears only when the
// facts hold it.

const L = (name: string, amount: number, spent: number): ReviewLine => ({ categoryId: name, name, amountCents: amount * 100, spentCents: spent * 100 });

function facts(over: Partial<WeekReviewFacts> & { lines?: ReviewLine[]; changeCents?: number | null; weeksUnder?: number } = {}): WeekReviewFacts {
  const lines = over.lines ?? [L("Groceries", 90, 85), L("Dining", 60, 75), L("Fun", 40, 40), L("Gas", 50, 51), L("Home", 30, 20)];
  const total = { spentCents: lines.reduce((t, l) => t + l.spentCents, 0), amountCents: lines.reduce((t, l) => t + l.amountCents, 0) };
  const debt = { endCents: 1_130_000, startCents: 1_200_000, changeCents: over.changeCents === undefined ? 70_000 : over.changeCents, paidCents: 35_000 };
  return {
    version: 1,
    weekStart: "2026-12-06",
    weekEnd: "2026-12-12",
    lines,
    total,
    transactionCount: 9,
    debt,
    wins: winsOf({ lines, total, transactionCount: 9, debt, weeksUnder: over.weeksUnder ?? 0 }),
    plan: { id: "repeat_charge:x", kind: "repeat_charge", name: "Streamly", monthlyCents: 1800, daysSooner: 31, monthsSooner: 1, getsOutOfDebt: false, interestSavedCents: 5400 },
    ...over,
  };
}

const FIRST_PERSON = /\b(I|me|my|mine|myself|I'm|I'll|I've|I'd)\b/;
const PERSONAL = /\b(you|your|yours|lazy|stupid|idiot|dumb|fool|pathetic|failure|bad with money|careless|irresponsible)\b/i;
const TONES = ["blunt", "snarky", "plain"] as const;

describe("review text", () => {
  it("blunt and snarky, with figures from the facts", () => {
    const f = facts();
    expect(reviewText(f, { tone: "blunt" })).toBe(
      [
        "Last week: $271 of $270. $1 over.",
        "Wins: Groceries, Fun, Home at or under.",
        "Debt is $700 lower than a week ago. $350 paid.",
        "Next week: cut Streamly, $18 a month. Debt-free 1 month sooner.",
        "Over: Dining $15, Gas $1.",
        "H2",
      ].join("\n"),
    );
    expect(reviewText(f, { tone: "snarky" })).toBe(
      [
        "Last week: $271 of $270. $1 over. The card had a great week.",
        "Wins: Groceries, Fun, Home at or under.",
        "Debt is $700 lower than a week ago. $350 paid.",
        "Next week: cut Streamly, $18 a month. Debt-free 1 month sooner.",
        "Over: Dining $15, Gas $1. The card noticed.",
        "H2",
      ].join("\n"),
    );
  });

  it("every tone is at most 300 characters, never first person, never about the person, no ISO date", () => {
    const variants = [
      facts(),
      facts({ lines: [L("A very long weekly line name that goes on and on", 500, 900), L("Another quite long line name here", 500, 910), L("Third long line name for the test", 500, 10), L("Fourth", 500, 1000)] }),
      facts({ changeCents: -5000 }),
      facts({ changeCents: null }),
      facts({ lines: [L("Dining", 60, 10), L("Gas", 50, 10)], weeksUnder: 4 }),
      { ...facts(), plan: null },
      { ...facts(), transactionCount: 0, wins: [] as never[] },
    ];
    for (const f of variants) {
      for (const tone of TONES) {
        for (const extra of [{}, { greeting: "Morning, team. Here is the weekly note we asked for.", senderName: "Alex" }]) {
          const t = reviewText(f, { tone, ...extra });
          expect(t.length).toBeLessThanOrEqual(REVIEW_TEXT_MAX);
          expect(t).not.toMatch(FIRST_PERSON);
          expect(t).not.toMatch(PERSONAL);
          expect(t).not.toMatch(/\d{4}-\d{2}-\d{2}/);
          expect(t).toMatch(/H2/);
          expect(t.split("\n").at(-1)).toMatch(/^H2(, for Alex)?$/);
        }
      }
    }
  });

  it("the tones differ in words, not in figures", () => {
    const f = facts();
    const figs = (t: string) => (t.match(/\$[\d,]+/g) ?? []).join(" ");
    const b = reviewText(f, { tone: "blunt" });
    const s = reviewText(f, { tone: "snarky" });
    const p = reviewText(f, { tone: "plain" });
    expect(s).not.toBe(b);
    expect(p).not.toBe(b);
    expect(s).toContain("The card had a great week.");
    expect(figs(s)).toBe(figs(b).split(" ").join(" "));
  });

  it("a snarky win week is teased about the spending, not the person", () => {
    const f = facts({ lines: [L("Dining", 60, 30), L("Gas", 50, 20)] });
    const s = reviewText(f, { tone: "snarky" });
    expect(s).not.toContain("Suspicious");
    expect(s).toContain("The card is quite calm.");
    expect(s).toContain("Wins:");
  });

  it("no win is stated when none happened, in any tone, and no line is named as under", () => {
    const lines = [L("Dining", 60, 61), L("Gas", 50, 51)];
    const f = facts({ lines, changeCents: -100 });
    expect(f.wins).toEqual([]);
    for (const tone of TONES) {
      const t = reviewText(f, { tone });
      expect(t).toMatch(/no wins/i);
      expect(t).not.toMatch(/Wins?:|at or under|in a row|finished under|lower than a week/);
    }
  });

  it("a week with no purchases is not praised", () => {
    const f = { ...facts({ lines: [L("Dining", 60, 0)] }), transactionCount: 0 };
    f.wins = winsOf({ lines: f.lines, total: f.total, transactionCount: 0, debt: f.debt, weeksUnder: 9 });
    for (const tone of TONES) {
      const t = reviewText({ ...f, wins: f.wins.filter((w) => w.kind !== "debt_down") }, { tone });
      expect(t).toMatch(/no purchases/i);
      expect(t).not.toMatch(/at or under|in a row|finished under/);
    }
  });

  it("the plan line never raises a budget", () => {
    for (const kind of ["repeat_charge", "line_overshoot", "category_trend"]) {
      const w = planWords({ id: "x", kind, name: "Dining", monthlyCents: 4000, daysSooner: 12, monthsSooner: 2, getsOutOfDebt: false, interestSavedCents: null }, "blunt");
      expect(w).not.toMatch(/rais|increas|bump|more budget/i);
    }
  });
});
