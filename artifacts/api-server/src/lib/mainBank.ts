// THE MAIN BANK: which of the household's bank accounts Banking, the Forecast,
// the spine's bank fields, "Pay this Friday" and the Watch's cash all read.
// One pointer (`forecast_settings.bank_snapshot_account_id`), one resolver
// (`resolveSnapshotAccount`). This lists the household's bank accounts with
// which one is the main bank, and says when the app cannot tell and must ask.

import { splitByKind } from "./dedupePlaidAccounts";
import { and, eq, sql } from "drizzle-orm";
import { db, forecastSettingsTable, plaidAccountsTable, plaidItemsTable } from "@workspace/db";
import { isBankAccount, resolveSnapshotAccount } from "./resolveSnapshotAccount";
import { secondBankEnabled } from "./secondBank";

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
  const res = await resolveSnapshotAccount({
    householdId,
    bankSnapshotAccountId: settings?.pointer ?? null,
    bankSnapshotMask: settings?.mask ?? null,
  });
  const ordered = rows
    .filter((a) => isBankAccount(a) || a.id === res.rowId)
    .sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0) || (a.id < b.id ? -1 : 1));
  // One physical account is one bank: a twin row (same bank, last four and name; an older link with
  // no type or subtype) is listed once, the main bank's row first, else the oldest.
  const twins = new Map<string, typeof ordered>();
  const solo: typeof ordered = [];
  for (const b of ordered) {
    if (!b.mask) {
      solo.push(b);
      continue;
    }
    const key = `${(b.institutionName ?? "").toLowerCase()}|${b.mask}|${(b.name ?? "").toLowerCase().trim()}`;
    const arr = twins.get(key);
    if (arr) arr.push(b);
    else twins.set(key, [b]);
  }
  const kept = [...solo];
  for (const arr of twins.values()) {
    for (const part of splitByKind(arr, (b) => b.type ?? b.subtype)) {
      kept.push(part.find((b) => b.id === res.rowId) ?? part[0]!);
    }
  }
  const banks = kept.sort(
    (a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0) || (a.id < b.id ? -1 : 1),
  );
  if (banks.length === 0) return { state: "none", mainBankId: null, accounts: [] };
  let mainBankId = res.rowId && banks.some((b) => b.id === res.rowId) ? res.rowId : null;
  if (!secondBankEnabled()) {
    // One bank is the household's bank until the Forecast reads more than one: nothing to pick, no choice to show.
    mainBankId = mainBankId ?? banks[0]!.id;
    const only = banks.filter((b) => b.id === mainBankId);
    return {
      state: "ok",
      mainBankId,
      accounts: only.map((b) => ({ id: b.id, accountId: b.accountId, name: b.name, mask: b.mask, subtype: b.subtype, institutionName: b.institutionName, isMain: true })),
    };
  }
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
