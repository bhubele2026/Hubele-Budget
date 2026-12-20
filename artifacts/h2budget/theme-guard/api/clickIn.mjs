// The click-in rows endpoints for the invented household (click-in 2): each answers from the same invented ledger, budget month and
// picture the pages read, so a pop-up's rows add up to the figure that opened it. Stand-in for the real routes, for the guard and stills.
import * as fx from "./fixture.mjs";
import * as L from "./ledger.mjs";
import * as plan from "./plan.mjs";
import { picture } from "./picture.mjs";

const { TODAY, money, monthStart, monthEnd } = L;
const c = (v) => Math.round(Number(v) * 100);
const WEEKLY_CATS = new Set(["cat-groceries", "cat-fuel", "cat-dining"]);
const catKind = (id) => fx.categories.find((x) => x.id === id)?.kind ?? "expense";

export const rowOf = (t, cents) => {
  const a = L.accountOf(t);
  return {
    id: t.id, key: t.id, date: t.occurredOn, name: t.displayName || t.description, description: t.description,
    accountName: a ? a.name : "Entered by hand", mask: a?.mask ?? null,
    categoryId: t.categoryId ?? null, categoryName: t.categoryId ? L.categoryName(t.categoryId) : null, pending: !!t.pending, amount: money(cents / 100),
  };
};
const answer = (items, limit = 100) => {
  const sorted = [...items].sort((a, b) => b.cents - a.cents || (a.t.id < b.t.id ? -1 : 1));
  const total = sorted.reduce((s, i) => s + i.cents, 0);
  return { total: money(total / 100), count: sorted.length, capped: sorted.length > limit, limit, rows: sorted.slice(0, limit).map((i) => rowOf(i.t, i.cents)) };
};

/** GET /api/budget/months/:month/rows?scope=expenses|income | categoryIds= */
export function budgetRows(ms, q) {
  const me = monthEnd(ms);
  const want = q.get("scope") === "income" ? (id) => catKind(id) === "income" : q.get("scope") === "expenses" ? (id) => catKind(id) !== "income" : null;
  const ids = new Set((q.get("categoryIds") || "").split(",").filter(Boolean));
  // (card paid) The payments the Budget left out of a line: the invented debt line's two payments to a linked card.
  if (q.get("cardPaid") === "1") {
    const mk = (id, day, name, cents) => ({ t: { id, occurredOn: `${ms.slice(0, 7)}-${day}`, description: name, displayName: name, amount: String(-cents / 100), categoryId: "cat-debt", pending: false, plaidAccountId: L.CHECKING.externalId }, cents });
    return answer(ids.has("cat-debt") ? [mk("txn-cardpaid-1", "03", "Payment to Maple Rewards Card", 8000), mk("txn-cardpaid-2", "07", "Payment to Northwind Card", 4000)] : []);
  }
  const items = [];
  for (const t of L.ALL) {
    if (t.occurredOn < ms || t.occurredOn > me || t.occurredOn > TODAY || L.isPayment(t)) continue;
    const id = t.categoryId ?? "cat-uncat";
    if (!(want ? want(id) : ids.has(id))) continue;
    const cents = catKind(id) === "income" ? c(t.amount) : -c(t.amount);
    // The invented month nets a refund against its line, so the refund is a row (a minus) and the rows add up to the line.
    if (cents !== 0) items.push({ t, cents });
  }
  return answer(items);
}

/** GET /api/budget/picture/day-rows?month=&date= */
export function dayRows(q) {
  const date = q.get("date");
  const items = L.ALL.filter((t) => t.occurredOn === date && WEEKLY_CATS.has(t.categoryId) && !L.isPayment(t) && Number(t.amount) < 0).map((t) => ({ t, cents: -c(t.amount) }));
  return answer(items);
}

/** GET /api/budget/picture/layer-lines?month=&layer= */
export function layerLines(q) {
  const p = picture(new URLSearchParams({ month: q.get("month") }));
  const layer = q.get("layer");
  const layerOf = (l) => (!l.inPlan ? null : l.group === "cards" ? (l.extraToDebt ? "extra" : "minimums") : { bills: "bills", everyday: "everyday" }[l.group] ?? null);
  const want = layer === "cards" ? ["minimums", "extra"] : [layer];
  const ls = p.lines.filter((l) => want.includes(layerOf(l)) && (c(l.plan) > 0 || c(l.actual) > 0));
  const sum = (f) => ls.reduce((t, l) => t + c(l[f]), 0);
  return {
    monthStart: p.monthStart, layer, count: ls.length, plan: money(sum("plan") / 100), paid: money(sum("actual") / 100),
    pieces: ls.map((l) => ({ categoryId: l.categoryId, name: l.name, plan: l.plan, paid: l.actual, cardPaid: l.cardPaid, over: l.over, noBudget: l.noBudget })).sort((a, b) => c(b.plan) - c(a.plan) || (a.name < b.name ? -1 : 1)),
  };
}

/** GET /api/banking/flow-rows?account=&from=&to=&dir= */
export function flowRows(q) {
  const scope = L.scopeOf(q.get("account") || L.CHECKING.rowId);
  const acct = scope.accounts.length === 1 ? scope.accounts[0] : L.CHECKING;
  const from = q.get("from");
  const to = q.get("to") > TODAY ? TODAY : q.get("to");
  const dir = q.get("dir");
  const items = L.ALL.filter((t) => t.plaidAccountId === acct.externalId && t.occurredOn >= from && t.occurredOn <= to && (dir === "in" ? Number(t.amount) > 0 : Number(t.amount) < 0)).map((t) => ({ t, cents: Math.abs(c(t.amount)) }));
  return answer(items);
}

const BUCKET_OF = { matched: "done", skipped: "skipped", missed: "notIn", on_curve: "late", suggested: "late", partial: "late", overdue_outside: "late", income_not_arrived: "late" };
/** The Planned card's counts for the month of `to`, from the review's own plan list. */
export function plannedMonthOf(list, to) {
  const month = to.slice(0, 7);
  const mine = list.filter((o) => o.occurrenceDate.startsWith(month));
  const n = (b) => mine.filter((o) => BUCKET_OF[o.fate] === b).length;
  const late = mine.filter((o) => BUCKET_OF[o.fate] === "late");
  return {
    month, total: mine.length, done: n("done"), skipped: n("skipped"), notIn: n("notIn"), late: late.length, upcoming: mine.length - n("done") - n("skipped") - n("notIn") - late.length,
    lateItems: late.slice(0, 20).map((o) => ({ key: o.key, itemId: o.itemId, occurrenceDate: o.occurrenceDate, label: o.label, dueDate: o.scheduledDate, planned: o.planned })),
  };
}
/** GET /api/banking/planned-rows?account=&to=&bucket= */
export function plannedRows(q, review) {
  const to = q.get("to") || TODAY;
  const bucket = q.get("bucket");
  const month = to.slice(0, 7);
  const mine = (review.planned ?? []).filter((o) => o.occurrenceDate.startsWith(month) && BUCKET_OF[o.fate] === bucket);
  return { bucket, month, count: mine.length, total: money(mine.reduce((t, o) => t + (o.planned == null ? 0 : c(o.planned)), 0) / 100), pieces: mine.map((o) => ({ id: o.key, label: o.label, dueDate: o.scheduledDate, planned: o.planned, state: o.fate })) };
}

/** GET /api/amex/needs-you-rows */
export function needsYouRows(items) {
  const rows = items.map((i) => ({ id: i.txId, key: i.txId, date: i.date, name: i.name, description: i.name, accountName: i.accountName, mask: i.mask, categoryId: null, categoryName: i.categoryName, pending: i.pending, amount: money(Math.abs(Number(i.amount))) }));
  return { total: money(rows.reduce((s, r) => s + c(r.amount), 0) / 100), count: rows.length, capped: false, limit: 100, rows };
}
