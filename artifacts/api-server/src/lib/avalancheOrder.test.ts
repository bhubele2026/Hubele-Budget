// ⭐ (STAGE 11) THE PAYOFF ORDER IS HIGHEST INTEREST FIRST, ALWAYS — the engines.
//
// `avalancheOrder.pure.before.json` holds, for six invented households, a digest of every output the order can move,
// captured from the code BEFORE the smallest-balance option was removed (order set to highest interest first):
//   sim      the monthly simulation, whole (order, each month's payment per debt, payoff months, interest, debt-free date)
//   minOnly  the minimums-only run
//   range    the debt-free range
//   sorted   the debts in payoff order
//   needs    the smallest extra that finishes in 60 months
//   weekly   the weekly planner, whole (each week's room, planned, due, paid, targets, payoffs, owedAfter, interest, date)
// After the change each must be the same. Set ORDER_SNAPSHOT_DIR to write the full outputs and diff them by hand.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { simulate, targetIndex, sortDebts } from "@workspace/avalanche-core";
import { FIXTURES, START_DATE, computePure, inChicago, type OrderFixture } from "../__tests__/_fixtures/avalancheOrderFixtures";
import { dump, sha } from "../__tests__/_fixtures/orderDigest";

const BEFORE = JSON.parse(readFileSync(new URL("../__tests__/_fixtures/avalancheOrder.pure.before.json", import.meta.url), "utf8")) as Record<
  string,
  { sha: Record<string, string>; monthly: Record<string, unknown>; weekly: Record<string, unknown> }
>;

describe("STAGE 11 — the payoff schedule is the one highest-interest-first produced before", () => {
  for (const f of FIXTURES as OrderFixture[]) {
    it(`${f.key}: ${f.label}`, () => {
      const out = inChicago(() => computePure(f));
      for (const [k, v] of Object.entries(out)) dump(`pure-${f.key}-${k}`, v);
      const digests = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, sha(v)]));
      expect(digests).toEqual(BEFORE[f.key]!.sha);
      // The headline figures, readable: debt-free date, total interest, payoff order.
      expect({
        debtFreeDate: out.sim.debtFreeDate?.toISOString(),
        totalInterest: out.sim.totalInterestPaid,
        months: out.sim.monthsToFreedom,
        payoffOrder: out.sim.killedOrder.map((k) => k.id),
      }).toEqual(BEFORE[f.key]!.monthly);
      expect({
        debtFreeDate: out.weekly.debtFreeDate,
        totalInterest: out.weekly.totalInterest,
        weeks: out.weekly.weeks.length,
        payoffs: out.weekly.payoffs.map((p) => `${p.debtId}@${p.date}`),
      }).toEqual(BEFORE[f.key]!.weekly);
    });
  }
});

describe("STAGE 11 — the order rule: highest APR first, the smaller balance on a tie", () => {
  it("never picks the smallest balance over a higher APR", () => {
    const rows = [
      { balance: 35, apr: 0.0899 },
      { balance: 8200, apr: 0.3299 },
      { balance: 4800, apr: 0 },
    ];
    expect(targetIndex(rows)).toBe(1);
  });
  it("a tie on APR goes to the smaller balance; a paid-off row is skipped", () => {
    expect(targetIndex([{ balance: 3000, apr: 0.25 }, { balance: 1200, apr: 0.25 }, { balance: 0, apr: 0.3 }])).toBe(1);
    expect(targetIndex([{ balance: 0, apr: 0.3 }])).toBe(-1);
  });
  it("sortDebts and simulate take no order argument and pay the highest APR first", () => {
    const f = FIXTURES[2]!;
    expect(sortDebts(f.debts).map((d) => d.id)).toEqual(["z3", "z2", "z5", "z4", "z1"]);
    const sim = simulate({ debts: f.debts, extraPerMonth: f.extraPerMonth, startDate: START_DATE });
    expect(sim.months[0]!.targets[0]!.id).toBe("z3");
  });
});
