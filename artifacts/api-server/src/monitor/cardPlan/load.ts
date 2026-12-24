import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql } from "drizzle-orm";
import {
  budgetCategoriesTable,
  cardPlanAccountsTable,
  cardPlanMarksTable,
  cardPlanRulesTable,
  db,
  plaidAccountsTable,
  recurringItemsTable,
  transactionsTable,
  watchRunsTable,
} from "@workspace/db";
import {
  accountNameWithMask as nameWithMask,
  classifyCardCredit,
  creditAmount,
  feeWindow,
  isPaymentOrTransferCredit,
  matchesCardPaymentPattern,
  matchesTransferPhrase,
  onCardAccount,
  REFUND_LOOKBACK_DAYS,
  RENEWAL_SHOW_DAYS,
  spendAmount,
  type GibMoney,
  type GibPeriod,
  type SpendContext,
  type SpendTxn,
} from "@workspace/avalanche-core";
import { loadAccountNamer } from "../../lib/debtNames";
import { addDaysISO, householdDayOf } from "../../lib/householdClock";
import { merchantSignature } from "../../lib/merchantNameExtract";
import { plannedFromItems } from "../plannedItems";
import type { WatchFacts } from "../types";
import type { CardPlanFacts, PlanAccountFacts, PlanRow, PlanRuleFacts, RuleKind } from "./types";

// (Watch: card plan) ONE READ of the household's card-plan rules and the stored rows they judge. Read-only and free:
// no bank call, no model call, no write. Rows are posted ones, from the start of the year (a yearly cap needs the whole
// year) or 75 days back (the recurring check), whichever is earlier, newest first, bounded. A card whose fee is near (or,
// for the Get it back page, any card with a fee) reaches back to the start of the year its fee year began in.

export const CARD_PLAN_ROWS_MAX = 20_000;
export const CARD_PLAN_MARKS_MAX = 5_000;
const PERIODS: readonly string[] = ["monthly", "quarterly", "halfyear", "yearly", "once"];
/** A fee or interest charge by its own words: no reward is paid on it. */
const NO_REWARD_WORDS = /\b(annual (membership )?fee|(renewal )?membership fee|foreign transaction fee|late fee|plan fee|interest charged?|interest on|purchase interest|finance charge|balance transfer|cash advance|returned payment|payment returned)\b/;
/** A bank category that says refund (income tax refunds are not one). */
const PLAID_REFUND = /^(?!INCOME).*(REFUND|RETURN)/i;
/** (Get it back only) A reimbursable purchase is still a purchase; household spending leaves it out. */
const REIMBURSEMENT = "reimbursement";
const MOVES_MONEY = /^(LOAN_PAYMENTS|TRANSFER_IN|TRANSFER_OUT)/i;

/**
 * (Get it back) What a row did, for rewards. On a CARD account the row's own signals decide (the transfer flag, payment
 * patterns, the bank's category), never the budget category (a debt's category aside): a reimbursable or ignored purchase, or a merchant whose name
 * holds "prepay", still earns. Off a card, the household's one rule decides, with Reimbursement read as unfiled.
 */
function moneyOf(tx: SpendTxn, ctx: SpendContext, isCard: boolean, reimbursed: boolean): GibMoney {
  const txCategory = tx.categoryId;
  const seen: SpendTxn = isCard || reimbursed ? { ...tx, categoryId: null } : tx;
  const kind = classifyCardCredit(seen, ctx, { isCardAccount: isCard }) ?? "other_charge";
  if (!isCard) return kind;
  if (spendAmount(tx) > 0) {
    const moves = tx.isTransfer || !!tx.debtId || ctx.debtCategoryIds.has(txCategory ?? "") || matchesTransferPhrase(tx.description) || tx.isExternalCardPayment || MOVES_MONEY.test(tx.pfcDetailed ?? "") || MOVES_MONEY.test(tx.pfcPrimary ?? "") || matchesCardPaymentPattern(tx.description);
    return moves ? "other_charge" : "purchase";
  }
  if (kind === "other_credit" && !isPaymentOrTransferCredit(seen) && !/^INCOME/i.test(tx.pfcDetailed ?? "")) return "refund";
  return kind;
}
const low = (s: string | null | undefined): string => (s ?? "").trim().toLowerCase();

/** The day the card-plan check last ran for this household (from a look's stored detail), or null. */
export async function lastCardPlanDay(householdId: string): Promise<string | null> {
  const [row] = await db
    .select({ day: sql<string | null>`${watchRunsTable.detail}->'cardPlan'->>'day'` })
    .from(watchRunsTable)
    .where(and(eq(watchRunsTable.householdId, householdId), sql`${watchRunsTable.detail}->>'error' is null`, sql`${watchRunsTable.detail}->'cardPlan'->>'day' is not null`))
    .orderBy(desc(watchRunsTable.ranAt))
    .limit(1);
  return row?.day ?? null;
}

export async function loadRuleFacts(householdId: string): Promise<{ accounts: Awaited<ReturnType<typeof readAccounts>>; rules: PlanRuleFacts[] }> {
  const [accounts, rules] = await Promise.all([readAccounts(householdId), readRules(householdId)]);
  return { accounts, rules };
}

const readAccounts = (householdId: string) => db.select().from(cardPlanAccountsTable).where(eq(cardPlanAccountsTable.householdId, householdId)).orderBy(asc(cardPlanAccountsTable.key));

async function readRules(householdId: string): Promise<PlanRuleFacts[]> {
  const rows = await db.select().from(cardPlanRulesTable).where(and(eq(cardPlanRulesTable.householdId, householdId), eq(cardPlanRulesTable.active, true)));
  return rows.map((r) => ({
    ref: r.ref,
    kind: r.kind as RuleKind,
    label: r.label,
    accountKey: r.accountKey,
    terms: (Array.isArray(r.terms) ? r.terms : []).map(low).filter((t) => t !== ""),
    categoryName: r.categoryName ? low(r.categoryName) : null,
    amount: r.amount == null ? null : Number(r.amount),
    period: r.period && PERIODS.includes(r.period) ? (r.period as GibPeriod) : null,
    dueDate: r.dueDate,
    fromDate: r.fromDate,
    creditTerms: (Array.isArray(r.creditTerms) ? r.creditTerms : []).map(low).filter((t) => t !== ""),
    needsEnroll: r.needsEnroll,
    how: r.how,
    rate: r.rate == null ? null : Number(r.rate),
    count: r.count,
    savedOn: householdDayOf(r.updatedAt),
  }));
}

/**
 * `page`: the Get it back read — load even with no rules, reach back over last year and every card's fee year, and read only
 * the cards' own rows plus rows a `merchant_account` rule names. `rowsMax` / `marksMax` lower the caps (tests).
 */
export async function loadCardPlanFacts(householdId: string, todayISO: string, opts: { force?: boolean; page?: boolean; rowsMax?: number; marksMax?: number } = {}): Promise<CardPlanFacts | null> {
  const { accounts: planAccounts, rules } = await loadRuleFacts(householdId);
  const base: CardPlanFacts = { today: todayISO, accounts: [], rules, rows: [], cardAccountIds: [] };
  if (rules.length === 0 && !opts.page) return base;

  const plaid = await db
    .select({ accountId: plaidAccountsTable.accountId, name: plaidAccountsTable.name, officialName: plaidAccountsTable.officialName, mask: plaidAccountsTable.mask, type: plaidAccountsTable.type })
    .from(plaidAccountsTable)
    .where(eq(plaidAccountsTable.householdId, householdId));
  // The one name of an account: a card is its current short name, a bank account its bank name; both followed by the "••" mask.
  const accountName = await loadAccountNamer(householdId);
  const labelOfPlaid = new Map(plaid.map((p) => [p.accountId, nameWithMask(accountName(p.accountId)?.name ?? p.name ?? p.officialName ?? "Account", p.mask)] as const));

  const matched = planAccounts.map((a) => ({ a, hit: plaid.filter((p) => a.mask && p.mask === a.mask && (!a.nameContains || low(`${p.name ?? ""} ${p.officialName ?? ""}`).includes(low(a.nameContains)))) }));
  // A linked account claimed by two plan accounts (the same last digits, not told apart by name) is claimed by neither:
  // guessing which one it is would judge rows against the wrong rules. Both then read "not linked".
  const claims = new Map<string, number>();
  for (const m of matched) for (const p of m.hit) claims.set(p.accountId, (claims.get(p.accountId) ?? 0) + 1);
  const accounts: PlanAccountFacts[] = matched.map(({ a, hit }) => {
    const own = hit.filter((p) => claims.get(p.accountId) === 1);
    return {
      key: a.key,
      label: a.label,
      retiringAfter: a.retiringAfter,
      linked: own.length > 0,
      plaidAccountIds: own.map((p) => p.accountId),
      isCard: own.some((p) => p.type === "credit"),
      annualFee: a.annualFee == null ? null : Number(a.annualFee),
      feeMonth: a.feeMonth,
      feeDay: a.feeDay,
      rewardKind: a.rewardKind === "cash" || a.rewardKind === "points" ? a.rewardKind : null,
      pointValue: a.pointValue == null ? null : Number(a.pointValue),
      feeFrom: a.feeFrom,
      feeTerms: (Array.isArray(a.feeTerms) ? a.feeTerms : []).map(low).filter((t) => t !== ""),
    };
  });
  const keyOfPlaid = new Map(accounts.flatMap((a) => a.plaidAccountIds.map((id) => [id, a.key] as const)));

  const from = [`${todayISO.slice(0, 4)}-01-01`, addDaysISO(todayISO, -75)].sort()[0]!;
  const feeYears = accounts.flatMap((a) => {
    const w = feeWindow({ annualFee: a.annualFee ?? null, feeMonth: a.feeMonth ?? null, feeDay: a.feeDay ?? null, feeFrom: a.feeFrom ?? null }, todayISO);
    return w && (opts.page || w.daysToFee <= RENEWAL_SHOW_DAYS) ? [`${w.start.slice(0, 4)}-01-01`] : [];
  });
  const lastYear = `${Number(todayISO.slice(0, 4)) - 1}-01-01`;
  const reach = [from, ...feeYears, ...(opts.page ? [lastYear] : [])].sort()[0]!;
  // A credit early in the window may refund a purchase made before it.
  const loadFrom = opts.page || feeYears.length > 0 ? addDaysISO(reach, -REFUND_LOOKBACK_DAYS) : reach;
  const rowsMax = opts.rowsMax ?? CARD_PLAN_ROWS_MAX;
  const marksMax = opts.marksMax ?? CARD_PLAN_MARKS_MAX;
  const cats = await db
    .select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name, debtId: budgetCategoriesTable.debtId, kind: budgetCategoriesTable.kind, excludeFromBudget: budgetCategoriesTable.excludeFromBudget })
    .from(budgetCategoriesTable)
    .where(eq(budgetCategoriesTable.householdId, householdId));
  // The page needs only the cards' own rows and the rows a merchant rule names, never every checking row.
  const onlyNeeded = () => {
    const cardKeys = new Set(rules.filter((r) => (r.kind === "earn" || r.kind === "credit" || r.kind === "perk" || r.kind === "stated_reward") && r.accountKey).map((r) => r.accountKey!));
    const ids = accounts.filter((a) => a.isCard || a.annualFee != null || a.rewardKind != null || (a.feeTerms?.length ?? 0) > 0 || cardKeys.has(a.key)).flatMap((a) => a.plaidAccountIds);
    const merchants = rules.filter((r) => r.kind === "merchant_account");
    const words = [...new Set(merchants.flatMap((r) => r.terms.map((t) => t.replace(/^=/, "").trim()).filter((t) => t !== "")))];
    const names = new Set(merchants.flatMap((r) => (r.categoryName ? [r.categoryName] : [])));
    const catIds = cats.filter((c) => names.has(low(c.name))).map((c) => c.id);
    const any = [
      ...(ids.length ? [inArray(transactionsTable.plaidAccountId, ids)] : []),
      ...words.map((w) => ilike(transactionsTable.description, `%${w.replace(/[\\%_]/g, "\\$&")}%`)),
      ...(catIds.length ? [inArray(transactionsTable.categoryId, catIds)] : []),
    ];
    return any.length ? or(...any) : sql`false`;
  };
  const cardIds = new Set(plaid.filter((p) => p.type === "credit").map((p) => p.accountId));
  const [txnRead, recurring, markRead] = await Promise.all([
    db
      .select({
        id: transactionsTable.id,
        date: transactionsTable.occurredOn,
        description: transactionsTable.description,
        amount: transactionsTable.amount,
        plaidAccountId: transactionsTable.plaidAccountId,
        categoryId: transactionsTable.categoryId,
        isTransfer: transactionsTable.isTransfer,
        pfcDetailed: transactionsTable.pfcDetailed,
        pfcPrimary: transactionsTable.pfcPrimary,
        source: transactionsTable.source,
        debtId: transactionsTable.debtId,
        isExternalCardPayment: transactionsTable.isExternalCardPayment,
        refundOfTxnId: transactionsTable.refundOfTxnId,
      })
      .from(transactionsTable)
      .where(and(eq(transactionsTable.householdId, householdId), eq(transactionsTable.pending, false), gte(transactionsTable.occurredOn, loadFrom), lte(transactionsTable.occurredOn, todayISO), opts.page ? onlyNeeded() : undefined))
      .orderBy(desc(transactionsTable.occurredOn), desc(transactionsTable.id))
      .limit(rowsMax + 1),
    db
      .select({ name: recurringItemsTable.name, active: recurringItemsTable.active, categoryId: recurringItemsTable.categoryId, amount: recurringItemsTable.amount })
      .from(recurringItemsTable)
      .where(eq(recurringItemsTable.householdId, householdId)),
    db
      .select({ id: cardPlanMarksTable.id, ruleRef: cardPlanMarksTable.ruleRef, usedOn: cardPlanMarksTable.usedOn })
      .from(cardPlanMarksTable)
      .where(eq(cardPlanMarksTable.householdId, householdId))
      .orderBy(desc(cardPlanMarksTable.usedOn), desc(cardPlanMarksTable.id))
      .limit(marksMax + 1),
  ]);
  const rowsCut = txnRead.length > rowsMax || markRead.length > marksMax;
  const txns = txnRead.slice(0, rowsMax);
  const marks = markRead.slice(0, marksMax);
  // The one spending rule decides what a row did on a card (a purchase, a refund, a payment).
  const ctx: SpendContext = { categoriesById: new Map(cats.map((c) => [c.id, c] as const)), debtCategoryIds: new Set(cats.filter((c) => c.debtId).map((c) => c.id)) };
  const catName = new Map(cats.map((c) => [c.id, low(c.name)] as const));
  const rows: PlanRow[] = txns.map((t) => {
    const tx: SpendTxn = { ...t, source: t.source ?? "" };
    const text = low(t.description);
    return {
    id: t.id,
    date: t.date,
    amount: Math.round(Number(t.amount) * 100) / 100,
    plaidAccountId: t.plaidAccountId,
    accountKey: t.plaidAccountId ? (keyOfPlaid.get(t.plaidAccountId) ?? null) : null,
    accountLabel: t.plaidAccountId ? (labelOfPlaid.get(t.plaidAccountId) ?? "an account") : "an account",
    text,
    signature: merchantSignature(t.description),
    category: t.categoryId ? (catName.get(t.categoryId) ?? null) : null,
    categoryId: t.categoryId ?? null,
    isTransfer: t.isTransfer,
    interestHint: /INTEREST_CHARGE/i.test(t.pfcDetailed ?? ""),
    money: moneyOf(tx, ctx, onCardAccount(t, cardIds), !!t.categoryId && catName.get(t.categoryId) === REIMBURSEMENT),
    refundLinked: !!t.refundOfTxnId || PLAID_REFUND.test(t.pfcDetailed ?? ""),
    cardCents: Math.round(spendAmount(tx) * 100) - Math.round(creditAmount(tx) * 100),
    noReward: /INTEREST_CHARGE|^BANK_FEES/i.test(t.pfcDetailed ?? "") || /^BANK_FEES/i.test(t.pfcPrimary ?? "") || NO_REWARD_WORDS.test(text),
    };
  });

  const doneToday = !opts.force && (await lastCardPlanDay(householdId)) === todayISO;
  const planned = plannedFromItems(recurring);
  return {
    today: todayISO,
    accounts,
    rules,
    rows,
    marks,
    rowsCut,
    cardAccountIds: plaid.filter((p) => p.type === "credit").map((p) => p.accountId),
    rowsFrom: from,
    planned: { signatures: planned.signatures, items: planned.items, txnIds: [] },
    doneToday,
  };
}

/** A Watch look also knows the rows the household's plan ledger matched (the same ids `repeat_unplanned` reads). */
export function withLedgerPlanned(cp: CardPlanFacts | null, watch: WatchFacts | undefined): CardPlanFacts | null {
  if (!cp || !watch) return cp;
  return { ...cp, planned: { signatures: cp.planned?.signatures ?? [], items: cp.planned?.items ?? [], txnIds: watch.plannedTxnIds } };
}
