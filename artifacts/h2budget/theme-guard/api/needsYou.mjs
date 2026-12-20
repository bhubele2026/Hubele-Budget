// GET /api/banking/needs-you — Banking's "Needs you" list for the invented household: four rows the
// ledger really holds (two on Everyday Checking at Cedar Hollow Bank, two on Card A), two to match and
// two to file, one with no suggestion and one still pending. Nothing here is real.
import * as fx from "./fixture.mjs";
import * as L from "./ledger.mjs";

const newestOut = (acct) =>
  L.ALL.filter((t) => t.plaidAccountId === acct.externalId && Number(t.amount) < 0 && t.occurredOn <= fx.TODAY)
    .sort((a, b) => (a.occurredOn < b.occurredOn ? 1 : a.occurredOn > b.occurredOn ? -1 : a.id < b.id ? 1 : -1));

function build() {
  const chk = newestOut(fx.CHECKING);
  const card = newestOut(L.CARD_A);
  const like = (rows, re) => rows.find((t) => re.test(`${t.description} ${t.displayName ?? ""}`));
  const used = new Set();
  const take = (t) => (t && !used.has(t.id) ? (used.add(t.id), t) : undefined);
  const carIns = take(like(chk, /OAKMONT MUTUAL AUTO/i) ?? chk[0]);
  const market = take(like(card, /FRESHFIELD|MARKET|GROCER/i) ?? card[0]);
  const unclear = take(like(chk, /PAWS AND CO/i) ?? chk[1]);
  const pendingFun = take(card.find((t) => t.pending && !used.has(t.id)) ?? like(card, /CINEMA|BISTRO|COFFEE/i) ?? card[1]);
  // Two more card rows the count counts: an older charge with no category, and one H2 filed but is not sure of.
  const olderBare = take(card.find((t) => !t.pending && !t.categoryId && !used.has(t.id)));
  const olderGuess = take(card.find((t) => !t.pending && t.categoryId && !used.has(t.id)));
  const picks = [
    { t: carIns, acct: fx.CHECKING, kind: "match", suggestion: { label: "the Car insurance · Oakmont Mutual payment, planned $186.00 on Nov 5", planOccurrenceId: "ri-car-ins|2026-11-05", confidence: "medium" }, reason: "Looks like the Car insurance · Oakmont Mutual payment, planned $186.00 on Nov 5. Confirm the match or pick another." },
    { t: market, acct: L.CARD_A, kind: "category", suggestion: { label: "Groceries", categoryId: "cat-groceries", reviewItemId: "rv-fixture-1", confidence: "medium" }, reason: "H2's best guess. Confirm the category." },
    { t: unclear, acct: fx.CHECKING, kind: "match", suggestion: null, reason: "Not matched to the plan yet. Match it or mark it not in the plan." },
    { t: pendingFun, acct: L.CARD_A, kind: "category", suggestion: { label: "Dining & fun", categoryId: "cat-dining", confidence: "low" }, reason: "Learned from a correction. Confirm the category." },
    { t: olderBare, acct: L.CARD_A, kind: "category", suggestion: null, reason: "No category yet. Pick one." },
    { t: olderGuess, acct: L.CARD_A, kind: "category", suggestion: null, reason: "H2 isn't sure of the category." },
  ].filter((p) => p.t);
  const items = picks.map((p, i) => ({
    id: `${p.kind}:${p.t.id}`,
    txId: p.t.id,
    accountName: `${p.acct.institution} ${p.acct.name}`.trim(),
    mask: p.acct.mask,
    date: p.t.occurredOn,
    // The unclear row carries a long payee, as a bank writes a card payment (invented digits).
    name: p.t === unclear ? "Payment To Orchard Card Ending In 8842" : p.t.displayName || p.t.description,
    amount: p.t.amount,
    pending: !!p.t.pending,
    categoryName: p.t.categoryId ? (fx.categories.find((c) => c.id === p.t.categoryId)?.name ?? null) : null,
    kind: p.kind,
    suggestion: p.suggestion,
    reason: p.reason,
  }));
  // `ids` is the counted set, the very rows behind `count`: the Cards, Register and Reconcile orange all read it.
  return { throughDate: fx.TODAY, count: items.length, ids: items.map((i) => i.txId), truncated: false, items, autoDone: { matched: 9, categorized: 14, since: "2026-11-03" } };
}

export const needsYou = () => build();

/** GET /api/banking/auto-done — what H2 sorted on its own this week, each with its undo id (invented). */
export const autoDone = () => ({
  since: "2026-11-03",
  matched: 1,
  categorized: 1,
  truncated: false,
  items: [
    { kind: "match", undoId: "res-auto-fixture-1", txnId: "txn-rent-1101", at: "2026-11-02T14:00:00.000Z", planKey: "ri-rent|2026-11-01", categoryId: null, label: "Rent · Birchwood Apartments" },
    { kind: "category", undoId: "dec-auto-fixture-2", txnId: "txn-fixture-2", at: "2026-11-06T14:00:00.000Z", planKey: null, categoryId: "cat-groceries", label: "Groceries" },
  ],
});
