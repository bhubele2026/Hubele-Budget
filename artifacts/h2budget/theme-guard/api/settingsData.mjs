// What the Settings tabs (and the small pages beside them: mapping rules) read. Every name, address and figure is made up.
import * as fx from "./fixture.mjs";
import * as L from "./ledger.mjs";

/** GET /api/settings: the names the household gave its cards. */
export const settings = {
  primaryAccount: L.CHECKING.name,
  preferences: {
    amexCardNames: Object.fromEntries(L.CARDS.map((c) => [c.externalId, c.name])),
    amexCardBrands: Object.fromEntries(L.CARDS.map((c) => [c.externalId, c.brand])),
    amexCardCadence: Object.fromEntries(L.CARDS.map((c) => [c.externalId, c.cadence])),
    daysSinceTrackers: [{ id: "dst-takeout", label: "Takeout", matchType: "keyword", matchValue: "LANTERN THAI" }],
  },
};

const at = (day, time = "15:00:00") => `${day}T${time}.000Z`;
const ms = (day) => Date.parse(at(day));

const members = [
  { id: "user_fixture_alex", email: "alex@example.com", displayName: "Alex", imageUrl: null, isOwner: true, createdAt: ms("2026-05-01"), lastSignInAt: ms("2026-11-10") },
  { id: "user_fixture_sam", email: "sam@example.com", displayName: "Sam", imageUrl: null, isOwner: false, createdAt: ms("2026-05-03"), lastSignInAt: ms("2026-11-08") },
];
const invitations = [
  { id: "inv-1", emailAddress: "jordan@example.com", status: "pending", createdAt: ms("2026-11-06"), updatedAt: ms("2026-11-06"), url: null, revoked: false },
  { id: "inv-2", emailAddress: "casey@example.com", status: "expired", createdAt: ms("2026-08-02"), updatedAt: ms("2026-09-01"), url: null, revoked: false },
];

const recent = (n, txnId, source, band, resolution, resolvedBy = null) => {
  const t = L.byId(txnId);
  return {
    id: `cd-${n}`,
    transactionId: t.id,
    description: t.description,
    amount: t.amount,
    occurredOn: t.occurredOn,
    source,
    band,
    categoryId: t.categoryId,
    categoryName: L.categoryName(t.categoryId),
    resolution,
    resolvedBy,
    decidedAt: at(t.occurredOn, "23:10:00"),
    undoable: band === "auto",
  };
};
const categorizationSettings = {
  autoCategorize: true,
  modelAutoCategorize: false,
  ai: { configured: true, enabled: true },
  engine: { rules: 10, learned: 6, memories: 3, recurring: 22 },
  model: {
    mode: "suggest",
    eligible: false,
    judged: 38,
    verified: 34,
    unreviewed: 4,
    requirements: [
      { key: "ai", label: "AI is on", met: true, current: 1, target: 1 },
      { key: "owner_switch", label: "You turned it on", met: false, current: 0, target: 1 },
      { key: "judged", label: "Suggestions you have judged", met: false, current: 38, target: 50 },
      { key: "accuracy", label: "Right, of the last 50", met: false, current: 34, target: 45 },
    ],
    accuracy: { last50: { right: 34, judged: 38 }, last20: { right: 18, judged: 20 } },
  },
  recent: [
    recent(1, "txn-ca-1113", "rule", "auto", "unreviewed"),
    recent(2, "txn-ca-1112", "memory", "auto", "accepted", "silent"),
    recent(3, "txn-ca-1115", "model", "provisional", "unreviewed"),
    recent(4, "txn-cb-1105", "heuristic", "auto", "corrected", "user"),
    recent(5, "txn-ca-1110", "recurring", "auto", "accepted", "user"),
  ],
  reviewCount: 4,
  backlog: { unfiled: 2, oldestUnfiledOn: "2026-11-09", provisional: 2 },
  banks: L.plaidItems.map((it) => ({ itemId: it.id, name: it.institutionName, lastDataOn: fx.TODAY, lastSyncedAt: fx.SNAPSHOT_AT, autoUpdates: { on: true, reason: "ok" } })),
};

const learnedRules = [
  ["lr-1", "corner grocer", "merchant", "cat-groceries", 14],
  ["lr-2", "lantern thai kitchen", "merchant", "cat-dining", 9],
  ["lr-3", "hilltop fuel", "merchant", "cat-fuel", 11],
  ["lr-4", "sundial hardware", "merchant_account", "cat-home-repair", 6],
  ["lr-5", "willow creek dental", "merchant", "cat-health", 3],
  ["lr-6", "threadline clothing", "merchant_amount", "cat-dining", 2],
].map(([id, signature, scope, categoryId, count], i) => ({
  id,
  signature,
  direction: "out",
  scope,
  plaidAccountId: scope === "merchant_account" ? L.CARD_A.externalId : null,
  amountBandLo: scope === "merchant_amount" ? "25.00" : null,
  amountBandHi: scope === "merchant_amount" ? "100.00" : null,
  categoryId,
  count,
  lastConfirmedAt: at(fx.addDays(fx.TODAY, -(i * 4 + 1))),
  disabled: id === "lr-6",
  source: "correction",
  createdAt: at("2026-06-01"),
}));

const importHistory = {
  items: [
    {
      batchId: "imp-2026-05-02",
      fileName: "household-budget.xlsx",
      importedAt: at("2026-05-02", "14:10:00"),
      counts: { transactions: 412, categories: 16, debts: 5, recurring: 22 },
      replaced: null,
      snapshotId: null,
      restoredAt: null,
      restore: "too_old",
    },
  ],
};

// (Watch W2) The Texts card: an invented, verified member on a made-up number, and the owner's per-member block.
export const watchTexts = {
  phoneLast4: "0142",
  verified: true,
  stopped: false,
  alertsOn: true,
  morningOn: true,
  quietStart: "22:00",
  quietEnd: "07:00",
  morningAt: "07:00",
  greeting: null,
  senderName: "Alex",
  tone: "blunt",
  volume: "all",
  mode: "preview",
  consentText: "By confirming you agree to get budget texts from H2 Budget. Reply STOP to opt out.",
  isOwner: true,
  deliveries: [
    { id: "d1", at: "2026-05-02T13:00:00.000Z", kind: "scheduled", status: "previewed", body: "Clean day yesterday. $212 of $350 left this week.\nH2, for Alex" },
  ],
};
export const watchTextMembers = [
  { userId: "u-alex", firstName: "Alex", isYou: true, verified: true, alertsOn: true, greeting: null, senderName: "Alex", tone: "blunt", volume: "all" },
  { userId: "u-sam", firstName: "Sam", isYou: false, verified: true, alertsOn: true, greeting: "Morning, Sam.", senderName: null, tone: "plain", volume: "morning" },
];

export const GET_EXACT = {
  "/api/watch/texts": () => watchTexts,
  "/api/watch/texts/members": () => watchTextMembers,
  "/api/members": () => members,
  "/api/invitations": () => invitations,
  "/api/categorization/settings": () => categorizationSettings,
  "/api/learned-rules": () => learnedRules,
  "/api/import/history": () => importHistory,
};
export const GET_PATTERNS = [];
export const QUIET_EMPTY = {};
