// Pay-first debts: the one rule (`comparePayoff` / `targetIndex` in avalanche-core) puts them ahead of every other
// debt; inside each group it is still highest APR first, the smaller balance on a tie. With no flag set nothing moves
// (the golden digests in avalancheOrder.test.ts pin that byte for byte).

import { describe, it, expect } from "vitest";
import { simulate, sortDebts, targetIndex, finishOrder, type SimDebt } from "@workspace/avalanche-core";
import { CreateDebtBody, UpdateDebtBody } from "@workspace/api-zod";
import { activeSimDebts, avalancheRankOf, monthsUntilAvalanchePayoff, resolveAvalancheTargetDebt } from "./avalancheSim";
import { expandAvalancheExtra } from "./debtMinSchedule";
import { planWeeklyAvalanche } from "./avalancheWeekly";
import { START_DATE } from "../__tests__/_fixtures/avalancheOrderFixtures";

const d = (id: string, apr: number, balance: number, payFirst?: boolean): SimDebt => ({
  id, name: `Card ${id}`, apr, balance, minPayment: 25, ...(payFirst === undefined ? {} : { payFirst }),
});

describe("pay first: the order", () => {
  it("a pay-first row beats a higher-APR row", () => {
    const rows = [{ balance: 1000, apr: 0.3 }, { balance: 1000, apr: 0.1, payFirst: true }];
    expect(targetIndex(rows)).toBe(1);
    expect(sortDebts([d("hi", 0.3, 1000), d("lo", 0.1, 1000, true)]).map((x) => x.id)).toEqual(["lo", "hi"]);
  });

  it("inside each group it stays APR desc, then the smaller balance", () => {
    const debts = [
      d("a", 0.2, 500), d("b", 0.3, 900), d("c", 0.1, 100, true), d("e", 0.25, 800, true), d("f", 0.25, 300, true), d("g", 0.3, 400),
    ];
    expect(sortDebts(debts).map((x) => x.id)).toEqual(["f", "e", "c", "g", "b", "a"]);
    // The engine, one dollar at a time, takes the same order.
    const rows = debts.map((x) => ({ balance: x.balance, apr: x.apr, payFirst: x.payFirst }));
    const taken: string[] = [];
    while (targetIndex(rows) !== -1) {
      const i = targetIndex(rows);
      taken.push(debts[i]!.id);
      rows[i]!.balance = 0;
    }
    expect(taken).toEqual(["f", "e", "c", "g", "b", "a"]);
  });

  it("a paid-off pay-first row is skipped; false and missing behave alike", () => {
    expect(targetIndex([{ balance: 0, apr: 0.1, payFirst: true }, { balance: 50, apr: 0.2 }])).toBe(1);
    expect(sortDebts([d("x", 0.2, 5, false), d("y", 0.3, 5)]).map((r) => r.id)).toEqual(["y", "x"]);
  });

  it("simulate sends the extra to the pay-first debt first", () => {
    const sim = simulate({ debts: [d("hi", 0.3, 1000), d("lo", 0.1, 1000, true)], extraPerMonth: 200, startDate: START_DATE });
    expect(sim.months[0]!.targets[0]!.id).toBe("lo");
    expect(sim.killedOrder[0]!.id).toBe("lo");
  });

  it("the server helpers agree", () => {
    const rows = [
      { id: "hi", status: "active", balance: "1000", apr: "0.3", payFirst: false },
      { id: "lo", status: "active", balance: "1000", apr: "0.1", payFirst: true },
    ] as never[];
    expect(avalancheRankOf(rows, "lo")).toBe(1);
    expect(avalancheRankOf(rows, "hi")).toBe(2);
    expect(resolveAvalancheTargetDebt(rows)?.id).toBe("lo");
  });

  it("the weekly planner pays the pay-first debt first", () => {
    const curve = Array.from({ length: 120 }, (_, i) => ({ date: new Date(Date.UTC(2026, 11, 21 + i)).toISOString().slice(0, 10), balance: 5000 }));
    const plan = planWeeklyAvalanche({
      debts: [
        { id: "hi", name: "Card hi", apr: 0.3, balance: 500, minPayment: 25, dueDay: null, minimumOnCurve: false },
        { id: "lo", name: "Card lo", apr: 0.1, balance: 500, minPayment: 25, payFirst: true, dueDay: null, minimumOnCurve: false },
      ],
      monthlyTarget: 400,
      weekday: 5,
      cashBuffer: 0,
      todayISO: "2026-12-21",
      curve,
    });
    expect(plan.weeks[0]!.nextTarget?.debtId).toBe("lo");
    expect(plan.weeks[0]!.targets[0]!.debtId).toBe("lo");
  });

  it("finishOrder: the same day numbers the pay-first debt ahead of a higher rate", () => {
    const items = [{ id: "1", name: "A", apr: 0.3 }, { id: "2", name: "B", apr: 0.1, payFirst: true }];
    expect(finishOrder(items, () => 5).map((x) => x.id)).toEqual(["2", "1"]);
    expect(finishOrder(items.map(({ payFirst: _p, ...r }) => r), () => 5).map((x) => x.id)).toEqual(["1", "2"]);
  });
});

describe("pay first: the API body", () => {
  it("is accepted on create and update and kept as sent", () => {
    expect(CreateDebtBody.parse({ name: "Card A", balance: "1000", apr: "0.2500", minPayment: "25", payFirst: true }).payFirst).toBe(true);
    expect(UpdateDebtBody.parse({ payFirst: false }).payFirst).toBe(false);
    expect(UpdateDebtBody.parse({ notes: "x" }).payFirst).toBeUndefined();
  });
});

describe("pay first: the forecast's extra cutoff and modelled new charges", () => {
  const row = (id: string, apr: string, balance: string, payFirst: boolean) =>
    ({ id, name: `Card ${id}`, status: "active", apr, balance, minPayment: "25.00", payFirst }) as never;

  it("a pay-first low-rate debt moves the month the forecast's extra stops", () => {
    const rows = (flag: boolean) => [row("hi", "0.3600", "5000.00", false), row("lo", "0.0000", "3000.00", flag)];
    expect(activeSimDebts(rows(true)).map((x) => x.payFirst)).toEqual([false, true]);
    const off = monthsUntilAvalanchePayoff(activeSimDebts(rows(false)), 300)!;
    const on = monthsUntilAvalanchePayoff(activeSimDebts(rows(true)), 300)!;
    expect(on).toBeGreaterThan(off);
    const today = new Date(2027, 0, 1);
    const dates = (flag: boolean) => expandAvalancheExtra(rows(flag), 300, today, new Date(2032, 11, 31), today).length;
    expect(dates(false)).toBe(off);
    expect(dates(true)).toBe(on);
  });

  it("new monthly charges land by rate alone, not on the pay-first debt", () => {
    const sim = simulate({
      debts: [d("hi", 0.3, 1000), d("lo", 0.1, 1000, true)],
      extraPerMonth: 200,
      startDate: START_DATE,
      newChargesPerMonth: 100,
    });
    const first = sim.months[0]!;
    const of = (id: string) => first.perDebt.find((p) => p.id === id)!;
    // 1000 + one month's interest; the 100 of new spending sits on "hi", the extra still goes to "lo".
    expect(of("hi").endBalance).toBe(1000 + 25 + 100 - 25);
    expect(of("lo").extraPaid).toBe(200);
  });
});
