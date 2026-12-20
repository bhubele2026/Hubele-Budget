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
  // The debt set changes part way, as a loan added or paid off does: the Debt line is still drawn from every day.
  debtSet: i < 3 ? "b0" : "b1",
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

// (Click-in 2b) The rows behind a stored week figure: invented charges that add up to the figure asked for. The Dining line is the
// capped case (130 small charges, the largest 100 sent), with the "since the look" line the real answer keeps.
export function watchWeekRows(q) {
  const figure = Number(q.get("figure") ?? 0);
  const period = { from: q.get("start") ?? "2026-11-08", to: q.get("end") ?? "2026-11-14" };
  const row = (id, date, name, amount) => ({ id, date, name, accountName: "Everyday Card", mask: "4417", categoryName: "Groceries", pending: false, amount: amount.toFixed(2) });
  if ((q.get("categoryIds") ?? "").includes("c-dine")) {
    const rows = Array.from({ length: 100 }, (_, i) => row(`t-dn${i}`, `2026-11-${String(8 + (i % 3)).padStart(2, "0")}`, `Corner Cafe ${i + 1}`, 0.3));
    return { period, total: figure.toFixed(2), liveTotal: figure.toFixed(2), count: 130, capped: true, limit: 100, note: "3 charges came in since the look.", rows };
  }
  const first = Math.round(figure * 0.6 * 100) / 100;
  const rest = Math.round((figure - first) * 100) / 100;
  const rows = figure > 0 ? [row("t-wr1", "2026-11-09", "Corner Market", first), row("t-wr2", "2026-11-08", "Fresh Basket", rest)] : [];
  return { period, total: figure.toFixed(2), liveTotal: figure.toFixed(2), count: rows.length, capped: false, limit: 100, note: null, rows };
}

/**
 * GET /api/watch/morning — the morning read, written once at the household's 07:00 and kept (invented words). Two looks later
 * in the day it is the same words and the same written time.
 */
export const watchMorning = () => ({
  morning: {
    forDate: "2026-11-10",
    text: "Clean day yesterday. $212 of $350 left this week.\nH2",
    status: "previewed",
    generatedAt: "2026-11-10T13:00:00.000Z",
  },
});
