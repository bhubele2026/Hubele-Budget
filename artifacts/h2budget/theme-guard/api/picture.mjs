// GET /api/budget/picture for the invented household: the Picture card's funnel, river, boxes and calendar, worked out from the
// same invented budget month (plan.budgetMonth) and the same ledger. Stand-in for the real endpoint, for the theme guard and stills.
import * as fx from "./fixture.mjs";
import * as L from "./ledger.mjs";
import * as plan from "./plan.mjs";

const { TODAY, money, r2, monthStart, monthEnd, addDays, weekStartOf } = L;
const c = (v) => Math.round(Number(v) * 100);
const d2 = (n) => (n / 100).toFixed(2);

/** The invented household's weekly spending: the categories its weekly bills feed. */
const WEEKLY_CATS = new Set(["cat-groceries", "cat-fuel", "cat-dining"]);
const WEEKLY_AMOUNT = fx.ITEMS.filter((it) => it.frequency === "weekly" && WEEKLY_CATS.has(it.categoryId)).reduce((t, it) => t + it.amount, 0);

/** The picker's rule (the server's `pictureGroupOf`). */
const groupOf = (l, weekly) => {
  if (weekly) return "weekly";
  if (l.kind === "income") return "income";
  if (l.sourceKind === "auto_debts" || l.groupName === "Avalanche — Extra to Highest APR") return "cards";
  if (l.groupName === "Savings & Debt Payoff") return "savings";
  if (l.sourceKind === "auto_bills" || l.groupName === "Housing & Utilities" || l.groupName === "Insurance & Health") return "bills";
  return "everyday";
};

export function picture(q) {
  const month = q.get("month") || TODAY.slice(0, 7);
  const ms = `${month}-01`;
  const me = monthEnd(ms);
  const bm = plan.budgetMonth(ms);
  const takeC = c(bm.planBySource.income.planned);
  const paychecks = bm.lines.filter((l) => l.kind === "income" && c(l.plannedAmount) > 0).map((l) => ({ categoryId: l.categoryId, name: l.categoryName, amount: l.plannedAmount }))
    .sort((a, b) => c(b.amount) - c(a.amount));
  const lines = bm.lines.filter((l) => l.kind !== "income").map((l) => {
    const planC = c(l.plannedAmount);
    const actC = c(l.actualAmount);
    const extra = l.categoryName === "Avalanche payment";
    const noBudget = !extra && planC <= 0 && actC > 0;
    const over = extra ? 0 : noBudget ? actC : Math.max(0, actC - planC);
    return {
      categoryId: l.categoryId, name: l.categoryName, kind: l.kind, groupName: l.groupName, sourceKind: l.sourceKind, planSource: l.planSource, group: groupOf(l, WEEKLY_CATS.has(l.categoryId)),
      plan: d2(planC), actual: d2(actC), over: d2(over), noBudget, weekly: WEEKLY_CATS.has(l.categoryId), extraToDebt: extra,
      inPlan: l.planSource === "bills" || l.planSource === "debts",
    };
  });
  const layerOf = (l) => (!l.inPlan ? null : l.extraToDebt ? "extra" : { cards: "minimums", bills: "bills", weekly: "weekly", savings: "savings", everyday: "everyday" }[l.group] ?? null);
  const KEYS = ["bills", "minimums", "everyday", "weekly", "extra", "savings"];
  const acc = Object.fromEntries(KEYS.map((k) => [k, [0, 0, 0]]));
  for (const l of lines) {
    const k = layerOf(l);
    if (k) { acc[k][0] += c(l.plan); acc[k][1] += c(l.actual); acc[k][2] += 1; }
  }
  let running = takeC;
  const layers = KEYS.filter((k) => k !== "savings" || acc.savings[2] > 0).map((key) => {
    const [planC, paidC, n] = acc[key];
    running -= planC;
    return { key, lineCount: n, plan: d2(planC), paid: d2(paidC), over: d2(key === "extra" ? 0 : Math.max(0, paidC - planC)), leftAfter: d2(running) };
  });
  const planTotal = layers.reduce((t, l) => t + c(l.plan), 0);
  // calendar
  const first = weekStartOf(ms);
  const last = addDays(weekStartOf(me), 6);
  const byDay = new Map();
  for (const t of L.ALL) {
    if (!WEEKLY_CATS.has(t.categoryId) || L.isPayment(t) || Number(t.amount) >= 0) continue;
    byDay.set(t.occurredOn, (byDay.get(t.occurredOn) ?? 0) + Math.round(-Number(t.amount) * 100));
  }
  const weeks = [];
  for (let s = first; s <= last; s = addDays(s, 7)) {
    const days = Array.from({ length: 7 }, (_, i) => {
      const date = addDays(s, i);
      const tracked = date >= "2026-05-01" && date <= TODAY;
      return { date, inMonth: date >= ms && date <= me, spend: tracked ? d2(byDay.get(date) ?? 0) : null };
    });
    const started = s <= TODAY;
    const total = days.reduce((t, d) => t + (d.spend ? c(d.spend) : 0), 0);
    weeks.push({
      start: s, end: addDays(s, 6), started, complete: addDays(s, 6) <= TODAY, total: started ? d2(total) : null, target: d2(WEEKLY_AMOUNT * 100),
      diff: started ? d2(total - WEEKLY_AMOUNT * 100) : null, days,
    });
  }
  return {
    monthStart: ms, monthEnd: me, today: TODAY,
    takeHome: { amount: d2(takeC), paychecks },
    funnel: { takeHome: d2(takeC), layers, planTotal: d2(planTotal), leftOver: d2(takeC - planTotal), toCardsAndLoans: d2(c(layers.find((l) => l.key === "minimums").plan) + c(layers.find((l) => l.key === "extra").plan)) },
    lines,
    calendar: { weeklyAmount: d2(WEEKLY_AMOUNT * 100), weeks },
  };
}
