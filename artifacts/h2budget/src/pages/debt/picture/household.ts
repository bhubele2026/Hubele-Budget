// A MADE-UP household for the Picture's tests: invented debts, invented figures, no real person or card.
import type { Debt } from "@workspace/api-client-react";
import { debtToSim, remainingDebtTotal } from "@/lib/debtBalance";
import { simulateWithSolvableFallback } from "@/lib/avalanche";
import { buildPicture, buildWeeklyPicture, type PictureData, type WeeklyPictureInput } from "./pictureData";

const row = (id: string, name: string, balance: number, apr: number, min: number): Debt =>
  ({ id, name, balance: String(balance), apr: String(apr), minPayment: String(min), status: "active", type: "other", plaidAccountId: null, pendingPaymentTotal: "0" }) as unknown as Debt;

export const DEBTS: Debt[] = [
  row("d1", "Store card", 4200, 0.2999, 130),
  row("d2", "Rewards card", 7600, 0.2749, 230),
  row("d3", "Travel card", 6300, 0.2499, 190),
  row("d4", "Personal loan", 18000, 0.145, 620),
  row("d5", "Car loan", 12400, 0.069, 380),
  row("d6", "Furniture plan", 2400, 0, 200),
];
export const EXTRA = 1250;

export function planFor(debts: Debt[] = DEBTS, extra = EXTRA) {
  const fallback = simulateWithSolvableFallback({ debts: debts.map(debtToSim), extraPerMonth: extra });
  return { sim: fallback.sim, total: remainingDebtTotal(debts) };
}

/** A made-up weekly plan: five debts, two of them finishing on the same day, a payoff between two payment days. */
export const WEEKLY_INPUT: WeeklyPictureInput = {
  today: "2026-11-10",
  weeks: ["2026-11-13", "2026-11-20", "2026-11-27", "2026-12-04", "2026-12-11", "2026-12-18", "2026-12-25", "2027-01-01"],
  debts: [
    { debtId: "w1", name: "Alpha card", apr: 0.29, balance: 900, owed: [500, 100, 0, 0, 0, 0, 0, 0], firstExtraWeek: 0, payoffDate: "2026-11-27" },
    { debtId: "w2", name: "Beta card", apr: 0.27, balance: 600, owed: [600, 300, 0, 0, 0, 0, 0, 0], firstExtraWeek: 1, payoffDate: "2026-11-27" },
    { debtId: "w3", name: "Gamma loan", apr: 0.12, balance: 2000, owed: [2000, 2000, 1500, 900, 300, 0, 0, 0], firstExtraWeek: 2, payoffDate: "2026-12-18" },
    { debtId: "w4", name: "Delta plan", apr: 0, balance: 800, owed: [750, 700, 650, 600, 550, 500, 450, 0], firstExtraWeek: null, payoffDate: "2027-01-01" },
    { debtId: "w5", name: "Epsilon plan", apr: 0.21, balance: 300, owed: [300, 300, 300, 150, 0, 0, 0, 0], firstExtraWeek: 3, payoffDate: "2026-12-09" },
  ],
  debtFreeDate: "2027-01-01",
  ranOutOfTime: false,
};
export const monthlyPicture = (): PictureData => buildPicture(planFor().sim, new Map(DEBTS.map((d) => [d.id, { name: d.name, apr: Number(d.apr) }])))!;
export const weeklyPicture = (): PictureData =>
  buildWeeklyPicture(WEEKLY_INPUT, new Map(WEEKLY_INPUT.debts.map((d) => [d.debtId, { name: d.name, apr: d.apr }])))!;
