// THE MAIN BANK: which of the household's bank accounts Banking, the Forecast,
// the spine's bank fields, "Pay this Friday" and the Watch's cash all read.
// One pointer (`forecast_settings.bank_snapshot_account_id`), one resolver
// (`resolveSnapshotAccount`). This lists the household's bank accounts with
// which one is the main bank, and says when the app cannot tell and must ask.

import { and, eq, sql } from "drizzle-orm";
import { db, forecastSettingsTable, plaidAccountsTable, plaidItemsTable } from "@workspace/db";
import { isBankAccount, resolveSnapshotAccount } from "./resolveSnapshotAccount";

export interface MainBankAccount {
  id: string;
  accountId: string;
  name: string | null;
  mask: string | null;
  subtype: string | null;
  institutionName: string | null;
  isMain: boolean;
}

/**
 * ok      one bank account is the main bank (the one linked, or the one chosen);
 * pick    two or more bank accounts are linked and none is chosen: the owner picks;
 * none    no bank account is linked.
 */
export interface MainBankState {
  state: "ok" | "pick" | "none";
  mainBankId: string | null;
  accounts: MainBankAccount[];
}

export async function readMainBank(householdId: string, ownerUserId: string): Promise<MainBankState> {
  const [settings] = await db
    .select({
      pointer: forecastSettingsTable.bankSnapshotAccountId,
      mask: forecastSettingsTable.bankSnapshotMask,
    })
    .from(forecastSettingsTable)
    .where(eq(forecastSettingsTable.userId, ownerUserId));
  const rows = await db
    .select({
      id: plaidAccountsTable.id,
      accountId: plaidAccountsTable.accountId,
      name: plaidAccountsTable.name,
      mask: plaidAccountsTable.mask,
      subtype: plaidAccountsTable.subtype,
      type: plaidAccountsTable.type,
      institutionName: plaidItemsTable.institutionName,
      createdAt: plaidAccountsTable.createdAt,
    })
    .from(plaidAccountsTable)
    .leftJoin(plaidItemsTable, eq(plaidAccountsTable.itemId, plaidItemsTable.id))
    .where(and(eq(plaidAccountsTable.householdId, householdId), sql`${plaidAccountsTable.accountId} is not null`));
  const banks = rows
    .filter(isBankAccount)
    .sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0) || (a.id < b.id ? -1 : 1));
  if (banks.length === 0) return { state: "none", mainBankId: null, accounts: [] };
  const res = await resolveSnapshotAccount({
    householdId,
    bankSnapshotAccountId: settings?.pointer ?? null,
    bankSnapshotMask: settings?.mask ?? null,
  });
  const mainBankId = res.rowId && banks.some((b) => b.id === res.rowId) ? res.rowId : null;
  return {
    state: mainBankId ? "ok" : banks.length >= 2 ? "pick" : "none",
    mainBankId,
    accounts: banks.map((b) => ({
      id: b.id,
      accountId: b.accountId,
      name: b.name,
      mask: b.mask,
      subtype: b.subtype,
      institutionName: b.institutionName,
      isMain: b.id === mainBankId,
    })),
  };
}
