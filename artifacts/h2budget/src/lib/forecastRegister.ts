import type { ForecastBundle } from "@workspace/api-client-react";
import {
  buildLineRegister,
  filterForecastTxns,
  isBankTxn,
  monthKey,
  type BankLine,
  type Resolution,
  type Transaction as MatchTxn,
} from "@/lib/forecastMatch";
import type { CashEvent } from "@/lib/forecast";
import { filterEventsByPayoff, type PayoffInfo } from "@/lib/forecastDebts";
import { householdDayOfAt } from "@/lib/householdDay";
import { hookCurveOf } from "@/lib/forecastHooks";

/**
 * ONE REGISTER, TWO READERS. The forecast page's register and Reconcile's "Planned items" list are built by this one
 * function from the same bundle, so a row, its state and its amount are the same on both. (It is the body of the memo
 * `pages/forecast.tsx` used to carry, moved here unchanged; nothing in it adds up or rounds anything new.)
 */
type HookSignalArg = Parameters<typeof hookCurveOf>[0];

/**
 * The bank reading the reconcile card compares against. Two banks: every checking account's reading
 * together, as the curve starts from it; `bankSnapshot` holds the main bank's alone.
 */
export function reconcileReading(data: ForecastBundle) {
  const together = data.checkingAccountExternalIds?.length ? data.cashSignal?.opening?.reading : null;
  return together ?? data.bankSnapshot ?? null;
}

/**
 * Two banks: what the "Checking today" card says beside the total. It names all checking, never the main bank,
 * and dates the total by the oldest reading in it. Null with one account. The server lists the main account first.
 */
export function allChecking(data: ForecastBundle): { label: string; at: string; source: "manual" | "plaid" } | null {
  const ids = data.checkingAccountExternalIds ?? [];
  if (ids.length < 2 || !data.bankSnapshot) return null;
  let oldest: { at: string; source: "manual" | "plaid" } = data.bankSnapshot;
  for (const id of ids.slice(1)) {
    const row = data.plaidCheckingAccounts.find((a) => a.accountId === id);
    const reading = row ? data.accountSnapshots?.[row.id] : undefined;
    if (reading && Date.parse(reading.at) < Date.parse(oldest.at)) oldest = reading;
  }
  return { label: `All checking · ${ids.length} accounts`, at: oldest.at, source: oldest.source };
}

/** The one checking account's external id, as the server resolves it (an older bundle falls back to the snapshot's). */
export function checkingAccountIds(data: ForecastBundle | undefined): Set<string> {
  const s = new Set<string>();
  // The server resolves the account exactly as the balance roll-forward does, so a dangling snapshot pointer can't
  // empty the list while the curve keeps moving. The local lookup below is only for an older bundle.
  // Two banks: every checking account the server counts.
  if (data?.checkingAccountExternalIds?.length) {
    for (const id of data.checkingAccountExternalIds) s.add(id);
    return s;
  }
  if (data?.checkingAccountExternalId) {
    s.add(data.checkingAccountExternalId);
    return s;
  }
  const snapshotRowId = data?.bankSnapshot?.accountId ?? null;
  if (snapshotRowId) {
    const acct = (data?.plaidCheckingAccounts ?? []).find((a) => a.id === snapshotRowId);
    if (acct?.accountId) s.add(acct.accountId);
  }
  return s;
}

export function buildPlannedRegister(opts: {
  data: ForecastBundle;
  debtLinks: Map<string, string>;
  payoffsByDebt: Map<string, PayoffInfo>;
  checkingPlaidAccountIds: Set<string>;
  closedMonths: Set<string>;
  /** The server's day (`data.today`): what "already happened" means. */
  todayIso: string;
  today: Date;
  /** First day shown; earlier past-due open plans still show when `lingerPastDuePlans`. */
  visibleFromISO: string;
  lingerPastDuePlans: boolean;
  matches: Parameters<typeof buildLineRegister>[0]["matches"];
  hookSignal: HookSignalArg;
}) {
  const { data, debtLinks, payoffsByDebt, checkingPlaidAccountIds, closedMonths, todayIso, today } = opts;
  const rawEvents = (data.events ?? []) as CashEvent[];
  const events = filterEventsByPayoff(rawEvents, debtLinks, payoffsByDebt);
  const txns = filterForecastTxns((data.transactions ?? []) as unknown as MatchTxn[], checkingPlaidAccountIds, todayIso);
  const resolutions = (data.resolutions ?? []) as Resolution[];
  const snapshot = data.bankSnapshot ?? null;
  const startBalance = snapshot ? Number(snapshot.balance) || 0 : Number(data.settings.startingBalance) || 0;
  // The household calendar day of the snapshot, matching the server's roll-forward: a 9pm Central snapshot belongs to
  // that day, not tomorrow.
  const snapshotISO = snapshot?.at ? householdDayOfAt(snapshot.at) : null;
  return buildLineRegister({
    events,
    txns,
    resolutions,
    closedMonths,
    startBalance,
    fromISO: data.fromDate,
    toISO: data.toDate,
    today,
    snapshotISO,
    // Hide stale prior-month plan/bank rows from the active register. The API still returns events back to the first
    // of last month so the month-close and moved/missed flows (which read `allPlan` / `allBank`) keep working.
    visibleFromISO: opts.visibleFromISO,
    // Reconcile's list keeps overdue unresolved plans on it until they are matched, missed, skipped or moved.
    lingerPastDuePlans: opts.lingerPastDuePlans,
    // (PR5) Plans a bank row probably paid. They show as "Suggested" until answered.
    matches: opts.matches,
    // ⭐ (Task 4, D) A Weekly / Monthly Spend row is what the curve takes for it, not the item's stored amount.
    hookCurve: hookCurveOf(opts.hookSignal),
  });
}

export type PlannedRegister = ReturnType<typeof buildPlannedRegister>;

/** Bank rows already answered in a month (matched, partly paid, or "not planned"): each has the answer's id for Undo. */
export type ResolvedBankRow = { bank: BankLine; resolutionId: string; kind: "matched" | "partial" | "unplanned" };

export function resolvedBankRows(register: PlannedRegister | null, month: string, checkingPlaidAccountIds: Set<string>): ResolvedBankRow[] {
  const out: ResolvedBankRow[] = [];
  if (!register) return out;
  for (const b of register.allBank) {
    if (!isBankTxn(b.txn, checkingPlaidAccountIds)) continue;
    if (monthKey(b.date) !== month) continue;
    if (b.status !== "matched" && b.status !== "ignored_unforecasted") continue;
    // (PR5) The id comes from the register, which ignores "Not this" answers: a rejection recorded after a row's match
    // must not put its id behind this Undo (that would delete the rejection, not the match).
    if (!b.resolutionId) continue;
    out.push({
      bank: b,
      resolutionId: b.resolutionId,
      kind: b.status !== "matched" ? "unplanned" : b.resolutionStatus === "partial" ? "partial" : "matched",
    });
  }
  out.sort((a, b) => (a.bank.date < b.bank.date ? 1 : -1));
  return out;
}
