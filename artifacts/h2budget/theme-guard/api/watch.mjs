// (Fix pass 3) The Watch page: an invented household's latest look, three open findings (one the over-lines line that opens
// Budget, one a repeat charge, one a long card name), this week's lines and a week of the daily record.
const day = (d, i) => ({
  date: `2026-11-${String(d).padStart(2, "0")}`,
  version: 1,
  bankBalance: 4200 - i * 35,
  weeklySpent: 20 * i,
  weeklyCap: 350,
  weeklyLines: null,
  debtTotal: 31800 - i * 120,
  avalancheMtd: 150,
  avalanchePlanMonthly: 600,
  needsYou: i % 3,
  debtFreeMonth: "2029-03",
  debtSet: "b1",
});
export const watch = {
  week: {
    start: "2026-11-08",
    end: "2026-11-14",
    weeklyAmount: 350,
    lines: [
      { categoryId: "c-groc", name: "Groceries", amount: 150, spent: 61 },
      { categoryId: "c-dine", name: "Dining", amount: 80, spent: 44 },
      { categoryId: "c-gas", name: "Gas", amount: 60, spent: 31 },
    ],
  },
  bank: { balance: 4200, avalancheMtd: 150, debtTotal: 31800, asOf: "2026-11-10T14:00:00.000Z" },
  runs: [{ id: "r1", ranAt: "2026-11-10T15:30:00.000Z", trigger: "scheduled", bankDataAsOf: "2026-11-10T14:00:00.000Z", error: null, checksRun: 24, findingsNew: 1, findingsOpen: 3 }],
  open: [
    { id: "f1", kind: "monthly_line", severity: "watch", summary: "4 lines over, $310 in all.", facts: { overCount: 4, overTotal: 310, step: 4 }, merchant: null, firstSeen: "2026-11-05T15:00:00.000Z", lastSeen: "2026-11-10T15:30:00.000Z", closedAt: null, answer: null },
    { id: "f2", kind: "repeat_unplanned", severity: "info", summary: "A charge of about $38 came in September and October and is on no plan.", facts: {}, merchant: "Cedar Hollow Hardware", firstSeen: "2026-11-08T15:00:00.000Z", lastSeen: "2026-11-10T15:30:00.000Z", closedAt: null, answer: null },
    { id: "f3", kind: "bill_late", severity: "high", summary: "The Harbor Platinum Card ••4410 payment of $212 for Nov 8 is not marked paid.", facts: {}, merchant: null, firstSeen: "2026-11-09T15:00:00.000Z", lastSeen: "2026-11-10T15:30:00.000Z", closedAt: null, answer: null },
  ],
  closed: [],
  texts: { mode: "off" },
};
export const watchRecord = (q) => ({ from: q?.get?.("from") ?? "2026-11-04", to: q?.get?.("to") ?? "2026-11-10", days: [4, 5, 6, 7, 8, 9, 10].map((d, i) => day(d, i)) });
export const watchLearned = { counts: { merchants: 84, categories: 14, lines: 9, repeatMerchants: 6, yearly: 3 }, computedAt: "2026-11-10T09:00:00.000Z", weeksCovered: 26, expected: [], loweredKinds: [] };
export const watchFixes = { debtFreeMonth: "2029-03", skipped: null, fixes: [] };
