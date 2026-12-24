import { and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";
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
  onCardAccount,
  RENEWAL_SHOW_DAYS,
  spendAmount,
  type GibPeriod,
  type SpendContext,
  type SpendTxn,
} from "@workspace/avalanche-core";
import { loadAccountNamer } from "../../lib/debtNames";
import { addDaysISO } from "../../lib/householdClock";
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
const NO_REWARD_WORDS = /\b(annual (membership )?fee|interest charged?|purchase interest|finance charge|late fee)\b/;
/** (Get it back only) The card pays its reward on a reimbursable charge; household spending still leaves it out. */
const REIMBURSEMENT = "reimbursement";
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
  }));
}

/** `page`: the Get it back read — load even with no rules, and reach back over every card's fee year. */
export async function loadCardPlanFacts(householdId: string, todayISO: string, opts: { force?: boolean; page?: boolean } = {}): Promise<CardPlanFacts | null> {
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
    };
  });
  const keyOfPlaid = new Map(accounts.flatMap((a) => a.plaidAccountIds.map((id) => [id, a.key] as const)));

  const from = [`${todayISO.slice(0, 4)}-01-01`, addDaysISO(todayISO, -75)].sort()[0]!;
  const feeYears = accounts.flatMap((a) => {
    const w = feeWindow({ annualFee: a.annualFee ?? null, feeMonth: a.feeMonth ?? null, feeDay: a.feeDay ?? null }, todayISO);
    return w && (opts.page || w.daysToFee <= RENEWAL_SHOW_DAYS) ? [`${w.start.slice(0, 4)}-01-01`] : [];
  });
  const loadFrom = [from, ...feeYears].sort()[0]!;
  const cardIds = new Set(plaid.filter((p) => p.type === "credit").map((p) => p.accountId));
  const [txns, cats, recurring, marks] = await Promise.all([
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
      })
      .from(transactionsTable)
      .where(and(eq(transactionsTable.householdId, householdId), eq(transactionsTable.pending, false), gte(transactionsTable.occurredOn, loadFrom), lte(transactionsTable.occurredOn, todayISO)))
      .orderBy(desc(transactionsTable.occurredOn), desc(transactionsTable.id))
      .limit(CARD_PLAN_ROWS_MAX),
    db.select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name, debtId: budgetCategoriesTable.debtId, kind: budgetCategoriesTable.kind, excludeFromBudget: budgetCategoriesTable.excludeFromBudget }).from(budgetCategoriesTable).where(eq(budgetCategoriesTable.householdId, householdId)),
    db
      .select({ name: recurringItemsTable.name, active: recurringItemsTable.active, categoryId: recurringItemsTable.categoryId, amount: recurringItemsTable.amount })
      .from(recurringItemsTable)
      .where(eq(recurringItemsTable.householdId, householdId)),
    db
      .select({ id: cardPlanMarksTable.id, ruleRef: cardPlanMarksTable.ruleRef, usedOn: cardPlanMarksTable.usedOn })
      .from(cardPlanMarksTable)
      .where(eq(cardPlanMarksTable.householdId, householdId))
      .orderBy(desc(cardPlanMarksTable.usedOn), desc(cardPlanMarksTable.id))
      .limit(CARD_PLAN_MARKS_MAX),
  ]);
  // The one spending rule decides what a row did on a card (a purchase, a refund, a payment).
  const ctx: SpendContext = { categoriesById: new Map(cats.map((c) => [c.id, c] as const)), debtCategoryIds: new Set(cats.filter((c) => c.debtId).map((c) => c.id)) };
  const catName = new Map(cats.map((c) => [c.id, low(c.name)] as const));
  const rows: PlanRow[] = txns.map((t) => {
    const tx: SpendTxn = { ...t, source: t.source ?? "" };
    const text = low(t.description);
    // What the card saw: a row filed under Reimbursement is read as if unfiled, so transfers and payments still drop out.
    const onCard: SpendTxn = t.categoryId && catName.get(t.categoryId) === REIMBURSEMENT ? { ...tx, categoryId: null } : tx;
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
    money: classifyCardCredit(onCard, ctx, { isCardAccount: onCardAccount(t, cardIds) }) ?? "other_charge",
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
