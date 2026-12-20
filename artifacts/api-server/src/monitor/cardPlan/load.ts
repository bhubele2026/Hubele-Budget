import { and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";
import {
  budgetCategoriesTable,
  cardPlanAccountsTable,
  cardPlanRulesTable,
  db,
  plaidAccountsTable,
  recurringItemsTable,
  transactionsTable,
  watchRunsTable,
} from "@workspace/db";
import { accountNameWithMask as nameWithMask } from "@workspace/avalanche-core";
import { loadAccountNamer } from "../../lib/debtNames";
import { addDaysISO } from "../../lib/householdClock";
import { merchantSignature } from "../../lib/merchantNameExtract";
import { plannedFromItems } from "../plannedItems";
import type { WatchFacts } from "../types";
import type { CardPlanFacts, PlanAccountFacts, PlanRow, PlanRuleFacts, RuleKind } from "./types";

// (Watch: card plan) ONE READ of the household's card-plan rules and the stored rows they judge. Read-only and free:
// no bank call, no model call, no write. Rows are posted ones, from the start of the year (a yearly cap needs the whole
// year) or 75 days back (the recurring check), whichever is earlier, newest first, bounded.

export const CARD_PLAN_ROWS_MAX = 20_000;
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
    period: r.period === "monthly" || r.period === "yearly" ? r.period : null,
    dueDate: r.dueDate,
    fromDate: r.fromDate,
  }));
}

export async function loadCardPlanFacts(householdId: string, todayISO: string, opts: { force?: boolean } = {}): Promise<CardPlanFacts | null> {
  const { accounts: planAccounts, rules } = await loadRuleFacts(householdId);
  const base: CardPlanFacts = { today: todayISO, accounts: [], rules, rows: [], cardAccountIds: [] };
  if (rules.length === 0) return base;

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
    return { key: a.key, label: a.label, retiringAfter: a.retiringAfter, linked: own.length > 0, plaidAccountIds: own.map((p) => p.accountId) };
  });
  const keyOfPlaid = new Map(accounts.flatMap((a) => a.plaidAccountIds.map((id) => [id, a.key] as const)));

  const from = [`${todayISO.slice(0, 4)}-01-01`, addDaysISO(todayISO, -75)].sort()[0]!;
  const [txns, cats, recurring] = await Promise.all([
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
      })
      .from(transactionsTable)
      .where(and(eq(transactionsTable.householdId, householdId), eq(transactionsTable.pending, false), gte(transactionsTable.occurredOn, from), lte(transactionsTable.occurredOn, todayISO)))
      .orderBy(desc(transactionsTable.occurredOn), desc(transactionsTable.id))
      .limit(CARD_PLAN_ROWS_MAX),
    db.select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name }).from(budgetCategoriesTable).where(eq(budgetCategoriesTable.householdId, householdId)),
    db
      .select({ name: recurringItemsTable.name, active: recurringItemsTable.active, categoryId: recurringItemsTable.categoryId, amount: recurringItemsTable.amount })
      .from(recurringItemsTable)
      .where(eq(recurringItemsTable.householdId, householdId)),
  ]);
  const catName = new Map(cats.map((c) => [c.id, low(c.name)] as const));
  const rows: PlanRow[] = txns.map((t) => ({
    id: t.id,
    date: t.date,
    amount: Math.round(Number(t.amount) * 100) / 100,
    plaidAccountId: t.plaidAccountId,
    accountKey: t.plaidAccountId ? (keyOfPlaid.get(t.plaidAccountId) ?? null) : null,
    accountLabel: t.plaidAccountId ? (labelOfPlaid.get(t.plaidAccountId) ?? "an account") : "an account",
    text: low(t.description),
    signature: merchantSignature(t.description),
    category: t.categoryId ? (catName.get(t.categoryId) ?? null) : null,
    categoryId: t.categoryId ?? null,
    isTransfer: t.isTransfer,
    interestHint: /INTEREST_CHARGE/i.test(t.pfcDetailed ?? ""),
  }));

  const doneToday = !opts.force && (await lastCardPlanDay(householdId)) === todayISO;
  const planned = plannedFromItems(recurring);
  return {
    today: todayISO,
    accounts,
    rules,
    rows,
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
