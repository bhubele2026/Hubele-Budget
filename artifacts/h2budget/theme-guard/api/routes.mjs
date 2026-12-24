// Every page fixture's routes, gathered for the middleware.
import * as fx from "./fixture.mjs";
import * as L from "./ledger.mjs";
import * as plan from "./plan.mjs";
import { picture as budgetPicture } from "./picture.mjs";
import * as sp from "./spending.mjs";
import * as ai from "./assistant.mjs";
import * as st from "./settingsData.mjs";
import { whatsNewMe } from "./whatsNew.mjs";
import { autoDone, needsYou } from "./needsYou.mjs";
import * as ci from "./clickIn.mjs";
import { watchCardPlan, watchCardPlanRows } from "./watchCardPlan.mjs";
import { mainBank } from "./newBank.mjs";
import { getItBack, getItBackRows } from "./getItBack.mjs";
import { onItsWay } from "./onItsWay.mjs";
import { watch, watchMorning, watchFixes, watchLearned, watchRecord, watchWeekRows } from "./watch.mjs";

/** GET: pathname → (query) => body */
export const GET_EXACT = {
  "/api/whats-new/me": () => whatsNewMe(),
  "/api/healthz": () => ai.health,
  "/api/settings": () => st.settings,
  // money, ledgers
  "/api/transactions": (q) => L.listTransactions(q),
  "/api/transactions/ledger": (q) => L.ledgerPage(q),
  "/api/transactions/balances": (q) => L.ledgerBalances(q),
  "/api/banking/review": (q) => sp.bankingReview(q),
  "/api/banking/needs-you": () => needsYou(),
  "/api/budget/picture/day-rows": (q) => ci.dayRows(q),
  "/api/budget/picture/layer-lines": (q) => ci.layerLines(q),
  "/api/banking/flow-rows": (q) => ci.flowRows(q),
  "/api/banking/planned-rows": (q) => ci.plannedRows(q, sp.bankingReview(new URLSearchParams({ account: q.get("account") || "", from: `${(q.get("to") || "").slice(0, 7)}-01`, to: q.get("to") || "" }))),
  "/api/amex/needs-you-rows": () => ci.needsYouRows(needsYou().items.filter((i) => i.accountName.includes("Card"))),
  "/api/banking/auto-done": () => autoDone(),
  "/api/amex/weekly-payoff": (q) => sp.amexWeeklyPayoff(q),
  "/api/amex/summary": (q) => sp.amexSummary(q),
  "/api/amex/summary/rows": (q) => sp.amexSummaryRows(q),
  "/api/plaid/items": () => L.plaidItems,
  "/api/plaid/liability-accounts": () => L.liabilityAccounts,
  "/api/plaid/environment": () => ai.plaidEnvironment,
  "/api/forecast/main-bank": () => mainBank(),
  "/api/forecast/on-its-way": (q) => onItsWay(q),
  // "Why this number?" (the matches chip's pop-up): the snapshot, what rolled since, no rows.
  "/api/forecast/bank-balance-explain": () => ({
    asOf: fx.SNAPSHOT_AT,
    displayed: { bankToday: fx.BANK_TODAY.toFixed(2) },
    freshness: { source: "plaid", lastContactAt: fx.SNAPSHOT_AT, lastFailureAt: null, fetchedAt: fx.SNAPSHOT_AT, stale: false, staleReason: null },
    snapshot: { balance: fx.READING.toFixed(2), at: fx.SNAPSHOT_AT, source: "plaid", storedAccountId: null, name: fx.CHECKING.name ?? "Checking", mask: null },
    account: { resolvedExternalId: null, resolvedRowId: null, via: "sole checking", name: fx.CHECKING.name ?? "Checking", mask: null, belongsToItem: null },
    nextSync: { willRefreshBalance: true, whyNot: null },
    items: [],
    accounts: [],
    ledger: { anchorDay: null, sinceAnchor: { rowCount: 0, net: "0.00" }, rows: [], recentRows: [] },
  }),
  "/api/review/proposals": () => ai.reviewProposals,
  "/api/forecast/duplicate-transaction-count": () => ({ duplicateCount: 0 }),
  // plan
  "/api/budget/picture": (q) => budgetPicture(q),
  // The weekly spending item: the Groceries bill feeds the weekly lines (Budget files them under Everyday).
  "/api/budget/weekly-split": () => ({ effectiveFrom: null, weeklyItemId: "ri-groceries", weeklyAmount: "235.00", lines: [], valid: true }),
  "/api/debts": () => plan.debts,
  "/api/debts/balance-history": () => plan.debtBalanceHistory(),
  "/api/debt-plan": () => plan.debtPlan(),
  "/api/bills/summary": (q) => plan.billsSummary(q),
  "/api/reports/spending-facts": (q) => plan.spendingFacts(q),
  "/api/mapping-rules": () => plan.mappingRules,
  "/api/categorization/review": () => plan.categorizationReview(),
  "/api/categorization/review/count": () => ({ total: plan.categorizationReview().total }),
  // The agent
  "/api/agent/findings": () => ai.findings,
  "/api/agent/actions": () => ai.actions,
  "/api/watch": () => watch,
  "/api/watch/record": (q) => watchRecord(q),
  // "This morning": written once at the morning time (07:00), kept; the page shows that time.
  "/api/watch/morning": () => watchMorning(),
  "/api/watch/week-rows": (q) => watchWeekRows(q),
  "/api/watch/card-plan": () => watchCardPlan,
  "/api/cards/get-it-back": () => getItBack,
  "/api/cards/get-it-back/rows": (q) => getItBackRows(q),
  "/api/watch/card-plan/rows": (q) => watchCardPlanRows(q),
  "/api/watch/learned": () => watchLearned,
  "/api/watch/fixes": () => watchFixes,
  ...st.GET_EXACT,
};
/** GET with a path parameter: [RegExp, (match, query) => body | undefined (→ 404)] */
export const GET_PATTERNS = [
  [/^\/api\/budget\/months\/(\d{4}-\d{2}-\d{2})$/, (m) => plan.budgetMonth(m[1])],
  [/^\/api\/budget\/months\/(\d{4}-\d{2}-\d{2})\/rows$/, (m, q) => ci.budgetRows(m[1], q)],
  [/^\/api\/transactions\/([^/]+)$/, (m) => (L.byId(decodeURIComponent(m[1])) ? L.pub(L.byId(decodeURIComponent(m[1]))) : undefined)],
  ...st.GET_PATTERNS,
];
/** Known paths answered with a fixed empty-but-valid body, without a log line. */
export const QUIET_EMPTY = {
  "/api/whats-new": { notes: [], unread: 0 },
  ...st.QUIET_EMPTY,
};
/** Writes with a shaped answer. Everything else answers `{ ok: true }`. Nothing is stored. */
export const WRITES = {
  exact: {
    "POST /api/whats-new/read": (body) => ({ ids: Array.isArray(body.ids) ? body.ids : [] }),
  },
  patterns: [
    // (On its way) "Not from checking": the answer the real route gives (nothing is stored here).
    ["PUT", /^\/api\/forecast\/on-its-way\/([^/]+)\/not-from-checking$/, (m, body) => ({ id: decodeURIComponent(m[1]), notFromChecking: !!body?.notFromChecking })],
  ],
};
