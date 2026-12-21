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

/** The Budget page's own group (the server's `budgetGroupsOf`): debt payments, bills backed by a bill, and everything else (the weekly lines too) is Everyday. */
const WEEKLY_ITEM = "ri-groceries";
const groupOf = (l, weekly) => {
  if (l.planSource === "debts") return "cards";
  if (l.planSource === "bills" && !weekly) return "bills";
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
      categoryId: l.categoryId, name: l.categoryName, kind: l.kind, groupName: l.groupName, sourceKind: l.sourceKind, planSource: l.planSource, group: groupOf(l, l.plannedSource.bills.some((b) => b.id === WEEKLY_ITEM)),
      plan: d2(planC), actual: d2(actC), cardPaid: l.cardPaidAmount, over: d2(over), noBudget, weekly: l.plannedSource.bills.some((b) => b.id === WEEKLY_ITEM), extraToDebt: extra,
      inPlan: true,
    };
  });
  const layerOf = (l) => (!l.inPlan ? null : l.group === "cards" ? (l.extraToDebt ? "extra" : "minimums") : { bills: "bills", everyday: "everyday" }[l.group] ?? null);
  const KEYS = ["bills", "minimums", "everyday", "extra"];
  const acc = Object.fromEntries(KEYS.map((k) => [k, [0, 0, 0, 0, 0]]));
  for (const l of lines) {
    const k = layerOf(l);
    if (k) { acc[k][0] += c(l.plan); acc[k][1] += c(l.actual); acc[k][2] += 1; acc[k][3] += TODAY > me || (c(l.plan) > 0 && c(l.cardPaid ?? 0) >= c(l.plan)) ? Math.max(0, c(l.actual)) : Math.max(c(l.plan), c(l.actual)); acc[k][4] += c(l.over); }
  }
  let running = takeC;
  const layers = KEYS.map((key) => {
    const [planC, paidC, n, takeC, overC] = acc[key];
    running -= takeC;
    return { key, lineCount: n, plan: d2(planC), paid: d2(paidC), over: d2(key === "extra" || key === "minimums" ? 0 : overC), leftAfter: d2(running) };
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
    funnel: { takeHome: d2(takeC), layers, planTotal: d2(planTotal), leftOver: d2(takeC - KEYS.reduce((t, k) => t + acc[k][3], 0)), toCardsAndLoans: d2(c(layers.find((l) => l.key === "minimums").plan) + c(layers.find((l) => l.key === "extra").plan)) },
    lines,
    calendar: { weeklyAmount: d2(WEEKLY_AMOUNT * 100), weeks },
  };
}
