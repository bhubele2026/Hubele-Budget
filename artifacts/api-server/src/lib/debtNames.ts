import { and, eq } from "drizzle-orm";
import { db, debtsTable, householdsTable, plaidAccountsTable, plaidItemsTable, settingsTable } from "@workspace/db";
import { buildCardRespeller, type CardRespeller } from "./watch/cardWords";
import { cardShortName, debtDisplayName, isCardAccount, type CardNamePrefs, type CardRef } from "@workspace/avalanche-core";

// (Fix pass 3, item 6) THE DEBT'S ONE NAME, on the server. The pages name a bank-linked card "Platinum ••4410" by
// `debtDisplayName` (avalanche-core `cardName.ts`); the Watch's findings, texts and week review say the same words
// by calling the same function here. Display only: the saved debt row is never rewritten, and no figure passes through.

export type DebtNamer = (d: { name: string; type?: string | null; plaidAccountId?: string | null }) => string;

async function readNameContext(householdId: string, ownerUserId?: string | null) {
  if (!ownerUserId) {
    const [h] = await db.select({ owner: householdsTable.ownerUserId }).from(householdsTable).where(eq(householdsTable.id, householdId));
    ownerUserId = h?.owner ?? null;
  }
  const [prefRow, accounts] = await Promise.all([
    ownerUserId
      ? db.select({ preferences: settingsTable.preferences }).from(settingsTable).where(eq(settingsTable.userId, ownerUserId))
      : Promise.resolve([] as Array<{ preferences: unknown }>),
    db
      .select({
        id: plaidAccountsTable.id,
        accountId: plaidAccountsTable.accountId,
        name: plaidAccountsTable.name,
        officialName: plaidAccountsTable.officialName,
        mask: plaidAccountsTable.mask,
        type: plaidAccountsTable.type,
        subtype: plaidAccountsTable.subtype,
        institutionName: plaidItemsTable.institutionName,
        institutionSlug: plaidItemsTable.institutionSlug,
      })
      .from(plaidAccountsTable)
      .innerJoin(plaidItemsTable, eq(plaidItemsTable.id, plaidAccountsTable.itemId))
      .where(and(eq(plaidAccountsTable.householdId, householdId), eq(plaidItemsTable.householdId, householdId))),
  ]);
  const raw = (prefRow[0]?.preferences as Record<string, unknown> | null | undefined) ?? {};
  const prefs: CardNamePrefs = {
    names: (raw.amexCardNames as Record<string, string> | undefined) ?? {},
    brands: (raw.amexCardBrands as Record<string, string> | undefined) ?? {},
  };
  return { prefs, accounts };
}

/** Reads the owner's naming preferences and the household's linked accounts once; the returned function is pure. */
export async function loadDebtNamer(householdId: string, ownerUserId?: string | null): Promise<DebtNamer> {
  const { prefs, accounts } = await readNameContext(householdId, ownerUserId);
  const byRow = new Map<string, CardRef>(accounts.map((a) => [a.id, a]));
  return (d) => debtDisplayName({ name: d.name, type: d.type, plaidAccountId: d.plaidAccountId }, byRow, prefs);
}

/** A linked account as a page prints it: `name` then the "••" mask (the callers print `nameWithMask(name, mask)`). */
export interface AccountNaming {
  /** The card's short name; for a bank account its bank name, or null when the bank gave none (the caller's old fallbacks run). */
  name: string | null;
  mask: string | null;
  isCard: boolean;
}
export type AccountNamer = (plaidAccountId: string | null | undefined) => AccountNaming | null;

/**
 * THE ONE NAME OF A LINKED ACCOUNT, by Plaid's external account_id: a credit card is its current short name (the household's
 * own word, else the tier word, else the cleaned product name); a bank (checking/savings) account keeps its bank name.
 * Loaded once per request/look; the returned function is pure. Display only. Unknown ids give null (the caller keeps its fallback).
 */
export async function loadAccountNamer(householdId: string, ownerUserId?: string | null): Promise<AccountNamer> {
  const { prefs, accounts } = await readNameContext(householdId, ownerUserId);
  const byAccount = new Map(accounts.map((a) => [a.accountId, a] as const));
  return (id) => {
    const a = id ? byAccount.get(id) : undefined;
    if (!a) return null;
    const isCard = isCardAccount(a);
    return { name: isCard ? cardShortName(a, prefs) : (a.name ?? null), mask: a.mask ?? null, isCard };
  };
}

/**
 * The debt rows with `name` replaced by the debt's one display name (`debtDisplayName`), for a builder that prints it:
 * the forecast's "<card> minimum" and "Avalanche payment → …" labels, Bills' minimum rows, the plan's debt names. Display
 * only: the rows are copies, and nothing is written back.
 */
export async function withDebtNames<T extends { name: string; type?: string | null; plaidAccountId?: string | null }>(
  householdId: string,
  ownerUserId: string | null | undefined,
  rows: readonly T[],
): Promise<T[]> {
  if (!rows.some((r) => r.plaidAccountId)) return [...rows];
  const namer = await loadDebtNamer(householdId, ownerUserId);
  return rows.map((r) => ({ ...r, name: namer(r) }));
}

/**
 * The weekly plan with each debt's name replaced by its display name, for a response that prints it. DISPLAY ONLY, applied
 * after the plan is built: the plan's own names (the saved debt names) feed the forecast ledger's labels, and the bank-row
 * matcher takes name evidence from those words, so the plan itself must never be renamed.
 */
export async function withPlanDisplayNames<
  P extends {
    weeks: Array<{ targets: Array<{ debtId: string; name: string }> }>;
    payoffs?: Array<{ debtId: string; name: string }>;
    debtSeries?: Array<{ debtId: string; name: string }>;
  },
>(householdId: string, ownerUserId: string | null | undefined, plan: P): Promise<P> {
  const rows = await db.select({ id: debtsTable.id, name: debtsTable.name, type: debtsTable.type, plaidAccountId: debtsTable.plaidAccountId }).from(debtsTable).where(eq(debtsTable.householdId, householdId));
  if (!rows.some((r) => r.plaidAccountId)) return plan;
  const namer = await loadDebtNamer(householdId, ownerUserId);
  const shown = new Map(rows.map((r) => [r.id, namer(r)] as const));
  const named = <T extends { debtId: string; name: string }>(x: T): T => ({ ...x, name: shown.get(x.debtId) ?? x.name });
  return {
    ...plan,
    weeks: plan.weeks.map((w) => ({ ...w, targets: w.targets.map(named) })),
    ...(plan.payoffs ? { payoffs: plan.payoffs.map(named) } : {}),
    ...(plan.debtSeries ? { debtSeries: plan.debtSeries.map(named) } : {}),
  };
}

/**
 * A ledger label ("<card> minimum", "Avalanche payment → <card> + <card>") with each saved debt name that is one whole part
 * of it replaced by the debt's display name. For a sentence that PRINTS a plan label (Watch, Ask): the ledger itself keeps the
 * saved names, since the bank-row matcher reads them. Only exact parts are renamed, never a name inside another word.
 */
export async function loadLabelNamer(householdId: string, ownerUserId?: string | null): Promise<(label: string) => string> {
  const rows = await db.select({ name: debtsTable.name, type: debtsTable.type, plaidAccountId: debtsTable.plaidAccountId }).from(debtsTable).where(eq(debtsTable.householdId, householdId));
  if (!rows.some((r) => r.plaidAccountId)) return (l) => l;
  const namer = await loadDebtNamer(householdId, ownerUserId);
  const shown = new Map<string, string>();
  for (const r of rows) if (r.plaidAccountId) shown.set(r.name.trim().toLowerCase(), namer(r));
  const one = (part: string): string => {
    const key = part.trim().toLowerCase();
    const hit = shown.get(key);
    if (hit) return hit;
    const m = / minimum$/i.exec(part);
    if (m) {
      const base = shown.get(part.slice(0, m.index).trim().toLowerCase());
      if (base) return `${base}${m[0]}`;
    }
    return part;
  };
  return (label) => label.split(/(\s\+\s|\s→\s|\s·\s)/).map(one).join("");
}

/** A stored pay record's targets (saved names, as matching needs) with each debt's display name, for a response that prints it. */
export async function withTargetDisplayNames<T extends { targets: Array<{ debtId: string; name: string }> } | null>(
  householdId: string,
  ownerUserId: string | null | undefined,
  record: T,
): Promise<T> {
  if (!record || record.targets.length === 0) return record;
  const rows = await db.select({ id: debtsTable.id, name: debtsTable.name, type: debtsTable.type, plaidAccountId: debtsTable.plaidAccountId }).from(debtsTable).where(eq(debtsTable.householdId, householdId));
  if (!rows.some((r) => r.plaidAccountId)) return record;
  const namer = await loadDebtNamer(householdId, ownerUserId);
  const shown = new Map(rows.map((r) => [r.id, namer(r)] as const));
  return { ...record, targets: record.targets.map((t) => ({ ...t, name: shown.get(t.debtId) ?? t.name })) };
}

/**
 * The respeller for a household's stored Watch sentences: loads the linked accounts (the one read the namers use) and the
 * saved names of their linked debts once, so a page of findings costs no query per finding. Display only.
 */
export async function loadCardRespeller(householdId: string, ownerUserId?: string | null): Promise<CardRespeller> {
  const [{ prefs, accounts }, debts] = await Promise.all([
    readNameContext(householdId, ownerUserId),
    db.select({ name: debtsTable.name, plaidAccountId: debtsTable.plaidAccountId }).from(debtsTable).where(eq(debtsTable.householdId, householdId)),
  ]);
  const debtName = new Map<string, string>();
  for (const d of debts) if (d.plaidAccountId && !debtName.has(d.plaidAccountId)) debtName.set(d.plaidAccountId, d.name);
  return buildCardRespeller(accounts.map((a) => ({ ...a, debtName: debtName.get(a.id) ?? null })), prefs);
}
