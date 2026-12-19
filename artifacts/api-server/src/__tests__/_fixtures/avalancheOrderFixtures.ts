// Made-up households for the payoff-order proof (Stage 11). Generic names, invented figures.
// `avalancheOrder.before.json` was captured from the code as it stood BEFORE the smallest-balance option was
// removed, with the order set to highest interest first. The capture passed the order as an argument; it no longer exists.

import { debtFreeRange, findExtraForPayoff, simulate, simulateMinimumsOnly, sortDebts, type SimDebt } from "@workspace/avalanche-core";
import { planWeeklyAvalanche, type WeeklyPlanDebt } from "../../lib/avalancheWeekly";


// Midnight on 2027-01-01 in Chicago, as an instant. `new Date(2027, 0, 1)` reads
// the zone the module LOADS in, and the engines run inside `inChicago`: under
// UTC (CI) that put the start on Dec 31 Chicago time and every month one early.
export const START_DATE = new Date("2027-01-01T06:00:00.000Z");
export const START_ISO = "2027-01";
export const TODAY_ISO = "2026-12-21"; // a Monday

const d = (id: string, name: string, apr: number, balance: number, minPayment: number): SimDebt => ({
  id,
  name,
  apr,
  balance,
  minPayment,
});

export type OrderFixture = {
  key: string;
  label: string;
  debts: SimDebt[];
  extraPerMonth: number;
  weekly: {
    dueDays: Array<number | null>;
    minimumOnCurve: boolean[];
    monthlyTarget: number;
    weekday: number;
    cashBuffer: number;
    capAtTarget: boolean;
    answered: string[];
    /** Curve opening balance and the paycheck that lands every 14 days. */
    openBalance: number;
    paycheck: number;
    dailySpend: number;
  };
};

export const FIXTURES: OrderFixture[] = [
  {
    key: "distinct-aprs",
    label: "five debts, distinct APRs; the biggest balance has the highest APR",
    debts: [
      d("d1", "Card One", 0.2899, 5200, 160),
      d("d2", "Card Two", 0.2299, 1800, 60),
      d("d3", "Store Card", 0.1999, 700, 35),
      d("d4", "Auto Loan", 0.0699, 9400, 310),
      d("d5", "Personal Loan", 0.1199, 2600, 120),
    ],
    extraPerMonth: 450,
    weekly: {
      dueDays: [3, 9, 14, 20, 27],
      minimumOnCurve: [true, true, true, true, false],
      monthlyTarget: 450,
      weekday: 5,
      cashBuffer: 400,
      capAtTarget: false,
      answered: [],
      openBalance: 3100,
      paycheck: 2300,
      dailySpend: 38,
    },
  },
  {
    key: "equal-aprs",
    label: "three debts tied on APR plus one lower; balances differ",
    debts: [
      d("e1", "Card A", 0.2499, 3000, 90),
      d("e2", "Card B", 0.2499, 1200, 45),
      d("e3", "Card C", 0.2499, 6400, 190),
      d("e4", "Card D", 0.1799, 2200, 70),
    ],
    extraPerMonth: 300,
    weekly: {
      dueDays: [5, 5, 18, 28],
      minimumOnCurve: [true, true, true, true],
      monthlyTarget: 300,
      weekday: 4,
      cashBuffer: 250,
      capAtTarget: true,
      answered: [],
      openBalance: 2600,
      paycheck: 1900,
      dailySpend: 30,
    },
  },
  {
    key: "zero-and-tiny",
    label: "a 0% debt, a tiny balance at a low APR, an underwater card and a plain loan",
    debts: [
      d("z1", "Zero Promo", 0, 4800, 100),
      d("z2", "Tiny Store", 0.0899, 35, 25),
      d("z3", "Deep Card", 0.3299, 8200, 120),
      d("z4", "Family Loan", 0.0499, 1500, 50),
      d("z5", "Repair Plan", 0.0599, 0, 0),
    ],
    extraPerMonth: 275,
    weekly: {
      dueDays: [10, 2, 22, null, 1],
      minimumOnCurve: [true, true, true, false, false],
      monthlyTarget: 275,
      weekday: 5,
      cashBuffer: 300,
      capAtTarget: false,
      answered: ["2027-01-08"],
      openBalance: 1800,
      paycheck: 2100,
      dailySpend: 35,
    },
  },
  {
    key: "weekly-curve",
    label: "weekly household priced from a forecast curve; seven debts, ties on the top APR",
    debts: [
      d("w1", "Card A", 0.25, 2000, 100),
      d("w2", "Card B", 0.25, 3000, 200),
      d("w3", "Card C", 0.25, 4000, 150),
      d("w4", "Card D", 0.25, 6000, 300),
      d("w5", "Card E", 0.2, 2500, 0),
      d("w6", "Store Loan", 0.15, 2400, 120),
      d("w7", "Big Loan", 0.1, 20000, 800),
    ],
    extraPerMonth: 2600,
    weekly: {
      dueDays: [10, 5, 12, 31, 20, 8, 3],
      minimumOnCurve: [true, true, true, true, false, true, true],
      monthlyTarget: 2600,
      weekday: 5,
      cashBuffer: 500,
      capAtTarget: false,
      answered: [],
      openBalance: 2500,
      paycheck: 4000,
      dailySpend: 45,
    },
  },
  {
    key: "monthly-plain",
    label: "monthly household, four debts, no ties",
    debts: [
      d("m1", "Visa", 0.2199, 4100, 130),
      d("m2", "Mastercard", 0.1699, 2900, 95),
      d("m3", "Car Loan", 0.0649, 11800, 360),
      d("m4", "Medical Plan", 0.0, 1300, 65),
    ],
    extraPerMonth: 400,
    weekly: {
      dueDays: [15, 21, 7, 1],
      minimumOnCurve: [true, true, true, false],
      monthlyTarget: 400,
      weekday: 3,
      cashBuffer: 350,
      capAtTarget: false,
      answered: [],
      openBalance: 2200,
      paycheck: 2500,
      dailySpend: 40,
    },
  },
  {
    key: "no-extra",
    label: "nothing extra: minimums only, equal APR on two and a zero balance first",
    debts: [
      d("n1", "Card X", 0.19, 2400, 90),
      d("n2", "Card Y", 0.19, 2400, 80),
      d("n3", "Card Z", 0.24, 600, 30),
    ],
    extraPerMonth: 0,
    weekly: {
      dueDays: [6, 16, 26],
      minimumOnCurve: [true, true, true],
      monthlyTarget: 0,
      weekday: 5,
      cashBuffer: 200,
      capAtTarget: false,
      answered: [],
      openBalance: 1500,
      paycheck: 1700,
      dailySpend: 28,
    },
  },
];

function addDays(iso: string, n: number): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) - 1;
  const day = Number(iso.slice(8, 10));
  return new Date(Date.UTC(y, m, day + n)).toISOString().slice(0, 10);
}

/** A deterministic daily balance curve: paycheck every 14 days, rent on the 1st, bills on the 15th, a daily spend. */
export function curveFor(f: OrderFixture, days = 900): Array<{ date: string; balance: number }> {
  const out: Array<{ date: string; balance: number }> = [];
  let bal = f.weekly.openBalance;
  for (let i = 0; i < days; i++) {
    const date = addDays(TODAY_ISO, i);
    const dom = Number(date.slice(8, 10));
    if (i % 14 === 4) bal += f.weekly.paycheck;
    if (dom === 1) bal -= Math.round(f.weekly.paycheck * 0.55);
    if (dom === 15) bal -= Math.round(f.weekly.paycheck * 0.3);
    bal -= f.weekly.dailySpend;
    // Cards' minimums are on the curve for the debts that say so.
    f.debts.forEach((debt, idx) => {
      const due = f.weekly.dueDays[idx] ?? 1;
      if (f.weekly.minimumOnCurve[idx] && debt.minPayment > 0 && dom === due) bal -= debt.minPayment;
    });
    out.push({ date, balance: Math.round(bal * 100) / 100 });
  }
  return out;
}

export function weeklyDebtsFor(f: OrderFixture): WeeklyPlanDebt[] {
  return f.debts
    .filter((x) => x.balance > 0.005)
    .map((x) => {
      const idx = f.debts.indexOf(x);
      return {
        id: x.id,
        name: x.name,
        apr: x.apr,
        balance: x.balance,
        minPayment: x.minPayment,
        dueDay: f.weekly.dueDays[idx] ?? null,
        minimumOnCurve: f.weekly.minimumOnCurve[idx] ?? false,
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** Every engine output the payoff order can move, for one fixture. */
export function computePure(f: OrderFixture, legacy = false) {
  const L = (legacy ? { strategy: "avalanche" } : {}) as any;
  const sim = simulate({ debts: f.debts, extraPerMonth: f.extraPerMonth, startDate: START_DATE, ...L });
  const minOnly = simulateMinimumsOnly({ debts: f.debts, startDate: START_DATE, ...L });
  const range = debtFreeRange(f.debts, f.extraPerMonth, 120, { startISO: START_ISO, ...L });
  const sorted = (sortDebts as any)(f.debts, ...(legacy ? ["avalanche"] : [])).map((x: SimDebt) => x.id);
  const needs = legacy ? (findExtraForPayoff as any)(f.debts, "avalanche", 60) : findExtraForPayoff(f.debts, 60);
  // `debtSeries` is a later, additive reading of the same run (the Debt page's Picture); the digests pin the plan itself.
  const { debtSeries: _series, ...weekly } = planWeeklyAvalanche({
    debts: weeklyDebtsFor(f),
    monthlyTarget: f.weekly.monthlyTarget,
    weekday: f.weekly.weekday,
    cashBuffer: f.weekly.cashBuffer,
    todayISO: TODAY_ISO,
    curve: curveFor(f),
    capAtTarget: f.weekly.capAtTarget,
    answeredDates: new Set(f.weekly.answered),
    ...L,
  });
  return { sim, minOnly, range, sorted, needs, weekly };
}

/** The snapshot's month dates are local midnights; run in the household's zone so any machine gets the same bytes. */
export function inChicago<T>(fn: () => T): T {
  const was = process.env.TZ;
  process.env.TZ = "America/Chicago";
  try {
    return fn();
  } finally {
    if (was === undefined) delete process.env.TZ;
    else process.env.TZ = was;
  }
}
