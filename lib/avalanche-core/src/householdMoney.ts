// ⭐ (PR-H, owner decisions 7 and 12) THE ONE HOUSEHOLD MONEY MODEL — pure,
// dependency-free (see the package header): one household calculation, where
// bank balances, weekly spending, bills and debt payments fit together
// without counting money twice.
//
// Cash moves only through checking rows (`classifyCashRows`, `cashRows.ts`)
// and unresolved plans. Card rows never move cash; they size a future Amex
// payoff plan (`computeWeeklyPayoff`, `artifacts/api-server/src/lib/
// amexAnchor.ts`). `classifyMovement` gives every ledger row exactly ONE
// `coverage` (what the row is FOR) and ONE `timing` (which pool it moves
// through), so the three callers that currently each derive their own answer
// — the spine's spend windows, the Spending report, and the Budget allowance
// card — can be pointed at ONE classifier instead of three copies that drift.
//
// ⚠️ THIS MODULE CHANGES NO DISPLAYED FIGURE ON ITS OWN. It is exported and
// tested here, and `artifacts/api-server/src/lib/moneyContext.ts` loads what
// it needs, but nothing in production reads a figure from it yet (PR8r/PR10
// switch figures onto it) — see `docs/reviews/2026-09-14-household-money-core.md`
// for the parity proof and every class of row where its answer differs from
// what is displayed today.
//
// coverage — precedence, first match wins:
//   1. the core spending rule (`classifyOutflow`) says transfer / debt payment /
//      card payment / income / excluded. Bank-noise and an excluded category
//      both fold into "excluded"/"transfer" the same way the Spending report
//      already folds them (`bank_noise` has always landed in
//      `excluded.transfersTotal`, beside real transfers);
//   2. a CONFIRMED bill match (`ctx.matchedTxnIds`), or a TIER-2 PAIR
//      (`ctx.tier2PairedTxnIds`, injected; empty when omitted) → bill_matched;
//   3. otherwise → spending.
//
// ⭐ (Stage 12) A charge has a category and nothing else. No tag (Weekly,
// Monthly, Unplanned, Reimbursable) is read: the row classifier sees only the
// row's account, amount, category, source and its matches.
//
// An inflow (`classifyOutflow`'s "not_outflow": the row is not an outflow at
// all) is not covered by the outflow rule, so it is decided on its own
// footing: real income (`isRealIncome`) is `income`; (B6) a refund
// (`classifyRefund`, with S6 `isCardAccount` from `ctx.cardAccountIds`) is
// `refund`, and `nets` names the coverage it takes money off — placed by steps
// 2-3 above exactly as a purchase would be; every other inflow (a
// transfer in, a debt draw, an unmarked deposit) is `excluded`, as before.
// `spendNetCents` does the netting: per account, inside a window, never
// below zero (docs/reviews/2026-10-08-b6-refunds.md).
//
// timing — which pool the row moves through:
//   - `checking`: the row is on the household's tracked checking account —
//     the SAME bank-row identity `classifyCashRows`/`isBankRow` use (this
//     module calls `isBankRow` directly), so a row this calls "checking" and
//     a row the cash ledger counts are always the same set. With no resolved
//     checking account no PLAID row is checking, but a manual row (no Plaid
//     account, source not a card) still is — exactly as the cash rule counts
//     it ("cash moves only through checking rows");
//   - `card`: the row is on the Amex ledger itself (`CARD_LEDGER_SOURCES`,
//     mirrored from `AMEX_TXN_SOURCES` in
//     `artifacts/api-server/src/lib/amexAnchor.ts` — avalanche-core cannot
//     import from api-server, so the two lists are pinned equal by
//     `artifacts/api-server/src/lib/moneyContext.test.ts`). It never moves
//     cash; it sizes a future Amex payoff plan;
//   - `none`: neither.
//
// ⚠️ NOT YET: section A's third timing, "via an Amex payoff on date Y" (a card
// row tied to the payoff that settles it), needs the payoff hooks
// (`everydayHooks`), which ship with PR8r. Until then a card row's timing is
// `card` with its own date.

import { isBankRow, type BankAccountIds } from "./cashRows";
import {
  CARD_LEDGER_SOURCES,
  classifyOutflow,
  classifyRefund,
  creditAmount,
  isRealIncome,
  onCardAccount,
  spendAmount,
  type OutflowRule,
  type SpendContext,
  type SpendTxn,
} from "./spendingRule";

export const MOVEMENT_COVERAGES = [
  "transfer",
  "debt_payment",
  "card_payment",
  "bill_matched",
  "spending",
  "income",
  "excluded",
  // (B6) Money back on a spending account; `nets` says which coverage it reduces.
  "refund",
] as const;
export type MovementCoverage = (typeof MOVEMENT_COVERAGES)[number];

/**
 * (B6) The coverages a refund can net: the ones step 2-3 place a purchase in.
 * A refund is never itself a transfer, debt payment, card payment, income or
 * excluded row — those credits are not refunds.
 */
export type RefundNets = Extract<MovementCoverage, "bill_matched" | "spending">;

export type MovementTiming =
  | { kind: "checking"; date: string }
  | { kind: "card"; accountId: string; date: string }
  | { kind: "none" };

/**
 * (S3) Which rule placed a row — said, never re-derived:
 *   step 1 (the core spending rule): transfer · bank_noise · debt_payment ·
 *     card_payment · excluded_category · income_category (an outflow filed to
 *     an income category); and for an inflow: income (real income) ·
 *     inflow_other (a transfer in, a debt draw, an unmarked deposit);
 *   steps 2-3 (where a purchase is placed): bill_match_confirmed ·
 *     bill_match_tier2 · spending.
 * A refund carries the placement rule of the coverage it nets (its own
 * coverage, `refund`, already says it is money back).
 */
export const MOVEMENT_RULES = [
  "transfer",
  "bank_noise",
  "debt_payment",
  "card_payment",
  "excluded_category",
  "income_category",
  "income",
  "inflow_other",
  "bill_match_confirmed",
  "bill_match_tier2",
  "spending",
] as const;
export type MovementRule = (typeof MOVEMENT_RULES)[number];

export interface MovementClassification {
  coverage: MovementCoverage;
  timing: MovementTiming;
  /** (B6) Present only on a `refund`: the coverage it takes money off. */
  nets?: RefundNets;
  /**
   * (S3) Which rule placed the row (`MovementRule`). Present only when the
   * caller asks (`classifyMovement(row, ctx, { explain: true })`); it never
   * changes `coverage`, `timing` or `nets`.
   */
  rule?: MovementRule;
  /** (S3) The core spending rule's own rule name (`classifyOutflow`), beside `rule`. */
  outflowRule?: OutflowRule;
}

/** (S3) `classifyMovement`'s options. */
export interface ClassifyMovementOptions {
  /** Also say which rule placed the row (`rule`, `outflowRule`). Off by default. */
  explain?: boolean;
}

/**
 * Ledger-source values that are an Amex card's own rows, never cash. Mirrors
 * `AMEX_TXN_SOURCES` (`artifacts/api-server/src/lib/amexAnchor.ts`) — see the
 * file header for why this is a mirror, not an import, and where the two are
 * pinned equal.
 */
export { CARD_LEDGER_SOURCES };

/** The row `classifyMovement` reads: the core outflow fields and identity.
 *  Every field required, same reasoning as
 *  `SpendTxn`: a caller that forgets one fails to compile instead of
 *  classifying with a silent default. */
export interface MovementRow extends SpendTxn {
  id: string;
  /** ISO date (`YYYY-MM-DD`), household-local. */
  occurredOn: string;
  plaidAccountId: string | null;
}

export interface MovementContext extends SpendContext {
  /**
   * The household's tracked checking account: `isBankRow`'s third argument.
   * Null with no bank account resolved — then no Plaid row is checking, while a
   * manual row still is (see the file header).
   */
  checkingAccountExternalId: BankAccountIds;
  /**
   * Transaction ids with a CONFIRMED bill match: a `forecast_resolutions` row
   * with status `matched` or `partial` whose `matched_txn_id` is this row — or
   * the pending row this posted row replaced (the loader carries it across).
   */
  matchedTxnIds: ReadonlySet<string>;
  /**
   * Transaction ids a tier-2 match pairs with a bill (step 2's second half).
   * Injected: PR8r supplies it
   * from the match tiers. Omitted = empty.
   */
  tier2PairedTxnIds?: ReadonlySet<string>;
  /**
   * (S6) The household's Plaid CREDIT accounts, by external id
   * (`plaid_accounts.account_id` where `type = 'credit'`, any issuer). A credit
   * on one is money back on a card (`classifyRefund`'s card-credit rule, via
   * `onCardAccount`), exactly as on an Amex ledger source. Required, like every
   * row field: a context that forgot it would quietly stop netting returns on
   * those cards.
   */
  cardAccountIds: ReadonlySet<string>;
}

function timingOf(row: MovementRow, ctx: MovementContext): MovementTiming {
  if (isBankRow(row.source, row.plaidAccountId, ctx.checkingAccountExternalId)) {
    return { kind: "checking", date: row.occurredOn };
  }
  const source = (row.source ?? "").toLowerCase();
  if ((CARD_LEDGER_SOURCES as readonly string[]).includes(source)) {
    return { kind: "card", accountId: row.plaidAccountId ?? row.source, date: row.occurredOn };
  }
  return { kind: "none" };
}

/**
 * ⭐ THE ONE ROW CLASSIFIER. See the file header for the full precedence and
 * timing rules. Exactly one `coverage`, exactly one `timing`, every time.
 * (S3) With `{ explain: true }` it also says which rule placed the row
 * (`rule`, `outflowRule`); every other field is the same either way.
 */
export function classifyMovement(
  row: MovementRow,
  ctx: MovementContext,
  opts: ClassifyMovementOptions = {},
): MovementClassification {
  const timing = timingOf(row, ctx);
  const said = (
    m: MovementClassification,
    rule: MovementRule,
    outflowRule: OutflowRule,
  ): MovementClassification => (opts.explain ? { ...m, rule, outflowRule } : m);

  // Step 1: the core spending rule. Only transfer / debt payment / card payment
  // / an outflow in an income category / an excluded category / bank noise /
  // "not an outflow" come back here; everything else is "spend" for this
  // module to place.
  const core = classifyOutflow(row, ctx);
  switch (core.kind) {
    case "transfer":
      return said({ coverage: "transfer", timing }, "transfer", core.rule);
    case "bank_noise": // folds into "transfer" — exactly how the Spending report already buckets bank noise
      return said({ coverage: "transfer", timing }, "bank_noise", core.rule);
    case "debt_payment":
      return said({ coverage: "debt_payment", timing }, "debt_payment", core.rule);
    case "card_payment":
      return said({ coverage: "card_payment", timing }, "card_payment", core.rule);
    case "excluded_category":
      return said({ coverage: "excluded", timing }, "excluded_category", core.rule);
    case "income":
      return said({ coverage: "income", timing }, "income_category", core.rule);
    case "not_outflow": {
      if (isRealIncome(row, ctx)) return said({ coverage: "income", timing }, "income", core.rule);
      // (B6) A refund nets the coverage a purchase would have.
      // (S6) On any issuer's credit account, not only an Amex source.
      if (classifyRefund(row, ctx, { isCardAccount: onCardAccount(row, ctx.cardAccountIds) })) {
        const place = placeOf(row, ctx);
        return said({ coverage: "refund", timing, nets: place.coverage }, place.rule, core.rule);
      }
      return said({ coverage: "excluded", timing }, "inflow_other", core.rule);
    }
    case "spend":
      break;
  }
  const place = placeOf(row, ctx);
  return said({ coverage: place.coverage, timing }, place.rule, core.rule);
}

/** Steps 2-3: where a purchase (or, B6, the refund of one) is placed, and (S3) by which rule. */
function placeOf(row: MovementRow, ctx: MovementContext): { coverage: RefundNets; rule: MovementRule } {
  if (ctx.matchedTxnIds.has(row.id)) return { coverage: "bill_matched", rule: "bill_match_confirmed" };
  if (ctx.tier2PairedTxnIds?.has(row.id)) return { coverage: "bill_matched", rule: "bill_match_tier2" };
  return { coverage: "spending", rule: "spending" };
}

// ── (B6) Refunds net: per account, inside a window, never below zero ───────

/**
 * The account a row nets on: its Plaid account, else its ledger source (a
 * workbook Amex row, a manual row). A refund only ever nets spending on the
 * same account.
 */
export function netAccountOf(row: { plaidAccountId: string | null; source: string }): string {
  return row.plaidAccountId ?? `source:${row.source}`;
}

/**
 * One classified row as the spending figures read it — the shape
 * `MetricsSpendRow` (metrics.ts) already has, plus its account.
 */
export interface SpendRow {
  /** The coverage the row counts in; a refund carries the coverage it nets. */
  coverage: string;
  /** Signed dollars: + a purchase (`spendAmount`), − a refund (`creditAmount`). 0 for anything else. */
  spend: number | string;
  /** `netAccountOf(row)`. Absent: every such row nets on one shared account. */
  account?: string;
}

/** ⭐ (B6) A row as `spendNetCents` reads it: a refund moves into the coverage it nets, with its credit negative. */
export function spendRowOf(
  row: MovementRow,
  m: MovementClassification,
): { coverage: MovementCoverage; spend: number; account: string } {
  const account = netAccountOf(row);
  if (m.coverage === "refund" && m.nets) return { coverage: m.nets, spend: -creditAmount(row), account };
  return { coverage: m.coverage, spend: spendAmount(row), account };
}

const rowCents = (v: number | string): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

/**
 * ⭐ (B6) A WINDOW'S SPENDING, REFUNDS NETTED. The caller passes the rows of ONE
 * window. On each account a refund takes its credit off the spending it nets,
 * and no account goes below zero; the figure is the sum over accounts. With no
 * refund it is the plain sum.
 */
export function spendNetCents(rows: readonly SpendRow[]): number {
  const by = new Map<string, number>();
  for (const r of rows) {
    if (r.coverage !== "spending") continue;
    const key = r.account ?? "";
    by.set(key, (by.get(key) ?? 0) + rowCents(r.spend));
  }
  let total = 0;
  for (const v of by.values()) total += Math.max(0, v);
  return total;
}

/**
 * What is left of a period's cap: cap + carry-over − spent, in cents (negative
 * when over; the carry-over is ≤ 0).
 */
export function allowanceRemainingCents(capCents: number, adjustmentCents: number, spentCents: number): number {
  return capCents + adjustmentCents - spentCents;
}
