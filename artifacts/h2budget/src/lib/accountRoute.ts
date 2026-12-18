import { isBankRow } from "@workspace/avalanche-core";
import {
  resolveTxnAccount,
  type ResolvedTxnAccount,
  type TxnAccountEntry,
  type TxnAccountRef,
} from "./accountIdentity";
import { accountPageHref } from "./accountPage";
import { AMEX_SOURCES } from "./amexSources";
import { nameWithMask } from "@/lib/accountIdentity";

export { accountPageHref } from "./accountPage";

/**
 * ⭐ WHERE A TRANSACTION OPENS — the one route rule (WP7). Pure.
 *
 * Every list that links a row to "its" ledger asks here (the dashboard's Recent
 * activity and its income-in-an-expense-category row, the Accounts page's
 * combined view), so a row opens the page that actually lists it. Before, a row
 * with no linked account fell through to `/transactions` — the checking
 * account's ledger, where an Amex workbook row or a closed card's row is not —
 * and a row was linked without the day it is on.
 *
 * In order, a row:
 *   1. on a LINKED account (its external `plaidAccountId` matches an entry,
 *      `resolveTxnAccount`) opens the ledger that lists it (W1): an Amex card
 *      → `/amex?card=<ext>&month=…&tx=…`; a Chase checking account (the entry
 *      carries its `rowId`) → `/transactions?account=<rowId>&month=…&tx=…`;
 *      any other linked account → its page, `/next/accounts/<ext>` (still a
 *      route);
 *   2. otherwise, from a source the American Express page lists
 *      (`AMEX_SOURCES`: the Amex workbook import, Plaid Amex and Apple Card rows)
 *      opens `/amex`, whose "All cards" view lists every such row — the workbook
 *      rows included, which no per-card view shows;
 *   3. otherwise, with no Plaid account, and on the bank ledger by the bank
 *      balance's own rule (`isBankRow`: a manual entry, any row whose source
 *      names no card) opens `/transactions`, the ledger that lists manual rows;
 *   4. otherwise opens nowhere (`href: null`) and says why: a Plaid row whose
 *      account is no longer linked is on no ledger H2 has.
 *
 * ⚠️ UNKNOWN IS NOT "NO LONGER LINKED". Rules 1, 2 and 4 for a row with a Plaid
 * account need the linked accounts. While they are loading, or after they
 * failed (`entriesKnown: false`), such a row opens nowhere and says nothing
 * (`kind: "unknown"`), and its chip names only the institution: an empty list
 * would otherwise call every linked account "no longer linked". Rows that need
 * no account (a workbook row, a manual row) still open where they always do.
 *
 * Each href carries `?tx=<row id>&month=<YYYY-MM-01>`: the row to open, and the
 * month it is in, so the ledger opens on the right page of history.
 */

/** What `txnRoute` reads from a transaction (a generated `Transaction` fits). */
export interface TxnRouteRef extends TxnAccountRef {
  id: string;
  /** The row's day, YYYY-MM-DD (a longer ISO string is read to its day). */
  occurredOn: string;
}

export type TxnRouteKind =
  /** A linked account's own page. */
  | "account"
  /** The American Express page, "All cards". */
  | "cards"
  /** The checking ledger, which lists manual rows. */
  | "bank"
  /** No ledger lists the row. */
  | "none"
  /** The linked accounts are not known (loading or failed): where it opens is not known either. */
  | "unknown";

export interface TxnRoute {
  kind: TxnRouteKind;
  /** Where the row opens; null when no ledger lists it. */
  href: string | null;
  /** Where it opens, in words ("Chase Total Checking ••4821", "Amex (imported) · All cards"). */
  label: string;
  /** Why it opens nowhere ("No ledger: Chase (no longer linked)"); null whenever `href` is set. */
  note: string | null;
  /** The account the row belongs to (`resolveTxnAccount`): what its chip says. */
  identity: ResolvedTxnAccount;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** `tx=<id>&month=<YYYY-MM-01>`, then any extra params a caller keeps (e.g. `category`). */
function rowQuery(txn: TxnRouteRef, extra: Record<string, string | null | undefined>): string {
  const parts = [`tx=${encodeURIComponent(txn.id)}`];
  const day = (txn.occurredOn ?? "").slice(0, 10);
  if (ISO_DAY.test(day)) parts.push(`month=${day.slice(0, 7)}-01`);
  for (const [key, value] of Object.entries(extra)) {
    if (value) parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  }
  return parts.join("&");
}

/** `<card|account>=<id>&month=<YYYY-MM-01>&tx=<row id>`, then the caller's extras: the ledger's own view first. */
function ledgerQuery(
  txn: TxnRouteRef,
  key: "card" | "account",
  id: string,
  extra: Record<string, string | null | undefined>,
): string {
  const parts = [`${key}=${encodeURIComponent(id)}`];
  const day = (txn.occurredOn ?? "").slice(0, 10);
  if (ISO_DAY.test(day)) parts.push(`month=${day.slice(0, 7)}-01`);
  parts.push(`tx=${encodeURIComponent(txn.id)}`);
  for (const [k, value] of Object.entries(extra)) {
    if (value) parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(value)}`);
  }
  return parts.join("&");
}

function labelWithMask(identity: ResolvedTxnAccount): string {
  return nameWithMask(identity.label, identity.mask4);
}

const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();

function entryFor(
  entries: readonly TxnAccountEntry[] | ReadonlyMap<string, TxnAccountEntry>,
  ext: string,
): TxnAccountEntry | undefined {
  if (!Array.isArray(entries)) return (entries as ReadonlyMap<string, TxnAccountEntry>).get(ext);
  return (entries as readonly TxnAccountEntry[]).find((e) => e.plaidAccountId === ext);
}

const NO_LONGER_LINKED = / \(no longer linked\)$/;

export function txnRoute(
  txn: TxnRouteRef,
  entries: readonly TxnAccountEntry[] | ReadonlyMap<string, TxnAccountEntry>,
  opts: {
    extra?: Record<string, string | null | undefined>;
    /** False while the linked accounts load or after they failed (see the ⚠️ above). Default true. */
    entriesKnown?: boolean;
  } = {},
): TxnRoute {
  const identity = resolveTxnAccount(txn, entries);
  const query = rowQuery(txn, opts.extra ?? {});
  const ext = (txn.plaidAccountId ?? "").trim();
  const plaidSource = (txn.source ?? "").trim().toLowerCase().startsWith("plaid:");
  if (opts.entriesKnown === false && (ext || plaidSource)) {
    // Its account cannot be told yet: name the institution only, claim nothing.
    const neutral: ResolvedTxnAccount = {
      ...identity,
      label: identity.label.replace(NO_LONGER_LINKED, ""),
      shortLabel: identity.shortLabel.replace(NO_LONGER_LINKED, ""),
    };
    return { kind: "unknown", href: null, label: neutral.label, note: null, identity: neutral };
  }
  // 1. A linked account opens the ledger that lists it (W1): an Amex card on
  //    the Amex page at that card, a Chase checking account on the Chase
  //    register at that account; any other linked account on its own page.
  if (identity.known) {
    const entry = entryFor(entries, ext);
    const label = labelWithMask(identity);
    const base = { kind: "account" as const, label, note: null, identity };
    if (identity.kind === "amex") {
      return { ...base, href: `/amex?${ledgerQuery(txn, "card", ext, opts.extra ?? {})}` };
    }
    if (identity.kind === "checking" && entry?.rowId && /chase/.test(norm(entry.institutionSlug ?? entry.institutionName))) {
      return { ...base, href: `/transactions?${ledgerQuery(txn, "account", entry.rowId, opts.extra ?? {})}` };
    }
    return { ...base, href: `${accountPageHref({ plaidAccountId: ext })}?${query}` };
  }
  const source = (txn.source ?? "").trim().toLowerCase();
  // 2. A row the American Express page lists: its "All cards" view.
  if (AMEX_SOURCES.includes(source)) {
    return { kind: "cards", href: `/amex?${query}`, label: `${identity.label} · All cards`, note: null, identity };
  }
  // 3. A row with no Plaid account that the bank balance counts: the checking ledger.
  if (!ext && isBankRow(txn.source ?? null, null, null)) {
    return { kind: "bank", href: `/transactions?${query}`, label: "Checking ledger", note: null, identity };
  }
  // 4. On no ledger H2 has.
  return {
    kind: "none",
    href: null,
    label: identity.label,
    note: source.startsWith("plaid:") ? `No ledger: ${identity.label}` : "No ledger: its account is not linked",
    identity,
  };
}
