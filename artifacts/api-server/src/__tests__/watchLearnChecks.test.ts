// (Watch W3) The learned checks as pure functions: each just under / at / over its threshold, its stable dedupe key,
// the reason it skips on thin history, and the learning rules (expected, lowered, protected). Invented household
// "Cedar Hollow"; every figure and merchant is made up.

import { describe, it, expect } from "vitest";
import { runWatchChecks, WATCH_CHECKS, dropSharedHeadsUp } from "../monitor/detectors";
import { detectPaceAhead, PACE_MIN_SHARE } from "../monitor/detectors/paceAhead";
import { detectBigCharge, judgeCharge } from "../monitor/detectors/bigCharge";
import { detectPriceCreep } from "../monitor/detectors/priceCreep";
import { detectRenewalAhead } from "../monitor/detectors/renewalAhead";
import { detectLineHabit } from "../monitor/detectors/lineHabit";
import { detectCategoryTrend } from "../monitor/detectors/categoryTrend";
import { detectFeesInterest } from "../monitor/detectors/feesInterest";
import { applyLearning, expectedKeyOf, isProtected, lowerOneStep, ruleCovers, type ExpectedRule } from "../monitor/learn/expected";
import { shortHash } from "../monitor/hash";
import type { Finding, LearnedFacts, MerchantBaseline, MonitorFacts, WatchFacts } from "../monitor/types";
import { calmFacts } from "./_helpers/monitorFacts";

const TODAY = "2026-12-16"; // a Wednesday; its week runs 12-13 to 12-19

function watch(over: Partial<WatchFacts> = {}): WatchFacts {
  return {
    bank: { bankToday: 2400, dataAsOf: "2026-12-16T15:00:00.000Z", lowestProjected: 1800, lowestDate: "2026-12-20", cashBuffer: 500 },
    week: { start: "2026-12-13", end: "2026-12-19", lines: null, weeklyAmount: null },
    monthLines: [],
    weeklyCategoryIds: [],
    lateItems: [],
    charges: [],
    avalanche: null,
    debtTotal: null,
    budgetedCategoryIds: [],
    plannedItems: [],
    plannedTxnIds: [],
    plannedSignatures: [],
    subscriptionCategoryIds: [],
    answeredRepeatHashes: [],
    subscriptionFirstSeen: [],
    debt: { weekly: false, nextWeek: null, missedWeek: null },
    snapshots: { days: 0, cards: [] },
    ...over,
  };
}
function learned(over: Partial<LearnedFacts> = {}): LearnedFacts {
  return { hasBaselines: true, historyMonths: 12, firstDate: "2025-12-01", merchants: {}, categories: {}, lines: {}, yearly: [], openKeys: [], debtPostings: [], debtFeedExists: true, ...over };
}
function facts(w: Partial<WatchFacts> | null, l: Partial<LearnedFacts> | null, over: Partial<MonitorFacts> = {}): MonitorFacts {
  return calmFacts({
    todayISO: TODAY,
    month: { start: "2026-12-01", end: "2026-12-31", daysInMonth: 31, dayOfMonth: 16, daysLeft: 15 },
    weekStart: "2026-12-13",
    ...(w ? { watch: watch(w) } : {}),
    ...(l ? { learned: learned(l) } : {}),
    ...over,
  });
}
const asFindings = (r: ReturnType<typeof detectPaceAhead>): Finding[] => {
  if (!Array.isArray(r)) throw new Error(`skipped: ${r.skipped}`);
  return r;
};
const merchant = (sig: string, amounts: number[], over: Partial<MerchantBaseline> = {}): MerchantBaseline => ({
  hash: shortHash(sig),
  count: amounts.length,
  median: 0,
  p90: 0,
  gapDays: 7,
  lastAmount: amounts[0]!,
  lastDate: "2026-12-10",
  monthsCharged: 3,
  categoryId: "cat-x",
  charges: amounts.map((a, i) => ({ id: `${sig}-${i}`, date: `2026-12-${String(10 - i).padStart(2, "0")}`, amount: a })),
  ...over,
});

describe("every learned check without its inputs", () => {
  it("skips with a reason: no watch facts, no learned facts, nothing learned yet", () => {
    for (const c of WATCH_CHECKS.filter((x) => ["pace_ahead", "price_creep", "renewal_ahead", "line_habit", "category_trend", "fees_interest"].includes(x.kind))) {
      expect(c.run(facts(null, null)), c.kind).toEqual({ skipped: "the watch facts were not loaded" });
      const week = { week: { start: "2026-12-13", end: "2026-12-19", weeklyAmount: 100, lines: [{ categoryId: "c", name: "L", amount: 100, spent: 10 }] } };
      expect(c.run(facts(week, null)), c.kind).toEqual({ skipped: "the learned facts were not loaded" });
      const r = c.run(facts(week, { hasBaselines: false }));
      expect(r, c.kind).toEqual({ skipped: "H2 has not learned this household yet (no baselines stored)" });
    }
  });
});

describe("pace_ahead", () => {
  const SHAPE = [0, 0.1, 0.3, 0.4, 0.5, 0.8, 1]; // Wednesday (3) usual share 0.4
  const line = (spent: number, amount = 100) => ({ categoryId: "c-a", name: "Line A", amount, spent });
  const run = (spent: number, l: Partial<LearnedFacts> = {}, amount = 100) =>
    asFindings(
      detectPaceAhead(
        facts(
          { week: { start: "2026-12-13", end: "2026-12-19", weeklyAmount: amount, lines: [line(spent, amount)] } },
          { lines: { "c-a": { categoryId: "c-a", shares: SHAPE, shapeWeeks: 8, overWeeks: 0, habitWeeks: 6, avgOvershoot: 0, plan: amount } }, ...l },
        ),
      ),
    );

  it("pins 110%: a projection of $109.99 is quiet, $110 fires", () => {
    // projected = spent / 0.4: spent 43.99 -> 109.975 -> 10998 cents (rounded) <110; 44 -> 110
    expect(run(43.99)).toEqual([]);
    const f = run(44);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "pace_ahead", severity: "watch", confidence: "estimate", dedupeKey: "pace_ahead:c-a:2026-12-13" });
    expect(f[0]!.payload.facts).toMatchObject({ spent: 44, amount: 100, usualShare: 0.4, projected: 110, weeksUsed: 8, runsOutDay: 6 });
    expect(f[0]!.payload.summary).toBe("Line A: $44 spent of $100; at your usual pace the week ends near $110 and it runs out Saturday.");
  });

  it("is the shape that decides: the same $60 so far is fine on a front-loaded week and trouble on a back-loaded one", () => {
    const front = [0.4, 0.7, 0.8, 0.9, 0.95, 1, 1].map((x) => x); // Wednesday 0.9
    expect(run(60, { lines: { "c-a": { categoryId: "c-a", shares: front, shapeWeeks: 8, overWeeks: 0, habitWeeks: 6, avgOvershoot: 0, plan: 100 } } })).toEqual([]);
    expect(run(60)).toHaveLength(1);
  });

  it("never fires for a line already over (weekly_line speaks), at exactly the amount, or with nothing spent", () => {
    expect(run(100.01)).toEqual([]);
    expect(run(0)).toEqual([]);
  });

  it("needs a shape: fewer than 4 full weeks skips; a day under the 20% share is left alone", () => {
    const thin = detectPaceAhead(facts({ week: { start: "2026-12-13", end: "2026-12-19", weeklyAmount: 100, lines: [line(60)] } }, { lines: { "c-a": { categoryId: "c-a", shares: null, shapeWeeks: 3, overWeeks: 0, habitWeeks: 3, avgOvershoot: 0, plan: 100 } } }));
    expect(thin).toEqual({ skipped: "fewer than 4 full weeks of history for every weekly line" });
    expect(PACE_MIN_SHARE).toBe(0.2);
    expect(run(60, { lines: { "c-a": { categoryId: "c-a", shares: [0, 0.1, 0.15, 0.19, 0.5, 0.8, 1], shapeWeeks: 8, overWeeks: 0, habitWeeks: 6, avgOvershoot: 0, plan: 100 } } })).toEqual([]);
  });

  it("is quiet on Saturday (the week is over)", () => {
    const sat = facts({ week: { start: "2026-12-13", end: "2026-12-19", weeklyAmount: 100, lines: [line(60)] } }, { lines: { "c-a": { categoryId: "c-a", shares: SHAPE, shapeWeeks: 8, overWeeks: 0, habitWeeks: 6, avgOvershoot: 0, plan: 100 } } }, { todayISO: "2026-12-19" });
    expect(detectPaceAhead(sat)).toEqual([]);
  });

  it("⭐ one open finding per line per week: it yields to any open weekly_line, and to a heads-up that fires this run", () => {
    // a weekly_line finding (one key per line and week) is already open for this line and week
    expect(run(60, { openKeys: ["weekly_line:c-a:2026-12-13"] })).toEqual([]);
    // 85% spent: the heads-up fires this run and pace_ahead is not open -> the heads-up owns the line
    expect(run(85)).toEqual([]);
    // pace_ahead already open: it stays, and `dropSharedHeadsUp` removes the step-0 heads-up of the same line and week
    const f = run(85, { openKeys: ["pace_ahead:c-a:2026-12-13"] });
    expect(f).toHaveLength(1);
    const step0: Finding = { kind: "weekly_line", dedupeKey: "weekly_line:c-a:2026-12-13", severity: "watch", confidence: "confirmed", payload: { summary: "x", facts: { categoryId: "c-a", weekStart: "2026-12-13", step: 0 } } };
    const other: Finding = { ...step0, dedupeKey: "weekly_line:c-b:2026-12-13", payload: { summary: "y", facts: { categoryId: "c-b", weekStart: "2026-12-13", step: 0 } } };
    const over: Finding = { ...step0, severity: "high", payload: { summary: "z", facts: { categoryId: "c-a", weekStart: "2026-12-13", step: 1 } } };
    expect(dropSharedHeadsUp([...f, step0, other]).map((x) => x.dedupeKey).sort()).toEqual(["pace_ahead:c-a:2026-12-13", "weekly_line:c-b:2026-12-13"]);
    // once the line is over, weekly_line step 1 is created, never dropped (and pace_ahead stops firing, so it closes)
    expect(dropSharedHeadsUp([...f, over]).map((x) => x.dedupeKey).sort()).toEqual(["pace_ahead:c-a:2026-12-13", "weekly_line:c-a:2026-12-13"]);
    expect(run(105, { openKeys: ["pace_ahead:c-a:2026-12-13"] })).toEqual([]);
  });

  it("runWatchChecks applies the drop and records the check as ran", () => {
    const f = facts(
      { week: { start: "2026-12-13", end: "2026-12-19", weeklyAmount: 100, lines: [line(85)] } },
      { openKeys: ["pace_ahead:c-a:2026-12-13"], lines: { "c-a": { categoryId: "c-a", shares: SHAPE, shapeWeeks: 8, overWeeks: 0, habitWeeks: 6, avgOvershoot: 0, plan: 100 } } },
    );
    const r = runWatchChecks(f);
    const keys = r.findings.map((x) => x.dedupeKey);
    expect(keys).toContain("pace_ahead:c-a:2026-12-13");
    expect(keys).not.toContain("weekly_line:c-a:2026-12-13");
    expect(r.detail.pace_ahead).toMatchObject({ status: "ran", found: 1 });
  });
});

describe("big_charge, learned", () => {
  const sig = "cedar pharmacy";
  const charge = (spend: number, over: Record<string, unknown> = {}) => ({ id: "t-now", date: "2026-12-15", spend, signature: sig, categoryId: "cat-x", ...over });
  const run = (spend: number, l: Partial<LearnedFacts> | null, c: Record<string, unknown> = {}) =>
    asFindings(detectBigCharge(facts({ charges: [charge(spend, c)] }, l)));
  const store = (amounts: number[], selfIn = false) => {
    const m = merchant(sig, amounts, { count: amounts.length });
    const s = [...amounts].sort((a, b) => a - b);
    m.median = s[Math.floor(s.length / 2)]!;
    m.p90 = s[s.length - 1]!;
    if (selfIn) m.charges.push({ id: "t-now", date: "2026-12-15", amount: 0 });
    return m;
  };

  it("no baseline: a $100+ charge inside a budgeted line is left to the line check; outside every line it fires", () => {
    expect(asFindings(detectBigCharge(facts({ charges: [charge(150)], budgetedCategoryIds: ["cat-x"] }, null)))).toEqual([]);
    expect(asFindings(detectBigCharge(facts({ charges: [charge(150)], budgetedCategoryIds: ["cat-y"] }, null)))).toHaveLength(1);
  });

  it("with no baseline at all it is the flat $100: $99.99 quiet, $100 fires (W1's rule, unchanged)", () => {
    expect(run(99.99, null)).toEqual([]);
    const f = run(100, null);
    expect(f).toHaveLength(1);
    expect(f[0]!.payload.summary).toBe("A charge of $100 on Dec 15 is not in any budget line.");
    expect(f[0]!.payload.facts).toMatchObject({ basis: "flat", amount: 100 });
  });

  it("a merchant with 3 or more charges: must pass its p90 AND be $40 over its median", () => {
    const m = store([20, 22, 25, 28, 30]); // median 25, p90 (max here) 30
    const L = { merchants: { [shortHash(sig)]: m } };
    expect(run(64.99, L)).toEqual([]); // 39.99 over the median
    const f = run(65, L); // exactly $40 over
    expect(f).toHaveLength(1);
    expect(f[0]!.payload.facts).toMatchObject({ basis: "merchant", usual: 25, p90: 30, sample: 5, merchantHash: shortHash(sig) });
    expect(f[0]!.payload.summary).toBe("A charge of $65 on Dec 15 is well above this store's usual $25.");
  });

  it("the learned rule beats the flat one both ways: a $120 charge at a $115 store is normal; a $75 one at a $25 store is not", () => {
    const dear = store([110, 112, 115, 118, 120]);
    expect(run(125, { merchants: { [shortHash(sig)]: dear } })).toEqual([]); // flat $100 would have fired
    expect(run(75, { merchants: { [shortHash(sig)]: store([20, 22, 25, 28, 30]) } })).toHaveLength(1); // flat $100 would not
  });

  it("the charge is left out of the sample it is judged against", () => {
    const amounts = [20, 22, 25, 28, 30];
    // stored baseline already counts today's $90 charge among its 6
    const m = merchant(sig, [...amounts, 90], { count: 6 });
    m.charges = [{ id: "t-now", date: "2026-12-15", amount: 90 }, ...amounts.map((a, i) => ({ id: `o-${i}`, date: `2026-12-0${i + 1}`, amount: a }))];
    m.median = 26.5;
    m.p90 = 65; // pulled up by itself
    const f = run(90, { merchants: { [shortHash(sig)]: m } });
    expect(f).toHaveLength(1);
    expect(f[0]!.payload.facts).toMatchObject({ basis: "merchant", usual: 25, p90: 29.2, sample: 5 });
  });

  it("a merchant with fewer than 3 charges is judged on its category's weekly p90 and $40", () => {
    const cats = { "cat-x": { categoryId: "cat-x", weekly: { median: 30, p75: 45, p90: 60, weeks: 8 }, monthly: null } };
    const m = store([20, 22]);
    const L = { categories: cats, merchants: { [shortHash(sig)]: m } };
    expect(run(60, L)).toEqual([]); // not above p90
    expect(run(60.01, L)).toHaveLength(1);
    const f = run(60.01, L);
    expect(f[0]!.payload.facts).toMatchObject({ basis: "category", p90: 60, weeks: 8 });
    // under $40 is never big, whatever the category's p90
    const small = { "cat-x": { categoryId: "cat-x", weekly: { median: 5, p75: 8, p90: 10, weeks: 8 }, monthly: null } };
    expect(run(39.99, { categories: small })).toEqual([]);
    expect(run(40, { categories: small })).toHaveLength(1);
  });

  it("falls back to the flat $100 when neither the merchant nor its category is known", () => {
    expect(run(99.99, { categories: {} })).toEqual([]);
    expect(run(100, { categories: {} })).toHaveLength(1);
    expect(judgeCharge(facts({}, { categories: {} }), { id: "x", spend: 50, signature: sig, categoryId: null }).big).toBe(false);
  });

  it("keeps the dedupe key, the 3-day window and the plan skip", () => {
    expect(run(500, null)[0]!.dedupeKey).toBe("big_charge:t-now");
    expect(run(500, null, { date: "2026-12-12" })).toEqual([]);
    expect(asFindings(detectBigCharge(facts({ charges: [charge(500)], plannedTxnIds: ["t-now"] }, null)))).toEqual([]);
  });
});

describe("price_creep", () => {
  const sig = "cedar gym";
  const hash = shortHash(sig);
  // Charges newest first, `gap` days apart, the newest on 2026-12-10.
  const series = (amounts: number[], gap: number) => {
    const day0 = Date.parse("2026-12-10T00:00:00Z");
    return amounts.map((a, i) => ({ id: `${sig}-${i}`, date: new Date(day0 - i * gap * 86_400_000).toISOString().slice(0, 10), amount: a }));
  };
  const withCharges = (amounts: number[], gap: number, over: Partial<MerchantBaseline> = {}): MerchantBaseline =>
    ({ ...merchant(sig, amounts, { monthsCharged: 3, ...over }), charges: series(amounts, gap) });
  const run = (latest: number, previous: number[], gap = 30, over: Partial<WatchFacts> = {}) =>
    detectPriceCreep(facts({ ...over }, { merchants: { [hash]: withCharges([latest, ...previous], gap) } }));

  it("pins 8% and $1 on a steady monthly price: 7.95% is quiet; 8% and under $1 is quiet; 8% and $1 fires", () => {
    expect(run(21.59, [20, 20, 20, 20])).toEqual([]); // 7.95%
    expect(run(9.99, [9.25, 9.25, 9.25, 9.25])).toEqual([]); // 8% but 74 cents
    const f = asFindings(run(21.6, [20, 20, 20, 20])); // exactly 8%, $1.60
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "price_creep", severity: "watch", dedupeKey: `price_creep:${hash}:2160` });
    expect(f[0]!.payload.facts).toMatchObject({ amount: 21.6, usual: 20, rise: 1.6, previousCharges: 4, merchantHash: hash });
  });

  it("a fixed $15 monthly charge that comes in at $18 raises one; so does a fixed yearly charge that rises", () => {
    const m = asFindings(run(18, [15, 15, 15]));
    expect(m).toHaveLength(1);
    expect(m[0]!.payload.summary).toBe("A steady charge came in at $18, up $3 on its usual $15.");
    const yearly = asFindings(run(70, [60, 60, 60], 365));
    expect(yearly).toHaveLength(1);
    expect(asFindings(run(18, [15, 15, 15], 7))).toHaveLength(1); // weekly
  });

  it("a store with only two stable charges raises nothing (3 previous are needed)", () => {
    const r = run(18, [15, 15]);
    expect(Array.isArray(r) ? r : []).toEqual([]); // skipped, or an empty list: never a finding
  });

  it("a basket is not a price: variable stores raise nothing (fuel, grocer, online order, home goods, coffee, market)", () => {
    // [latest, ...previous], newest first; each store's own made-up history, irregular amounts and spacing
    const stores: Array<[number[], number]> = [
      [[63, 45, 38, 52, 41], 9],
      [[124, 118, 96, 110, 120], 7],
      [[118, 70, 64, 75, 66], 11],
      [[119, 83, 61, 95, 80], 13],
      [[9, 7, 6, 8, 7], 3],
      [[89, 64, 71, 55, 66], 6],
    ];
    for (const [amounts, gap] of stores) expect(run(amounts[0]!, amounts.slice(1), gap), amounts.join(",")).toEqual([]);
    // the same steady amounts at irregular spacing are not a subscription either
    const irregular = withCharges([18, 15, 15, 15], 30);
    irregular.charges[1]!.date = "2026-12-01";
    expect(detectPriceCreep(facts({}, { merchants: { [hash]: irregular } }))).toEqual([]);
  });

  it("compares the median of the previous 3 to 6 (not the mean) and ignores older ones", () => {
    expect(asFindings(run(22, [20, 20, 20, 20, 20, 20, 500]))).toHaveLength(1); // a 7th, older, charge is ignored
    expect(run(30, [20, 20, 20, 20, 90, 10])).toEqual([]); // not one price
  });

  it("leaves planned bills (bill_increase's) alone, and old charges", () => {
    expect(run(30, [20, 20, 20, 20], 30, { plannedSignatures: [sig] })).toEqual([]);
    const old = withCharges([30, 20, 20, 20, 20], 30);
    old.charges = old.charges.map((c) => ({ ...c, date: `${c.date.slice(0, 4)}-0${Number(c.date.slice(5, 7)) % 10}-${c.date.slice(8)}` }));
    old.charges[0]!.date = "2026-10-01";
    expect(detectPriceCreep(facts({}, { merchants: { [hash]: old } }))).toEqual([]);
  });

  it("uses a newer charge from the hourly read as the latest", () => {
    const base = withCharges([15, 15, 15, 15], 30);
    base.charges = base.charges.map((c, i) => ({ ...c, date: ["2026-11-14", "2026-10-15", "2026-09-15", "2026-08-16"][i]! }));
    const f = asFindings(detectPriceCreep(facts({ charges: [{ id: "new", date: "2026-12-14", spend: 18, signature: sig, categoryId: null }] }, { merchants: { [hash]: base } })));
    expect(f).toHaveLength(1);
    expect(f[0]!.payload.facts).toMatchObject({ amount: 18, txnIds: ["new"] });
  });

  it("skips when no store has enough charges", () => {
    expect(detectPriceCreep(facts({}, { merchants: {} }))).toEqual({ skipped: "no store has enough charges to judge a steady price yet" });
  });
});

describe("renewal_ahead", () => {
  const y = (date: string, over: Record<string, unknown> = {}) => ({ hash: "abc1234567", date, amount: 59.99, txnId: "t-year", categoryId: "cat-s", ...over });
  const run = (yearly: ReturnType<typeof y>[], l: Partial<LearnedFacts> = {}, w: Partial<WatchFacts> = {}) => detectRenewalAhead(facts(w, { yearly, ...l }));

  it("fires when 12 months after the one charge falls in the next 14 days: edges 12-16 and 12-30 are in, 12-15 and 12-31 are out", () => {
    for (const [d, n] of [["2025-12-16", 1], ["2025-12-30", 1], ["2025-12-15", 0], ["2025-12-31", 0]] as const) {
      expect(asFindings(run([y(d)])), d).toHaveLength(n);
    }
    const f = asFindings(run([y("2025-12-28")]));
    expect(f[0]).toMatchObject({ kind: "renewal_ahead", severity: "info", dedupeKey: "renewal_ahead:abc1234567:2026-12-28" });
    expect(f[0]!.payload.summary).toBe("A charge from Dec 28 likely renews around Dec 28, about $60.");
    expect(f[0]!.payload.facts).toMatchObject({ amount: 59.99, renewsOn: "2026-12-28" });
  });

  it("skips when stored history is shorter than 11 months, and leaves covered, planned and since-charged merchants alone", () => {
    expect(run([y("2025-12-28")], { historyMonths: 10 })).toEqual({ skipped: "stored history is shorter than 11 months" });
    expect(asFindings(run([y("2025-12-28")], { historyMonths: 11 }))).toHaveLength(1);
    expect(asFindings(run([y("2025-12-28", { hash: shortHash("cedar zoo") })], {}, { plannedSignatures: ["cedar zoo"] }))).toEqual([]);
    expect(asFindings(run([y("2025-12-28")], {}, { plannedTxnIds: ["t-year"] }))).toEqual([]);
    expect(asFindings(run([y("2025-12-28")], { merchants: { abc1234567: merchant("x", [5, 5, 5]) } }))).toEqual([]);
  });
});

describe("line_habit", () => {
  const run = (overWeeks: number, habitWeeks = 8, plan = 40, linePlan = 40) =>
    detectLineHabit(
      facts(
        { week: { start: "2026-12-13", end: "2026-12-19", weeklyAmount: 40, lines: [{ categoryId: "c-a", name: "Line A", amount: linePlan, spent: 0 }] } },
        { lines: { "c-a": { categoryId: "c-a", shares: null, shapeWeeks: 0, overWeeks, habitWeeks, avgOvershoot: 12.5, plan } } },
      ),
    );

  it("pins 5 of 8: 4 is quiet, 5 fires, once a month", () => {
    expect(asFindings(run(4))).toEqual([]);
    const f = asFindings(run(5));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "line_habit", severity: "watch", dedupeKey: "line_habit:c-a:2026-12" });
    expect(f[0]!.payload.summary).toBe("Line A ended over in 5 of the last 8 weeks, by about $13 on average.");
    expect(f[0]!.payload.facts).toMatchObject({ overWeeks: 5, weeks: 8, avgOvershoot: 12.5 });
  });

  it("skips under 8 full weeks, and waits when the line's amount changed since the pass", () => {
    expect(run(5, 7)).toEqual({ skipped: "fewer than 8 full weeks of history" });
    expect(asFindings(run(6, 8, 40, 45))).toEqual([]);
  });
});

describe("category_trend", () => {
  const months = (a: number[]) => a.map((total, i) => ({ month: `2026-0${i + 6}`.slice(0, 7), total }));
  const run = (totals: number[], bill = false) =>
    detectCategoryTrend(
      facts(
        { monthLines: [{ categoryId: "c-f", categoryName: "Fuel", plannedAmount: "0", actualAmount: "0", kind: "expense" }] },
        { categories: { "c-f": { categoryId: "c-f", weekly: null, monthly: { median: 0, months: months(totals) } } } },
        { categories: bill ? [{ categoryId: "c-f", spentMtd: 0, planned: 0, trailingMonthlyAvg: null, isBillCategory: true }] : [] },
      ),
    );

  it("pins 20% and $25: 19.9% quiet; 20% under $25 quiet; 20% and $25 fires", () => {
    expect(asFindings(run([100, 100, 100, 119.9, 119.9, 119.9]))).toEqual([]);
    expect(asFindings(run([100, 100, 100, 120, 120, 120]))).toEqual([]); // $20 only
    const f = asFindings(run([125, 125, 125, 150, 150, 150])); // 20% and $25
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "category_trend", severity: "info", dedupeKey: "category_trend:c-f:2026-12" });
    expect(f[0]!.payload.facts).toMatchObject({ recentMedian: 150, beforeMedian: 125, rise: 25 });
    expect(f[0]!.payload.summary).toBe("Fuel has crept up: about $150 a month lately, from $125 before.");
  });

  it("uses the medians (one odd month does not move it), skips under 6 full months, leaves bill categories to bill_increase", () => {
    expect(asFindings(run([100, 100, 100, 100, 100, 400]))).toEqual([]);
    expect(run([100, 100, 100, 140, 140])).toEqual({ skipped: "fewer than 6 full months of history" });
    expect(asFindings(run([100, 100, 100, 140, 140, 140], true))).toEqual([]);
  });
});

describe("fees_interest", () => {
  const post = (over: Record<string, unknown> = {}) => ({ debtId: "d-1", name: "Harbor Card", asOf: "2026-12-16", interest: 0, fees: 0, ...over });
  const run = (p: ReturnType<typeof post>[], l: Partial<LearnedFacts> = {}) => detectFeesInterest(facts({}, { debtPostings: p, ...l }));

  it("a fee is watch, interest is info; one finding per kind per day per debt", () => {
    const f = asFindings(run([post({ fees: 35, interest: 14.2 })]));
    expect(f.map((x) => [x.dedupeKey, x.severity]).sort()).toEqual([
      ["fees_interest:d-1:2026-12-16:fee", "watch"],
      ["fees_interest:d-1:2026-12-16:interest", "info"],
    ]);
    expect(f.find((x) => x.severity === "watch")!.payload.summary).toBe("Harbor Card: a fee of $35 posted on Dec 16.");
    expect(f.find((x) => x.severity === "info")!.payload.facts).toMatchObject({ interest: 14.2, amount: 14.2 });
  });

  it("only what is new since yesterday; nothing posted is nothing raised", () => {
    expect(asFindings(run([post({ fees: 35, asOf: "2026-12-14" })]))).toEqual([]);
    expect(asFindings(run([post({ fees: 35, asOf: "2026-12-15" })]))).toHaveLength(1);
    expect(asFindings(run([]))).toEqual([]);
  });

  it("skips when no debt has a feed that records interest or fees (a 0 there means not recorded)", () => {
    expect(run([post({ fees: 35 })], { debtFeedExists: false })).toEqual({ skipped: "no debt has a feed that records interest or fees" });
  });
});

describe("plain dates in every learned kind", () => {
  it("no summary of the six W3 kinds or the learned big_charge carries an ISO date (ISO stays in facts)", () => {
    const sig = "cedar zoo";
    const f = facts(
      {
        week: { start: "2026-12-13", end: "2026-12-19", weeklyAmount: 100, lines: [{ categoryId: "c-a", name: "Line A", amount: 100, spent: 50 }] },
        charges: [{ id: "t-now", date: "2026-12-15", spend: 90, signature: sig, categoryId: "cat-x" }],
      },
      {
        merchants: { [shortHash(sig)]: merchant(sig, [20, 22, 25, 21]) },
        yearly: [{ hash: "abc1234567", date: "2025-12-28", amount: 59.99, txnId: "t-year", categoryId: "cat-s" }],
        debtPostings: [{ debtId: "d-1", name: "Harbor Card", asOf: "2026-12-16", interest: 14.2, fees: 35 }],
        lines: { "c-a": { categoryId: "c-a", shares: [0, 0.1, 0.2, 0.3, 0.5, 0.8, 1], shapeWeeks: 8, overWeeks: 6, habitWeeks: 8, avgOvershoot: 12, plan: 100 } },
      },
    );
    const r = runWatchChecks(f);
    const mine = r.findings.filter((x) => ["big_charge", "pace_ahead", "renewal_ahead", "fees_interest", "line_habit", "price_creep", "category_trend"].includes(x.kind));
    expect(mine.map((x) => x.kind)).toEqual(expect.arrayContaining(["big_charge", "renewal_ahead", "fees_interest", "line_habit"]));
    for (const x of mine) expect(String(x.payload.summary), x.kind).not.toMatch(/\d{4}-\d{2}/);
  });
});

describe("learning from answers", () => {
  const big = (amount: number, hash = "h-store"): Finding => ({
    kind: "big_charge",
    dedupeKey: `big_charge:${amount}-${hash}`,
    severity: "watch",
    confidence: "confirmed",
    payload: { summary: "s", facts: { merchantHash: hash, amount, txnIds: ["t"] } },
  });
  const rule = (over: Partial<ExpectedRule> = {}): ExpectedRule => ({ kind: "big_charge", key: "h-store", amountCents: 12000, tolerance: 0.1, ...over });

  it("the key is the store's hash, else the line or card; the amount is kept for charge kinds only", () => {
    expect(expectedKeyOf(big(120))).toEqual({ key: "h-store", amountCents: 12000 });
    expect(expectedKeyOf({ kind: "weekly_line", payload: { facts: { categoryId: "c-a", amount: 40 } } })).toEqual({ key: "c-a", amountCents: null });
    expect(expectedKeyOf({ kind: "repeat_unplanned", payload: { facts: { merchantHash: "h", amounts: [30, 31.5] } } })).toEqual({ key: "h", amountCents: 3150 });
    expect(expectedKeyOf({ kind: "duplicate_charge", payload: { amount: 12 } })).toBeNull();
  });

  it("covers the same thing within 10% and not a different amount or store", () => {
    expect(ruleCovers(rule(), big(120))).toBe(true);
    expect(ruleCovers(rule(), big(132))).toBe(true); // exactly +10%
    expect(ruleCovers(rule(), big(132.01))).toBe(false);
    expect(ruleCovers(rule(), big(108))).toBe(true); // exactly -10%
    expect(ruleCovers(rule(), big(107.99))).toBe(false);
    expect(ruleCovers(rule(), big(120, "h-other"))).toBe(false);
    expect(ruleCovers(rule({ kind: "new_subscription" }), big(120))).toBe(false);
    expect(ruleCovers(rule({ amountCents: null }), big(999))).toBe(true); // a line rule has no amount
  });

  it("applyLearning drops what a rule covers and keeps the rest", () => {
    const r = applyLearning([big(120), big(300), big(120, "h-other")], [rule()], new Set());
    expect(r.kept.map((f) => f.dedupeKey)).toEqual(["big_charge:300-h-store", "big_charge:120-h-other"]);
    expect(r.suppressed).toHaveLength(1);
  });

  it("⭐ never drops or lowers the protected kinds, whatever rule exists", () => {
    const mk = (kind: string, severity: Finding["severity"]): Finding => ({ kind: kind as Finding["kind"], dedupeKey: `${kind}:x`, severity, confidence: "confirmed", payload: { summary: "s", facts: { categoryId: "k", merchantHash: "k", debtId: "k" } } });
    const protectedOnes = [mk("bill_late", "watch"), mk("cash_under_cushion", "high"), mk("shortfall_before_income", "high"), mk("debt_pace", "watch"), mk("weekly_total", "high"), mk("weekly_line", "high")];
    const rules = protectedOnes.map((f) => ({ kind: f.kind, key: "k", amountCents: null, tolerance: 0.1 }));
    const lowered = new Set(protectedOnes.map((f) => f.kind));
    const r = applyLearning(protectedOnes, rules, lowered);
    expect(r.suppressed).toEqual([]);
    // a weekly_line that is over may speak one step softer after 3 dismissals; the others never move
    expect(r.kept.map((f) => [f.kind, f.severity])).toEqual([
      ["bill_late", "watch"],
      ["cash_under_cushion", "high"],
      ["shortfall_before_income", "high"],
      ["debt_pace", "watch"],
      ["weekly_total", "high"],
      ["weekly_line", "watch"],
    ]);
    for (const k of ["bill_late", "cash_under_cushion", "shortfall_before_income", "debt_pace"]) expect(isProtected(k, "info")).toBe(true);
    expect(isProtected("weekly_total", "high")).toBe(true);
    expect(isProtected("weekly_total", "watch")).toBe(false);
  });

  it("a rule on a weekly line silences its heads-up, never an actual overage", () => {
    const warn: Finding = { kind: "weekly_line", dedupeKey: "w", severity: "watch", confidence: "confirmed", payload: { summary: "s", facts: { categoryId: "c-a" } } };
    const over: Finding = { ...warn, dedupeKey: "o", severity: "high" };
    const r = applyLearning([warn, over], [{ kind: "weekly_line", key: "c-a", amountCents: null, tolerance: 0.1 }], new Set());
    expect(r.kept.map((f) => f.dedupeKey)).toEqual(["o"]);
  });

  it("lowers one step, never below watch", () => {
    expect(lowerOneStep("high")).toBe("watch");
    expect(lowerOneStep("watch")).toBe("watch");
    expect(lowerOneStep("info")).toBe("info");
    const info: Finding = { ...big(1), kind: "category_trend", severity: "info" };
    expect(applyLearning([info, big(1)], [], new Set(["category_trend", "big_charge"])).kept.map((f) => f.severity)).toEqual(["info", "watch"]);
  });
});
