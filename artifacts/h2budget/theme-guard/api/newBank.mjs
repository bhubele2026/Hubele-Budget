// THE NEW-BANK HOUSEHOLD: the invented household with a second checking account at the card issuer (set as the main
// bank, or not yet chosen) and four cards, two of them sharing a last four. Chosen per request by the `x-household`
// header (`newbank` | `pick`); without it every page sees the usual two-card household, so the guards are untouched.
// It edits the shared ledger lists IN PLACE and puts them back, so nothing else needs to know. Nothing here is real.
import * as fx from "./fixture.mjs";
import * as L from "./ledger.mjs";

const { TODAY, money, r2, sum, addDays } = L;

export const CHECKING2 = {
  rowId: "pa-issuer-checking-3301",
  externalId: "acc-ext-issuer-checking-3301",
  name: "Issuer Checking",
  mask: "3301",
  subtype: "checking",
  institution: L.CARD_ISSUER,
};
// Four cards. B and C share a last four (2044) and are told apart by name; A's name is long on purpose.
export const CARD_C = { rowId: "pa-card-c-2044", externalId: "acc-ext-card-c-2044", name: "Gold", mask: "2044", subtype: "credit card", institution: L.CARD_ISSUER, cadence: "weekly", brand: "silver" };
export const CARD_D = { rowId: "pa-card-d-9015", externalId: "acc-ext-card-d-9015", name: "Delta", mask: "9015", subtype: "credit card", institution: L.CARD_ISSUER, cadence: "monthly", brand: "silver" };
const NAMES = { [L.CARD_A.externalId]: "Everyday Household Rewards Visa Signature", [L.CARD_B.externalId]: "Platinum" };

const SHOPS = [
  ["CORNER GROCER #114", "Corner Grocer", "cat-groceries"],
  ["HILLTOP FUEL 0221", "Hilltop Fuel", "cat-fuel"],
  ["LANTERN THAI KITCHEN", "Lantern Thai Kitchen", "cat-dining"],
  ["MOSSY OAK COFFEE", "Mossy Oak Coffee", "cat-dining"],
];
function row(id, date, description, amount, acct, x = {}) {
  const isChecking2 = acct === CHECKING2;
  return {
    id, occurredOn: date, occurredAt: null, description, amount: money(amount), account: acct.name, categoryId: x.categoryId ?? null,
    forecastFlag: isChecking2, _unplanned: false, reviewed: true, isTransfer: x.transfer ?? false, isTransferUserOverridden: false,
    categoryLockedByUser: false, splits: [], isExternalCardPayment: x.cardPayment ?? false, sentToReviewAt: null, notes: null,
    source: isChecking2 ? "plaid" : L.CARD_SOURCE, member: null, plaidTransactionId: `ptx-${id}`, plaidAccountId: acct.externalId,
    debtId: null, pfcDetailed: null, pending: false, matchedRuleId: null, displayName: x.displayName ?? description,
    merchantSignature: description.toLowerCase().replace(/[^a-z]+/g, " ").trim(), paymentState: null, confirmedByTxnId: null,
    expiredHold: false, expiredPair: false,
  };
}
function extraRows() {
  const out = [];
  let n = 0;
  // Purchases on the two new cards, the last five weeks to today.
  for (const [card, tag, step] of [[CARD_C, "cc", 2], [CARD_D, "cd", 3]]) {
    for (let k = 0; k < 14; k++) {
      const d = addDays(TODAY, -k * step);
      const s = SHOPS[(k + (tag === "cd" ? 2 : 0)) % SHOPS.length];
      out.push(row(`txn-${tag}-${String(++n).padStart(3, "0")}`, d, s[0], -r2(14 + ((k * 37) % 71)), card, { categoryId: s[2], displayName: s[1] }));
    }
  }
  // Card payments from BOTH checkings: the old one pays A and B (already in the ledger), the new one pays Gold and Delta.
  for (const [card, day, amount] of [[CARD_C, addDays(TODAY, -5), 212.4], [CARD_D, addDays(TODAY, -20), 330]]) {
    const tag = `${card.mask}-${day.replace(/-/g, "")}`;
    out.push(row(`txn-rcv2-${tag}`, day, "PAYMENT RECEIVED - THANK YOU", amount, card, { cardPayment: true, transfer: true, displayName: "Payment received" }));
    out.push(row(`txn-pay2-${tag}`, day, `${card.name.toUpperCase()} AUTOPAY`, -amount, CHECKING2, { categoryId: "cat-debt", cardPayment: true, displayName: `${card.name} payment` }));
  }
  return out;
}

const original = {
  cards: [...L.CARDS],
  accounts: [...L.ACCOUNTS],
  itemAccounts: [...L.cardPlaidItem.accounts],
  liability: [...L.liabilityAccounts],
  names: Object.fromEntries(L.CARDS.map((c) => [c.externalId, c.name])),
  owed: { ...L.CARD_OWED },
  all: [...L.ALL],
};
let applied = "base";
let added = [];

function restore() {
  L.CARDS.splice(0, L.CARDS.length, ...original.cards);
  L.ACCOUNTS.splice(0, L.ACCOUNTS.length, ...original.accounts);
  L.cardPlaidItem.accounts = [...original.itemAccounts];
  L.liabilityAccounts.splice(0, L.liabilityAccounts.length, ...original.liability);
  for (const c of original.cards) c.name = original.names[c.externalId];
  for (const k of Object.keys(L.CARD_OWED)) delete L.CARD_OWED[k];
  Object.assign(L.CARD_OWED, original.owed);
  L.ALL.splice(0, L.ALL.length, ...original.all);
}

export function applyHousehold(mode) {
  const want = mode === "newbank" || mode === "pick" ? mode : "base";
  const cur = applied === "base" ? "base" : "new";
  if (want === "base") {
    if (cur !== "base") restore();
    applied = "base";
    return;
  }
  if (cur === "base") {
    added = extraRows();
    L.CARDS.push(CARD_C, CARD_D);
    L.ACCOUNTS.push(CHECKING2, CARD_C, CARD_D);
    for (const c of L.CARDS) if (NAMES[c.externalId]) c.name = NAMES[c.externalId];
    L.ALL.push(...added);
    L.ALL.sort((a, b) => (a.occurredOn !== b.occurredOn ? (a.occurredOn < b.occurredOn ? 1 : -1) : a.id < b.id ? 1 : -1));
    for (const c of [CARD_C, CARD_D]) L.CARD_OWED[c.externalId] = r2(-sum(L.ALL.filter((t) => t.plaidAccountId === c.externalId && t.occurredOn <= TODAY)));
    const acctOf = (c) => ({ id: c.rowId, accountId: c.externalId, name: c.name, officialName: c.name, mask: c.mask, type: "credit", subtype: "credit card", importCutoffDate: null, firstSyncCompletedAt: "2026-05-02T14:00:00.000Z", snapshot: { balance: money(L.CARD_OWED[c.externalId]), at: fx.SNAPSHOT_AT, source: "plaid" } });
    L.cardPlaidItem.accounts = [
      { id: CHECKING2.rowId, accountId: CHECKING2.externalId, name: CHECKING2.name, officialName: CHECKING2.name, mask: CHECKING2.mask, type: "depository", subtype: "checking", importCutoffDate: null, firstSyncCompletedAt: "2026-05-02T14:00:00.000Z", snapshot: { balance: money(4180.55), at: fx.SNAPSHOT_AT, source: "plaid" } },
      ...L.CARDS.map(acctOf),
    ];
    for (const c of [CARD_C, CARD_D]) L.liabilityAccounts.push({ ...L.liabilityAccounts[0], id: c.rowId, accountId: c.externalId, name: c.name, officialName: c.name, mask: c.mask, balance: money(L.CARD_OWED[c.externalId]) });
  }
  applied = want;
}

/** GET /api/forecast/main-bank for the current household. */
export function mainBank() {
  const acct = (a, isMain) => ({ id: a.rowId, accountId: a.externalId, name: a.name, mask: a.mask, subtype: a.subtype, institutionName: a.institution, isMain });
  if (applied === "base") return { state: "ok", mainBankId: L.CHECKING.rowId, accounts: [acct(L.CHECKING, true)] };
  if (applied === "pick") return { state: "pick", mainBankId: null, accounts: [acct(L.CHECKING, false), acct(CHECKING2, false)] };
  return { state: "ok", mainBankId: CHECKING2.rowId, accounts: [acct(L.CHECKING, false), acct(CHECKING2, true)] };
}
