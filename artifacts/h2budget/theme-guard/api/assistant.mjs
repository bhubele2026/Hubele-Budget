// "Handled by H2" and the proposed fixes for the invented household: two findings,
// a few actions. Every word is made up.
import * as fx from "./fixture.mjs";

export const findings = {
  findings: [
    {
      id: "find-gas",
      kind: "bill_increase",
      severity: "watch",
      confidence: "confirmed",
      payload: { bill: "Gas · Lakeside Energy", plannedAmount: 88, lastAmount: 104.2, monthsHigher: 2 },
      firstSeen: "2026-10-13T12:00:00.000Z",
      lastSeen: "2026-11-09T12:00:00.000Z",
      resolvedAt: null,
      dismissedAt: null,
    },
    {
      id: "find-dining",
      kind: "category_acceleration",
      severity: "info",
      confidence: "estimate",
      payload: { category: "Dining & fun", usualAmount: 420, thisMonthSoFarAmount: 221.75, daysIntoMonth: 10 },
      firstSeen: "2026-11-08T12:00:00.000Z",
      lastSeen: "2026-11-09T12:00:00.000Z",
      resolvedAt: null,
      dismissedAt: null,
    },
  ],
};
const A = (id, type, targetKind, targetId, outcome, createdAt, reversible = false) => ({ id, runId: "run-nightly-1109", type, targetKind, targetId, outcome, reversible, undoneAt: null, createdAt });
export const actions = {
  actions: [
    A("act-1", "set_category", "transaction", "txn-ca-1113", "applied", "2026-11-10T06:05:00.000Z", true),
    A("act-2", "propose", "proposal", "prop-stall", "proposed", "2026-11-10T06:05:10.000Z"),
    A("act-3", "finding", "finding", "find-gas", "needs_attention", "2026-11-09T06:05:00.000Z"),
    A("act-4", "recap", "recap", null, "applied", "2026-11-09T13:00:00.000Z"),
  ],
};

export const health = {
  status: "ok",
  version: "dev",
  jobs: { mode: "on", started: true, failedLast24h: 0, dlq: 0 },
  ai: { enabled: true, configured: true, provider: "fake" },
  sms: { provider: "console", configured: false, mode: "preview" },
  plaid: { webhookUrlSet: true },
};
export const plaidEnvironment = { env: "production", configured: true, configError: null, nonProdItemCount: 0, nonProdItems: [] };
/** GET /api/review/proposals: one fix H2 proposes (the car insurance row it takes as paid). */
export const reviewProposals = {
  window: { from: fx.addDays(fx.TODAY, -30), to: fx.TODAY, days: 30 },
  count: 1,
  truncated: false,
  items: [
    {
      key: "bill_match:ri-car-ins|2026-11-05",
      proposalHash: "fixture-hash-1",
      kind: "bill_match",
      rows: [
        {
          id: "txn-oakmont-auto-1105",
          date: "2026-11-05",
          displayName: "Oakmont Mutual Auto payment",
          description: "OAKMONT MUTUAL AUTO PMT",
          amount: "-186.00",
          pending: false,
          source: "plaid",
          account: { id: fx.CHECKING.rowId, institution: fx.CHECKING.institution, name: fx.CHECKING.name, mask: fx.CHECKING.mask, externalId: fx.CHECKING.externalId },
          category: { id: "cat-insurance", name: "Insurance" },
          occurrence: { planKey: "ri-car-ins|2026-11-05", recurringItemId: "ri-car-ins", occurrenceDate: "2026-11-05" },
        },
      ],
      rowCount: 1,
      truncated: false,
      total: "-186.00",
      evidence: [
        { field: "bill_suggestion", value: "Car insurance · Oakmont Mutual" },
        { field: "amount_match", value: "186.00" },
        { field: "name_match", value: "OAKMONT MUTUAL" },
      ],
      action: { code: "confirm_bill_match", target: { kind: "bill", id: "ri-car-ins", label: "Car insurance · Oakmont Mutual", categoryId: "cat-insurance", categoryName: "Insurance" } },
      applyWith: ["review_mark_matched"],
    },
  ],
};
