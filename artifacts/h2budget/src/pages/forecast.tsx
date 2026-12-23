import { swapUntilReady } from "@/lib/motion";
import type { ReactNode } from "react";
import { segment } from "@/components/next/Toolbar";
import { useSlidingPill } from "@/lib/motion";
import { useCardNames } from "@/hooks/use-card-names";
import { useSwapDim } from "@/lib/motion-page";
import type { ForecastNextCtx, ForecastHorizonApi } from "./next/forecast/types";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { isRestoredAnswer } from "@/lib/queryPersist";
import {
  useGetForecast,
  getGetForecastQueryKey,
  useGetForecastCashSignal,
  useUpsertForecastResolution,
  useDeleteForecastResolution,
  useCloseForecastMonth,
  useReopenForecastMonth,
  useUpdateForecastSettings,
  useListDebts,
  useListRecurringItems,
  useGetAvalancheSettings,
  useGetAvalancheExtra,
  useSetForecastBankSnapshot,
  useRefreshForecastBank,
  getListTransactionsQueryKey,
  type CashSignalAssumedPaidPlan,
} from "@workspace/api-client-react";
import { Link, Redirect } from "wouter";
import { hashTabRedirect } from "./forecast/hashTab";
import { DAY_CODEC, horizonForDay, monthEnd } from "./forecast/dayParam";
import { ListedPlans } from "./forecast/ListedPlans";
import { CollapsibleSection } from "./forecast/CollapsibleSection";
import { replaceUrlParam, useUrlState } from "@/hooks/useUrlState";
import {
  DEFAULT_HORIZON,
  HORIZON_CODEC,
  HORIZON_DAYS,
  hasHorizonParam,
  saveHorizon,
  storedHorizon,
} from "@/lib/forecastHorizon";
import { AvalancheScheduleCard } from "@/components/avalanche-schedule-card";
import {
  card as kitCard,
  cardHead,
  btnLink,
  emptyNote,
  errorBanner,
  Help,
} from "@/ui";
import { ForecastDateBalance } from "@/components/forecast-date-balance";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useSpine } from "@/hooks/useSpine";
import { ToastAction } from "@/components/ui/toast";
import { PlaidReauthBanner } from "@/components/plaid-reauth-banner";
import { BankSnapshotFreshness } from "@/components/bank-snapshot-freshness";
import { FreshnessLine } from "@/components/data-state";
import { useOlderSnapshot } from "@/lib/dataAsOf";
import { CheckingBalanceFull } from "@/components/checking-balance-note";
import { dataState, scoped } from "@/lib/queryState";
import { formatCurrency, formatDate } from "@/lib/utils";
import { householdToday } from "@/lib/householdDay";
import {
  asksForAnswer,
  buildBucket,
  type BankLine,
  type BucketEntry,
  monthKey,
  partialRemainder,
  shouldCelebrateClear,
  type PlanLine,
  type Resolution,
} from "@/lib/forecastMatch";
import {
  buildDraggingPlans,
  buildEventsByDate,
  type DraggingPlanRow,
} from "@/lib/forecastPastDue";
import { computeBankReconcile, EMPTY_RECONCILE } from "@/lib/forecastReconcile";
import { MoveOccurrenceDialog } from "@/components/move-occurrence-dialog";
import { buildPlannedRegister, checkingAccountIds, reconcileReading, allChecking } from "@/lib/forecastRegister";
import { withResolutionWrite } from "@/lib/forecastResolutionCache";
import {
  linkRecurringToDebts,
  computePayoffsByDebt,
  payoffByRecurringItem,
  computePayoffTransitions,
  type DebtLite,
  type RecurringLite,
} from "@/lib/forecastDebts";
import { simulate, type SimDebt } from "@/lib/avalanche";
import { debtToSim } from "@/lib/debtBalance";
import {
  Lock,
  Unlock,
  Inbox as InboxIcon,
  RefreshCw,
  Landmark,
  CalendarDays,
} from "lucide-react";
import type { SuggestionAnswer } from "./forecast/probablyPaidText";
import {
  PlannedItemsList,
  type PlannedItem,
} from "./forecast/PlannedItemsList";
import { SavingsDepositRows } from "./forecast/SavingsDepositRows";
import { hookLineOf, hookOwedStatus, hookPayoffWords, hookPayoffsOf } from "@/lib/forecastHooks";
import { afterScrollSettles } from "@/lib/afterScrollSettles";
import { ForecastBody, TAB_OF_MODE, forecastTitle } from "./forecast/ForecastBody";
import { ForecastScreen } from "./forecast/ForecastScreen";
import { statusBadge, isPlanRowMatchEligible } from "./forecast/statusBadge";
import { mask as maskOf, nameWithMask } from "@/lib/accountIdentity";
import { snapshotMainBankId } from "@/lib/mainBankView";

// Re-exported here so existing imports (and the Task #285 test) keep
// working after the component moved to a shared location for use on the
// Dashboard and Transactions pages too (Task #333).
export { BankSnapshotFreshness } from "@/components/bank-snapshot-freshness";

/** A bank row waiting for an answer (counted for the "to match" banner and the month close). */
type InboxCard = { id: string; bank: BankLine };

const RECONCILED_STORAGE_KEY = "h2budget:forecastReconciled";

function readReconciledMap(): Record<string, boolean> {
  try {
    const raw = sessionStorage.getItem(RECONCILED_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeReconciledMap(map: Record<string, boolean>) {
  try {
    sessionStorage.setItem(RECONCILED_STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* no-op */
  }
}

/** (C1) The two halves of "Checking today" from the forecast bundle's own cash signal (one moment). */
function checkingHalves(data: Parameters<typeof allChecking>[0]) {
  const o = data.cashSignal?.opening ?? null;
  const reading = o?.reading ?? (data.bankSnapshot ? { balance: data.bankSnapshot.balance, at: data.bankSnapshot.at, source: data.bankSnapshot.source } : null);
  // Two banks: the total is as old as its oldest reading.
  const all = allChecking(data);
  return { reading: reading && all ? { ...reading, at: all.at } : reading, since: o?.since ?? null };
}

type HorizonOpt = { label: string; days: number };
const HORIZON_OPTS: HorizonOpt[] = [
  // (C3) Opens on 90 days like the Overview and the dashboard tile (lib/forecastHorizon); 30 stays one click
  // away. (The old 7-day "THIS WEEK" tab was removed at the owner's request.)
  // (2026-11-12) Sentence case, like every other control.
  { label: "30 days", days: 30 },
  { label: "90 days", days: 90 },
  { label: "120 days", days: 120 },
  { label: "6 months", days: 183 },
  { label: "1 year", days: 365 },
];

const FORECAST_FROM_KEY = "h2budget:forecastFromDate";
const FORECAST_LOOKBACK_OPEN_KEY = "h2budget:forecastLookbackOpen";
// (PR-K follow-up round 2, L1) `FORECAST_FROM_KEY` gets written on EVERY
// mount regardless of whether a date was picked (see the effect below), so
// its mere presence proves nothing about intent. Whether a date was actually
// chosen lives in its own key, set only by the input's `onChange` (or
// restored from a prior session that itself set it) — never inferred from
// "there happens to be a stored date".
const FORECAST_FROM_PICKED_KEY = "h2budget:forecastFromDatePicked";
const FORECAST_MIN_FROM_DATE = "2026-05-01";

function todayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

function clampForecastFrom(value: string): string {
  if (!value) return FORECAST_MIN_FROM_DATE;
  return value < FORECAST_MIN_FROM_DATE ? FORECAST_MIN_FROM_DATE : value;
}

function shortDate(iso: string): string {
  if (!iso) return "";
  const [, m, d] = iso.split("-");
  return `${m}-${d}`;
}

/**
 * (PR-K follow-up round 2, L2) Reads name+mask from exactly ONE source —
 * never one field from the resolved account and the other from the stored
 * snapshot, which is how a sole-checking account with no mask on file ended
 * up wearing the old account's mask, and a resolved account with no name on
 * file ended up wearing the old account's name. `account` (when given) always
 * wins as a pair; `fallback` (the stored snapshot's own name/mask) is used
 * only when nothing resolved. A null mask on the winning source means no
 * mask is shown — never the other source's mask. A null name on a RESOLVED
 * account reads a neutral label, never the stored snapshot's name.
 */
function pairedAccountLabel(
  account: { name: string | null; mask: string | null } | null,
  fallback: { name: string | null; mask: string | null },
): { name: string; mask: string | null } {
  if (account) return { name: account.name ?? "bank account", mask: account.mask };
  return { name: fallback.name ?? "Checking", mask: fallback.mask };
}

export default function ForecastPage({
  mode = "overall",
  renderNext,
  screen = false,
}: {
  /** (2026-12-18) Only "overall": the review mode (and Reconcile's embed of it) is gone; Reconcile's Planned items is
   *  its own list (`pages/banking/PlannedList.tsx`). */
  mode?: "overall";
  /** ⭐ (Stage 7) The rebuilt Forecast screen (`ForecastScreen`): the same hooks, handlers and figures, a new layout.
   *  Only `/forecast` passes it; every other caller keeps the layout it had. */
  screen?: boolean;
  /** The `/next/forecast` layout. When given, the page keeps every hook and
   *  handler but hands the SAME sections (as ready-made JSX) and the SAME
   *  derived figures to this renderer instead of laying them out itself. */
  renderNext?: (ctx: ForecastNextCtx) => ReactNode;
} = {}) {
  // ⭐ (Readable forecast) `/forecast` reads as one answer, the next 14 days and a calm chart, with its lists
  // folded under count-and-total heads.
  const readable = !renderNext && !screen;
  // (Every click glides) The horizon's selection pill travels to the one picked.
  const horizonGroup = useRef<HTMLDivElement>(null);
  useSlidingPill(horizonGroup);
  // Auto Plaid refresh on mount is DISABLED to avoid per-pull Plaid
  // charges — banks sync only on the manual Sync button now.
  // ⭐ (C3) ONE HORIZON (lib/forecastHorizon): `?horizon=` in the address wins, then the saved choice, then 90.
  // A deep link `?day=<date>` ("Review shortfall") opens on a horizon wide enough to hold that day — never
  // narrower than the one already chosen. A widened horizon is the link's, not a choice: it is not saved.
  // Back/Forward re-read both `?horizon=` and `?day=` (useUrlState).
  const [horizonDays, setHorizonUrl] = useUrlState<number>(
    "horizon",
    HORIZON_CODEC,
    () => {
      const day =
        typeof window === "undefined" ? null : DAY_CODEC.read(new URLSearchParams(window.location.search).get("day"));
      return horizonForDay(day, householdToday(), HORIZON_DAYS, storedHorizon() ?? DEFAULT_HORIZON);
    },
    { url: !renderNext },
  );
  const setHorizonDays = (n: number) => swapUntilReady(() => setHorizonUrl(n));
  const horizonFromDayLink = useRef(horizonDays !== (storedHorizon() ?? DEFAULT_HORIZON) && !hasHorizonParam());
  // The address always names the horizon on screen (written back, no history entry).
  useEffect(() => {
    if (!renderNext) replaceUrlParam("horizon", String(horizonDays));
  }, [horizonDays, renderNext]);
  // (#650 follow-up) Default the chart to start at TODAY so the
  // projected line keeps moving forward as the calendar advances —
  // pre-today bills (which have either already posted or are stale
  // pending plans) no longer pile onto the first day. Past dates are
  // available behind a "Look back" toggle alongside the horizon tabs.
  const [lookbackOpen, setLookbackOpen] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(FORECAST_LOOKBACK_OPEN_KEY) === "true";
    } catch {
      return false;
    }
  });
  // (PR-K follow-up, NIT; round 2, L1) Opening the look-back panel pre-fills
  // the date input with `forecastFromDate` (today, the very first time) so
  // the field is never blank — but that is NOT a date the user chose, and
  // sending it as `fromDate` on the very next request creates a SECOND cache
  // entry keyed on the browser's own calendar day, right back into the M1 bug
  // this same panel already fixed once (a browser outside the household's
  // timezone asking for its own day instead of leaving `fromDate` out). This
  // flag is the difference between "the field shows today" and "the user
  // picked today": only a real edit (the input's `onChange`) sets it, and it
  // is restored across a remount/reload from ITS OWN sessionStorage key
  // (`FORECAST_FROM_PICKED_KEY`) — never inferred from "there happens to be a
  // stored from-date", because the effect below writes SOME value to that key
  // on every mount regardless of whether anything was picked. (Round 1 used
  // that presence as the signal, so opening the panel, not picking anything,
  // and simply navigating away and back made the NEXT mount believe a date
  // had been chosen.) Closing the panel discards it along with the date
  // itself.
  const [fromDatePicked, setFromDatePicked] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(FORECAST_FROM_PICKED_KEY) === "true";
    } catch {
      return false;
    }
  });
  const [forecastFromDate, setForecastFromDate] = useState<string>(() => {
    try {
      const stored = sessionStorage.getItem(FORECAST_FROM_KEY);
      const wasPicked = sessionStorage.getItem(FORECAST_FROM_PICKED_KEY) === "true";
      // Honor a stored past date only if the user genuinely PICKED it in a
      // prior session (see `fromDatePicked` above for why "there is a stored
      // value" alone doesn't mean that); otherwise snap to today on every
      // fresh visit so the forecast keeps moving forward.
      if (wasPicked && stored) return clampForecastFrom(stored);
      // (PR-K follow-up round 2, NIT) The household's today, not the
      // browser's — the same calendar the server and the min/max bounds on
      // this same picker use. (The register's OWN "already happened" cutoff,
      // `todayIso` below, is a separate, already-flagged residual and is left
      // as is.)
      return householdToday();
    } catch {
      return householdToday();
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(
        FORECAST_LOOKBACK_OPEN_KEY,
        lookbackOpen ? "true" : "false",
      );
    } catch {
      /* no-op */
    }
  }, [lookbackOpen]);
  useEffect(() => {
    try {
      sessionStorage.setItem(
        FORECAST_FROM_PICKED_KEY,
        fromDatePicked ? "true" : "false",
      );
    } catch {
      /* no-op */
    }
  }, [fromDatePicked]);
  useEffect(() => {
    if (horizonFromDayLink.current) return;
    saveHorizon(horizonDays);
  }, [horizonDays]);
  // (#618) Defer the horizon value used for the (expensive) data fetch
  // and downstream recomputation so a tab click can flip the active button
  // synchronously while React schedules the heavy re-render at lower
  // priority. Combined with React Query's global `keepPreviousData`, this
  // keeps the previous register on screen during the refetch instead of
  // blanking the page or freezing the main thread on long horizons.
  const deferredHorizonDays = useDeferredValue(horizonDays);
  const horizonSwitchPending = deferredHorizonDays !== horizonDays;
  // (#621) Same trick for the "Forecast from" date picker — typing/picking
  // a new date should flip the input immediately, but the heavy register
  // recompute (and the cash-signal refetch) stays at lower priority so the
  // previous register stays on screen with a subtle pending spinner.
  const deferredForecastFromDate = useDeferredValue(forecastFromDate);
  const fromDateSwitchPending = deferredForecastFromDate !== forecastFromDate;
  useEffect(() => {
    try {
      sessionStorage.setItem(FORECAST_FROM_KEY, forecastFromDate);
    } catch {
      /* no-op */
    }
  }, [forecastFromDate]);

  // (D6) An old deep link `/forecast#bucket` lands on Reconcile, where that list now lives.
  const [hash, setHash] = useState(() =>
    typeof window === "undefined" ? "" : window.location.hash,
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onHash = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const hashRedirectTo = hashTabRedirect(hash);

  const today = useMemo(() => new Date(), []);
  const currentMonth = useMemo(
    () => `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`,
    [today],
  );
  const [monthFilter, setMonthFilter] = useState(currentMonth);
  // (#621) Defer the month-bucket filter the same way we defer the
  // horizon and from-date — switching the active month should flip the
  // picker immediately while the heavy bucket/inbox/reconcile recompute
  // happens at lower priority. Combined with React Query's
  // `keepPreviousData`, this keeps the prior bucket on screen with a
  // subtle pending spinner instead of blocking the click.
  const deferredMonthFilter = useDeferredValue(monthFilter);
  const monthSwitchPending = deferredMonthFilter !== monthFilter;
  const forecastQuery = useGetForecast({ days: deferredHorizonDays });
  const { data, isError: forecastError, refetch: refetchForecast } = forecastQuery;
  useSwapDim(forecastQuery.isPlaceholderData === true); // (Every click glides) dim while another horizon loads
  // ⭐ (T1) The bundle is cached 5 minutes: an answer built on an older bank reading than the newest seen
  // (a Sync elsewhere re-read the bank) is labelled "Earlier reading … — updating…" and asked again once.
  const forecastOlder = useOlderSnapshot(forecastQuery);
  // (Q5 fix) The register LIST is this query's. While it holds the previous horizon's answer (placeholder), the horizon it
  // belongs to is the last one it answered itself — said below, never a silent mismatch when the cash signal lands first.
  const listAnswered = useRef<number | null>(null);
  if (data !== undefined && !forecastQuery.isPlaceholderData) listAnswered.current = deferredHorizonDays;
  const listShown = data !== undefined && forecastQuery.isPlaceholderData ? listAnswered.current : null;
  // (Decision 16, PR-K round 2) ONE CACHE ENTRY PER HORIZON. With look-back
  // closed the chart starts today, so the request leaves `fromDate` out and
  // the server uses the household day. The 90-day tab therefore reads the same
  // `{ horizonDays: 90 }` entry as Forecast Overview, the nav/landing prefetch
  // and the Reports → Cash flow forecast card. A background bank sync can't
  // leave two copies of one day's balance disagreeing for the 5-minute
  // staleTime, and a browser outside Chicago no longer asks for its own
  // calendar day. Only an open look-back with an ACTUALLY PICKED date sends
  // one (PR-K follow-up, NIT) — opening the panel alone still shares this key,
  // so the moment between opening it and picking a date creates no second
  // cache entry either.
  const cashProjectionQuery = useGetForecastCashSignal(
    lookbackOpen && fromDatePicked
      ? { horizonDays: deferredHorizonDays, fromDate: deferredForecastFromDate }
      : { horizonDays: deferredHorizonDays },
  );
  const { data: cashProjection, isLoading: cashProjectionLoading, isError: projectionError, refetch: refetchProjection } =
    cashProjectionQuery;
  // (T1) The projection heals the same way (its `dataAsOf` names the reading it starts from).
  useOlderSnapshot(cashProjectionQuery);
  // (Q5) `keepPreviousData` keeps the last horizon's curve on screen while the new one loads. That is
  // fine only if it SAYS so: a 30-day curve under a "90 days" tab is another scope's number.
  const projScope = scoped(cashProjectionQuery, (c) => c.horizonDays == null || c.horizonDays === deferredHorizonDays);
  const shownHorizon = cashProjection?.horizonDays ?? null;
  const otherScope =
    cashProjection != null && (horizonSwitchPending || projScope.isSwitching) && shownHorizon != null && shownHorizon !== horizonDays
      ? { shown: shownHorizon, asked: horizonDays }
      : listShown != null && listShown !== horizonDays
        ? { shown: listShown, asked: horizonDays }
        : null;
  const otherFrom =
    cashProjection != null && lookbackOpen && fromDatePicked && cashProjection.fromDate && cashProjection.fromDate !== forecastFromDate
      ? { shown: cashProjection.fromDate, asked: forecastFromDate }
      : null;
  // The spine carries the server's freshness verdict for the bank card's
  // snapshot line. It shares the app-wide spine cache, so it adds no endpoint,
  // but mounting refetches a copy older than the spine's 60s staleTime.
  const { data: spineData } = useSpine();
  const { data: debts } = useListDebts();
  const { data: recurringItems } = useListRecurringItems();
  const { data: avaSettings } = useGetAvalancheSettings();
  const { data: resolvedExtra } = useGetAvalancheExtra();
  const qc = useQueryClient();
  // The main bank (the one server pointer Settings → Banks also moves): the checking account the snapshot reads.
  const mainBankId = snapshotMainBankId(data?.plaidCheckingAccounts, data?.bankSnapshot?.accountId);
  const { toast } = useToast();

  const upsertResolution = useUpsertForecastResolution();
  const deleteResolution = useDeleteForecastResolution();
  const closeMonth = useCloseForecastMonth();
  const reopenMonth = useReopenForecastMonth();
  const updateSettings = useUpdateForecastSettings();
  const setBankSnapshot = useSetForecastBankSnapshot();
  const refreshBank = useRefreshForecastBank();

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftDays, setDraftDays] = useState("90");
  const [draftBalance, setDraftBalance] = useState("0");
  const [draftBuffer, setDraftBuffer] = useState("500");
  // (T1) No "Set manually" here any more: the bank's reading is the only checking balance (owner, 10/15).
  // POST /forecast/bank-snapshot {balance} and the stored data are kept; the page no longer offers it.
  // (#335) Active highlight for a plan row that the user just deep-linked to
  // by clicking a big-bill marker (or a bill inside its tooltip). Cleared
  // automatically after a short pulse so the row settles back to normal.
  const [highlightedPlanKey, setHighlightedPlanKey] = useState<string | null>(
    null,
  );
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jumpTokenRef = useRef(0);
  useEffect(
    () => () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    },
    [],
  );
  // (#517) Pin the unmatched inbox area so the planned-items list scrolls
  // underneath it. (C13) The screen's sticky head is measured by the layout
  // (`ForecastBody`), which publishes `--page-sticky-top` for the pinned
  // region's `top`.
  // (C13) The selected day of the default layout, held here — above the
  // register and the chart — so a refetch or a horizon change never drops it
  // (`/next/forecast` holds its own, above this page).
  // ⭐ (T3) `?day=` is the selected day's address (deep links land on it). The
  // address follows the selection a beat later, so a desktop hover that walks
  // the chart writes it once, not on every resting point.
  const [dayParam, setDayParam] = useUrlState<string | null>("day", DAY_CODEC, null, { url: !renderNext });
  const [selectedDate, setSelectedDate] = useState<string | null>(dayParam);
  useEffect(() => setSelectedDate(dayParam), [dayParam]);
  useEffect(() => {
    if (renderNext) return;
    const t = setTimeout(() => setDayParam(selectedDate), 250);
    return () => clearTimeout(t);
  }, [selectedDate, setDayParam, renderNext]);
  const jumpToPlan = (itemId: string, date: string) => {
    const key = `${itemId}|${date}`;
    setHighlightedPlanKey(key);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    // The highlight lasts 2 s once the row has ARRIVED: on a phone the smooth scroll to a register row takes
    // seconds, and a timer started at the click ended before the row was on screen.
    const token = ++jumpTokenRef.current;
    const dim = () => {
      if (token !== jumpTokenRef.current) return; // a later jump owns the highlight now
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = setTimeout(() => setHighlightedPlanKey(null), 2000);
    };
    // Defer to next frame so the row is mounted/visible before scrolling.
    requestAnimationFrame(() => {
      const el = document.querySelector(
        `[data-plan-key="${key.replace(/"/g, '\\"')}"]`,
      );
      if (el && "scrollIntoView" in el) {
        (el as HTMLElement).scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
        afterScrollSettles(el, dim);
      } else dim();
    });
  };
  const [reconciledNow, setReconciledNow] = useState(false);
  const [moveTarget, setMoveTarget] = useState<PlanLine | null>(null);
  // The day the Move dialog opens on: the occurrence's own day, or empty for "Set new date" from the Missed bucket.
  const [moveInitial, setMoveInitial] = useState<string | undefined>(undefined);
  const closedMonths = useMemo(
    () => new Set(data?.closedMonths ?? []),
    [data?.closedMonths],
  );

  const monthSnapshotsMap = useMemo(
    () => data?.monthSnapshots ?? {},
    [data?.monthSnapshots],
  );

  const extraPerMonth = useMemo(() => {
    const r = Number(resolvedExtra?.amount);
    if (Number.isFinite(r)) return r;
    return Number(avaSettings?.manualExtra ?? 0) || 0;
  }, [resolvedExtra?.amount, avaSettings?.manualExtra]);

  const sim = useMemo(() => {
    // (C10) Netted via `debtToSim`, so this page's payoff dates match the ones
    // /avalanche and /debts show for the same debts.
    const simDebts: SimDebt[] = (debts ?? []).map(debtToSim);
    return simulate({ debts: simDebts, extraPerMonth });
  }, [debts, extraPerMonth]);

  const debtLinks = useMemo(
    () =>
      linkRecurringToDebts(
        (debts ?? []) as DebtLite[],
        (recurringItems ?? []) as RecurringLite[],
      ),
    [debts, recurringItems],
  );

  const payoffsByDebt = useMemo(() => computePayoffsByDebt(sim), [sim]);
  const payoffsByItem = useMemo(
    () => payoffByRecurringItem(debtLinks, payoffsByDebt),
    [debtLinks, payoffsByDebt],
  );
  const payoffTransitionsByMonth = useMemo(
    () =>
      computePayoffTransitions(
        debtLinks,
        payoffsByDebt,
        (recurringItems ?? []) as RecurringLite[],
      ),
    [debtLinks, payoffsByDebt, recurringItems],
  );

  // Set containing only the configured Chase checking account's external
  // Plaid `account_id` (if any). Used as a defensive client-side filter so
  // only that one account's transactions can ever appear on Forecast —
  // even if other depository accounts were linked, and even if a legacy
  // row still has `forecastFlag = true`. The server already filters the
  // same way; this is a belt-and-braces guard.
  const checkingPlaidAccountIds = useMemo(() => checkingAccountIds(data), [data]);

  // The calendar date the inbox treats as "already happened" (`inForecast`).
  // The server's date, sent with the bundle, so this inbox always agrees with
  // the review badge — the browser's clock can sit on the other side of
  // midnight. A fresh bundle after midnight moves the cutoff with it.
  const todayIso = data?.today ?? todayISO();

  // ⭐ (Task 4, D) The signal the register's hook rows read their figures and words from: the
  // projection the chart and the day panel draw, else (while it loads) the bundle's own.
  const hookSignal = cashProjection ?? data?.cashSignal ?? null;
  const register = useMemo(() => {
    if (!data) return null;
    // The register is built by `lib/forecastRegister.ts`, the same function Reconcile's Planned items list reads.
    return buildPlannedRegister({
      data,
      debtLinks,
      payoffsByDebt,
      checkingPlaidAccountIds,
      closedMonths,
      todayIso,
      today,
      visibleFromISO: deferredForecastFromDate,
      lingerPastDuePlans: false,
      matches: cashProjection?.matches ?? null,
      hookSignal,
    });
  }, [
    data,
    closedMonths,
    today,
    todayIso,
    checkingPlaidAccountIds,
    debtLinks,
    payoffsByDebt,
    deferredForecastFromDate,
    cashProjection?.matches,
    hookSignal,
  ]);

  const bucket = useMemo(() => {
    if (!register || !data) return [];
    return buildBucket({
      allPlan: register.allPlan,
      allBank: register.allBank,
      resolutions: (data.resolutions ?? []) as Resolution[],
      closedMonths,
      monthFilter: deferredMonthFilter,
    });
  }, [register, data, closedMonths, deferredMonthFilter]);

  const monthsAvailable = useMemo(() => {
    const set = new Set<string>([currentMonth]);
    // Always include the last 6 calendar months so historical closed
    // periods stay reachable from the picker even after the forecast
    // window scrolls past them.
    for (let i = 0; i < 6; i++) {
      const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
      set.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    }
    if (register) {
      for (const p of register.allPlan) set.add(monthKey(p.date));
      for (const b of register.allBank) set.add(monthKey(b.date));
    }
    // Surface every closed month and every month with a frozen reconcile
    // snapshot, regardless of the current forecast window.
    for (const m of closedMonths) set.add(m);
    for (const m of Object.keys(monthSnapshotsMap)) set.add(m);
    return Array.from(set).sort();
  }, [register, currentMonth, today, closedMonths, monthSnapshotsMap]);

  // Build inbox: bank rows still pending (not matched, not unplanned)
  const inbox: InboxCard[] = useMemo(() => {
    if (!register) return [];
    return register.allBank
      // (F6 round 5) A held hold and its reversal walk the balance but ask for no answer.
      .filter((b) => b.status === "pending_bank" && asksForAnswer(b.txn))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      .map((b) => ({ id: `inbox:${b.txn.id}`, bank: b }));
  }, [register]);

  // Bank inbox is scoped to the currently-selected month so counts and
  // visible rows stay consistent. (All `inbox` rows are already
  // bank-checking — non-bank txns are filtered out at register build time.)
  const bankInbox = useMemo(
    () =>
      inbox.filter((c) => monthKey(c.bank.date) === deferredMonthFilter),
    [inbox, deferredMonthFilter],
  );

  // Bank reconciliation stats scoped to the selected month.
  //
  // forecastEnd = bank snapshot balance + Σ planned items in (snapshot.at, end-of-month].
  //   Bank movements that already happened (matched / unplanned / pending bank
  //   rows) are NOT added — the bank snapshot already includes everything that
  //   actually cleared. This is purely an end-of-period TARGET balance; it is
  //   *expected* to differ from today's bank balance by the planned future
  //   net flow and must NOT be used as the reconciliation gap.
  //
  // bankEnd = bank snapshot balance — the actual current/known bank balance.
  //   For prior closed months we don't surface a gap (we don't store a
  //   per-month historical snapshot), only counts.
  //
  // gap = like-for-like comparison of the forecast's projected balance AS OF
  //   the bank snapshot date vs the bank snapshot balance itself (NOT
  //   forecastEnd − bankEnd). Reconciled when |gap| < $0.01 AND no pending.
  const bankReconcile = useMemo(() => {
    if (!register || !data) return EMPTY_RECONCILE;
    return computeBankReconcile({
      allBank: register.allBank,
      allPlan: register.allPlan,
      bankSnapshot: reconcileReading(data),
      settingsStartingBalance: data.settings.startingBalance,
      fromDate: data.fromDate,
      monthFilter: deferredMonthFilter,
      checkingPlaidAccountIds,
    });
  }, [register, data, deferredMonthFilter, checkingPlaidAccountIds]);

  // A clean reconciliation means no pending bank rows AND no
  // contributor of $0.01 or more. We deliberately use a strict 1¢
  // threshold (matching the badge gate) instead of the historical
  // $0.50 tolerance — float noise is now excluded by construction
  // because `gap` only sums *named* contributors.
  const isReconciledToBank =
    bankReconcile.hasBank &&
    !bankReconcile.isPriorMonth &&
    bankReconcile.pending === 0 &&
    bankReconcile.gap < 0.01;

  // (PR5b) Partly-paid occurrences, keyed by every date the curve's events may
  // carry for them (the occurrence and its moved date). Mark missed / Skip /
  // "Mark matched to…" written from the Past due card or the chart tooltip
  // would replace the partial server-side and un-pay its row, so those
  // surfaces hide them and the handlers refuse them.
  const partialPlanKeys = useMemo(() => {
    const s = new Set<string>();
    for (const p of register?.allPlan ?? []) {
      if (p.status !== "partial") continue;
      s.add(`${p.itemId}|${p.date}`);
      if (p.originalDate) s.add(`${p.itemId}|${p.originalDate}`);
    }
    return s;
  }, [register]);

  // (PR5b second review NIT) Would a missed / skipped write keyed on
  // `<itemId>|<writeDate>` replace a partial? The line that OWNS that key is
  // the occurrence whose resolution key it is; only when no occurrence owns it
  // (a Past due / tooltip row carries a moved plan's current date) is the line
  // found by its current date. So a pending occurrence that shares a date
  // with another occurrence moved onto that day is not refused.
  const writeKeyIsPartial = (itemId: string, writeDate: string): boolean => {
    const lines = register?.allPlan ?? [];
    const owner = lines.find(
      (p) => p.itemId === itemId && (p.originalDate ?? p.date) === writeDate,
    );
    if (owner) return owner.status === "partial";
    return lines.some(
      (p) => p.itemId === itemId && p.date === writeDate && p.status === "partial",
    );
  };

  // ⭐ (T3) The bundle's own rows by id: the day panel names a counted bank row
  // with its description, and "Not this" on a pair carries the row's date.
  const bundleTxnById = useMemo(
    () =>
      new Map(
        ((data?.transactions ?? []) as Array<{ id: string; description?: string | null; occurredOn?: string | null }>).map(
          (t) => [t.id, t],
        ),
      ),
    [data?.transactions],
  );
  // A hand-entered payment names its card as the card is named now (display only).
  const cardNames = useCardNames();
  const bankLabel = useCallback((id: string) => { const d = bundleTxnById.get(id)?.description; return d ? cardNames.inLabel(d) : null; }, [bundleTxnById, cardNames]);

  // (WP8) Each everyday-hook occurrence's card payoff (or the bank row that
  // paid it), for the register's words. (Task 4, D) The rows' amounts and the
  // running balance read the same signal's figures (`hookCurveOf`, above).
  const hookPayoffs = useMemo(() => {
    const descriptionById = new Map(
      ((data?.transactions ?? []) as Array<{ id: string; description?: string | null }>).map((t) => [t.id, t.description ?? null]),
    );
    return hookPayoffsOf(hookSignal, (id) => descriptionById.get(id) ?? null);
  }, [hookSignal, data?.transactions]);
  // ⭐ (F5 round 2) The everyday hooks' items (Weekly / Monthly Spend). A plain
  // click on one of their rows never marks it missed: a card week's purchases are
  // owed whatever the answer, so only the explicit "Mark missed" button answers it.
  const hookItemIds = useMemo(() => {
    const ids = new Set<string>();
    for (const r of cashProjection?.hookReserves ?? []) ids.add(r.recurringItemId);
    for (const h of cashProjection?.hookAmountIgnored ?? []) ids.add(h.itemId);
    return ids;
  }, [cashProjection?.hookReserves, cashProjection?.hookAmountIgnored]);

  // Plan rows used as drop targets (active register, plan-only)
  const planRows: PlanLine[] = useMemo(() => {
    if (!register) return [];
    return register.rows.filter((r): r is PlanLine => r.kind === "plan");
  }, [register]);

  // (#618) Pre-flatten plan rows + interleaved cash-freed banners once
  // per register so the virtualized renderer doesn't have to re-walk the
  // month-transition rules on every scroll. Recomputes only when its
  // small set of inputs actually changes.
  const plannedItems: PlannedItem[] = useMemo(() => {
    const out: PlannedItem[] = [];
    const shownTransitions = new Set<string>();
    for (let i = 0; i < planRows.length; i++) {
      const row = planRows[i];
      out.push({
        kind: "plan",
        key: `plan:${row.itemId}-${row.date}-${i}`,
        row,
      });
      const currentYM = row.date.slice(0, 7);
      const nextYM = planRows[i + 1]?.date.slice(0, 7);
      if (nextYM !== currentYM) {
        const transitions = payoffTransitionsByMonth.get(currentYM) ?? [];
        for (const t of transitions) {
          if (shownTransitions.has(t.debtId)) continue;
          shownTransitions.add(t.debtId);
          out.push({
            kind: "banner",
            key: `freed-${t.debtId}`,
            transition: t,
          });
        }
      }
    }
    return out;
  }, [planRows, payoffTransitionsByMonth]);

  // Window key for reconciled-state persistence: YYYY-MM (current calendar
  // month). One-shot per session per month per task spec.
  const windowKey = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  })();
  const inboxCount = inbox.length;
  // ⚠️ Not on the device's copy of the last visit (restored, unconfirmed): the one-shot would fire on an old answer.
  const restoredUnconfirmed = isRestoredAnswer(qc, getGetForecastQueryKey({ days: deferredHorizonDays }), forecastQuery.dataUpdatedAt);
  const cleared = shouldCelebrateClear({ inboxCount, isReconciledToBank, restoredUnconfirmed });
  const prevClearedRef = useRef<boolean | null>(null);

  // Single effect handles both hydration and transition so ordering is
  // deterministic regardless of cache timing. The month is marked reconciled
  // once per YYYY-MM (sessionStorage), only on overall mode, and also on the
  // first overall observation of a cleared state — so a user who finishes
  // triage on /review and lands on /forecast still records it. Once the
  // session key is set it is never cleared (true one-shot).
  useEffect(() => {
    if (!windowKey) return;
    const prev = prevClearedRef.current;
    const map = readReconciledMap();
    const alreadyFired = !!map[windowKey];
    const firstObservation = prev === null;

    if (cleared) {
      const shouldFire =
        mode === "overall" &&
        !alreadyFired &&
        (firstObservation || prev === false);
      if (shouldFire) {
        map[windowKey] = true;
        writeReconciledMap(map);
      }
      setReconciledNow(true);
    } else {
      setReconciledNow(false);
    }
    prevClearedRef.current = cleared;
  }, [cleared, windowKey, mode]);

  const invalidate = () => {
    // (#823) Broadly invalidate the ENTIRE forecast namespace (the
    // forecast bundle for every daysAhead/horizon variant, the
    // cash-signal projection, settings, resolutions, closed months,
    // etc.) via a predicate match on the query-key prefix rather than
    // listing precise keys. This guarantees that after any forecast
    // mutation — recurring-item create/update/delete, resolution
    // upsert/delete/mark-missed/skip/match, bank-snapshot set/refresh,
    // or a debt change — every cached horizon refreshes, so switching
    // 30/90/120-day views never shows a stale balance.
    qc.invalidateQueries({
      predicate: (q) => {
        const key = q.queryKey[0];
        return typeof key === "string" && key.startsWith("/api/forecast");
      },
    });
    qc.invalidateQueries({ queryKey: getListTransactionsQueryKey() });
  };

  const matchInboxToPlan = (txnId: string, planRow: PlanLine) => {
    upsertResolution.mutate(
      {
        data: {
          status: "matched",
          recurringItemId: planRow.itemId,
          occurrenceDate: planRow.originalDate ?? planRow.date,
          matchedTxnId: txnId,
        },
      },
      {
        onSuccess: () => {
          invalidate();
          toast({ title: `Matched to ${planRow.label}` });
        },
      },
    );
  };

  // (PR5) The three answers to a server "probably paid" pair. Each posts the
  // pair's resolution key (the occurrence date before any reschedule) and row.
  // `invalidate()` refreshes the whole /api/forecast namespace — the bundle
  // AND the cash signal, whose `matches` and curve both move on an answer.
  const answerSuggestion = (plan: PlanLine, answer: SuggestionAnswer) => {
    const pp = plan.probablyPaid;
    if (!pp) return;
    upsertResolution.mutate(
      {
        data: {
          status: answer,
          recurringItemId: plan.itemId,
          occurrenceDate: pp.planDate,
          matchedTxnId: pp.txnId,
        },
      },
      {
        onSuccess: (created: { id?: string } | undefined) => {
          // (PR5b second review N2) Put the answer into the cached bundle
          // BEFORE refetching. `invalidate()` refetches the bundle and the
          // cash signal together and the lighter signal usually lands first:
          // the old bundle plus the new signal would rebuild a rejected pair
          // as a client suggestion (or a just-partialled plan as pending), and
          // one click in that window would write `matched` over the answer.
          const written: Resolution = {
            id: created?.id ?? `pending:${plan.itemId}|${pp.planDate}#${pp.txnId}:${answer}`,
            recurringItemId: plan.itemId,
            occurrenceDate: pp.planDate,
            status: answer,
            matchedTxnId: pp.txnId,
            rescheduledTo: null,
            txnDate: pp.txnDate,
            txnDescription: pp.txnDescription,
            txnAmount: String(pp.txnAmount),
          };
          qc.setQueriesData(
            { predicate: (q) => q.queryKey[0] === "/api/forecast" },
            (old: unknown) => withResolutionWrite(old, written),
          );
          invalidate();
          const newId = created?.id;
          const undo = newId ? (
            <ToastAction
              altText="Undo"
              onClick={() => onUndo(newId)}
              data-testid={`toast-undo-${answer}`}
            >
              Undo
            </ToastAction>
          ) : undefined;
          if (answer === "matched") {
            toast({ title: `Matched to ${plan.label}` });
          } else if (answer === "not_match") {
            toast({
              title: "Not this row",
              description: `${plan.label || "Occurrence"} · ${formatDate(plan.date)} stays planned`,
              action: undo,
            });
          } else {
            toast({
              title: "Partial payment",
              description: `${formatCurrency(partialRemainder(plan.amount, pp.txnAmount))} still planned`,
              action: undo,
            });
          }
        },
      },
    );
  };

  // (#480) Mark a pending plan occurrence as missed. The previous
  // implementation used a blocking `window.confirm()`; we now mutate
  // immediately and surface a toast with an Undo action so the flow
  // matches the rest of the app (toast-driven, non-blocking) while
  // still being recoverable from a misclick.
  const onMarkMissed = (row: PlanLine) => {
    // (PR5) Only an open plan can be missed. A partly-paid plan cannot: the
    // write would replace its partial resolution and un-pay its row. The Past
    // due card and the chart tooltip build a "pending" line from the curve's
    // event, so the register's own record is checked too.
    if (!isPlanRowMatchEligible(row)) return;
    if (writeKeyIsPartial(row.itemId, row.originalDate ?? row.date)) return;
    upsertResolution.mutate(
      {
        data: {
          status: "missed",
          recurringItemId: row.itemId,
          occurrenceDate: row.originalDate ?? row.date,
        },
      },
      {
        onSuccess: (created: { id?: string } | undefined) => {
          invalidate();
          const newId = created?.id;
          toast({
            title: "Marked missed",
            description: `${row.label || "Occurrence"} · ${formatDate(row.date)}`,
            action: newId ? (
              <ToastAction
                altText="Undo mark missed"
                onClick={() => onUndo(newId)}
                data-testid="toast-undo-mark-missed"
              >
                Undo
              </ToastAction>
            ) : undefined,
          });
        },
      },
    );
  };
  // Row click on a pending plan occurrence routes through the same
  // mark-missed handler so the previously-buried gesture is preserved
  // for muscle-memory users while the explicit button is the
  // discoverable path.
  const onSelectPlan = (row: PlanLine) => {
    // (PR5) An off-curve "Suggested" row answers with its own three buttons;
    // a stray row click must not mark it missed. A suggestion still counted
    // on the curve keeps the row click, like its Mark missed button.
    if (row.probablyPaid?.offCurve) return;
    // (F5 round 2) An everyday hook row: the explicit button only.
    if (hookItemIds.has(row.itemId)) return;
    onMarkMissed(row);
  };

  const onMoveStart = (row: PlanLine) => {
    setMoveTarget(row);
    setMoveInitial(undefined);
  };
  // The dialog (`components/move-occurrence-dialog.tsx`) checks the day (today .. +30, not its own day); this writes it.
  const onMoveSave = (moveDate: string): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      if (!moveTarget) {
        resolve();
        return;
      }
      const occurrenceDate = moveTarget.originalDate ?? moveTarget.date;
      upsertResolution.mutate(
        {
          data: {
            status: "rescheduled",
            recurringItemId: moveTarget.itemId,
            occurrenceDate,
            rescheduledTo: moveDate,
          },
        },
        {
          onSuccess: () => {
            invalidate();
            toast({ title: `Moved to ${formatDate(moveDate)}` });
            setMoveTarget(null);
            resolve();
          },
          onError: (e: unknown) => {
            const message = (e as Error).message ?? "Failed to move occurrence";
            toast({ title: message, variant: "destructive" });
            reject(new Error(message));
          },
        },
      );
    });

  // (#480) From the Missed bucket: open the existing Move-to date
  // picker pre-filled for that occurrence. Saving routes through the
  // existing `onMoveSave` path which upserts a `rescheduled` resolution
  // for `(recurringItemId, occurrenceDate)`. The backend POST endpoint
  // deletes the prior `missed` resolution at that key before inserting,
  // so the row leaves the Missed bucket and reappears at the new date
  // automatically.
  const onSetNewDateFromBucket = (b: BucketEntry) => {
    if (!b.recurringItemId || !b.occurrenceDate) return;
    setMoveTarget({
      kind: "plan",
      date: b.date,
      itemId: b.recurringItemId,
      label: b.label,
      amount: b.amount,
      status: "missed",
      originalDate: b.occurrenceDate,
    });
    setMoveInitial("");
  };
  // (#480) Skip a Missed-bucket occurrence: persist a `skipped`
  // resolution that hides the row from the register, the bucket, and
  // the projection (server `cashSignal` and client `forecastMatch`
  // both filter on this status). The backend upsert replaces the
  // prior `missed` resolution at the same key so we don't accumulate
  // dead rows. Toast carries an Undo action that deletes the new
  // resolution — leaving no resolution at all, which restores the
  // row to its natural pending/missed state on the next render.
  const onSkipFromBucket = (b: BucketEntry) => {
    if (!b.recurringItemId || !b.occurrenceDate) return;
    upsertResolution.mutate(
      {
        data: {
          status: "skipped",
          recurringItemId: b.recurringItemId,
          occurrenceDate: b.occurrenceDate,
        },
      },
      {
        onSuccess: (created: { id?: string } | undefined) => {
          invalidate();
          const newId = created?.id;
          toast({
            title: "Skipped",
            description: `${b.label || "Occurrence"} · ${formatDate(b.date)}`,
            action: newId ? (
              <ToastAction
                altText="Undo skip"
                onClick={() => onUndo(newId)}
                data-testid="toast-undo-skip"
              >
                Undo
              </ToastAction>
            ) : undefined,
          });
        },
      },
    );
  };

  // (#685) Skip a past-due dragging plan straight from the summary card.
  // Mirrors `onSkipFromBucket` but takes the lightweight row shape used by
  // the dragging-plans summary so we don't have to synthesize a full
  // BucketEntry. Server filters `skipped` resolutions out of the cash
  // signal, so the card hides itself once no plans are dragging anymore.
  const onSkipDraggingPlan = (row: DraggingPlanRow) => {
    // (PR6) The occurrence key, never the moved-to date.
    if (!row.itemId || !row.occurrenceDate) return;
    // (PR5b) Never over a partial: the skip would replace it (see writeKeyIsPartial).
    if (writeKeyIsPartial(row.itemId, row.occurrenceDate)) return;
    upsertResolution.mutate(
      {
        data: {
          status: "skipped",
          recurringItemId: row.itemId,
          occurrenceDate: row.occurrenceDate,
        },
      },
      {
        onSuccess: (created: { id?: string } | undefined) => {
          invalidate();
          const newId = created?.id;
          toast({
            title: "Skipped",
            description: `${row.label || "Occurrence"} · ${formatDate(row.originalDate)}`,
            action: newId ? (
              <ToastAction
                altText="Undo skip"
                onClick={() => onUndo(newId)}
                data-testid="toast-undo-skip-dragging"
              >
                Undo
              </ToastAction>
            ) : undefined,
          });
        },
      },
    );
  };

  const onUndo = (resolutionId: string) => {
    deleteResolution.mutate(
      { id: resolutionId },
      {
        onSuccess: () => {
          invalidate();
          toast({ title: "Undone" });
        },
      },
    );
  };

  const onCloseMonth = () => {
    // Only attach a reconcile result when the live evaluation is
    // meaningful — i.e. the snapshot still falls within (or after) the
    // month being closed. For prior periods the bank snapshot has moved
    // on and bankReconcile can't represent that month, so we omit the
    // reconciled/gap fields rather than stamping a false negative.
    const evaluable = bankReconcile.hasBank && !bankReconcile.isPriorMonth;
    closeMonth.mutate(
      {
        data: {
          monthKey: monthFilter,
          gap: evaluable ? bankReconcile.gap.toFixed(2) : null,
          forecastEnd: evaluable ? bankReconcile.forecastEnd.toFixed(2) : null,
          bankEnd: evaluable ? bankReconcile.bankEnd.toFixed(2) : null,
          pending: evaluable ? bankReconcile.pending : null,
          reconciled: evaluable ? isReconciledToBank : null,
        },
      },
      {
        onSuccess: () => {
          invalidate();
          toast({ title: `Closed ${monthFilter}` });
        },
      },
    );
  };
  const onReopenMonth = () => {
    reopenMonth.mutate(
      { monthKey: monthFilter },
      {
        onSuccess: () => {
          invalidate();
          toast({ title: `Reopened ${monthFilter}` });
        },
      },
    );
  };

  // (#527) When the user lands in Settings via the off-from-bank badge's
  // "starting balance" contributor, we want the starting-balance input to
  // get focus so the fix is one keystroke away. A normal Settings open
  // shouldn't steal focus from anywhere else, so this is opt-in.
  const [focusStartingBalance, setFocusStartingBalance] = useState(false);
  const startingBalanceInputRef = useRef<HTMLInputElement>(null);
  const openSettings = (opts?: { focusStartingBalance?: boolean }) => {
    setDraftDays(String(data?.settings.daysAhead ?? 90));
    setDraftBalance(String(data?.settings.startingBalance ?? "0"));
    setDraftBuffer(String(data?.settings.cashBuffer ?? "500"));
    setFocusStartingBalance(!!opts?.focusStartingBalance);
    setSettingsOpen(true);
  };
  const saveSettings = () => {
    updateSettings.mutate(
      {
        data: {
          daysAhead: Number(draftDays) || 90,
          startingBalance: draftBalance,
          cashBuffer: draftBuffer,
        },
      },
      {
        onSuccess: () => {
          invalidate();
          toast({ title: "Settings saved" });
          setSettingsOpen(false);
        },
      },
    );
  };

  // Task #546 — share the same account-aware "doesn't have a refreshable
  // balance" toast that the Chase / Transactions page uses (Task #385) so
  // users hitting Plaid-no-balance from the Forecast refresh or
  // link-checking flow see the friendly next step (set the balance
  // manually) instead of the raw "Plaid did not return a balance" string.
  const showNoBalanceOrGenericToast = (
    e: unknown,
    fallbackTitle: string,
  ): boolean => {
    const data = (e as { data?: unknown }).data as
      | {
          code?: string;
          error?: string;
          account?: { name?: string | null; mask?: string | null };
        }
      | undefined;
    const acct = data?.account ?? null;
    const acctLabel = acct
      ? [acct.name ?? "this account", maskOf(acct.mask) || null]
          .filter(Boolean)
          .join(" ")
      : "this account";
    if (data?.code === "no_balance") {
      // (T1) No "Set manually": the bank's reading is the only checking balance. Relinking is the fix.
      toast({
        title: `${acctLabel} doesn't have a refreshable balance`,
        description:
          "The bank didn't return a current balance for this account (often the case with brokerage or sub-accounts). Relink the bank in Settings, or link another checking account.",
        variant: "destructive",
      });
      return true;
    }
    toast({
      title: fallbackTitle,
      description: (e as Error).message,
      variant: "destructive",
    });
    return false;
  };
  const onLinkChecking = (plaidAccountId: string) => {
    setBankSnapshot.mutate(
      { data: { plaidAccountId } },
      {
        onSuccess: () => {
          invalidate();
          toast({ title: "Main bank set · pulled live balance" });
        },
        onError: (e) => {
          showNoBalanceOrGenericToast(e, "Couldn't link account");
        },
      },
    );
  };
  const onRefreshBank = () => {
    refreshBank.mutate({ data: {} }, {
      onSuccess: () => {
        invalidate();
        toast({ title: "Bank balance refreshed" });
      },
      onError: (e) => {
        showNoBalanceOrGenericToast(e, "Refresh failed");
      },
    });
  };

  // Gate on data only — global keepPreviousData keeps the previous
  // month's forecast visible during refetches so we never flash a
  // skeleton after the first load.
  if (!data || !register) {
    return (
      <div className="space-y-4">
        {/* The screen names itself while it loads and when it failed; a failed first read leaves no skeleton pulsing under the error. */}
        <h1 className="text-display font-medium text-foreground">{forecastTitle(mode)}</h1>
        {forecastError ? <div role="alert" className={errorBanner}>Couldn't load the forecast. <button type="button" className={btnLink} onClick={() => void refetchForecast()}>Retry forecast</button></div> : <Skeleton className="h-10 w-48" />}
        {!forecastError && <Skeleton className="h-96 w-full" />}
      </div>
    );
  }

  const isClosed = closedMonths.has(monthFilter);

  const proj = cashProjection;
  // (PR-K follow-up, NIT; round 2, L2) The "Bank balance" card names the
  // account the balance actually rolled forward on — `resolveSnapshotAccount`'s
  // answer, read off the SAME cash-signal response the Cash flow card's title
  // reads (`cashFlowCardTitle`, `reports/CashFlowPage.tsx`) — never the label
  // the settings row stored when the snapshot was last set. Those can name
  // different accounts once a broken pointer is recovered via a mask match or
  // "sole checking" (`resolveSnapshotAccount.ts`): the number is already
  // right (it comes from the resolved account), but the stored label used to
  // keep naming the old one. Only when nothing resolves (`via: "unresolved"`)
  // is there nothing better to show than the stored label.
  //
  // ⚠️ Both `plaid_accounts.name` and `.mask` are nullable, so name and mask
  // must be read from ONE account, never independently: falling back
  // field-by-field (name from the resolved account, mask from the stored
  // snapshot, or vice versa) mints a label that names no real account at all
  // — a sole-checking account with no mask on file rendered the OLD account's
  // mask, and a resolved account with no name on file rendered the OLD
  // account's name. `pairedAccountLabel` reads exactly one source's name+mask
  // together: a null mask on the winning source means no mask is shown; a
  // null name on a RESOLVED account uses a neutral label, never the stored
  // snapshot's name.
  const resolvedBankAccount =
    proj?.account && proj.account.via !== "unresolved" ? proj.account : null;
  // Two banks: the figure beside the label is every checking account together, so no one bank names it.
  const everyChecking = allChecking(data);
  const { name: bankAccountName, mask: bankAccountMask } = everyChecking
    ? { name: everyChecking.label, mask: null }
    : pairedAccountLabel(resolvedBankAccount, { name: data.bankSnapshot?.name ?? null, mask: data.bankSnapshot?.mask ?? null });
  // ⚠️ `no_data` STILL CARRIES BALANCES. With no bank balance the server rolls
  // forward from a $0 start, so those figures are not a projection. The hero and
  // its footnotes show "—" then, as the tiles below already do.
  const projReady = !!proj && proj.status !== "no_data";
  const lowestNum = proj?.lowestProjected ? Number(proj.lowestProjected) : NaN;
  const dailySeries = (proj?.daily ?? [])
    .map((d: { date: string; balance: string | number }) => {
      const rawDate = d.date;
      return {
        date: shortDate(rawDate),
        rawDate,
        balance: Number(d.balance),
      };
    })
    .filter((d) => Number.isFinite(d.balance));
  const cashBufferNum = proj?.cashBuffer ? Number(proj.cashBuffer) : NaN;
  const lowestPoint = (() => {
    if (!proj?.lowestDate || !Number.isFinite(lowestNum)) return null;
    const match = dailySeries.find((d) => d.rawDate === proj.lowestDate);
    if (!match) return null;
    return { x: match.rawDate, y: lowestNum, rawDate: match.rawDate };
  })();

  // Big-bill markers: group expense events by day, then call out the days
  // whose total outflow is large enough to actually move the chart — at
  // least half the cash buffer (or $100 when no buffer is set), capped to
  // the top 5 by amount so a long horizon doesn't get peppered with dots.
  const bigBillMarkers = (() => {
    const evs = proj?.events ?? [];
    if (evs.length === 0 || dailySeries.length === 0) return [];
    const dailyByDate = new Map(dailySeries.map((d) => [d.rawDate, d.balance]));
    const byDate = new Map<
      string,
      {
        total: number;
        bills: Array<{ label: string; amount: number; itemId?: string }>;
      }
    >();
    for (const e of evs) {
      const amt = Number(e.amount);
      if (!Number.isFinite(amt) || amt >= 0) continue;
      if (!dailyByDate.has(e.date)) continue;
      const slot = byDate.get(e.date) ?? { total: 0, bills: [] };
      slot.total += amt;
      slot.bills.push({ label: e.label, amount: amt, itemId: e.itemId });
      byDate.set(e.date, slot);
    }
    const bufferThreshold =
      Number.isFinite(cashBufferNum) && cashBufferNum > 0
        ? cashBufferNum * 0.5
        : 100;
    const candidates = Array.from(byDate.entries())
      .map(([date, slot]) => ({
        date,
        total: slot.total,
        bills: slot.bills.sort((a, b) => a.amount - b.amount),
        balance: dailyByDate.get(date) ?? 0,
      }))
      .filter((c) => Math.abs(c.total) >= bufferThreshold)
      .sort((a, b) => a.total - b.total)
      .slice(0, 5);
    return candidates;
  })();

  // Per-day index of EVERY expense event the cash signal returned (not
  // just "big bill" days). Used by the chart tooltip so hovering on any
  // point clearly surfaces which pending plans are dragging that day's
  // projected balance — addresses the "are pending transactions actually
  // affecting the line?" confusion.
  // (PR6) Built in lib/forecastPastDue, which also carries each event's
  // occurrence key for the tooltip's Mark missed.
  const eventsByDate = buildEventsByDate(proj?.events ?? []);

  // (#683) Past-due plans dragging tomorrow's projection. The cash signal
  // collapses every still-pending pre-snapshot/today expense onto
  // today+1; expose those plans as a discoverable summary card so users
  // understand why tomorrow looks lower than the calendar would suggest.
  // All dragged events share the same `date` (today+1) and carry their
  // original scheduled date in `originalDate`.
  // (PR6) Each row carries `occurrenceDate`, the key its actions send.
  const draggingPlans = buildDraggingPlans(proj?.events ?? []);
  const draggingTotal = draggingPlans.reduce((s, r) => s + r.amount, 0);
  const draggingTargetDate = draggingPlans[0]?.effectiveDate ?? null;

  const bannerBlock = (
<>
      <PlaidReauthBanner />
      {(forecastError || projectionError) && (
        <div role="alert" className={errorBanner}>
          {/* The bundle has loaded by here (a failed first load returns early
              above), so "load" can only mean the projection never arrived. */}
          <p>{projectionError && !cashProjection ? "Couldn't load the forecast." : "Couldn't refresh the forecast."}</p>
          <button type="button" className={btnLink} onClick={() => { void refetchForecast(); void refetchProjection(); }}>Retry forecast</button>
        </div>
      )}
{(otherScope || otherFrom) && (
        <p className="sr-only" role="status" data-testid="forecast-other-scope">
          {otherScope ? `Showing ${otherScope.shown} days while ${otherScope.asked} days loads.` : null}
          {otherScope && otherFrom ? " " : null}
          {otherFrom ? `Showing from ${formatDate(otherFrom.shown)} while ${formatDate(otherFrom.asked)} loads.` : null}
        </p>
      )}
</>
  );

  // The look-back toggle's act, shared by the classic controls and the Stage 7 screen.
  const toggleLookback = () => {
    const next = !lookbackOpen;
    setLookbackOpen(next);
    // Closing the panel snaps the chart back to today so the
    // forecast keeps moving forward, and discards any picked date —
    // reopening starts from "not yet picked" again (PR-K follow-up).
    if (!next) {
      setForecastFromDate(householdToday());
      setFromDatePicked(false);
    }
  };
  const pickHorizon = (n: number) => {
    horizonFromDayLink.current = false;
    setHorizonDays(n);
  };
  const horizonApi: ForecastHorizonApi = {
    options: HORIZON_OPTS,
    set: pickHorizon,
    pending: horizonSwitchPending,
    lookbackOpen,
    toggleLookback,
    from: forecastFromDate,
    setFrom: (v: string) => {
      setForecastFromDate(clampForecastFrom(v));
      setFromDatePicked(true);
    },
    fromPending: fromDateSwitchPending,
    minFrom: FORECAST_MIN_FROM_DATE,
    maxFrom: householdToday(),
  };

  const horizonControls = (
      <div className="flex items-center gap-2 flex-wrap" data-testid="horizon-tabs">
        {/* ⭐ The horizon segmented control — the app's one `Segmented` look (components/next/Toolbar). */}
        <div ref={horizonGroup} className="inline-flex flex-wrap items-stretch rounded-control bg-platinum-3 p-0.5 ring-1 ring-brand-line" role="group" aria-label="Horizon">
        {HORIZON_OPTS.map((h) => {
          const active = horizonDays === h.days;
          // (#618) The active button shows a subtle spinner while the new
          // horizon's data + register are still being computed in the
          // background — the previous register stays on screen meanwhile
          // (global `keepPreviousData`), so the page never goes blank.
          const showPending = active && horizonSwitchPending;
          return (
            <button
              key={h.label}
              type="button"
              onClick={() => {
                horizonFromDayLink.current = false;
                setHorizonDays(h.days);
              }}
              className={segment(active)}
              data-testid={`horizon-${h.days}`}
              data-pending={showPending ? "true" : undefined}
              aria-pressed={active}
              aria-busy={showPending || undefined}
            >
              {h.label}
              {showPending && (
                <RefreshCw
                  className="ml-1.5 h-3 w-3 animate-spin"
                  data-testid={`horizon-${h.days}-pending`}
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
        </div>
        {/* (#650 follow-up) Look-back toggle. Default chart starts at
            today; clicking this reveals a date picker so the user can
            rewind the chart to a historical start date when needed. */}
        <button
          type="button"
          onClick={toggleLookback}
          className={`press inline-flex h-9 items-center gap-1.5 rounded-control px-2.5 text-label font-medium ring-1 sm:h-8 ${
            lookbackOpen
              ? "bg-brand-wash/[0.07] text-brand-navy ring-brand-navy"
              : "bg-white text-neutral-700 ring-input hover:text-brand-navy"
          }`}
          data-testid="toggle-forecast-lookback"
          aria-expanded={lookbackOpen}
          aria-controls="forecast-lookback-panel"
        >
          <CalendarDays className="h-3 w-3" aria-hidden="true" />
          Look back
        </button>
        {lookbackOpen && (
          <div
            id="forecast-lookback-panel"
            className="flex items-center gap-2"
            data-testid="forecast-lookback-panel"
          >
            <Label
              htmlFor="forecast-from"
              className="text-micro font-medium text-neutral-500"
            >
              Start
            </Label>
            <Input
              id="forecast-from"
              type="date"
              value={forecastFromDate}
              min={FORECAST_MIN_FROM_DATE}
              // (PR-K follow-up round 2, NIT) The household's day, not the
              // browser's, so the cap agrees with the value this same field
              // defaults to when nothing has been picked yet.
              max={householdToday()}
              onChange={(e) => {
                setForecastFromDate(clampForecastFrom(e.target.value));
                setFromDatePicked(true);
              }}
              className="h-7 w-[150px] fig text-micro"
              data-testid="input-forecast-from"
              data-pending={fromDateSwitchPending ? "true" : undefined}
              aria-busy={fromDateSwitchPending || undefined}
            />
            {fromDateSwitchPending && (
              <RefreshCw
                className="h-3 w-3 animate-spin text-neutral-500"
                data-testid="forecast-from-pending"
                aria-hidden="true"
              />
            )}
          </div>
        )}
      </div>
  );

  // ⭐ (T3) "Not this" on a plan the forecast counts as paid by a bank row: the
  // same answer as the register's suggestion strip (`not_match`, Undo toast),
  // so the plan goes back on the curve. The pair's row date comes from the
  // bundle's own rows when listed there, else the plan's own key date.
  const onNotThisAssumedPaid = (p: CashSignalAssumedPaidPlan) => {
    const row = bundleTxnById.get(p.txnId);
    // The server's own pair (difference, day gap) when it lists one; nothing is recomputed here.
    const pair = (proj?.matches ?? []).find((m) => m.planKey === p.planKey && m.txnId === p.txnId);
    answerSuggestion(
      {
        kind: "plan",
        date: p.dueDate,
        itemId: p.itemId,
        label: p.label,
        amount: Number(p.planAmount),
        status: "pending_plan",
        originalDate: p.occurrenceDate,
        probablyPaid: {
          txnId: p.txnId,
          planDate: p.occurrenceDate,
          txnAmount: Number(p.txnAmount),
          difference: pair ? Number(pair.difference) : 0,
          dayDelta: pair?.dayDelta ?? 0,
          confidence: p.confidence,
          ambiguous: false,
          offCurve: false,
          txnDate: row?.occurredOn ?? p.occurrenceDate,
          txnDescription: row?.description ?? null,
        },
      },
      "not_match",
    );
  };

  // ⭐ (T3) Every list the cash signal returns, on screen: Unpaid items (carried
  // past-due rows, then "Paid by a bank row", then "Older than 14 days · off the
  // curve") and Income not arrived. The page's own handlers, so each answer
  // keeps its Undo toast. (`ListedPlans.tsx`)
  const draggingCard = (
    <ListedPlans
      carried={draggingPlans}
      carriedTo={draggingTargetDate}
      carriedTotal={draggingTotal}
      assumedPaid={proj?.overdueAssumedPaid ?? []}
      older={proj?.overdueOutsideForecast ?? []}
      incomeNotArrived={proj?.incomeNotArrived ?? []}
      partialKeys={partialPlanKeys}
      busy={upsertResolution.isPending}
      bankOptions={bankInbox.map((c) => ({
        id: c.bank.txn.id,
        label: `${cardNames.inLabel(c.bank.txn.description)} · ${formatDate(c.bank.date)} · ${formatCurrency(c.bank.amount)}`,
      }))}
      onJump={jumpToPlan}
      onMarkMissed={onMarkMissed}
      onSkip={onSkipDraggingPlan}
      onMatch={matchInboxToPlan}
      onNotThis={onNotThisAssumedPaid}
      split={readable}
    />
  );

  // (C6) A register section opens itself when a row inside it is targeted: the highlighted plan row, or a
  // `?tx=` / `?month=` deep link into the review. Nothing here changes a handler or a figure.
  const bucketHasHighlight = (rows: ReadonlyArray<{ recurringItemId?: string | null; occurrenceDate?: string | null }>) =>
    !!highlightedPlanKey && rows.some((b) => b.recurringItemId && b.occurrenceDate && `${b.recurringItemId}|${b.occurrenceDate}` === highlightedPlanKey);

  const bankGrid = (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <CollapsibleSection id="checking" title="Checking today" total={data.cashSignal?.bankToday != null ? formatCurrency(Number(data.cashSignal.bankToday)) : "—"}>
        <section className={kitCard} data-testid="card-bank-snapshot">
          {/* ⭐ (T1/C1) CHECKING TODAY — the one balance every surface shows (cashSignal.bankToday: the bank's
              reading rolled forward through the counted rows, from THIS bundle, one moment), in the one
              presentation; the bank's own reading is inside Details. */}
          <div className={cardHead}>
            <Landmark className="h-4 w-4 text-neutral-500" aria-hidden="true" />
            {data.bankSnapshot && data.bankSnapshot.source === "plaid" && (
              <button
                type="button"
                className="press ml-auto grid h-6 w-6 place-items-center rounded-control text-neutral-500 ring-1 ring-brand-line hover:bg-neutral-50 hover:text-brand-navy disabled:pointer-events-none disabled:opacity-40"
                onClick={onRefreshBank}
                disabled={refreshBank.isPending}
                title="Refresh from Plaid"
                aria-label="Refresh bank balance from Plaid"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshBank.isPending ? "animate-spin" : ""}`}
                />
              </button>
            )}
          </div>
          <div className="space-y-2 px-4 py-3">
            <CheckingBalanceFull
              size="kpi"
              figure={data.cashSignal?.bankToday}
              reading={checkingHalves(data).reading}
              since={checkingHalves(data).since}
              older={forecastOlder.words}
              testids={{ figure: "text-bank-balance", line: "text-bank-calculated", details: "text-bank-details" }}
            />
            <div
              className="space-y-0.5 text-micro text-neutral-500"
              data-testid="text-bank-snapshot-meta"
            >
              {data.bankSnapshot ? (
                <div data-testid="text-bank-account">{nameWithMask(bankAccountName, bankAccountMask)}</div>
              ) : null}
              {forecastOlder.older ? null : data.bankSnapshot ? (
                // The server's verdict when the spine describes this same reading; until it answers, or if
                // the two ever disagree on which reading is current, the plain timestamp label.
                spineData?.bank?.source &&
                spineData.bank.asOfDate &&
                Date.parse(spineData.bank.asOfDate) === Date.parse(data.bankSnapshot.at) ? (
                  <FreshnessLine bank={spineData.bank} fetchedAt={everyChecking?.at ?? spineData.bankConfidence?.fetchedAt} />
                ) : (
                  <BankSnapshotFreshness
                    source={everyChecking?.source ?? data.bankSnapshot.source}
                    at={everyChecking?.at ?? data.bankSnapshot.at}
                  />
                )
              ) : (
                <div data-testid="text-bank-no-reading">
                  The curve starts from your starting balance {formatCurrency(data.settings.startingBalance)}
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              {data.plaidCheckingAccounts.length > 0 && (
                <Select value={mainBankId} onValueChange={onLinkChecking}>
                  <SelectTrigger className="h-7 w-52 text-micro" aria-label="Main bank" data-testid="select-main-bank">
                    <SelectValue placeholder="Pick your main bank" />
                  </SelectTrigger>
                  <SelectContent>
                    {data.plaidCheckingAccounts.map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.name ?? a.institutionName ?? "Bank"}
                        {a.mask ? ` ${maskOf(a.mask)}` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {!data.bankSnapshot && data.plaidCheckingAccounts.length === 0 ? (
                <Link href="/settings" className={btnLink} data-testid="link-bank-settings">Link a bank</Link>
              ) : null}
            </div>
          </div>
        </section>
        </CollapsibleSection>
        <AvalancheScheduleCard />
      </div>
  );

  // (FC-34) The register's month: current + 6 prior + every month the
  // register or a close touches, closed months marked ✓ / "$ off" /
  // "(closed)". It only changes which rows are listed — never the curve.
  // (C13, parity D8, owner OK) Review mode has it too, at the head of the
  // register: before, `/review` always listed the current month, so a pending
  // bank row from an earlier month never reached the inbox.
  const monthPicker = (
    <>
      <Label className="text-micro font-medium text-neutral-500">
        Month
      </Label>
      <Help>Lists this month's rows. The curve follows the horizon.</Help>
      {monthSwitchPending && (
        <RefreshCw
          className="h-3 w-3 animate-spin text-neutral-500"
          data-testid="month-filter-pending"
          aria-hidden="true"
        />
      )}
      <Select value={monthFilter} onValueChange={setMonthFilter}>
        {/* A combobox takes its name from a label, never from its value
            (axe button-name; a11y-smoke scans /review). */}
        <SelectTrigger
          className="w-56"
          aria-label="Month"
          data-testid="select-month-filter"
          data-pending={monthSwitchPending ? "true" : undefined}
          aria-busy={monthSwitchPending || undefined}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {monthsAvailable.map((m) => {
            const snap = monthSnapshotsMap[m];
            const isMClosed = closedMonths.has(m);
            let suffix = "";
            if (isMClosed) {
              if (snap?.reconciled) {
                suffix = " ✓";
              } else if (snap?.gap != null) {
                const g = Number(snap.gap);
                suffix = Number.isFinite(g)
                  ? ` · ${formatCurrency(g)} off`
                  : " (closed)";
              } else {
                suffix = " (closed)";
              }
            }
            return (
              <SelectItem key={m} value={m}>
                {m}
                {suffix}
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
      {isClosed && <span className="chip gray">Closed</span>}
    </>
  );

  const registerBlock = (
<>
      {mode === "overall" && bankInbox.length > 0 && (
        <section className={kitCard} data-testid="banner-review-waiting">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
            <span className="flex min-w-0 items-center gap-2">
              <InboxIcon
                className="h-4 w-4 flex-none text-neutral-500"
                aria-hidden="true"
              />
              <span className="chip info" data-testid="review-waiting-count">{bankInbox.length} to match</span>
            </span>
            <Link
              href="/banking"
              data-testid="link-go-to-review"
              className={btnLink}
            >
              Open Reconcile
            </Link>
          </div>
        </section>
      )}

            {(() => {
              const plannedCard = (
                <section className={kitCard}>
                  <div className={`${cardHead} flex-wrap`}>
                    {/* Folded (readable), the section's head already says it: the heading is read, not shown twice. */}
                    <h2 className={readable ? "sr-only" : "text-title font-medium text-foreground"}>
                      Planned items
                    </h2>
                    <Help>
                      Every bill and income in the window; a row leaves once you match, miss, skip or move it.
                    </Help>
                  </div>
                  <div>
                    {planRows.length === 0 ? (
                      <div className={emptyNote}>
                        Nothing planned in this window.
                      </div>
                    ) : (
                      <PlannedItemsList
                        items={plannedItems}
                        payoffsByItem={payoffsByItem}
                        hookPayoffs={hookPayoffs}
                        bestSuggestionPlanKey={null}
                        highlightedPlanKey={highlightedPlanKey}
                        activeDragId={null}
                        onSelectPlan={onSelectPlan}
                        onMoveStart={onMoveStart}
                        onMarkMissed={onMarkMissed}
                        onAnswerSuggestion={answerSuggestion}
                        answerDisabled={upsertResolution.isPending}
                      />
                    )}
                  </div>
                  {/* (SAVINGS) Information rows: not in the running balance, no actions. */}
                  <SavingsDepositRows deposits={data.cashSignal?.savingsDeposits} />
                </section>
              );
              if (!readable) return plannedCard;
              // (Readable forecast) Folded under its count and the total of the rows it lists; a jump to a
              // planned row (the day panel's "Open in register", a list's row) opens it first.
              const plannedTotal = planRows.reduce((s, r) => s + r.amount, 0);
              return (
                <CollapsibleSection
                  id="planned"
                  title="Planned items"
                  count={planRows.length}
                  total={formatCurrency(plannedTotal)}
                  forceOpen={!!highlightedPlanKey}
                >
                  {plannedCard}
                </CollapsibleSection>
              );
            })()}

            {(() => {
              // ⭐ (F5 round 2) A card week answered "missed" whose purchases are
              // still owed is listed (its Undo stays) but never counted missed:
              // it reads "Carried" or "Still owed", and its purchases are on the forecast.
              const owedOf = (b: (typeof bucket)[number]) =>
                b.recurringItemId && b.occurrenceDate ? hookOwedStatus(hookLineOf(hookPayoffs, { itemId: b.recurringItemId, date: b.occurrenceDate })) : null;
              const listed = bucket.filter((b) => b.status === "missed");
              if (listed.length === 0) return null;
              const missed = listed.filter((b) => !owedOf(b));
              const missedTotal = missed.reduce((s, b) => s + b.amount, 0);
              return (
                <CollapsibleSection id="missed" title={`Missed · ${monthFilter}`} count={missed.length} chipClass="chip bad" total={formatCurrency(missedTotal)} forceOpen={bucketHasHighlight(listed)}>
                <section className={kitCard} data-testid="missed-bucket-panel">
                  <div className={cardHead}>
                    <h2 className="sr-only text-title font-medium text-foreground">
                      Missed · {monthFilter}
                    </h2>
                    <span className="chip bad">{missed.length}</span>
                    <Help>
                      Marked as not happening, so off the projection; a card week stays owed.
                    </Help>
                    <span
                      className={`ml-auto fig text-label ${
                        missedTotal < 0 ? "text-foreground" : "text-brand-navy"
                      }`}
                      data-testid="missed-bucket-total"
                    >
                      {formatCurrency(missedTotal)}
                    </span>
                  </div>
                  <div
                    className="max-h-[20rem] overflow-y-auto"
                    data-testid="missed-bucket-scroll"
                  >
                    {listed.map((b) => {
                      const owed = owedOf(b);
                      const line = owed && b.recurringItemId && b.occurrenceDate ? hookLineOf(hookPayoffs, { itemId: b.recurringItemId, date: b.occurrenceDate }) : undefined;
                      return (
                      <div
                        key={b.id}
                        className="flex items-center justify-between gap-3 border-b border-brand-line/70 px-4 py-2.5 last:border-b-0"
                        data-testid={`missed-row-${b.id}`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          {statusBadge(owed ?? b.status)}
                          <div className="min-w-0">
                            <div className="truncate text-body font-medium text-neutral-700">
                              {b.label || "—"}
                            </div>
                            <div className="text-micro text-neutral-500">
                              {formatDate(b.date)}
                            </div>
                            {line && (
                              <div className="text-micro text-neutral-500" data-testid={`missed-owed-${b.id}`}>
                                {hookPayoffWords(line, { face: Math.abs(b.amount) })}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <span
                            className={`mr-2 fig text-label ${
                              b.amount < 0 ? "text-foreground" : "text-brand-navy"
                            }`}
                          >
                            {formatCurrency(b.amount)}
                          </span>
                          {b.recurringItemId && b.occurrenceDate && (
                            <button
                              type="button"
                              className={btnLink}
                              onClick={() => onSetNewDateFromBucket(b)}
                              data-testid={`missed-set-new-date-${b.id}`}
                              title="Reschedule this occurrence to another day (next 30 days)"
                            >
                              Set new date
                            </button>
                          )}
                          {b.recurringItemId && b.occurrenceDate && (
                            <button
                              type="button"
                              className={btnLink}
                              onClick={() => onSkipFromBucket(b)}
                              data-testid={`missed-skip-${b.id}`}
                              title="Clear this occurrence — won't return or affect the projection"
                            >
                              Skip
                            </button>
                          )}
                          <button
                            type="button"
                            className={btnLink}
                            onClick={() => onUndo(b.id)}
                            data-testid={`missed-undo-${b.id}`}
                          >
                            Undo
                          </button>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                </section>
                </CollapsibleSection>
              );
            })()}

            {(() => {
              const moved = bucket.filter((b) => b.status === "rescheduled");
              if (moved.length === 0) return null;
              const movedTotal = moved.reduce((s, b) => s + b.amount, 0);
              return (
                <CollapsibleSection id="moved" title={`Moved · ${monthFilter}`} count={moved.length} chipClass="chip info" total={formatCurrency(movedTotal)} forceOpen={bucketHasHighlight(moved)}>
                <section className={kitCard} data-testid="rescheduled-bucket-panel">
                  <div className={cardHead}>
                    <CalendarDays
                      className="h-4 w-4 text-neutral-500"
                      aria-hidden="true"
                    />
                    <h2 className="sr-only text-title font-medium text-foreground">
                      Moved · {monthFilter}
                    </h2>
                    <span className="chip info">{moved.length}</span>
                    <Help>Counted on the new date, not the original one.</Help>
                    <span
                      className={`ml-auto fig text-label ${
                        movedTotal < 0 ? "text-foreground" : "text-brand-navy"
                      }`}
                      data-testid="rescheduled-bucket-total"
                    >
                      {formatCurrency(movedTotal)}
                    </span>
                  </div>
                  <div
                    className="max-h-[20rem] overflow-y-auto"
                    data-testid="rescheduled-bucket-scroll"
                  >
                    {moved.map((b) => (
                      <div
                        key={b.id}
                        className="flex items-center justify-between gap-3 border-b border-brand-line/70 px-4 py-2.5 last:border-b-0"
                        data-testid={`rescheduled-row-${b.id}`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          {statusBadge("rescheduled")}
                          <div className="min-w-0">
                            <div className="truncate text-body font-medium text-neutral-700">
                              {b.label || "—"}
                            </div>
                            <div className="fig text-micro text-neutral-500">
                              {formatDate(b.date)} → {formatDate(b.rescheduledTo!)}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-4">
                          <span
                            className={`fig text-label ${
                              b.amount < 0 ? "text-foreground" : "text-brand-navy"
                            }`}
                          >
                            {formatCurrency(b.amount)}
                          </span>
                          <button
                            type="button"
                            className={btnLink}
                            onClick={() => onUndo(b.id)}
                            data-testid={`rescheduled-undo-${b.id}`}
                          >
                            Undo
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
                </CollapsibleSection>
              );
            })()}

</>
  );

  const monthBlock = (
<>
      {mode === "overall" && (
        <div className="space-y-4 mt-4">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="flex flex-wrap items-center gap-3">
              {monthPicker}
              {isClosed && monthSnapshotsMap[monthFilter]?.reconciled && (
                <span className="chip ok" data-testid="month-reconciled-at-close">
                  Reconciled at close
                </span>
              )}
              {isClosed &&
                monthSnapshotsMap[monthFilter] &&
                !monthSnapshotsMap[monthFilter]?.reconciled &&
                monthSnapshotsMap[monthFilter]?.gap != null && (
                  <span className="chip bad" data-testid="month-gap-at-close">
                    {formatCurrency(
                      Number(monthSnapshotsMap[monthFilter]!.gap),
                    )}{" "}
                    off bank
                  </span>
                )}
            </div>
            {isClosed ? (
              <button type="button" className={btnLink} onClick={onReopenMonth}>
                <Unlock className="h-3 w-3" aria-hidden="true" /> Reopen month
              </button>
            ) : (
              <button type="button" className={btnLink} onClick={onCloseMonth}>
                <Lock className="h-3 w-3" aria-hidden="true" /> Close month
              </button>
            )}
          </div>

          <CollapsibleSection id="review-bucket" title="Review bucket" count={bucket.length} total={formatCurrency(bucket.reduce((s, b) => s + b.amount, 0))} forceOpen={bucketHasHighlight(bucket)}>
          <section className={kitCard} data-testid="review-bucket-panel">
            {(() => {
              const bucketTotal = bucket.reduce((s, b) => s + b.amount, 0);
              return (
                <div className={cardHead} data-testid="review-bucket-header">
                  <h2 className="sr-only text-title font-medium text-foreground">
                    Review bucket
                  </h2>
                  <span className="chip gray" data-testid="review-bucket-count">
                    {bucket.length}
                  </span>
                  <Help>Everything triaged this month; the total is the month's net effect.</Help>
                  <span
                    className={`ml-auto fig text-label ${
                      bucketTotal < 0 ? "text-foreground" : "text-brand-navy"
                    }`}
                    data-testid="review-bucket-total"
                  >
                    {formatCurrency(bucketTotal)}
                  </span>
                </div>
              );
            })()}
            <div>
              <div
                className="max-h-[360px] overflow-y-auto"
                data-testid="review-bucket-list"
              >
                {bucket.length === 0 && (
                  <div className={emptyNote}>
                    {isClosed ? "Month is closed — bucket hidden." : "Nothing triaged this month yet."}
                  </div>
                )}
                {bucket.map((b) => {
                  // (#527) Bucket rows for resolved plan occurrences carry
                  // the same `<itemId>|<date>` identity the off-from-bank
                  // badge's contributor uses. Surfacing that as
                  // `data-plan-key` lets the badge's matched-pair jump
                  // scroll/highlight the bucket row that's actually wrong
                  // — matched rows aren't in the visible plan register,
                  // they live here in the bucket. Non-plan resolutions
                  // (e.g. bank-only "Unplanned") don't get a key.
                  const planKey =
                    b.recurringItemId && b.occurrenceDate
                      ? `${b.recurringItemId}|${b.occurrenceDate}`
                      : undefined;
                  const isHighlightedBucket =
                    !!planKey && highlightedPlanKey === planKey;
                  return (
                  <div
                    key={b.id}
                    data-plan-key={planKey}
                    className={`flex items-center justify-between gap-3 border-b border-brand-line/70 px-4 py-2.5 transition-colors last:border-b-0 ${
                      isHighlightedBucket
                        ? "bg-brand-wash/10 ring-2 ring-primary ring-inset"
                        : ""
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      {statusBadge(b.status)}
                      <div className="min-w-0">
                        <div className="truncate text-body font-medium text-neutral-700">
                          {b.label || "—"}
                        </div>
                        <div className="text-micro text-neutral-500">
                          {formatDate(b.date)}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-4">
                      <span
                        className={`fig text-label ${
                          b.amount < 0 ? "text-foreground" : "text-brand-navy"
                        }`}
                      >
                        {formatCurrency(b.amount)}
                      </span>
                      <button
                        type="button"
                        className={btnLink}
                        onClick={() => onUndo(b.id)}
                      >
                        Undo
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>
          </section>
          </CollapsibleSection>
        </div>
      )}
</>
  );

  const dialogsBlock = (
<>
      {/* Settings dialog */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Forecast Settings</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="days">Horizon (days)</Label>
              <Input
                id="days"
                type="number"
                value={draftDays}
                onChange={(e) => setDraftDays(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="bal">Starting balance (fallback when no bank snapshot)</Label>
              <Input
                id="bal"
                ref={startingBalanceInputRef}
                type="number"
                step="0.01"
                value={draftBalance}
                onChange={(e) => setDraftBalance(e.target.value)}
                data-testid="input-starting-balance"
                autoFocus={focusStartingBalance}
              />
            </div>
            <div>
              <Label htmlFor="buf">Cushion</Label>
              <Input
                id="buf"
                type="number"
                step="0.01"
                value={draftBuffer}
                onChange={(e) => setDraftBuffer(e.target.value)}
              />
              <p className="mt-1 text-micro text-neutral-500">
                The floor the projection is measured against. Dipping under it
                flags the low point as at risk.
              </p>
            </div>
            <div className="flex justify-end pt-2">
              <Button onClick={saveSettings} disabled={updateSettings.isPending}>
                Save
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <MoveOccurrenceDialog
        target={moveTarget}
        initialDate={moveInitial}
        pending={upsertResolution.isPending}
        onClose={() => setMoveTarget(null)}
        onSave={onMoveSave}
      />

</>
  );

  if (hashRedirectTo && !renderNext) return <Redirect to={hashRedirectTo} replace />;

  // (C13) One layout for `/forecast`, `/review` and `/next/forecast`: this
  // page's ready-made sections and derived figures, laid out by
  // `ForecastBody`. `/next/forecast` passes its own renderer (in-place
  // views); the routes get the default, whose views are the two modes.
  const render =
    renderNext ??
    (screen
      ? (ctx: ForecastNextCtx) => (
          <ForecastScreen ctx={ctx} selectedDate={selectedDate} setSelectedDate={setSelectedDate} />
        )
      : (ctx: ForecastNextCtx) => (
      <ForecastBody
        ctx={ctx}
        tab={TAB_OF_MODE[mode]}
        selectedDate={selectedDate}
        setSelectedDate={setSelectedDate}
        title={forecastTitle(mode)}
        readable={readable}
      />
    ));

  return (
    <div className="space-y-6">
      {bannerBlock}
      {render({
        mode,
        horizonDays,
        horizonControls,
        horizonApi,
        draggingCard,
        bankGrid,
        registerBlock,
        // (Readable forecast) The month picker, close / reopen and the Review bucket fold into "Month & bank",
        // headed by the month and its bucket's count and net (the bucket's own figures).
        monthBlock: readable ? (
          <CollapsibleSection
            id="month"
            title={`Month & bank · ${monthFilter}`}
            count={bucket.length}
            total={formatCurrency(bucket.reduce((s, b) => s + b.amount, 0))}
            forceOpen={bucketHasHighlight(bucket)}
          >
            {monthBlock}
          </CollapsibleSection>
        ) : (
          monthBlock
        ),
        proj,
        projReady,
        dailySeries,
        cashBufferNum,
        lowestPoint,
        bigBillMarkers,
        eventsByDate,
        partialPlanKeys,
        jumpToPlan,
        onMarkMissed,
        onSkipDraggingPlan,
        openSettings: () => openSettings(),
        cashProjectionLoading,
        // ⭐ (T1) "Checking today": the cash signal's roll-forward from THIS bundle (null with no reading — a
        // dash, never the starting balance), and the reading it is built on.
        bankBalance: data.cashSignal?.bankToday ?? null,
        bankReading: checkingHalves(data).reading,
        bankSince: checkingHalves(data).since,
        bankReadAt: data.cashSignal?.snapshotAt ?? null,
        bankOlder: forecastOlder.words,
        hasCheckingLink: data.plaidCheckingAccounts.length > 0 || !!data.bankSnapshot?.accountId,
        bankAccountName,
        bankAccountMask,
        savingsHeld: spineData?.savings?.held ?? null,
        debtLinks,
        bankLabel,
        listCounts: {
          unpaid: draggingPlans.length,
          incomeNotArrived: proj?.incomeNotArrived?.length ?? 0,
          olderUnpaid: proj?.overdueOutsideForecast?.length ?? 0,
        },
        inboxCount,
        fromDate: proj?.fromDate ?? forecastFromDate,
        lookbackOpen,
        highlightedPlanKey,
        reconciledNow,
        dateBalance: (
          // (T3) "How much will we have?" opens on the month picker's last day when the curve has it — the
          // month-end, read off the curve (no browser "Projected end").
          <ForecastDateBalance signal={cashProjection} state={dataState(cashProjectionQuery)} defaultDate={monthEnd(monthFilter)} />
        ),
      })}
      {dialogsBlock}
    </div>
  );
}