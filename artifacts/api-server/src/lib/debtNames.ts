import { and, eq } from "drizzle-orm";
import { db, householdsTable, plaidAccountsTable, plaidItemsTable, settingsTable } from "@workspace/db";
import { debtDisplayName, type CardNamePrefs, type CardRef } from "@workspace/avalanche-core";

// (Fix pass 3, item 6) THE DEBT'S ONE NAME, on the server. The pages name a bank-linked card "Platinum ••4410" by
// `debtDisplayName` (avalanche-core `cardName.ts`); the Watch's findings, texts and week review say the same words
// by calling the same function here. Display only: the saved debt row is never rewritten, and no figure passes through.

export type DebtNamer = (d: { name: string; type?: string | null; plaidAccountId?: string | null }) => string;

/** Reads the owner's naming preferences and the household's linked accounts once; the returned function is pure. */
export async function loadDebtNamer(householdId: string, ownerUserId?: string | null): Promise<DebtNamer> {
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
  const byRow = new Map<string, CardRef>(accounts.map((a) => [a.id, a]));
  return (d) => debtDisplayName({ name: d.name, type: d.type, plaidAccountId: d.plaidAccountId }, byRow, prefs);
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
