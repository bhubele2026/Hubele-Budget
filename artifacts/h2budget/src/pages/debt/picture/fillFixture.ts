// A fixture the shape of a real weekly book, for the tests and the speed rig: 20 debts (nine split into 4 to 9 pieces, three Paid, eight singles under
// $1,000), a weekly plan of `points` points, and a large extra payment that lands at point 1 and clears several debts at once. Made-up names and figures only.
import type { PictureData } from "./pictureData";
import { withPaidDebts } from "./pictureData";

const SPLIT = [20000, 12500, 8200, 6400, 3000, 2600, 9000, 45000, 16000];
const SINGLES = [940, 880, 720, 640, 510, 430, 330, 215];
const NAMES = ["Harbor Freight Account", "Maple Street Rewards", "Cedar Hollow Visa Signature", "Pine Ridge Auto Loan", "Northwind Store Card", "Willow Creek Credit", "Summit Student Loan", "Evergreen Equipment", "Lakeside Term Loan", "Sofa financing plan", "Fridge plan 2026", "Camera lens plan", "Standing desk plan", "Speaker plan 2025", "Orchard Rewards Card", "Dental plan family", "Phone installment plan"];

export function weeklyBook(points = 60, paidNames = ["Willow Store Card", "Fernbank Personal Loan", "Rewards Visa Retired"], names?: string[]): PictureData {
  const n = points;
  const xs = Array.from({ length: n }, (_, j) => j * 7);
  const bals = [...SPLIT, ...SINGLES];
  const debts = bals.map((b, i) => {
    // three debts are cleared by the large payment at point 1; the rest run down at their own pace and are gone at their own point
    const gone = i % 6 === 2 ? 1 : Math.min(n - 1, Math.max(2, n - 1 - ((i * 7) % (n - 3))));
    const series = xs.map((_, j) => (j >= gone ? 0 : Math.max(0, b * (1 - j / gone))));
    return {
      id: `b${i}`,
      name: names?.[i] ?? NAMES[i % NAMES.length]!,
      apr: (0.3 * ((i * 3) % 7)) / 6,
      balance: b,
      basis: b,
      series,
      payoffIndex: gone,
      payoffX: xs[gone]!,
      payoffDate: new Date(2027, 0, 1 + xs[gone]!),
      firstExtraX: null,
      firstExtraDate: null,
    };
  });
  const p: PictureData = {
    unit: "day",
    xMax: xs[n - 1]!,
    xs,
    ticks: [],
    debtFreeDate: new Date(2027, 0, 1 + xs[n - 1]!),
    months: Math.round(xs[n - 1]! / 30),
    total: bals.reduce((s, v) => s + v, 0),
    debts,
    totals: xs.map((_, j) => debts.reduce((t, d) => t + d.series[j]!, 0)),
    real: xs.map(() => true),
    paidDebts: [],
  };
  const done = paidNames.map((name, i) => ({ id: `paid${i}`, name, balance: "0", originalBalance: String(3000 + i * 1500), status: "archived", lastBalanceUpdate: `2026-0${i + 1}-01` }));
  return withPaidDebts(p, done as never);
}
