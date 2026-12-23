import { readMainBank } from "../lib/mainBank";
import { readBankSet, writeAccountReadings } from "../lib/bankSet";
import { secondBankEnabled } from "../lib/secondBank";
import { Router, type IRouter } from "express";
import { withDebtNames, withPlanDisplayNames } from "../lib/debtNames";
import { and, eq, gte, lte, sql, ne, inArray } from "drizzle-orm";
import {
  db,
  debtsTable,
  recurringItemsTable,
  transactionsTable,
  forecastResolutionsTable,
  forecastClosedMonthsTable,
  forecastSettingsTable,
  plaidItemsTable,
  plaidAccountsTable,
  avalancheSettingsTable,
  householdMembersTable,
  type BankBalanceCheckRecord,
} from "@workspace/db";
import { requireAuth } from "../middlewares/requireAuth";
import {
  computeCashSignal,
  expandItem,
  fmtISO,
  addDays,
  parseISO,
  isPastOneTime,
  type CashEvent,
} from "../lib/cashSignal";
import {
  buildDebtMinSchedule,
  expandDebtPlanEvents,
  resolutionScheduleLookup,
  type AvalancheOnCurve,
} from "../lib/debtMinSchedule";
import { cadenceOf, loadWeeklyAvalanchePlan, minimumsStopAfterOf } from "../lib/avalancheWeeklyPlan";
import { remapOrphanResolutions } from "../lib/resolutionRemap";
import {
  declineAutoMatchOf,
  undoForecastResolution,
  writeForecastResolution,
  type ForecastResolutionRow,
} from "../lib/forecastResolutionWrite";
import { readPausedReview } from "../lib/oneTimeBillMove";
import { buildAvalancheSchedule } from "../lib/avalancheScheduler";
import { computeReviewCount } from "../lib/reviewCount";
import { findExpiredLabelsAmong, readAnsweredRows, snapshotRefOf } from "../lib/supersededPending";
import { resolveSnapshotAccount } from "../lib/resolveSnapshotAccount";
import { loadInFullDebtIds } from "../lib/cardPayoffMode";
import {
  forecastTodayISO,
  inForecast,
  inForecastWhere,
} from "../lib/forecastInclusion";
import {
  addDaysISO,
  householdTodayDate,
  householdTodayISO,
} from "../lib/householdClock";
import {
  plaid,
  isValidPlaidAccessToken,
  isAccessTokenForCurrentEnv,
  ENV_MISMATCH_PLAID_TOKEN_MESSAGE,
  MALFORMED_PLAID_TOKEN_MESSAGE,
} from "../lib/plaid";
import { extractPlaidError, markItemMalformedToken } from "../lib/plaidSync";
import { PLAID_REAUTH_ERROR_CODES } from "../lib/plaidReauthCodes";
import { recordPlaidSyncAttempt } from "../lib/plaidSyncAttempts";
import { archiveExpiredOneTime } from "./bills";
import {
  dedupePlaidAccountsForUser,
  splitByKind,
} from "../lib/dedupePlaidAccounts";
import {
  countDuplicateTransactionsForUser,
  dedupeTransactionsForUser,
} from "../lib/dedupeTransactions";

import { dataAsOfOf } from "../lib/dataAsOf";
import { readHookSettings } from "../lib/everydayHooks";
const router: IRouter = Router();

async function ensureSettings(ownerUserId: string, householdId: string) {
  const [row] = await db
    .select()
    .from(forecastSettingsTable)
    .where(eq(forecastSettingsTable.userId, ownerUserId));
  if (row) return row;
  // Upsert to avoid PK collisions when parallel requests for the same fresh
  // user race past the SELECT (mirrors the fix in avalanche.ts).
  const [created] = await db
    .insert(forecastSettingsTable)
    .values({ userId: ownerUserId, householdId })
    .onConflictDoUpdate({
      target: forecastSettingsTable.userId,
      set: { userId: ownerUserId },
    })
    .returning();
  return created;
}

function presentSettings(row: typeof forecastSettingsTable.$inferSelect) {
  return {
    daysAhead: row.daysAhead,
    startingBalance: row.startingBalance,
    cashBuffer: row.cashBuffer,
  };
}

function presentSnapshot(row: typeof forecastSettingsTable.$inferSelect) {
  if (row.bankSnapshotBalance == null || !row.bankSnapshotAt) return null;
  return {
    balance: row.bankSnapshotBalance,
    at: row.bankSnapshotAt.toISOString(),
    source: (row.bankSnapshotSource as "manual" | "plaid") ?? "manual",
    accountId: row.bankSnapshotAccountId ?? null,
    name: row.bankSnapshotName ?? null,
    mask: row.bankSnapshotMask ?? null,
  };
}

export async function listCheckingAccounts(
  userId: string,
  householdId?: string,
  ownerUserId?: string,
) {
  const ownerId = ownerUserId ?? userId;
  const hhId = householdId ?? userId;
  // (WP9) Read-only. Duplicate `plaid_accounts` rows are merged only when a
  // bank sync runs (syncPlaidItem), never on a page read; until then the
  // picker collapses them in the response below (no write).

  // (#410) Read the bank-snapshot pointer first so dedupe can prefer the
  // snapshot row when collapsing duplicates by (institutionName, mask).
  const [settingsRow] = await db
    .select({ bankSnapshotAccountId: forecastSettingsTable.bankSnapshotAccountId })
    .from(forecastSettingsTable)
    .where(eq(forecastSettingsTable.userId, ownerId));
  const snapshotAccountId = settingsRow?.bankSnapshotAccountId ?? null;

  const rows = await db
    .select({
      id: plaidAccountsTable.id,
      accountId: plaidAccountsTable.accountId,
      name: plaidAccountsTable.name,
      mask: plaidAccountsTable.mask,
      subtype: plaidAccountsTable.subtype,
      type: plaidAccountsTable.type,
      createdAt: plaidAccountsTable.createdAt,
      institutionName: plaidItemsTable.institutionName,
    })
    .from(plaidAccountsTable)
    .leftJoin(plaidItemsTable, eq(plaidAccountsTable.itemId, plaidItemsTable.id))
    .where(eq(plaidAccountsTable.householdId, hhId));
  const checking = rows.filter(
    (a) =>
      a.subtype === "checking" ||
      a.type === "depository" ||
      a.subtype === "savings",
  );

  // (#410) Collapse duplicate `plaid_accounts` rows that point at the
  // same physical bank account. Picker / DB cleanup may lag behind, so
  // we de-dupe in the API response keyed by (institutionName, mask)
  // (case-insensitive). Survivor preference: snapshot pointer first,
  // then most recently created. Rows with no mask cannot be safely
  // collapsed (we can't tell them apart) and pass through unchanged.
  type Row = (typeof checking)[number];
  const groups = new Map<string, Row[]>();
  const passthrough: Row[] = [];
  for (const r of checking) {
    if (!r.mask) {
      passthrough.push(r);
      continue;
    }
    const key = `${(r.institutionName ?? "").toLowerCase()}|${r.mask.toLowerCase()}`;
    const arr = groups.get(key);
    if (arr) arr.push(r);
    else groups.set(key, [r]);
  }
  const survivors: Row[] = [...passthrough];
  // A subtype is a kind: checking and savings never collapse. A row with none (an older link) is the typed row it twins.
  const grouped: Row[][] = [];
  for (const arr of groups.values()) grouped.push(...splitByKind(arr, (r) => r.subtype));
  for (const arr of grouped) {
    if (arr.length === 1) {
      survivors.push(arr[0]);
      continue;
    }
    arr.sort((a, b) => {
      const aSnap = a.id === snapshotAccountId ? 0 : 1;
      const bSnap = b.id === snapshotAccountId ? 0 : 1;
      if (aSnap !== bSnap) return aSnap - bSnap;
      const at = a.createdAt?.getTime() ?? 0;
      const bt = b.createdAt?.getTime() ?? 0;
      return bt - at;
    });
    survivors.push(arr[0]);
  }

  return survivors.map((a) => ({
    id: a.id,
    accountId: a.accountId,
    name: a.name,
    mask: a.mask,
    subtype: a.subtype,
    institutionName: a.institutionName,
  }));
}

router.get("/forecast", requireAuth, async (req, res): Promise<void> => {
  const userId = req.userId!;
  const householdId = req.householdId!;
  const ownerUserId = req.householdOwnerId!;
  await archiveExpiredOneTime(householdId);
  let settings = await ensureSettings(ownerUserId, householdId);
  // (WP9) No duplicate-account merge here: it runs only when a bank sync runs
  // (syncPlaidItem → dedupePlaidAccountsForUser), never on a page read, so the
  // forecast never depends on which page was opened first. (It used to run
  // once per user on the first /forecast hit, #411.)
  // (#432-followup) Heal stale snapshot identity: when
  // `bank_snapshot_account_id` points at a real plaid_accounts row but
  // the stored `bank_snapshot_mask` / `bank_snapshot_name` are out of
  // sync (e.g. a synthetic ··0000 seed got linked to a real ··5526
  // account but the legacy columns were never updated), reconcile them
  // to the live plaid_account values. This is what makes the snapshot
  // header read "Chase ··5526" instead of "Chase ··0000" after the user
  // links the real bank, and stops the picker from emitting the stale
  // identity as a phantom second row.
  if (settings.bankSnapshotAccountId) {
    try {
      const [linked] = await db
        .select({
          name: plaidAccountsTable.name,
          mask: plaidAccountsTable.mask,
        })
        .from(plaidAccountsTable)
        .where(eq(plaidAccountsTable.id, settings.bankSnapshotAccountId));
      if (
        linked &&
        ((linked.mask ?? null) !== (settings.bankSnapshotMask ?? null) ||
          (linked.name ?? null) !== (settings.bankSnapshotName ?? null))
      ) {
        await db
          .update(forecastSettingsTable)
          .set({
            bankSnapshotMask: linked.mask ?? null,
            bankSnapshotName: linked.name ?? null,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(forecastSettingsTable.userId, ownerUserId),
              eq(
                forecastSettingsTable.bankSnapshotAccountId,
                settings.bankSnapshotAccountId,
              ),
            ),
          );
        settings = await ensureSettings(ownerUserId, householdId);
      }
    } catch (err) {
      res.locals.noResponseCache = true; // this body was built after a failed repair: never keep it (lib/responseCache.ts)
      console.error(
        "[forecast] bankSnapshot identity heal failed",
        { userId, err: err instanceof Error ? err.message : String(err) },
      );
    }
  }
  // (WP9b) No transaction dedupe here either: GET /forecast is a read and
  // changes no transaction rows. Both passes run when a bank sync runs
  // (syncPlaidItem: the per-account pass over every account the sync touched,
  // then the cross-account pass), and the per-account pass over every account
  // runs on demand from Settings (POST /forecast/dedupe-transactions, below).
  // They used to run here once per process per user (#475-followup), so the
  // first page read after a boot could delete rows.
  const days = Number(req.query.days) || settings.daysAhead || 90;

  // `now` is the instant; `today` is the household's date (America/Chicago) as a
  // server-local midnight Date for the local-field arithmetic below.
  const now = new Date();
  const today = householdTodayDate(now);
  let from = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  // (Q5 round 3) `?fromMonth=YYYY-MM`: Review can open a month older than last month. Only earlier, at most 12 months
  // back; without it (or when later than the default) the start is unchanged.
  const fromMonthQ = typeof req.query.fromMonth === "string" ? /^(\d{4})-(0[1-9]|1[0-2])$/.exec(req.query.fromMonth) : null;
  if (fromMonthQ) {
    const asked = new Date(Number(fromMonthQ[1]), Number(fromMonthQ[2]) - 1, 1);
    const oldest = new Date(today.getFullYear(), today.getMonth() - 12, 1);
    if (asked < from) from = asked < oldest ? oldest : asked;
  }
  const to = addDays(today, days);
  const fromISO = fmtISO(from);
  const toISO = fmtISO(to);

  const recurring = await db
    .select()
    .from(recurringItemsTable)
    .where(eq(recurringItemsTable.householdId, householdId));

  const debtsList = await withDebtNames(
    householdId,
    ownerUserId,
    await db.select().from(debtsTable).where(eq(debtsTable.householdId, householdId)),
  );
  // (F1) A card paid in full has no minimum here either (the ledger's own rule).
  const inFullDebtIds = await loadInFullDebtIds(householdId, ownerUserId);

  // Same series as Bills: linked recurring items represent the debt's
  // minimum; for unlinked active debts we synthesize monthly events so the
  // forecast doesn't miss known obligations and never double-counts them.
  const linkedRecurringByDebt = new Map<string, typeof recurring[number]>();
  for (const r of recurring) {
    // (PR6) A one-time bill dated before today no longer links its debt, as before
    // PR6 (it was archived by then) — the ledger applies the same rule.
    if (r.debtId && r.active === "true" && !isPastOneTime(r, fmtISO(today)) && !linkedRecurringByDebt.has(r.debtId)) {
      linkedRecurringByDebt.set(r.debtId, r);
    }
  }

  const events: CashEvent[] = [];
  for (const item of recurring) events.push(...expandItem(item, from, to));
  // Inject the synthetic "Avalanche extra payment" events alongside the
  // debt-min series so the Forecast register shows the slider amount as a
  // committed end-of-month outflow until the avalanche pays everything off.
  // ⭐ (AVAL-W) With the weekly cadence, the weekly plan's payments instead —
  // and each paid-off debt's minimum stops after its payoff day — the ledger's
  // own occurrences (`expandDebtPlanEvents`, the same plan).
  const [avaSettingsRow] = await db
    .select()
    .from(avalancheSettingsTable)
    .where(eq(avalancheSettingsTable.userId, ownerUserId));
  const manualExtra = Number(avaSettingsRow?.manualExtra ?? 0) || 0;
  const builtWeeklyPlan =
    cadenceOf(avaSettingsRow).cadence === "weekly" ? await loadWeeklyAvalanchePlan(householdId, ownerUserId) : null;
  // This route only draws the series: the card's one name is applied to the plan after it is built (never in the plan itself).
  const weeklyPlan = builtWeeklyPlan ? await withPlanDisplayNames(householdId, ownerUserId, builtWeeklyPlan) : null;
  const avalanche: AvalancheOnCurve = weeklyPlan
    ? { kind: "weekly", weeks: weeklyPlan.weeks, minimumsStopAfter: minimumsStopAfterOf(weeklyPlan) }
    : { kind: "monthly", manualExtra };
  events.push(
    ...expandDebtPlanEvents({ debts: debtsList, linkedRecurringByDebt, inFullDebtIds, from, to, today, avalanche }),
  );
  events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  // Forecast is Chase-checking-only. Resolve the configured checking
  // account's external Plaid account_id (if any) so we can filter out
  // any non-checking transactions/resolutions at read time — even if a
  // legacy row still has `forecastFlag = true`.
  //
  // Resolved exactly as the balance roll-forward resolves it, so a dangling
  // pointer can't leave Review empty while the curve keeps moving.
  // (Two banks) Every linked checking account is a bank row; with one bank, that one.
  const bankSet = await readBankSet({ householdId, settings });
  const snapshotAccount = bankSet.main;
  const configuredCheckingExternalId = snapshotAccount.externalId;
  const bankIds: string[] = bankSet.externalIds ?? [];
  const isBankRow = (
    source: string | null | undefined,
    plaidAccountId: string | null | undefined,
  ): boolean => {
    if (plaidAccountId) {
      return bankIds.includes(plaidAccountId);
    }
    const s = (source ?? "manual").toLowerCase();
    if (s === "amex" || s === "plaid:amex") return false;
    if (s.startsWith("plaid:")) return false;
    return true;
  };

  const txnsAll = await db
    .select()
    .from(transactionsTable)
    .where(
      and(
        eq(transactionsTable.householdId, householdId),
        // `inForecast`: a row that has already happened is cash and belongs
        // in Review whatever its flag says; the flag gates only future rows.
        // Same rule the curve and the review badge apply.
        inForecastWhere(forecastTodayISO(now)),
        gte(transactionsTable.occurredOn, fromISO),
        lte(transactionsTable.occurredOn, toISO),
        // Original single-flow design (Task #6 Review inbox / Task #33
        // "Forecast mirrors checking" / Task #67 Forecast Inbox flow):
        // a checking row that's forecast-flagged IS in the Review
        // pipeline — full stop. The #762 "Phase B" manual
        // sent_to_review_at second gate is intentionally removed; it
        // split one action into two, hid forecast-flagged rows from
        // Review until a second click, and got repeatedly patched
        // around (#812 backlog clear, "Chase txns not appearing in
        // review queues"). Send to Forecast = in Review = on the curve.
      ),
    );
  const txnsBank = txnsAll.filter((t) => isBankRow(t.source, t.plaidAccountId));
  // ⭐ (F6 round 4, finding 4) Each row says whether it is an expired hold — the
  // same answer as GET /transactions. It counts nowhere: the Reconcile register
  // keeps it out of its inbox and its running balance (`filterForecastTxns`), as
  // the review badge and the curve do.
  // ⭐ (F6 round 5, finding 3) With the register's test (`findExpiredLabelsAmong`
  // → `heldExpiredPairs`): a hold the snapshot holds and its reversal are counted
  // rows — `expiredHold: false` — marked `expiredPair`: the running balance counts
  // them (as the bank balance does), the inbox never asks about them.
  const labels = await findExpiredLabelsAmong(
    householdId,
    txnsBank,
    (() => {
      const ref = snapshotRefOf(settings.bankSnapshotAt, bankIds.length > 1 ? bankIds : configuredCheckingExternalId);
      if (ref && Object.keys(bankSet.anchors).length > 0) ref.anchor = { ...ref.anchor, byAccount: bankSet.anchors };
      return ref;
    })(),
  );
  const txns = txnsBank.map((t) => ({
    ...t,
    expiredHold: labels.expiredHold.has(t.id),
    expiredPair: labels.expiredPair.has(t.id),
  }));

  const resolutionRows = await db
    .select({
      id: forecastResolutionsTable.id,
      recurringItemId: forecastResolutionsTable.recurringItemId,
      occurrenceDate: forecastResolutionsTable.occurrenceDate,
      status: forecastResolutionsTable.status,
      matchedTxnId: forecastResolutionsTable.matchedTxnId,
      rescheduledTo: forecastResolutionsTable.rescheduledTo,
      source: forecastResolutionsTable.source,
      txnDate: transactionsTable.occurredOn,
      txnDescription: transactionsTable.description,
      txnAmount: transactionsTable.amount,
      txnForecastFlag: transactionsTable.forecastFlag,
      txnSource: transactionsTable.source,
      txnPlaidAccountId: transactionsTable.plaidAccountId,
      txnPending: transactionsTable.pending,
    })
    .from(forecastResolutionsTable)
    .leftJoin(
      transactionsTable,
      eq(forecastResolutionsTable.matchedTxnId, transactionsTable.id),
    )
    .where(eq(forecastResolutionsTable.householdId, householdId));

  // Drop resolutions whose matched transaction is out of the forecast (a
  // future row taken out of it) or isn't bank-checking, so legacy Amex
  // matches no longer mark planned items as `matched` on the Forecast page.
  // A match on a row that has already happened stays whatever that row's flag
  // says: the row is still on the curve, and dropping the match here would
  // show the bill unpaid while the curve treats it as paid.
  const forecastToday = forecastTodayISO(now);
  // (PR5b) Pair-level answers ("Not this", partial) are in the bundle: the web
  // register reads a `not_match` as deciding neither side, and a `partial` as a
  // matched row plus the plan's unpaid remainder.
  // (PR6) A resolution a schedule edit orphaned follows its bill to the item's
  // occurrence in the same period — the mapping the cash signal applies — so the
  // register and the curve agree. Read-only: the stored rows keep their dates.
  // (One-time bill move, round 4) A pending review on a paused bill reads as the
  // user's last answer — the ledger and the review count read it the same way —
  // so the register never shows a question the paused bill cannot answer.
  const pausedItemIds = new Set(recurring.filter((r) => r.active !== "true").map((r) => r.id));
  // ⭐ (F6 round 5, finding 5) The answers as the curve reads them
  // (`buildForecastLedger`'s `resolutionsLive`, the same `readAnsweredRows`): a
  // "matched" / "partial" answer whose row is an expired hold counts on that
  // row's posted twin when its payment posted under another name, and is
  // otherwise not given (the occurrence is open again) — so Reconcile and the
  // curve agree. Read so; nothing written. Kill switch off: as stored.
  const pausedRead = resolutionRows.map((r) => readPausedReview(r, pausedItemIds));
  const answered = pausedRead.filter((r) => (r.status === "matched" || r.status === "partial") && r.matchedTxnId && r.txnDate != null);
  const answerRead = await readAnsweredRows(
    householdId,
    answered.map((r) => ({ id: r.matchedTxnId!, pending: r.txnPending, plaidAccountId: r.txnPlaidAccountId, occurredOn: r.txnDate!, amount: r.txnAmount })),
  );
  const resolutionsRead = pausedRead.flatMap((r) => {
    if (!((r.status === "matched" || r.status === "partial") && r.matchedTxnId && answerRead.expired.has(r.matchedTxnId))) return [r];
    const twin = answerRead.postedTwinOf.get(r.matchedTxnId);
    if (!twin) return [];
    return [
      {
        ...r,
        matchedTxnId: twin.id,
        txnDate: twin.occurredOn,
        txnDescription: twin.description,
        txnAmount: twin.amount,
        txnForecastFlag: twin.forecastFlag,
        txnSource: twin.source,
        txnPlaidAccountId: twin.plaidAccountId,
        txnPending: twin.pending,
      },
    ];
  });
  const resolutions = remapOrphanResolutions(
    resolutionsRead,
    resolutionScheduleLookup(recurring, debtsList, linkedRecurringByDebt, {
      inFullDebtIds,
      ...(avalanche.kind === "weekly" ? { minimumsStopAfter: avalanche.minimumsStopAfter } : {}),
    }),
  )
    .filter(
      (r) =>
        !r.matchedTxnId ||
        r.txnDate == null ||
        inForecast(
          { occurredOn: r.txnDate, forecastFlag: r.txnForecastFlag },
          forecastToday,
        ),
    )
    .filter(
      (r) =>
        !r.matchedTxnId || isBankRow(r.txnSource, r.txnPlaidAccountId),
    )
    .map(({ txnSource: _s, txnPlaidAccountId: _p, txnPending: _q, ...rest }) => rest);

  const closedRows = await db
    .select()
    .from(forecastClosedMonthsTable)
    .where(eq(forecastClosedMonthsTable.householdId, householdId));

  // (PERF) The horizon the ledger would default to (`buildForecastLedger`: the owner's saved daysAhead, else 90),
  // passed explicitly so this build shares one key with every other 90-day read (the spine, the cash signal):
  // the same row, the same number, one build.
  const cashSignal = await computeCashSignal(householdId, ownerUserId, { horizonDays: settings.daysAhead ?? 90 });
  const plaidCheckingAccounts = await listCheckingAccounts(
    userId,
    householdId,
    ownerUserId,
  );

  res.json({
    // ⭐ (T1) The bank reading this bundle's balances roll forward from (cashSignal's).
    dataAsOf: dataAsOfOf(cashSignal.snapshotAt),
    fromDate: fromISO,
    toDate: toISO,
    events,
    transactions: txns,
    resolutions,
    closedMonths: closedRows.map((c) => c.monthKey),
    settings: presentSettings(settings),
    bankSnapshot: presentSnapshot(settings),
    cashSignal,
    plaidCheckingAccounts,
    checkingAccountExternalId: configuredCheckingExternalId,
    ...(bankIds.length > 1 ? { checkingAccountExternalIds: bankIds } : {}),
    today: forecastToday,
    monthSnapshots: settings.monthSnapshots ?? {},
    accountSnapshots: settings.accountSnapshots ?? {},
  });
});

router.get("/forecast/settings", requireAuth, async (req, res): Promise<void> => {
  const s = await ensureSettings(req.householdOwnerId!, req.householdId!);
  res.json(presentSettings(s));
});

router.put("/forecast/settings", requireAuth, async (req, res): Promise<void> => {
  const ownerUserId = req.householdOwnerId!;
  const householdId = req.householdId!;
  await ensureSettings(ownerUserId, householdId);
  const body = req.body ?? {};
  const update: Record<string, unknown> = { updatedAt: new Date() };
  if (typeof body.daysAhead === "number") update.daysAhead = body.daysAhead;
  if (typeof body.startingBalance === "string")
    update.startingBalance = body.startingBalance;
  if (typeof body.cashBuffer === "string") update.cashBuffer = body.cashBuffer;
  const [row] = await db
    .update(forecastSettingsTable)
    .set(update)
    .where(eq(forecastSettingsTable.userId, ownerUserId))
    .returning();
  res.json(presentSettings(row));
});

// 7 is the "THIS WEEK" horizon the Forecast page defaults to; it was missing
// here, so the page's default request 400'd and every projection tile fell back
// to $0. computeCashSignal handles a 7-day window fine (the main /forecast route
// already accepts days=7) — this is a validation whitelist fix, not a math change.
const ALLOWED_HORIZON_DAYS = new Set([7, 30, 90, 120, 183, 365]);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Cheap badge count for the nav's Review inbox: unmatched forecast-flagged
// bank txns in the CURRENT month. Mirrors the client's
// filterForecastTxns/isBankTxn semantics (h2budget/src/lib/forecastMatch.ts +
// useReviewInboxCount) with three small queries — the layout previously
// pulled the entire ~30-query /forecast bundle on every route just to
// derive this integer.
router.get(
  "/forecast/review-count",
  requireAuth,
  async (req, res): Promise<void> => {
    // ⚠️ The body of this handler now lives in `lib/reviewCount.ts`. It moved
    // the moment `/api/spine` needed the same integer: the badge in the nav and
    // the badge on the landing hero are the same claim, and two hand-kept
    // copies of "how many things need looking at" is precisely the drift the
    // spine exists to end. Same code, one definition, two callers.
    const count = await computeReviewCount(
      req.householdId!,
      req.householdOwnerId!,
    );
    res.json({ count });
  },
);

router.get("/forecast/cash-signal", requireAuth, async (req, res): Promise<void> => {
  let horizonDays: number | undefined;
  if (req.query.horizonDays != null) {
    const n = Number(req.query.horizonDays);
    if (!Number.isFinite(n) || !ALLOWED_HORIZON_DAYS.has(n)) {
      res.status(400).json({
        error: "invalid horizonDays (allowed: 7, 30, 90, 120, 183, 365)",
      });
      return;
    }
    horizonDays = n;
  }
  let fromDate: string | undefined;
  if (typeof req.query.fromDate === "string" && req.query.fromDate) {
    if (!ISO_DATE_RE.test(req.query.fromDate)) {
      res.status(400).json({ error: "invalid fromDate (expected YYYY-MM-DD)" });
      return;
    }
    fromDate = req.query.fromDate;
  }
  const signal = await computeCashSignal(req.householdId!, req.householdOwnerId!, { horizonDays, fromDate });
  // (T1) Additive: the reading this projection starts from, and when it was computed.
  res.json({ ...signal, dataAsOf: dataAsOfOf(signal.snapshotAt) });
});

// (#826) Avalanche extra-payment schedule. Recomputes the deterministic
// schedule on every request (cheap) — all numbers are computed in code.
router.get(
  "/forecast/avalanche-schedule",
  requireAuth,
  async (req, res): Promise<void> => {
    const householdId = req.householdId!;
    const ownerUserId = req.householdOwnerId!;

    await ensureSettings(ownerUserId, householdId);

    // Deterministic schedule — ground truth for the numbers.
    const facts = await buildAvalancheSchedule(householdId, ownerUserId);

    res.json({
      proposedPayments: facts.proposedPayments,
      totalProposed: facts.totalProposed,
      lowestPostScheduleBalance: facts.lowestPostScheduleBalance,
      lowestPostScheduleDate: facts.lowestPostScheduleDate,
      currentAvalancheTarget: facts.currentAvalancheTarget,
      cashBuffer: facts.cashBuffer,
      bankBalance: facts.bankBalance,
      scheduleThroughDate: facts.scheduleThroughDate,
    });
  },
);

router.get("/forecast/main-bank", requireAuth, async (req, res): Promise<void> => {
  res.json(await readMainBank(req.householdId!, req.householdOwnerId!));
});

router.post("/forecast/bank-snapshot", requireAuth, async (req, res): Promise<void> => {
  const userId = req.userId!;
  const householdId = req.householdId!;
  const ownerUserId = req.householdOwnerId!;
  const settings = await ensureSettings(ownerUserId, householdId);
  const { balance, plaidAccountId } = req.body ?? {};

  let snapshotBalance: string | null = null;
  let source: "manual" | "plaid" = "manual";
  let accountId: string | null = null;
  let accountName: string | null = null;
  let accountMask: string | null = null;
  let accountExternalId: string | null = null;
  let readField: "available" | "current" = "available";

  if (plaidAccountId) {
    // Plaid refresh: look up account, fetch live balance
    const [acct] = await db
      .select()
      .from(plaidAccountsTable)
      .where(
        and(
          eq(plaidAccountsTable.id, String(plaidAccountId)),
          eq(plaidAccountsTable.householdId, householdId),
        ),
      );
    if (!acct) {
      res.status(404).json({ error: "Plaid account not found" });
      return;
    }
    // A card or a loan is never the bank balance.
    if (acct.type === "credit" || acct.type === "loan") {
      res.status(400).json({ error: "Only a bank account can be the main bank" });
      return;
    }
    // Switching the main bank waits until the Forecast can read more than one bank. Choosing the account that already is
    // the main bank (or the household's first one) stays allowed.
    if (!secondBankEnabled()) {
      const current = await resolveSnapshotAccount({
        householdId,
        bankSnapshotAccountId: settings.bankSnapshotAccountId ?? null,
        bankSnapshotMask: settings.bankSnapshotMask ?? null,
      });
      if (current.rowId && current.rowId !== acct.id) {
        res.status(409).json({ error: "Switching the main bank is not supported yet", code: "second_bank_off" });
        return;
      }
    }
    const [item] = await db
      .select()
      .from(plaidItemsTable)
      .where(eq(plaidItemsTable.id, acct.itemId));
    if (!item) {
      res.status(404).json({ error: "Plaid item not found" });
      return;
    }
    // (#654) Preflight token guards — mirror the same {409, action:"relink",
    // code} contract /plaid/link-token/update returns so the Reconnect button
    // and the manual snapshot/refresh flows recover identically. Without
    // these, a sandbox-prefixed token on a production server would call
    // Plaid, get INVALID_ACCESS_TOKEN, surface as a generic 502, and never
    // stamp the per-item reauth state.
    if (!isValidPlaidAccessToken(item.accessToken)) {
      await markItemMalformedToken(item.id);
      res.status(409).json({
        error: MALFORMED_PLAID_TOKEN_MESSAGE,
        code: "ITEM_LOGIN_REQUIRED",
        action: "relink",
        account: { name: acct.name ?? null, mask: acct.mask ?? null },
      });
      return;
    }
    if (!isAccessTokenForCurrentEnv(item.accessToken)) {
      await markItemMalformedToken(item.id, {
        code: "INVALID_ACCESS_TOKEN",
        message: ENV_MISMATCH_PLAID_TOKEN_MESSAGE,
      });
      res.status(409).json({
        error: ENV_MISMATCH_PLAID_TOKEN_MESSAGE,
        code: "INVALID_ACCESS_TOKEN",
        action: "relink",
        account: { name: acct.name ?? null, mask: acct.mask ?? null },
      });
      return;
    }
    try {
      const resp = await plaid().accountsBalanceGet({
        access_token: item.accessToken,
        options: { account_ids: [acct.accountId] },
      });
      const a = resp.data.accounts.find((x) => x.account_id === acct.accountId);
      // `available` = Chase's Available/Present balance (what the owner sees);
      // fall back to `current` (posted) only when available is null.
      const live = a?.balances.available ?? a?.balances.current;
      readField = a?.balances.available != null ? "available" : "current";
      if (live == null) {
        // Task #546 — mirror the structured `no_balance` body that
        // /forecast/refresh-bank returns (Task #385) so the Forecast
        // page's link-checking / manual-set flows can surface the
        // same account-aware "doesn't have a refreshable balance"
        // toast instead of the dead-end raw error string.
        // Only a failure on the bank balance's own account marks it stale. A
        // failed switch to another account leaves the balance as it was.
        if (
          !settings.bankSnapshotAccountId ||
          settings.bankSnapshotAccountId === acct.id
        ) {
          await recordPlaidSyncAttempt({
            userId,
            plaidItemId: item.id,
            kind: "balance",
            success: false,
            errorCode: "no_balance",
            errorMessage: "Plaid did not return a balance",
          });
        }
        res.status(502).json({
          error: "Plaid did not return a balance",
          code: "no_balance",
          account: { name: acct.name ?? null, mask: acct.mask ?? null },
        });
        return;
      }
      // This account becomes the bank snapshot below, so the re-read counts for
      // `bankFreshness` exactly as a Sync's balance re-read does. Written for the
      // signed-in user, whom Settings → Recent activity lists by.
      await recordPlaidSyncAttempt({
        userId,
        plaidItemId: item.id,
        kind: "balance",
        success: true,
      });
      snapshotBalance = Number(live).toFixed(2);
      source = "plaid";
      accountId = acct.id;
      accountName = acct.name;
      accountMask = acct.mask;
      accountExternalId = acct.accountId;
      // Mirror into per-account snapshot map (#296) so the Chase
      // page can anchor balance math for this account too.
      const prevMap = (
        await db
          .select({ accountSnapshots: forecastSettingsTable.accountSnapshots })
          .from(forecastSettingsTable)
          .where(eq(forecastSettingsTable.userId, ownerUserId))
      )[0]?.accountSnapshots ?? {};
      const nextMap = {
        ...prevMap,
        [acct.id]: {
          balance: snapshotBalance,
          at: new Date().toISOString(),
          source: "plaid" as const,
          name: acct.name,
          mask: acct.mask,
        },
      };
      await db
        .update(forecastSettingsTable)
        .set({ accountSnapshots: nextMap })
        .where(eq(forecastSettingsTable.userId, ownerUserId));
    } catch (e) {
      const plaidErr = extractPlaidError(e);
      const { code: plaidCode, message: plaidMsg } = plaidErr;
      req.log.error({ err: e, code: plaidCode }, "accountsBalanceGet failed");
      // As above: only a failure on the bank balance's own account counts.
      if (
        !settings.bankSnapshotAccountId ||
        settings.bankSnapshotAccountId === acct.id
      ) {
        await recordPlaidSyncAttempt({
          userId,
          plaidItemId: item.id,
          kind: "balance",
          success: false,
          errorCode: plaidCode ?? null,
          errorMessage: plaidMsg,
          // What Settings → Recent activity needs for the plain-English reason
          // and the Reconnect button.
          plaidDisplayMessage: plaidErr.displayMessage ?? null,
          requestId: plaidErr.requestId ?? null,
          httpStatus: plaidErr.httpStatus ?? null,
          errorKind: plaidErr.kind ?? null,
        });
      }
      // (#655) Mirror the /plaid/link-token/update catch (#654): if Plaid
      // rejects the stored access_token at runtime (e.g. after a server
      // credential rotation), surface the same 409 + relink shape the
      // preflight guards above produce so the Reconnect button's recovery
      // path is consistent everywhere — not a dead-end 502.
      if (plaidCode && PLAID_REAUTH_ERROR_CODES.has(plaidCode)) {
        await markItemMalformedToken(item.id, {
          code: plaidCode,
          message: plaidMsg,
        });
        res.status(409).json({
          error: plaidMsg,
          code: plaidCode,
          action: "relink",
          account: { name: acct.name ?? null, mask: acct.mask ?? null },
        });
        return;
      }
      const msg = e instanceof Error ? e.message : "Plaid balance fetch failed";
      res.status(502).json({ error: msg });
      return;
    }
  } else if (typeof balance === "string" && balance.length > 0) {
    const n = Number(balance);
    if (!Number.isFinite(n)) {
      res.status(400).json({ error: "Invalid balance" });
      return;
    }
    snapshotBalance = n.toFixed(2);
    source = "manual";
  } else {
    res.status(400).json({ error: "balance or plaidAccountId required" });
    return;
  }

  const at = new Date();
  // ⭐ MOVING THE MAIN BANK. The last Sync's check compared the OLD account's
  // balance with the ledger; none of its difference, its drift or its pending
  // deposits belongs to the new account. A fresh reading of the new account IS
  // the anchor, so "Bank = H2" starts true on it: a tie record for the new
  // account, with no carried-over difference.
  const movedTo =
    accountId != null && accountExternalId != null && settings.bankSnapshotAccountId !== accountId
      ? ({
          checkedAt: at.toISOString(),
          accountId: accountExternalId,
          unexplained: "0.00",
          status: "ties",
          reason: null,
          prevAnchor: null,
          bank: { balance: snapshotBalance!, at: at.toISOString(), field: readField },
          anchor: { balance: snapshotBalance!, at: at.toISOString(), field: readField },
          predicted: snapshotBalance,
          pendingDeposits: null,
          excluded: null,
          added: null,
          fieldChanged: false,
          lastDrift: null,
        } satisfies BankBalanceCheckRecord)
      : null;
  // (Two banks) The account being left keeps counting: its stored reading becomes its own account reading.
  if (movedTo && secondBankEnabled() && settings.bankSnapshotAccountId && settings.bankSnapshotBalance != null && settings.bankSnapshotAt) {
    await writeAccountReadings(ownerUserId, [
      { rowId: settings.bankSnapshotAccountId, balance: Number(settings.bankSnapshotBalance), at: settings.bankSnapshotAt, name: settings.bankSnapshotName, mask: settings.bankSnapshotMask, source: settings.bankSnapshotSource === "plaid" ? "plaid" : "manual" },
    ]);
  }
  const [row] = await db
    .update(forecastSettingsTable)
    .set({
      ...(movedTo ? { lastBankReconciliation: movedTo } : {}),
      bankSnapshotBalance: snapshotBalance,
      bankSnapshotAt: at,
      bankSnapshotSource: source,
      // A manual balance entry must not detach the snapshot from its linked
      // account — wiping the pointer here permanently disabled sync balance
      // refreshes AND dropped every Plaid transaction from the forecast
      // (cashSignal resolves its account scope from this pointer).
      ...(accountId != null
        ? {
            bankSnapshotAccountId: accountId,
            bankSnapshotName: accountName,
            bankSnapshotMask: accountMask,
          }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(forecastSettingsTable.userId, ownerUserId))
    .returning();
  res.json(presentSnapshot(row));
});

router.post("/forecast/refresh-bank", requireAuth, async (req, res): Promise<void> => {
  const householdId = req.householdId!;
  const ownerUserId = req.householdOwnerId!;
  const settings = await ensureSettings(ownerUserId, householdId);
  // #296 — accept an optional `plaidAccountId` so the Chase page can
  // refresh whichever account the user is currently viewing, not just
  // the primary snapshot account. Falls back to the primary account
  // when the body is absent (legacy Forecast-page behavior).
  const requestedId =
    typeof req.body?.plaidAccountId === "string" && req.body.plaidAccountId
      ? String(req.body.plaidAccountId)
      : settings.bankSnapshotAccountId;
  if (!requestedId) {
    res.status(400).json({ error: "No checking account linked. Set one first." });
    return;
  }
  const [acct] = await db
    .select()
    .from(plaidAccountsTable)
    .where(
      and(
        eq(plaidAccountsTable.id, requestedId),
        eq(plaidAccountsTable.householdId, householdId),
      ),
    );
  if (!acct) {
    res.status(404).json({ error: "Linked checking account no longer exists" });
    return;
  }
  const [item] = await db
    .select()
    .from(plaidItemsTable)
    .where(eq(plaidItemsTable.id, acct.itemId));
  if (!item) {
    res.status(404).json({ error: "Plaid item not found" });
    return;
  }
  // (#654) Same preflight token guards as the snapshot-set endpoint
  // above. /forecast/refresh-bank is the most common manual recovery
  // path users tap when their Plaid balance is stale, so a stuck
  // env-mismatched item must surface as a Reconnect-actionable 409
  // here too — not a generic 502 that the user has nowhere to go from.
  if (!isValidPlaidAccessToken(item.accessToken)) {
    await markItemMalformedToken(item.id);
    res.status(409).json({
      error: MALFORMED_PLAID_TOKEN_MESSAGE,
      code: "ITEM_LOGIN_REQUIRED",
      action: "relink",
      account: { name: acct.name ?? null, mask: acct.mask ?? null },
    });
    return;
  }
  if (!isAccessTokenForCurrentEnv(item.accessToken)) {
    await markItemMalformedToken(item.id, {
      code: "INVALID_ACCESS_TOKEN",
      message: ENV_MISMATCH_PLAID_TOKEN_MESSAGE,
    });
    res.status(409).json({
      error: ENV_MISMATCH_PLAID_TOKEN_MESSAGE,
      code: "INVALID_ACCESS_TOKEN",
      action: "relink",
      account: { name: acct.name ?? null, mask: acct.mask ?? null },
    });
    return;
  }
  // If this is the primary snapshot account (or no primary is set yet), the
  // re-read also moves the bank balance, so it is recorded as a `balance`
  // attempt for `bankFreshness`, success or failure. Re-reading another account
  // on the same item is not the bank balance and records nothing.
  const isPrimary =
    !settings.bankSnapshotAccountId ||
    settings.bankSnapshotAccountId === acct.id;
  const recordSnapshotBalanceAttempt = (
    outcome:
      | { success: true }
      | {
          success: false;
          errorCode: string | null;
          errorMessage: string;
          plaidDisplayMessage?: string | null;
          requestId?: string | null;
          httpStatus?: number | null;
          errorKind?: string | null;
        },
  ): Promise<void> =>
    isPrimary
      ? recordPlaidSyncAttempt({
          // The signed-in user, whom Settings → Recent activity lists by.
          userId: req.userId!,
          plaidItemId: item.id,
          kind: "balance",
          ...outcome,
        })
      : Promise.resolve();
  try {
    const resp = await plaid().accountsBalanceGet({
      access_token: item.accessToken,
      options: { account_ids: [acct.accountId] },
    });
    const a = resp.data.accounts.find((x) => x.account_id === acct.accountId);
    // `available` = Chase's Available/Present balance (what the owner sees);
    // fall back to `current` (posted) only when available is null.
    const live = a?.balances.available ?? a?.balances.current;
    if (live == null) {
      // Task #385 — distinguish the "this Plaid account doesn't expose
      // a refreshable balance" case (e.g. brokerage sub-accounts) from
      // a generic Plaid outage so the client can show an account-aware
      // toast naming the row that failed and offering a manual fallback.
      await recordSnapshotBalanceAttempt({
        success: false,
        errorCode: "no_balance",
        errorMessage: "Plaid did not return a balance",
      });
      res.status(502).json({
        error: "Plaid did not return a balance",
        code: "no_balance",
        account: { name: acct.name ?? null, mask: acct.mask ?? null },
      });
      return;
    }
    const at = new Date();
    const balanceStr = Number(live).toFixed(2);
    // Always upsert the per-account snapshot (#296) so the Chase page
    // anchor for this account picks up the fresh value.
    const accountSnapshots = {
      ...(settings.accountSnapshots ?? {}),
      [acct.id]: {
        balance: balanceStr,
        at: at.toISOString(),
        source: "plaid" as const,
        name: acct.name,
        mask: acct.mask,
      },
    };
    // For the primary snapshot account, also update the legacy
    // bankSnapshot* columns so the Forecast page / cash-signal anchor
    // advances too.
    const update: Record<string, unknown> = {
      accountSnapshots,
      updatedAt: new Date(),
    };
    if (isPrimary) {
      update.bankSnapshotBalance = balanceStr;
      update.bankSnapshotAt = at;
      update.bankSnapshotSource = "plaid";
      update.bankSnapshotAccountId = acct.id;
      update.bankSnapshotName = acct.name;
      update.bankSnapshotMask = acct.mask;
    }
    const [row] = await db
      .update(forecastSettingsTable)
      .set(update)
      .where(eq(forecastSettingsTable.userId, ownerUserId))
      .returning();
    await recordSnapshotBalanceAttempt({ success: true });
    // Keep the response shape backward-compatible (BankSnapshot). When
    // refreshing a non-primary account, synthesize the snapshot
    // payload from the per-account map entry rather than the legacy
    // primary columns so the client sees the freshly-refreshed value.
    if (isPrimary) {
      res.json(presentSnapshot(row));
    } else {
      res.json({
        balance: balanceStr,
        at: at.toISOString(),
        source: "plaid",
        accountId: acct.id,
        name: acct.name,
        mask: acct.mask,
      });
    }
  } catch (e) {
    const plaidErr = extractPlaidError(e);
    const { code: plaidCode, message: plaidMsg } = plaidErr;
    req.log.error({ err: e, code: plaidCode }, "refresh-bank failed");
    await recordSnapshotBalanceAttempt({
      success: false,
      errorCode: plaidCode ?? null,
      errorMessage: plaidMsg,
      // What Settings → Recent activity needs for the plain-English reason and
      // the Reconnect button.
      plaidDisplayMessage: plaidErr.displayMessage ?? null,
      requestId: plaidErr.requestId ?? null,
      httpStatus: plaidErr.httpStatus ?? null,
      errorKind: plaidErr.kind ?? null,
    });
    // (#655) See the matching catch in /forecast/bank-snapshot above.
    // Translate runtime Plaid reauth errors (INVALID_ACCESS_TOKEN /
    // ITEM_LOGIN_REQUIRED / PENDING_*) into the same 409 + relink shape
    // the preflight guards produce so the Reconnect button always has a
    // recovery path here too.
    if (plaidCode && PLAID_REAUTH_ERROR_CODES.has(plaidCode)) {
      await markItemMalformedToken(item.id, {
        code: plaidCode,
        message: plaidMsg,
      });
      res.status(409).json({
        error: plaidMsg,
        code: plaidCode,
        action: "relink",
        account: { name: acct.name ?? null, mask: acct.mask ?? null },
      });
      return;
    }
    const msg = e instanceof Error ? e.message : "Plaid balance fetch failed";
    res.status(502).json({ error: msg });
  }
});

// (#410) Maintenance endpoint: collapse duplicate `plaid_accounts`
// rows for the calling user. User-scoped so the affected user can hit
// it without admin tooling. Idempotent — running it on a clean account
// reports zero changes.
router.post(
  "/forecast/dedupe-plaid-accounts",
  requireAuth,
  async (req, res): Promise<void> => {
    const report = await dedupePlaidAccountsForUser(req.userId!);
    res.json(report);
  },
);

// (#452) Maintenance endpoint: collapse duplicate `transactions` rows
// across every Plaid account belonging to the calling user. Same key
// as the /transactions/sync post-upsert pass — `(userId, plaidAccountId,
// occurredOn, amount, normalizedDescription)` — so it's safe to run
// at any time. Idempotent: a clean ledger reports zero duplicates.
router.post(
  "/forecast/dedupe-transactions",
  requireAuth,
  async (req, res): Promise<void> => {
    const report = await dedupeTransactionsForUser(req.userId!);
    res.json(report);
  },
);

// (#470) Read-only twin of the dedupe-transactions endpoint: returns
// how many duplicate rows the cleanup would remove if it ran right
// now, without mutating anything. Used by the Settings badge so the
// "Clean up duplicate transactions" row can show "12 duplicates
// found" / hide the button when there's nothing to clean.
router.get(
  "/forecast/duplicate-transaction-count",
  requireAuth,
  async (req, res): Promise<void> => {
    const result = await countDuplicateTransactionsForUser(req.userId!);
    res.json(result);
  },
);

router.post("/forecast/resolutions", requireAuth, async (req, res): Promise<void> => {
  const userId = req.userId!;
  const householdId = req.householdId!;
  const { recurringItemId, occurrenceDate, status, matchedTxnId, rescheduledTo } =
    req.body ?? {};
  if (!status) {
    res.status(400).json({ error: "status required" });
    return;
  }
  if (rescheduledTo != null) {
    if (typeof rescheduledTo !== "string" || !ISO_DATE_RE.test(rescheduledTo)) {
      res.status(400).json({ error: "invalid rescheduledTo (YYYY-MM-DD)" });
      return;
    }
  }
  // (PR5) Pair-level statuses name one plan occurrence AND one bank row.
  if ((status === "not_match" || status === "partial") && (!recurringItemId || !occurrenceDate || !matchedTxnId)) {
    res.status(400).json({ error: `${status} requires recurringItemId, occurrenceDate, matchedTxnId` });
    return;
  }
  // ⭐ (Task 4, D) NO PARTIAL ON AN EVERYDAY HOOK. A Weekly / Monthly Spend
  // occurrence is its card payment, paid by the payments the ledger allocates to
  // its purchases; a partial answer would take a row the balance already counts
  // off it a second time. The ledger reads a stored one as not given
  // (`forecastLedger.ts`, `isHookPartial`); this refuses a new one. No screen
  // sends one: the ledger never pairs a hook, so the register never offers Partial.
  if (status === "partial" && typeof recurringItemId === "string") {
    const { hooks } = await readHookSettings(req.householdOwnerId!);
    if (recurringItemId === hooks.weekly?.recurringItemId || recurringItemId === hooks.monthly?.recurringItemId) {
      res.status(400).json({ error: "Weekly and Monthly Spend are paid by card payments, not partial matches" });
      return;
    }
  }
  if (status === "rescheduled") {
    if (!recurringItemId || !occurrenceDate || !rescheduledTo) {
      res.status(400).json({
        error: "rescheduled requires recurringItemId, occurrenceDate, rescheduledTo",
      });
      return;
    }
    // (#888) Allow moving an occurrence EARLIER or later than its original
    // date — Brad wants to freely reschedule within the forecast window.
    // We no longer require rescheduledTo > occurrenceDate. We do bound it to
    // a sane window (today-1d .. today+60d) so it can't be set to an
    // arbitrary far-off date; earlier-than-original is allowed inside it.
    // Bounded against the household's today (America/Chicago), so the window
    // doesn't slide a day early on a UTC server after 7pm Central.
    const householdToday = householdTodayISO();
    const lower = addDaysISO(householdToday, -1);
    const upper = addDaysISO(householdToday, 60);
    if (rescheduledTo < lower || rescheduledTo > upper) {
      res
        .status(400)
        .json({ error: "rescheduledTo out of allowed window" });
      return;
    }
  }

  // (PR5) The neighbour delete keeps one resolution per plan occurrence and one
  // per bank row — except "Not this" (`not_match`) answers, which are about a
  // single plan/row PAIR and must survive other decisions on either side (a
  // rejected suggestion must never come back). (Q2) The deletes and the insert
  // live in `writeForecastResolution` (lib/forecastResolutionWrite.ts), moved
  // there unchanged and run here on the pool exactly as before; it also returns
  // the rows it deleted, which a proposed fix keeps for its undo.
  // ⭐ (Task 6, A2) The deletes and the insert are one transaction now (the same
  // statements, in the same order), and the answer names the rows it replaced
  // (`replaced`), so an Undo can put them back exactly
  // (`POST /forecast/resolutions/:id/undo`): a Match made on a SKIPPED occurrence
  // un-does to the skip, not to an open bill.
  const { row, deleted } = await db.transaction((tx) =>
    writeForecastResolution(tx, {
      userId,
      householdId,
      recurringItemId,
      occurrenceDate,
      status,
      matchedTxnId,
      rescheduledTo,
    }),
  );
  res.json({ ...row, replaced: deleted.map(replacedView) });
});

/** (Task 6, A2) A replaced answer as POST /forecast/resolutions returns it (and its undo takes it back). */
const replacedView = (r: ForecastResolutionRow) => ({
  id: r.id,
  userId: r.userId,
  recurringItemId: r.recurringItemId,
  occurrenceDate: r.occurrenceDate,
  status: r.status,
  matchedTxnId: r.matchedTxnId,
  rescheduledTo: r.rescheduledTo,
  createdAt: r.createdAt.toISOString(),
  // (BANK-AUTO) Who gave it ('user' or 'auto'), so an undo puts it back as it was.
  source: r.source,
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNDO_WORDS: Record<string, string> = {
  not_found: "This answer is no longer there. Nothing was changed.",
  invalid_restore: "These answers are not the ones this answer replaced. Nothing was changed.",
  changed_since: "These answers changed since. Nothing was changed.",
};

/**
 * ⭐ (Task 6, A2) UNDO ONE ANSWER: delete it and put back, exactly, the answers
 * its write replaced (`replaced` from POST /forecast/resolutions), in one
 * transaction (`undoForecastResolution`). Only answers that write could have
 * deleted are accepted; each keeps its id, status, dates, row and time, and its
 * author when that person is in the household.
 */
router.post("/forecast/resolutions/:id/undo", requireAuth, async (req, res): Promise<void> => {
  const householdId = req.householdId!;
  const id = String(req.params.id);
  const raw: unknown = (req.body ?? {}).restore;
  if (!UUID_RE.test(id) || !Array.isArray(raw) || raw.length > 20) {
    res.status(400).json({ error: "restore must be the list of answers this answer replaced", code: "invalid_restore" });
    return;
  }
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
  const parsed: ForecastResolutionRow[] = [];
  for (const r of raw as Array<Record<string, unknown>>) {
    const createdAt = new Date(String(r?.createdAt ?? ""));
    const occurrenceDate = str(r?.occurrenceDate);
    const rescheduledTo = str(r?.rescheduledTo);
    const matchedTxnId = str(r?.matchedTxnId);
    if (
      !r ||
      typeof r.id !== "string" ||
      !UUID_RE.test(r.id) ||
      typeof r.status !== "string" ||
      typeof r.userId !== "string" ||
      Number.isNaN(createdAt.getTime()) ||
      (occurrenceDate !== null && !iso.test(occurrenceDate)) ||
      (rescheduledTo !== null && !iso.test(rescheduledTo)) ||
      (matchedTxnId !== null && !UUID_RE.test(matchedTxnId))
    ) {
      res.status(400).json({ error: UNDO_WORDS.invalid_restore, code: "invalid_restore" });
      return;
    }
    parsed.push({
      id: r.id,
      userId: r.userId,
      householdId,
      recurringItemId: str(r.recurringItemId),
      occurrenceDate,
      status: r.status,
      matchedTxnId,
      rescheduledTo,
      createdAt,
      source: r.source === "auto" ? "auto" : "user",
    });
  }
  // The author stays when that person is in the household; else the person undoing.
  const members = new Set(
    (await db.select({ userId: householdMembersTable.userId }).from(householdMembersTable).where(eq(householdMembersTable.householdId, householdId))).map(
      (m) => m.userId,
    ),
  );
  members.add(req.householdOwnerId!);
  members.add(req.userId!);
  const rows = parsed.map((r) => (members.has(r.userId) ? r : { ...r, userId: req.userId! }));
  const out = await db.transaction((tx) => undoForecastResolution(tx, householdId, id, rows, req.userId!));
  if (!out.ok) {
    res.status(out.code === "invalid_restore" ? 400 : 409).json({ error: UNDO_WORDS[out.code], code: out.code });
    return;
  }
  res.json({ undone: id, restored: out.restored });
});

router.delete(
  "/forecast/resolutions/:id",
  requireAuth,
  async (req, res): Promise<void> => {
    // (BANK-AUTO) Deleting an automatic match hands the row back to the
    // household for good: the auto-sort never matches it again.
    await db.transaction(async (tx) => {
      const gone = await tx
        .delete(forecastResolutionsTable)
        .where(
          and(
            eq(forecastResolutionsTable.id, String(req.params.id)),
            eq(forecastResolutionsTable.householdId, req.householdId!),
          ),
        )
        .returning();
      for (const g of gone) await declineAutoMatchOf(tx, g, req.userId!);
    });
    res.sendStatus(204);
  },
);

router.post(
  "/forecast/closed-months",
  requireAuth,
  async (req, res): Promise<void> => {
    const userId = req.userId!;
    const householdId = req.householdId!;
    const ownerUserId = req.householdOwnerId!;
    const body = req.body ?? {};
    const monthKey = body.monthKey;
    if (!monthKey) {
      res.status(400).json({ error: "monthKey required" });
      return;
    }
    const [row] = await db
      .insert(forecastClosedMonthsTable)
      .values({ userId, householdId, monthKey })
      .onConflictDoUpdate({
        target: [
          forecastClosedMonthsTable.householdId,
          forecastClosedMonthsTable.monthKey,
        ],
        set: { monthKey },
      })
      .returning();

    // Freeze the current snapshot into monthSnapshots[monthKey], including the
    // reconcile state at close time so prior months can be displayed with a
    // ✓/gap badge later.
    const settings = await ensureSettings(ownerUserId, householdId);
    if (settings.bankSnapshotBalance != null && settings.bankSnapshotAt) {
      // (Two banks) The month is frozen on every checking account's reading together.
      const { othersBalance } = await readBankSet({ householdId, settings });
      const closedAt = new Date().toISOString();
      const entry: {
        balance: string;
        at: string;
        gap?: string;
        forecastEnd?: string;
        bankEnd?: string;
        pending?: number;
        reconciled?: boolean;
        closedAt?: string;
      } = {
        balance: othersBalance
          ? (Number(settings.bankSnapshotBalance) + othersBalance).toFixed(2)
          : settings.bankSnapshotBalance,
        at: settings.bankSnapshotAt.toISOString(),
        closedAt,
      };
      const normNum = (v: unknown): string | undefined => {
        if (typeof v !== "string") return undefined;
        const n = Number(v);
        if (!Number.isFinite(n)) return undefined;
        return n.toFixed(2);
      };
      const g = normNum(body.gap);
      const fe = normNum(body.forecastEnd);
      const be = normNum(body.bankEnd);
      if (g !== undefined) entry.gap = g;
      if (fe !== undefined) entry.forecastEnd = fe;
      if (be !== undefined) entry.bankEnd = be;
      if (typeof body.pending === "number" && Number.isInteger(body.pending) && body.pending >= 0)
        entry.pending = body.pending;
      if (typeof body.reconciled === "boolean") entry.reconciled = body.reconciled;
      const monthSnapshots = {
        ...(settings.monthSnapshots ?? {}),
        [String(monthKey)]: entry,
      };
      await db
        .update(forecastSettingsTable)
        .set({ monthSnapshots, updatedAt: new Date() })
        .where(eq(forecastSettingsTable.userId, ownerUserId));
    }

    res.json(row);
  },
);

router.delete(
  "/forecast/closed-months/:monthKey",
  requireAuth,
  async (req, res): Promise<void> => {
    const householdId = req.householdId!;
    const ownerUserId = req.householdOwnerId!;
    const monthKey = String(req.params.monthKey);
    await db
      .delete(forecastClosedMonthsTable)
      .where(
        and(
          eq(forecastClosedMonthsTable.householdId, householdId),
          eq(forecastClosedMonthsTable.monthKey, monthKey),
        ),
      );
    // Drop the frozen snapshot for this month, if any
    const settings = await ensureSettings(ownerUserId, householdId);
    if (settings.monthSnapshots && monthKey in settings.monthSnapshots) {
      const monthSnapshots = { ...settings.monthSnapshots };
      delete monthSnapshots[monthKey];
      await db
        .update(forecastSettingsTable)
        .set({ monthSnapshots, updatedAt: new Date() })
        .where(eq(forecastSettingsTable.userId, ownerUserId));
    }
    res.sendStatus(204);
  },
);

void sql;

export default router;
