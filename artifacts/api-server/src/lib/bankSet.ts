// THE BANK SET: every linked CHECKING account the household spends from, read together.
//
// Until the old account is closed the household pays bills from two checking accounts (two banks). The figures
// (the Forecast's start balance, Banking, the spine's bank fields, "Pay this Friday", the Watch's cash) read the SUM of
// them, and every bill or debit is subtracted exactly once, on whichever account it posts. Savings accounts are listed
// apart and are never spendable cash. The "main bank" (lib/mainBank.ts) stays the account labels and defaults name;
// no figure depends on choosing only one.
//
// The rule, in one place:
//   - The main bank (`resolveSnapshotAccount`) is always in the set, read from `forecast_settings.bank_snapshot_*`.
//   - Any other checking-subtype account of the household joins once it has its OWN balance reading
//     (`forecast_settings.account_snapshots`, written by every per-account balance read). An account with no reading
//     yet stays out and is listed in `unread`: its rows would have no anchor to be held by.
//   - A twin row of an account already in the set (same bank, mask, name: an older link of one physical account) never
//     joins, so one account is never counted twice.
//   - With the second-bank switch off, or no main bank reading, the set is the main bank alone: exactly one account.
//
// Each account is rolled forward from ITS OWN reading (`anchors`): a row on bank B is held by B's reading, not by A's.

import { and, eq, sql } from "drizzle-orm";
import { db, forecastSettingsTable, plaidAccountsTable, plaidItemsTable } from "@workspace/db";
import { isBankAccount, resolveSnapshotAccount, type SnapshotAccountResolution } from "./resolveSnapshotAccount";
import { accountSnapshotOf } from "./accountSnapshot";
import { householdDayOf } from "./householdClock";
import { secondBankEnabled } from "./secondBank";

type SettingsRow = typeof forecastSettingsTable.$inferSelect;

export interface BankSetAccount {
  rowId: string;
  /** Plaid's `account_id`: what `transactions.plaid_account_id` carries. */
  externalId: string;
  name: string | null;
  mask: string | null;
  subtype: string | null;
  type: string | null;
  institutionName: string | null;
  /** This account's own balance reading, or null while it has none. */
  reading: { balance: number; at: Date } | null;
}

export interface BankSet {
  /** The main bank, as `resolveSnapshotAccount` answers: labels and defaults. */
  main: SnapshotAccountResolution;
  /** The main bank's own reading (the stored one, or its own account's when the stored one names another account). */
  mainReading: { balance: number; at: Date } | null;
  /** Other checking accounts that count: each with its own reading. Empty with one bank. */
  others: BankSetAccount[];
  /** Plaid account ids of every account that counts (the main bank first), or just the main bank's. Null with none. */
  externalIds: string[] | null;
  /**
   * The accounts whose debits prove a payment (bill matching, "on its way" release): the counted ones, plus checking
   * accounts with no reading yet and unlinked ones. Never used for cash.
   */
  evidenceIds: string[] | null;
  /** Each non-main account's own reading, by Plaid account id: the anchor that holds ITS rows. */
  anchors: Record<string, { at: Date; day: string }>;
  /** What the other accounts add to the main bank's reading: the sum of their own readings. */
  othersBalance: number;
  /** Checking accounts with no reading yet: not counted until they have one. */
  unread: BankSetAccount[];
  /** Savings (any other depository kind): listed, never spendable. */
  savings: BankSetAccount[];
}

/** The same physical account on a second row: one institution, one mask, one kind. */
function twinOf(
  a: { institutionName: string | null; mask: string | null; type: string | null; subtype: string | null },
  b: { institutionName: string | null; mask: string | null; type: string | null; subtype: string | null },
): boolean {
  if (!a.mask || !b.mask || a.mask !== b.mask) return false;
  const ai = (a.institutionName ?? "").trim().toLowerCase();
  const bi = (b.institutionName ?? "").trim().toLowerCase();
  return !!ai && ai === bi && (a.type ?? null) === (b.type ?? null) && (a.subtype ?? null) === (b.subtype ?? null);
}

export function mainReadingOf(
  settings: SettingsRow | null | undefined,
  main: SnapshotAccountResolution,
): { balance: number; at: Date } | null {
  if (!settings) return null;
  const stored =
    settings.bankSnapshotBalance != null && settings.bankSnapshotAt
      ? { balance: Number(settings.bankSnapshotBalance), at: settings.bankSnapshotAt }
      : null;
  // The stored reading names another account when the pointer is gone and the main bank was found by another rule
  // (the old account was unlinked, so the one left resolves as the sole checking account) and its mask is not the
  // stored one. The main bank's own reading then replaces it, so unlinking the old account leaves the new one alone.
  if (
    secondBankEnabled() &&
    main.rowId &&
    main.via !== "pointer" &&
    main.via !== "snapshot mask" &&
    settings.bankSnapshotMask &&
    main.mask &&
    settings.bankSnapshotMask !== main.mask
  ) {
    const own = settings.accountSnapshots?.[main.rowId];
    if (own && own.balance != null && own.balance !== "" && own.at) {
      const at = new Date(own.at);
      if (!Number.isNaN(at.getTime())) return { balance: Number(own.balance), at };
    }
  }
  return stored;
}

export async function readBankSet(args: {
  householdId: string;
  settings: SettingsRow | null | undefined;
  main?: SnapshotAccountResolution;
}): Promise<BankSet> {
  const { householdId, settings } = args;
  const main =
    args.main ??
    (await resolveSnapshotAccount({
      householdId,
      bankSnapshotAccountId: settings?.bankSnapshotAccountId ?? null,
      bankSnapshotMask: settings?.bankSnapshotMask ?? null,
    }));
  const mainReading = mainReadingOf(settings, main);
  // Unlinked checking accounts: their stored debits still prove a payment.
  const retired = secondBankEnabled() ? (settings?.retiredCheckingIds ?? []) : [];
  const withRetired = (ids: string[]): string[] | null => {
    const all = [...new Set([...ids, ...retired])];
    return all.length > 0 ? all : null;
  };
  const alone: BankSet = {
    main,
    mainReading,
    others: [],
    externalIds: main.externalId ? [main.externalId] : null,
    evidenceIds: withRetired(main.externalId ? [main.externalId] : []),
    anchors: {},
    othersBalance: 0,
    unread: [],
    savings: [],
  };
  if (!secondBankEnabled() || !main.externalId || !main.rowId) return alone;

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
  const mainRow = rows.find((r) => r.id === main.rowId);
  if (!mainRow) return alone;
  const ordered = rows
    .filter((r) => r.id !== main.rowId && isBankAccount(r) && r.type !== "credit" && r.type !== "loan")
    .sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0) || (a.id < b.id ? -1 : 1));
  const counted: typeof rows = [mainRow];
  const others: BankSetAccount[] = [];
  const unread: BankSetAccount[] = [];
  const savings: BankSetAccount[] = [];
  const anchors: Record<string, { at: Date; day: string }> = {};
  for (const r of ordered) {
    if (counted.some((c) => twinOf(c, r))) continue;
    const snap = accountSnapshotOf(settings, r.id);
    const at = snap ? new Date(snap.at) : null;
    const reading =
      snap && at && !Number.isNaN(at.getTime()) && Number.isFinite(Number(snap.balance))
        ? { balance: Number(snap.balance), at }
        : null;
    const acct: BankSetAccount = {
      rowId: r.id,
      externalId: r.accountId,
      name: r.name,
      mask: r.mask,
      subtype: r.subtype,
      type: r.type,
      institutionName: r.institutionName,
      reading,
    };
    if (r.subtype !== "checking") {
      // Savings and every other deposit kind: shown, never spendable.
      if (!savings.some((s) => twinOf(s, r))) savings.push(acct);
      continue;
    }
    if (!reading) {
      unread.push(acct);
      continue;
    }
    counted.push(r);
    others.push(acct);
    anchors[r.accountId] = { at: reading.at, day: householdDayOf(reading.at) };
  }
  // Without a reading on the main bank there is no anchor to roll the others on: the household's start-balance
  // fallback applies, and a lone account's rows are never counted without one.
  const evidenceIds = withRetired([main.externalId, ...others.map((o) => o.externalId), ...unread.map((o) => o.externalId)]);
  if (!mainReading) return { ...alone, evidenceIds, unread: [...unread, ...others], savings };
  return {
    main,
    mainReading,
    others,
    externalIds: [main.externalId, ...others.map((o) => o.externalId)],
    evidenceIds,
    anchors,
    othersBalance: others.reduce((s, o) => s + o.reading!.balance, 0),
    unread,
    savings,
  };
}

/** The set for a household, reading its settings and resolving its main bank. */
export async function loadBankSet(householdId: string, ownerUserId: string): Promise<BankSet> {
  const [settings] = await db.select().from(forecastSettingsTable).where(eq(forecastSettingsTable.userId, ownerUserId));
  return readBankSet({ householdId, settings });
}

/**
 * (Two banks) The checking accounts on ONE Plaid item, other than the main bank: the ones whose own balance reading
 * a sync keeps fresh (`forecast_settings.account_snapshots`). Twins of the main bank are left out.
 */
export async function otherCheckingOnItem(
  householdId: string,
  itemRowId: string,
  mainRowId: string | null,
): Promise<Array<{ rowId: string; externalId: string }>> {
  if (!secondBankEnabled()) return [];
  const rows = await db
    .select({
      id: plaidAccountsTable.id,
      accountId: plaidAccountsTable.accountId,
      mask: plaidAccountsTable.mask,
      type: plaidAccountsTable.type,
      subtype: plaidAccountsTable.subtype,
      itemId: plaidAccountsTable.itemId,
      institutionName: plaidItemsTable.institutionName,
    })
    .from(plaidAccountsTable)
    .leftJoin(plaidItemsTable, eq(plaidAccountsTable.itemId, plaidItemsTable.id))
    .where(and(eq(plaidAccountsTable.householdId, householdId), sql`${plaidAccountsTable.accountId} is not null`));
  const main = rows.find((r) => r.id === mainRowId);
  return rows
    .filter((r) => r.itemId === itemRowId && r.id !== mainRowId && r.subtype === "checking" && isBankAccount(r))
    .filter((r) => !(main && twinOf(main, r)))
    .map((r) => ({ rowId: r.id, externalId: r.accountId }));
}

/** (Two banks) Write other accounts' own readings into `account_snapshots` without touching any other key. */
export async function writeAccountReadings(
  ownerUserId: string,
  readings: Array<{ rowId: string; balance: number; at: Date; name: string | null; mask: string | null; source?: "manual" | "plaid" }>,
): Promise<void> {
  if (readings.length === 0) return;
  // A reading that carries no name or digits keeps the stored ones.
  let merged = sql`coalesce(${forecastSettingsTable.accountSnapshots}, '{}'::jsonb)`;
  for (const r of readings) {
    const entry = {
      balance: r.balance.toFixed(2),
      at: r.at.toISOString(),
      source: r.source ?? "plaid",
      ...(r.name != null ? { name: r.name } : {}),
      ...(r.mask != null ? { mask: r.mask } : {}),
    };
    merged = sql`${merged} || jsonb_build_object(${r.rowId}::text,
      '{"name":null,"mask":null}'::jsonb
        || coalesce(${forecastSettingsTable.accountSnapshots} -> ${r.rowId}::text, '{}'::jsonb)
        || ${JSON.stringify(entry)}::jsonb)`;
  }
  await db
    .update(forecastSettingsTable)
    .set({ accountSnapshots: merged })
    .where(eq(forecastSettingsTable.userId, ownerUserId));
}

/**
 * (Two banks) Called before an item's accounts are deleted. Remembers its checking accounts (their debits stay payment
 * evidence), and when the main bank is among them hands the stored reading to a checking account that stays: the one
 * with its own reading first, else one with none (no balance until a sync reads it; never the old bank's figure).
 */
export async function handOverOnUnlink(householdId: string, ownerUserId: string, itemRowId: string): Promise<void> {
  if (!secondBankEnabled()) return;
  const [settings] = await db.select().from(forecastSettingsTable).where(eq(forecastSettingsTable.userId, ownerUserId));
  if (!settings) return;
  const main = await resolveSnapshotAccount({
    householdId,
    bankSnapshotAccountId: settings.bankSnapshotAccountId ?? null,
    bankSnapshotMask: settings.bankSnapshotMask ?? null,
  });
  const rows = await db
    .select({
      id: plaidAccountsTable.id,
      accountId: plaidAccountsTable.accountId,
      name: plaidAccountsTable.name,
      mask: plaidAccountsTable.mask,
      type: plaidAccountsTable.type,
      subtype: plaidAccountsTable.subtype,
      itemId: plaidAccountsTable.itemId,
      createdAt: plaidAccountsTable.createdAt,
    })
    .from(plaidAccountsTable)
    .where(and(eq(plaidAccountsTable.householdId, householdId), sql`${plaidAccountsTable.accountId} is not null`));
  const leaving = rows.filter((r) => r.itemId === itemRowId && (r.subtype === "checking" || r.id === main.rowId));
  if (leaving.length === 0) return;
  const update: Partial<SettingsRow> = {
    retiredCheckingIds: [...new Set([...(settings.retiredCheckingIds ?? []), ...leaving.map((r) => r.accountId)])],
  };
  if (leaving.some((r) => r.id === main.rowId)) {
    const staying = rows
      .filter((r) => r.itemId !== itemRowId && r.subtype === "checking" && isBankAccount(r))
      .sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0));
    const next = staying.find((r) => accountSnapshotOf(settings, r.id)) ?? staying[0];
    if (next) {
      const reading = accountSnapshotOf(settings, next.id);
      Object.assign(update, {
        bankSnapshotAccountId: next.id,
        bankSnapshotName: next.name,
        bankSnapshotMask: next.mask,
        bankSnapshotBalance: reading?.balance ?? null,
        bankSnapshotAt: reading ? new Date(reading.at) : null,
        bankSnapshotSource: reading?.source ?? null,
        lastBankReconciliation: null,
      });
    }
  }
  await db.update(forecastSettingsTable).set(update).where(eq(forecastSettingsTable.userId, ownerUserId));
}
