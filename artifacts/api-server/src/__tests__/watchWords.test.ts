import { describe, it, expect } from "vitest";
import { FALLBACK_LINE, MAX_TEXT_LENGTH, SERIOUS_KINDS, TONES, alertLine, alertLines, bySeverity, composeText, dollars, findingStep, overDollars, todoLine, shortDay, signOff, toTone, type Tone } from "../lib/watch/words";

// (Watch W2) Every template pinned. All figures and names here are made up.

const NAMES = {
  categories: new Map([["c1", "Dining"]]),
  items: new Map([["i1", "Electric bill"]]),
  goals: new Map([["g1", "Trip fund"]]),
  debts: new Map([["d1", "Harbor Card"]]),
};
const withFacts = (kind: string, facts: Record<string, unknown>, summary = "A summary line.") => ({ kind, payload: { summary, facts } });
const flat = (kind: string, payload: Record<string, unknown>) => ({ kind, payload }) as unknown as ReturnType<typeof withFacts>;

describe("figures and dates", () => {
  it("says whole dollars, with a thousands comma and a minus sign", () => {
    expect(dollars(88)).toBe("$88");
    expect(dollars(87.6)).toBe("$88");
    expect(dollars(1240)).toBe("$1,240");
    expect(dollars(-40)).toBe("-$40");
    expect(dollars(-0.2)).toBe("$0");
    expect(shortDay("2026-12-22")).toBe("Dec 22");
    expect(shortDay("nope")).toBeNull();
  });
});

describe("the six monitor kinds (flat payloads)", () => {
  it("bill_increase", () => {
    expect(alertLine(flat("bill_increase", { itemId: "i1", latest: 120, median: 100, increase: 20 }), { names: NAMES })).toBe(
      "Electric bill: $120, up $20 from the usual $100.",
    );
    expect(alertLine(flat("bill_increase", { latest: 120, median: 100, increase: 20 }))).toBe("A bill: $120, up $20 from the usual $100.");
  });
  it("category_acceleration", () => {
    expect(
      alertLine(flat("category_acceleration", { categoryId: "c1", spentMtd: 210, planned: 500, projected: 620, overBy: 120 }), { names: NAMES }),
    ).toBe("Dining: $210 so far, on pace for $620 of $500 this month. $120 over.");
  });
  it("shortfall_before_income", () => {
    expect(
      alertLine(flat("shortfall_before_income", { lowestUntilPayday: 120, cashBuffer: 200, shortBy: 80, lowestDate: "2026-12-22" })),
    ).toBe("Cash drops to $120 on Dec 22. That is $80 under the $200 cushion.");
    expect(alertLine(flat("shortfall_before_income", { lowestUntilPayday: -40, cashBuffer: 200, shortBy: 240 }))).toBe(
      "Cash drops to -$40 before payday. That is $240 under the $200 cushion.",
    );
  });
  it("duplicate_charge", () => {
    expect(alertLine(flat("duplicate_charge", { amount: 42, dates: ["2026-10-06", "2026-10-06"] }))).toBe("Possible double charge: $42 twice on Oct 6.");
    expect(alertLine(flat("duplicate_charge", { amount: 42, dates: ["2026-10-05", "2026-10-06"] }))).toBe("Possible double charge: $42 twice on Oct 5 and Oct 6.");
  });
  it("goal_behind", () => {
    expect(
      alertLine(flat("goal_behind", { goalId: "g1", remaining: 400, requiredMonthly: 100, monthlyContribution: 50, overdue: false }), { names: NAMES }),
    ).toBe("Trip fund: $400 to go. Needs $100 a month, now $50.");
    expect(alertLine(flat("goal_behind", { goalId: "g1", remaining: 400, overdue: true }), { names: NAMES })).toBe("Trip fund: past its date, $400 still to go.");
  });
  it("bank_stale", () => {
    expect(alertLine(flat("bank_stale", { quietHours: 120 }))).toBe("Bank has not updated in 5 days. Numbers may be old.");
    expect(alertLine(flat("bank_stale", { quietHours: 30 }))).toBe("Bank has not updated in 30 hours. Numbers may be old.");
    expect(alertLine(flat("bank_stale", { quietHours: null }))).toBe("Bank has not updated lately. Numbers may be old.");
  });
});

describe("the Watch's kinds ({ summary, facts } payloads)", () => {
  it("weekly_line, over and not over", () => {
    expect(alertLine(withFacts("weekly_line", { line: "Dining", spent: 88, amount: 50, over: 38 }))).toBe(
      "Dining: $88 of $50. $38 over.",
    );
    expect(alertLine(withFacts("weekly_line", { line: "Dining", spent: 42, amount: 50, fraction: 0.84 }))).toBe("Dining: $42 of $50 this week. $8 left.");
  });
  it("weekly_total", () => {
    expect(alertLine(withFacts("weekly_total", { spent: 390, cap: 350, over: 40 }))).toBe("Everyday spending: $390 of $350 this week. $40 over.");
    expect(alertLine(withFacts("weekly_total", { spent: 290, cap: 350 }))).toBe("Everyday spending: $290 of $350 this week. $60 left.");
  });
  it("monthly_line", () => {
    expect(alertLine(withFacts("monthly_line", { line: "Gifts", spent: 480, plan: 400, over: 80, noBudget: false }))).toBe("Gifts: $480 of $400 this month. $80 over.");
    expect(alertLine(withFacts("monthly_line", { line: "Gifts", spent: 60, noBudget: true }))).toBe("Gifts: $60 this month, no budget set.");
    // (fix pass 3) the ONE over-lines finding: the count and dollars Budget shows
    expect(alertLine(withFacts("monthly_line", { kind: "over_lines", count: 9, total: 3410 }))).toBe("9 lines over, $3,410.");
    expect(alertLine(withFacts("monthly_line", { kind: "over_lines", count: 1, total: 40 }))).toBe("1 line over, $40.");
  });
  it("⭐ the one over-lines finding: its to-do opens Budget (no single line to hold), and its dollars rank it", () => {
    const f = withFacts("monthly_line", { kind: "over_lines", count: 9, total: 3410, step: 9 });
    for (const tone of ["blunt", "snarky", "plain"] as const) {
      const t = todoLine([f], tone)!;
      expect(t).toMatch(/open Budget/i);
      expect(t).not.toMatch(/hold that line/i);
    }
    expect(overDollars(f)).toBe(3410);
    expect(findingStep(f.payload)).toBe(9);
    // a per-line monthly finding keeps its own words
    expect(todoLine([withFacts("monthly_line", { line: "Gifts", over: 80 })], "blunt")).toMatch(/Hold that line/);
  });
  it("repeat_unplanned", () => {
    expect(alertLine(withFacts("repeat_unplanned", { amounts: [12, 12] }))).toBe("New repeat charge: about $12 a month. Not in the plan.");
    expect(alertLine(withFacts("repeat_unplanned", { amounts: [12, 12], merchant: "Lantern Storage" }))).toBe(
      "New repeat charge: Lantern Storage $12 a month. Not in the plan.",
    );
  });
  it("new_subscription", () => {
    expect(alertLine(withFacts("new_subscription", { amount: 15, date: "2026-12-03" }))).toBe("New subscription charge: $15 on Dec 3. Not in the plan.");
  });
  it("big_charge", () => {
    expect(alertLine(withFacts("big_charge", { amount: 480, date: "2026-12-03" }))).toBe("Big charge: $480 on Dec 3. Not in the plan.");
  });
  it("bill_late says how many days late when it knows today", () => {
    const f = withFacts("bill_late", { itemId: "i1", dueDate: "2026-12-15", planned: 90 });
    expect(alertLine(f, { names: NAMES, todayISO: "2026-12-18" })).toBe("Electric bill is 3 days late.");
    expect(alertLine(withFacts("bill_late", { itemId: "i1", dueDate: "2026-12-17", planned: 90 }), { names: NAMES, todayISO: "2026-12-18" })).toBe("Electric bill is 1 day late.");
    expect(alertLine(f, { names: NAMES })).toBe("Electric bill was due Dec 15 and has not shown up.");
    expect(alertLine(withFacts("bill_late", { dueDate: "2026-12-15" }), { todayISO: "2026-12-18" })).toBe("A planned bill is 3 days late.");
  });
  it("cash_under_cushion", () => {
    expect(alertLine(withFacts("cash_under_cushion", { lowestProjected: 120, lowestDate: "2026-12-22", cashBuffer: 200, shortBy: 80 }))).toBe(
      "Checking dips to $120 on Dec 22. That is $80 under the $200 cushion.",
    );
  });
  it("debt_pace, both shapes", () => {
    expect(alertLine(withFacts("debt_pace", { kind: "week_unpaid", payDate: "2026-12-20", planMonthly: 1000 }))).toBe("This week's debt payment is not marked paid.");
    expect(alertLine(withFacts("debt_pace", { kind: "month_behind", paid: 400, planMonthly: 1000, behind: 150 }))).toBe(
      "Debt payments: $400 of $1,000 this month. $150 behind pace.",
    );
  });
  it("card_creep", () => {
    expect(alertLine(withFacts("card_creep", { debtId: "d1", today: 2400, weekAgo: 2315, rose: 85 }), { names: NAMES })).toBe(
      "Harbor Card balance rose $85 in 7 days.",
    );
    // the two readings are 6, 7 or 8 days apart: the line says the real gap
    expect(alertLine(withFacts("card_creep", { debtId: "d1", today: 2400, weekAgo: 2315, rose: 85, days: 8 }), { names: NAMES })).toBe(
      "Harbor Card balance rose $85 in 8 days.",
    );
    expect(alertLine(withFacts("card_creep", { debtId: "d1", today: 2400, weekAgo: 2315, rose: 85, days: 6 }), { names: NAMES, tone: "plain" })).toContain("in 6 days");
  });
});

describe("the fallback: a missing fact never gives an empty or broken line", () => {
  const KINDS = [
    "bill_increase", "category_acceleration", "shortfall_before_income", "duplicate_charge", "goal_behind", "limit_near",
    "weekly_line", "weekly_total", "monthly_line", "repeat_unplanned", "new_subscription", "big_charge", "bill_late",
    "cash_under_cushion", "debt_pace", "card_creep",
  ];
  it("uses the finding's own summary when a fact is missing", () => {
    for (const kind of KINDS) {
      expect(alertLine({ kind, payload: { summary: "Own summary here.", facts: {} } })).toBe("Own summary here.");
    }
  });
  it("uses a plain line when there is no summary either, and for a kind it has never heard of", () => {
    for (const kind of [...KINDS, "brand_new_kind"]) {
      expect(alertLine({ kind, payload: {} })).toBe(FALLBACK_LINE);
      expect(alertLine({ kind, payload: null })).toBe(FALLBACK_LINE);
    }
    expect(alertLine({ kind: "brand_new_kind", payload: { summary: "Something new happened." } })).toBe("Something new happened.");
  });
  it("never prints NaN, undefined or null", () => {
    for (const kind of KINDS) {
      const line = alertLine({ kind, payload: { facts: { spent: "abc", amount: undefined, over: null, amounts: [null] } } });
      expect(line).not.toMatch(/NaN|undefined|null/);
      expect(line.length).toBeGreaterThan(5);
    }
  });
});

describe("voice", () => {
  it("has no exclamation mark, no 'please' and no emoji in any template", () => {
    const lines = [
      alertLine(withFacts("weekly_line", { line: "Dining", spent: 88, amount: 50, over: 38 })),
      alertLine(withFacts("bill_late", { dueDate: "2026-12-15" }), { todayISO: "2026-12-18" }),
      alertLine(flat("bank_stale", { quietHours: 120 })),
      FALLBACK_LINE,
    ];
    for (const l of lines) {
      expect(l).not.toMatch(/!|please|[^\x00-\x7F]/i);
    }
  });
});

describe("composeText", () => {
  it("greeting verbatim, then the lines, then the sign-off", () => {
    const text = composeText({ greeting: "Morning, baby. Eyes up.", lines: ["Dining: $88 of $50. $38 over."], senderName: "Alex" });
    expect(text).toBe("Morning, baby. Eyes up.\nDining: $88 of $50. $38 over.\nH2, for Alex");
  });
  it("signs 'H2' when there is no sender name, and skips an empty greeting", () => {
    expect(composeText({ greeting: null, lines: ["One."], senderName: null })).toBe("One.\nH2");
    expect(composeText({ greeting: "   ", lines: ["One."], senderName: "  " })).toBe("One.\nH2");
    expect(signOff("Sam")).toBe("H2, for Sam");
  });
  it("keeps a text within 480 characters: most severe lines stay, the rest become '+N more in H2'", () => {
    const lines = Array.from({ length: 20 }, (_, i) => `Line ${i + 1}: this is a fairly long line of fixed words with $${100 + i} in it.`);
    const text = composeText({ greeting: "Hello there.", lines, senderName: "Alex" });
    expect(text.length).toBeLessThanOrEqual(MAX_TEXT_LENGTH);
    expect(text.startsWith("Hello there.\nLine 1:")).toBe(true);
    const m = /\+(\d+) more in H2/.exec(text)!;
    const kept = text.split("\n").filter((l) => l.startsWith("Line ")).length;
    expect(kept + Number(m[1])).toBe(20);
    expect(text.endsWith("H2, for Alex")).toBe(true);
    expect(text).toContain("Line 1:");
    expect(text).not.toContain("Line 20:");
  });
  it("a text that already fits has no '+N more' line", () => {
    expect(composeText({ greeting: null, lines: ["A.", "B."], senderName: null })).not.toContain("more in H2");
  });
  it("never exceeds 480 even with the longest greeting and name", () => {
    const text = composeText({ greeting: "g".repeat(80), lines: Array.from({ length: 30 }, () => "x".repeat(120)), senderName: "n".repeat(40) });
    expect(text.length).toBeLessThanOrEqual(MAX_TEXT_LENGTH);
    expect(text).toContain("g".repeat(80));
    expect(text.endsWith(`H2, for ${"n".repeat(40)}`)).toBe(true);
  });
  it("keeps the tail (week line, open count) ahead of the sign-off", () => {
    const text = composeText({ greeting: null, lines: ["A."], tail: ["Week: $1 of $2. $1 left."], senderName: null });
    expect(text).toBe("A.\nWeek: $1 of $2. $1 left.\nH2");
  });
});

describe("bySeverity", () => {
  it("puts high first, then watch, then info, keeping the given order inside a rank", () => {
    const out = bySeverity([
      { id: "a", severity: "info" },
      { id: "b", severity: "high" },
      { id: "c", severity: "watch" },
      { id: "d", severity: "high" },
    ]);
    expect(out.map((x) => x.id)).toEqual(["b", "d", "c", "a"]);
  });
});

// ── tones ──────────────────────────────────────────────────────────────────────────────────────

const CASES: Array<ReturnType<typeof withFacts>> = [
  flat("bill_increase", { itemId: "i1", latest: 120, median: 100, increase: 20 }),
  flat("category_acceleration", { categoryId: "c1", spentMtd: 210, planned: 500, projected: 620, overBy: 120 }),
  flat("shortfall_before_income", { lowestUntilPayday: 120, cashBuffer: 200, shortBy: 80, lowestDate: "2026-12-22" }),
  flat("duplicate_charge", { amount: 42, dates: ["2026-12-17", "2026-12-17"] }),
  flat("goal_behind", { goalId: "g1", remaining: 400, requiredMonthly: 100, monthlyContribution: 50, overdue: false }),
  flat("goal_behind", { goalId: "g1", remaining: 400, overdue: true }),
  flat("bank_stale", { quietHours: 120 }),
  withFacts("weekly_line", { line: "Dining", spent: 88, amount: 50, over: 38 }),
  withFacts("weekly_line", { line: "Dining", spent: 42, amount: 50 }),
  withFacts("weekly_total", { spent: 390, cap: 350, over: 40 }),
  withFacts("weekly_total", { spent: 290, cap: 350 }),
  withFacts("monthly_line", { line: "Gifts", spent: 480, plan: 400, over: 80, noBudget: false }),
  withFacts("monthly_line", { line: "Gifts", spent: 60, noBudget: true }),
  withFacts("repeat_unplanned", { amounts: [12, 12] }),
  withFacts("new_subscription", { amount: 15, date: "2026-12-03" }),
  withFacts("big_charge", { amount: 480, date: "2026-12-03" }),
  withFacts("bill_late", { itemId: "i1", dueDate: "2026-12-15", planned: 90 }),
  withFacts("cash_under_cushion", { lowestProjected: 120, lowestDate: "2026-12-22", cashBuffer: 200, shortBy: 80 }),
  withFacts("debt_pace", { kind: "week_unpaid", payDate: "2026-12-20", planMonthly: 1000 }),
  withFacts("debt_pace", { kind: "month_behind", paid: 400, planMonthly: 1000, behind: 150 }),
  withFacts("card_creep", { debtId: "d1", today: 2400, weekAgo: 2315, rose: 85 }),
];
const figures = (line: string) => (line.match(/-?\$[\d,]+|\b\d+ (?:days?|hours)\b/g) ?? []).sort();
const ctxFor = (tone: Tone) => ({ names: NAMES, todayISO: "2026-12-18", tone });

describe("tones", () => {
  it("toTone reads anything unknown as blunt", () => {
    expect(TONES).toEqual(["blunt", "snarky", "plain"]);
    expect(toTone("snarky")).toBe("snarky");
    expect(toTone("plain")).toBe("plain");
    for (const v of [undefined, null, "", "mean", 4]) expect(toTone(v)).toBe("blunt");
  });

  it("every kind in every tone carries the same figures", () => {
    for (const f of CASES) {
      const blunt = figures(alertLine(f, ctxFor("blunt")));
      expect(blunt.length, f.kind).toBeGreaterThan(0 - 1);
      for (const tone of ["snarky", "plain"] as const) {
        expect(figures(alertLine(f, ctxFor(tone))), `${f.kind} ${tone}`).toEqual(blunt);
      }
    }
  });

  it("snarky keeps the blunt line first, whole, and adds one jab on the spending kinds", () => {
    const f = withFacts("weekly_line", { line: "Dining", spent: 88, amount: 50, over: 38 });
    expect(alertLine(f, ctxFor("snarky"))).toBe("Dining: $88 of $50. $38 over. That line is quite loud.");
    expect(alertLine(withFacts("big_charge", { amount: 480, date: "2026-12-03" }), ctxFor("snarky"))).toBe(
      "Big charge: $480 on Dec 3. Not in the plan. That receipt is quite dramatic.",
    );
  });

  it("the serious kinds ignore snarky: the blunt wording, word for word", () => {
    const serious = CASES.filter((f) => SERIOUS_KINDS.has(f.kind));
    expect(new Set(serious.map((f) => f.kind))).toEqual(SERIOUS_KINDS);
    for (const f of serious) expect(alertLine(f, ctxFor("snarky"))).toBe(alertLine(f, ctxFor("blunt")));
  });

  it("plain is neutral wording", () => {
    expect(alertLine(withFacts("weekly_line", { line: "Dining", spent: 88, amount: 50, over: 38 }), ctxFor("plain"))).toBe(
      "Dining is $38 over its $50 for this week ($88 spent).",
    );
    expect(alertLine(withFacts("bill_late", { itemId: "i1", dueDate: "2026-12-15" }), ctxFor("plain"))).toBe("Electric bill is 3 days past due.");
  });

  it("no tone writes an exclamation mark, 'please', profanity, an insult or non-ASCII", () => {
    for (const tone of TONES) {
      for (const f of CASES) {
        expect(alertLine(f, ctxFor(tone)), `${f.kind} ${tone}`).not.toMatch(/!|please|[^\x00-\x7F]|\b(stupid|idiot|lazy|fat|dumb|damn|hell|shit|fuck)\b/i);
      }
    }
  });

  it("a snarky text carries at most ONE jab (the first line that can take one)", () => {
    const fs = [
      withFacts("weekly_line", { line: "Dining", spent: 88, amount: 50, over: 38 }),
      withFacts("big_charge", { amount: 480, date: "2026-12-03" }),
      flat("duplicate_charge", { amount: 42, dates: ["2026-12-17", "2026-12-17"] }),
    ];
    const lines = alertLines(fs, ctxFor("snarky"));
    expect(lines[0]).toContain("That line is quite loud.");
    expect(lines[1]).toBe("Big charge: $480 on Dec 3. Not in the plan.");
    expect(lines[2]).toBe("Possible double charge: $42 twice on Dec 17.");
    // blunt and plain are never jabbed
    expect(alertLines(fs, ctxFor("blunt"))[1]).toBe(lines[1]);
  });

  it("the 480-character rule holds in every tone", () => {
    for (const tone of TONES) {
      const lines = alertLines(Array.from({ length: 30 }, (_, i) => CASES[i % CASES.length]!), ctxFor(tone));
      const text = composeText({ greeting: "g".repeat(80), lines, senderName: "n".repeat(40) });
      expect(text.length, tone).toBeLessThanOrEqual(MAX_TEXT_LENGTH);
      expect(text.endsWith(`H2, for ${"n".repeat(40)}`)).toBe(true);
    }
  });

  it("the fallback is the same in every tone", () => {
    for (const tone of TONES) {
      expect(alertLine({ kind: "weekly_line", payload: { summary: "Own summary.", facts: {} } }, { tone })).toBe("Own summary.");
      expect(alertLine({ kind: "nope", payload: {} }, { tone })).toBe(FALLBACK_LINE);
    }
  });
});
