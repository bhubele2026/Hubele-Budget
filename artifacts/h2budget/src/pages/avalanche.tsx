// ⭐ STAGE 6 — THE ONE DEBT PAGE (`/debt`). Three parts, one page: Debt paid off,
// Pay this Friday, and the Payoff order (every debt, in the avalanche's order).
// `/avalanche` and `/debts` land here. A debt opens in place (its month-by-month
// schedule and its actions); nothing opens a new route.
//
// Every figure is an existing one: the percent from the spine, the Friday amount
// from the weekly plan, the order, the daily cost and the payoff month from the
// shared simulator the page always ran (`usePayoffPlan`). Nothing is computed
// anew. The payoff order is highest interest first, always: there is no order
// choice on screen, in the settings or in the API (the smallest-balance option
// was removed at Stage 11).

import { Collapse } from "@/components/collapse";
import { Fragment, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearch } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  useCreateDebt,
  useUpdateDebt,
  useDeleteDebt,
  useUpdateAvalancheSettings,
  useSyncDebtMinimums,
  useCreateDebtPayment,
  useListCategories,
  useGetSettings,
  getListDebtsQueryKey,
  getGetAvalancheSettingsQueryKey,
  getGetAvalancheExtraQueryKey,
  getGetBillsSummaryQueryKey,
} from "@workspace/api-client-react";
import type { Debt } from "@workspace/api-client-react";
import { invalidateForecastFamily } from "@/lib/invalidateForecast";
import { PageSkeleton } from "@/components/page-skeleton";
import { WhenLoaded, lazyWithPreload } from "@/lib/lazyWithPreload";
import { importDebtPicture } from "@/lib/routePrefetch";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { DebtPlaidActions, DebtLastSynced, DebtPlaidSource, DebtReauthBanner, DebtsLoadFailed } from "@/components/debt-plaid-link";
import { Stat, Field, btn, btnSecondary, btnLink, btnLinkDanger, input, th, td, tdNum, emptyNote, Card, ChoiceChips, Chip, GrowFill, cents, whole, table } from "@/ui";
import { cn } from "@/lib/utils";
import { householdToday } from "@/lib/householdDay";
import {
  dailyInterest,
  fmtMoney,
  fmtMonth,
  fmtPct,
  interestIfMinOnly,
  monthsIfMinOnly,
} from "@/lib/avalanche";
import { finishOrder, isoDayNumber } from "@workspace/avalanche-core";
import { debtToSim, effectiveDebtBalance } from "@/lib/debtBalance";
import { DebtPendingHint } from "@/components/debt-pending-hint";
import { Trash2, Plus, RefreshCw, X, ClipboardPaste } from "lucide-react";
import { DebtPaidOffCard, monthOfIso } from "./debt/DebtPaidOffCard";
import { PayThisFridayCard, usePayThisFriday } from "./debt/PayThisFriday";
import { monthlyPayPieces } from "@/lib/clickIn/debt";
import { PlanSettings } from "./debt/PlanSettings";
import { usePayoffPlan, MANUAL_EXTRA_CAP } from "./debt/usePayoffPlan";
import { useClosedDebts } from "./debt/closedDebts";
import { useCardNames } from "@/hooks/use-card-names";
import { Skeleton } from "@/components/ui/skeleton";

// The Picture (Mountain / Race) is its own lazy chunk: it never rides on the landing graph.
// (PERF) Loaded with the page's own chunk (routePrefetch.importAvalanche), so its frame is never an empty box.
const PicturePanel = lazyWithPreload(importDebtPicture);

type Filter = "open" | "paid" | "archived";
const PAID_OFF_EPSILON = 0.005;
const STALE_DAYS = 7;

/** A plan chip that opens the plan settings (not a fact, so it is a button). */
function ChipButton({ children, open, onClick, testId }: { children: React.ReactNode; open: boolean; onClick: () => void; testId?: string }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onClick}
      data-testid={testId}
      className="press fig inline-flex items-center whitespace-nowrap rounded-full bg-chip-bg px-3 py-1 text-micro font-medium text-foreground hover:bg-chrome-press"
    >
      {children}
    </button>
  );
}

/** "synced 37 d ago" in orange when a linked debt has not synced for a week, or "sync failing". Blank when fresh. */
function staleWords(d: Debt): string | null {
  if (!d.plaidAccountId) return null;
  if (d.plaidLastSyncError) return "sync failing";
  // (F1 item 4) A bank-linked card's balance is the bank's figure, read at the liability's own time.
  const syncedAt = d.liabilityAsOf ?? d.plaidLastSyncedAt;
  if (!syncedAt) return null;
  const days = Math.floor((Date.now() - new Date(syncedAt).getTime()) / 86400000);
  return Number.isFinite(days) && days >= STALE_DAYS ? `synced ${days} d ago` : null;
}

/** A value the debt does not have yet is blank, never zero. */
function isBlank(v: string | null | undefined): boolean {
  return v == null || v === "" || !Number.isFinite(Number(v));
}

export default function AvalanchePage() {
  const [manualExtraDraft, setManualExtraDraft] = useState<number | null>(null);
  const plan = usePayoffPlan(manualExtraDraft);
  const { debts, settings, resolvedExtra, sim, activeDebts, payoffOrder, killById, planTargets, planTargetIds, extra, manualExtra, totalBalance } = plan;
  const fri = usePayThisFriday();
  const closed = useClosedDebts(debts);
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: categories } = useListCategories();
  const { data: appSettings } = useGetSettings();
  const cardNames = useCardNames();

  const invalidateForecast = () => invalidateForecastFamily(qc);

  const updateSettings = useUpdateAvalancheSettings({
    mutation: {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: getGetAvalancheSettingsQueryKey() });
        qc.invalidateQueries({ queryKey: getGetAvalancheExtraQueryKey() });
        // The slider amount also drives the synthetic "Avalanche extra payment" row on Bills + Forecast.
        qc.invalidateQueries({ queryKey: getGetBillsSummaryQueryKey() });
        // ⚠️ The FAMILY, not just the bundle: the cash signal is in it (see git history of this line).
        invalidateForecast();
        // The commit also writes the current month's "Avalanche payment" budget line on the server.
        qc.invalidateQueries({
          predicate: (q) => {
            const first = q.queryKey[0];
            return typeof first === "string" && first.startsWith("/api/budget/months/");
          },
        });
      },
    },
  });
  const createPayment = useCreateDebtPayment({
    mutation: {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: getListDebtsQueryKey() });
        qc.invalidateQueries({ queryKey: getGetAvalancheExtraQueryKey() });
        invalidateForecast();
      },
    },
  });
  const debtWrite = {
    mutation: {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: getListDebtsQueryKey() });
        invalidateForecast();
      },
    },
  };
  const createDebt = useCreateDebt(debtWrite);
  const updateDebt = useUpdateDebt(debtWrite);
  const deleteDebt = useDeleteDebt(debtWrite);
  const syncMinimums = useSyncDebtMinimums({
    mutation: {
      onSuccess: (res) => {
        qc.invalidateQueries({ queryKey: getListDebtsQueryKey() });
        invalidateForecast();
        const n = res?.updated?.length ?? 0;
        toast({
          title: n > 0 ? `Synced ${n} debt${n === 1 ? "" : "s"}` : "Already in sync",
          description: n > 0 ? res.updated.slice(0, 3).map((u) => `${u.name}: $${u.oldMin} → $${u.newMin}`).join("\n") : undefined,
        });
      },
    },
  });

  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<Debt | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [paying, setPaying] = useState<Debt | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [killedBanner, setKilledBanner] = useState<{ id: string; name: string } | null>(null);
  const rowRefs = useRef<Map<string, HTMLTableRowElement | null>>(new Map());

  const search = useSearch();
  const focusDebtId = useMemo(() => new URLSearchParams(search).get("focus"), [search]);
  const initialFilter: Filter = useMemo(
    () => (new URLSearchParams(search).get("tab") === "archived" ? "archived" : "open"),
    [search],
  );
  const [filter, setFilter] = useState<Filter>(initialFilter);
  useEffect(() => setFilter(initialFilter), [initialFilter]);

  // A link that names a debt (`?focus=<id>`) opens it in place and scrolls to it.
  useEffect(() => {
    if (!focusDebtId || plan.isLoading) return;
    setFilter("open");
    setOpenId(focusDebtId);
    const t = setTimeout(() => rowRefs.current.get(focusDebtId)?.scrollIntoView({ behavior: "smooth", block: "center" }), 80);
    return () => clearTimeout(t);
  }, [focusDebtId, plan.isLoading]);

  const liveManualExtra = manualExtraDraft ?? manualExtra;
  useEffect(() => setManualExtraDraft(null), [manualExtra]);

  const weeklyOn = settings?.extraCadence === "weekly";
  // A weekly household's payoff days are the server's (`/avalanche/weekly`: each debt's payoff day and the
  // debt-free day), so the order, the Gone column and the debt-free chip all read one plan. Monthly: the simulator's.
  const serverPayoff = useMemo(
    () => (weeklyOn && fri.payoffs ? new Map(fri.payoffs.map((p) => [p.debtId, p.date])) : null),
    [weeklyOn, fri.payoffs],
  );
  const openDebts = useMemo(() => {
    const open = payoffOrder.filter((d) => d.balance > PAID_OFF_EPSILON);
    if (!serverPayoff) return open;
    // The one rule (`finishOrder`), fed the server's payoff days: the picture reads the same days.
    const rows = new Map((debts ?? []).map((r) => [r.id, r] as const));
    return finishOrder(
      open.map((d) => ({ ...d, name: rows.get(d.id) ? cardNames.debtName(rows.get(d.id)!) : d.name })),
      (d) => {
        const day = serverPayoff.get(d.id);
        return day ? isoDayNumber(day) : null;
      },
    ).map((d) => open.find((x) => x.id === d.id)!);
  }, [payoffOrder, serverPayoff, debts, cardNames]);
  // "Now": the debt(s) this week's payment goes to (weekly), else this month's targets.
  const nowIds = useMemo(() => {
    if (weeklyOn && fri.week) {
      const ids = fri.week.targets.map((t) => t.debtId);
      if (ids.length === 0 && fri.week.nextTarget) ids.push(fri.week.nextTarget.debtId);
      if (ids.length > 0) return new Set(ids);
    }
    return planTargetIds;
  }, [weeklyOn, fri.week, planTargetIds]);
  const debtById = useMemo(() => new Map((debts ?? []).map((d) => [d.id, d])), [debts]);
  const maxBalance = Math.max(0, ...openDebts.map((d) => d.balance));
  const totalMin = openDebts.reduce((s, d) => s + d.minPayment, 0);
  const totalDaily = openDebts.reduce((s, d) => s + dailyInterest(d), 0);

  const drillDebt = openId ? debtById.get(openId) ?? null : null;
  const drillSchedule = useMemo(() => {
    if (!openId) return [];
    return sim.months
      .map((m) => {
        const snap = m.perDebt.find((p) => p.id === openId);
        if (!snap || snap.startBalance <= 0) return null;
        return {
          date: m.date,
          startBalance: snap.startBalance,
          interest: snap.interest,
          minPaid: snap.minPaid,
          extraPaid: snap.extraPaid,
          endBalance: snap.endBalance,
          paidOff: snap.paidOffThisMonth,
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);
  }, [sim, openId]);

  // Stale-while-revalidate: skeleton only on a genuine cold load.
  if (plan.isLoading && !debts) return <PageSkeleton />;
  // A failed read is not "0 debts".
  if (plan.isError && !debts) {
    return (
      <div className="space-y-4">
        <DebtsLoadFailed onRetry={() => void plan.refetch()} />
      </div>
    );
  }

  const handleSave = async (id: string, patch: Partial<Debt>) => {
    try {
      await updateDebt.mutateAsync({ id, data: patch });
    } catch (e) {
      toast({ title: "Couldn't save", description: (e as Error).message, variant: "destructive" });
    }
  };

  const primary = planTargets[0] ?? null;
  const primaryDebt = primary ? debtById.get(primary.id) ?? null : null;
  const monthlyAmount =
    planTargets.length > 1 ? planTargets.reduce((sum, t) => sum + t.minPayment + t.extraForTarget, 0) : (primary?.minPayment ?? 0) + extra;
  const monthly =
    primary && primaryDebt
      ? {
          amount: monthlyAmount,
          debtWords: planTargets.map((t) => cardNames.savedName(t.name)).join(" + "),
          // ⭐ Click-in 2b: the amount above is these minimums and extras added up (the same formula, one piece each).
          pieces: monthlyPayPieces(planTargets, extra, cardNames.savedName, monthlyAmount),
          apr: isBlank(primaryDebt.apr) ? null : fmtPct(Number(primaryDebt.apr)),
          pays: planTargets.flatMap((t) => {
            const dbt = debtById.get(t.id);
            return dbt ? [{ id: t.id, name: cardNames.debtName(dbt), onPay: () => setPaying(dbt) }] : [];
          }),
        }
      : null;

  const counts = { open: openDebts.length, paid: closed.paidOff.length, archived: closed.archived.length };

  return (
    <div className="space-y-4">
      <DebtReauthBanner debts={debts} />

      {killedBanner && (
        <Card>
          <div className="flex items-center gap-3">
            <Chip tone="good">Paid off</Chip>
            <span className="font-medium text-foreground">{killedBanner.name}</span>
            <button type="button" className={cn(btnLink, "ml-auto")} onClick={() => setKilledBanner(null)} aria-label="Dismiss">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <DebtPaidOffCard hero draftManualExtra={manualExtraDraft} />
        <PayThisFridayCard
          monthly={monthly}
          chips={
            <>
              <Chip>Avalanche</Chip>
              <ChipButton open={showSettings} onClick={() => setShowSettings((v) => !v)} testId="chip-pay-day">
                {weeklyOn ? `${fri.dayWord}s` : "Monthly"}
              </ChipButton>
              <ChipButton open={showSettings} onClick={() => setShowSettings((v) => !v)} testId="chip-extra">
                Extra {whole(extra)} a month ▾
              </ChipButton>
            </>
          }
          below={
            <Collapse open={showSettings}>
              <PlanSettings
                settings={settings}
                resolvedExtra={resolvedExtra}
                categories={categories}
                extra={extra}
                liveManualExtra={liveManualExtra}
                onDraft={setManualExtraDraft}
                onUpdate={(data) => updateSettings.mutate({ data })}
                saving={updateSettings.isPending}
              />
            </Collapse>
          }
        />
      </div>

      {settings && openDebts.length > 0 ? (
        <Suspense fallback={<Skeleton className="h-[568px] w-full rounded-card" />}>
          <WhenLoaded importer={importDebtPicture} fallback={<Skeleton className="h-[568px] w-full rounded-card" />}>
            <PicturePanel draftManualExtra={manualExtraDraft} />
          </WhenLoaded>
        </Suspense>
      ) : null}

      <Card bare data-testid="payoff-order">
        <div className="flex flex-wrap items-center gap-3 px-5 pb-3 pt-5 md:px-6">
          <h2 className="text-title font-medium text-foreground">Payoff order</h2>
          <ChoiceChips<Filter>
            ariaLabel="Which debts"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "open", label: `Open ${counts.open}` },
              { value: "paid", label: `Paid off ${counts.paid}` },
              { value: "archived", label: `Archived ${counts.archived}` },
            ]}
          />
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={cn(btnSecondary, "inline-flex items-center gap-1.5")}
              onClick={() => syncMinimums.mutate()}
              disabled={syncMinimums.isPending}
              title="Sync minimums from recent payments"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", syncMinimums.isPending && "animate-spin")} />
              Sync minimums
            </button>
            <button
              type="button"
              className={cn(btnSecondary, "inline-flex items-center gap-1.5")}
              onClick={() => setAddOpen(true)}
              aria-label="Paste debts"
              title="Paste debts"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
            </button>
            <button type="button" className={cn(btn, "inline-flex items-center gap-1.5")} onClick={() => setAddOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Add debt
            </button>
          </div>
        </div>

        {filter === "open" ? (
          <div className="overflow-x-auto px-5 pb-4 md:px-6">
            <table className={cn(table, "min-w-[760px] max-sm:block max-sm:min-w-0")}>
              <thead className="max-sm:sr-only">
                <tr>
                  <th className={th}>#</th>
                  <th className={th}>Debt</th>
                  <th className={cn(th, "text-right")}>APR</th>
                  <th className={th}>
                    <span className="sr-only">Balance bar</span>
                  </th>
                  <th className={cn(th, "text-right")}>Balance</th>
                  <th className={cn(th, "text-right")}>Minimum</th>
                  <th className={cn(th, "text-right")}>Due</th>
                  <th className={cn(th, "text-right")}>A day</th>
                  <th className={cn(th, "text-right")}>Gone</th>
                </tr>
              </thead>
              <tbody className="max-sm:block">
                {openDebts.length === 0 && (
                  <tr className="max-sm:block">
                    <td colSpan={9} className={cn(emptyNote, "max-sm:block")}>
                      No open debts
                    </td>
                  </tr>
                )}
                {openDebts.map((d, i) => {
                  const dbt = debtById.get(d.id);
                  if (!dbt) return null;
                  const isNow = nowIds.has(d.id);
                  const isOpen = openId === d.id;
                  const k = killById.get(d.id);
                  const stale = staleWords(dbt);
                  const days = daysUntilDue(dbt.dueDay ?? null);
                  const minBlank = isBlank(dbt.minPayment) || d.minPayment <= 0;
                  return (
                    <Fragment key={d.id}>
                      <tr
                        ref={(el) => {
                          rowRefs.current.set(d.id, el);
                        }}
                        data-testid={`row-debt-${d.id}`}
                        aria-expanded={isOpen}
                        className={cn("cursor-pointer transition-colors duration-[--dur-soft] hover:bg-chrome-hover", isNow && "bg-brand-tint", DEBT_ROW_PHONE)}
                        onClick={() => setOpenId(isOpen ? null : d.id)}
                      >
                        <td className={cn(td, "text-secondary-ink", PHONE_CELL, "max-sm:order-1 max-sm:col-span-1")}>{i + 1}</td>
                        <td className={cn(td, isNow && "font-medium", PHONE_CELL, "max-sm:order-1 max-sm:col-span-6")}>
                          <div className="flex min-w-[9.5rem] flex-wrap items-center gap-2 sm:min-w-0">
                            <span className="truncate" title={dbt ? cardNames.debtName(dbt) : d.name}>
                              {dbt ? cardNames.debtName(dbt) : d.name}
                            </span>
                            {isNow ? (
                              <span className="inline-flex rounded-full bg-choice-on-bg px-2.5 py-0.5 text-micro font-medium text-choice-on-ink" data-testid="chip-now">
                                Now
                              </span>
                            ) : null}
                            {stale ? <Chip tone="bad">{stale}</Chip> : null}
                          </div>
                        </td>
                        <td className={cn(tdNum, PHONE_CELL, "max-sm:order-3 max-sm:col-span-2", PHONE_LABEL)} data-label="APR">{isBlank(dbt.apr) ? "—" : fmtPct(d.apr)}</td>
                        <td className={cn(td, "w-[22%] min-w-[110px]", PHONE_CELL, "max-sm:order-2 max-sm:col-span-10 max-sm:min-w-0 max-sm:w-auto")} aria-hidden>
                          <span className="block h-1.5 rounded-full bg-track">
                            <GrowFill pct={maxBalance > 0 ? Math.max(1, (d.balance / maxBalance) * 100) : 0} index={i} className={isNow ? "bg-bad" : "bg-brand-fill"} />
                          </span>
                        </td>
                        <td className={cn(tdNum, PHONE_CELL, "max-sm:order-1 max-sm:col-span-3 max-sm:!text-right")}>
                          <div className="font-medium">{cents(d.balance)}</div>
                          {/* The balance already nets tagged payments the creditor has not reported; the hint shows the delta. */}
                          <DebtPendingHint debt={dbt} fmt={cents} />
                        </td>
                        <td className={cn(tdNum, minBlank && "text-bad-ink font-medium", PHONE_CELL, "max-sm:order-3 max-sm:col-span-2", PHONE_LABEL)} data-label="Minimum">{minBlank ? "—" : cents(d.minPayment)}</td>
                        <td className={cn(tdNum, PHONE_CELL, "max-sm:order-3 max-sm:col-span-2", PHONE_LABEL)} data-label="Due">{days == null ? "—" : `${days} d`}</td>
                        <td className={cn(tdNum, "text-secondary-ink", PHONE_CELL, "max-sm:order-3 max-sm:col-span-2", PHONE_LABEL)} data-label="A day">{cents(dailyInterest(d))}</td>
                        <td className={cn(tdNum, "whitespace-nowrap font-medium", PHONE_CELL, "max-sm:order-3 max-sm:col-span-2", PHONE_LABEL)} data-label="Gone">
                          {serverPayoff ? (serverPayoff.get(d.id) ? monthOfIso(serverPayoff.get(d.id)!) : "—") : k ? fmtMonth(k.date) : "—"}
                        </td>
                      </tr>
                      {isOpen && drillDebt ? (
                        <tr data-testid={`detail-debt-${d.id}`} className="max-sm:block">
                          <td colSpan={9} className="border-b border-brand-line bg-chrome-hover p-4 max-sm:block">
                            <DebtDetail
                              debt={drillDebt}
                              schedule={drillSchedule}
                              onPay={() => setPaying(drillDebt)}
                              onEdit={() => setEditing(drillDebt)}
                              onArchive={() => handleSave(drillDebt.id, { status: "archived" }).then(() => setOpenId(null))}
                              onClose={() => setOpenId(null)}
                            />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
              {openDebts.length > 0 && (
                <tfoot className="max-sm:block">
                  <tr className="font-medium max-sm:grid max-sm:grid-cols-10 max-sm:items-end max-sm:gap-x-2 max-sm:gap-y-2 max-sm:px-1 max-sm:pt-3">
                    <td className={cn(td, "max-sm:hidden")} />
                    <td className={cn(td, PHONE_CELL, "max-sm:order-1 max-sm:col-span-7")}>
                      {openDebts.length} {openDebts.length === 1 ? "debt" : "debts"}
                    </td>
                    <td className={cn(td, "max-sm:hidden")} />
                    <td className={cn(td, "max-sm:hidden")} />
                    <td className={cn(tdNum, PHONE_CELL, "max-sm:order-1 max-sm:col-span-3 max-sm:!text-right")}>{cents(totalBalance)}</td>
                    <td className={cn(tdNum, PHONE_CELL, "max-sm:order-3 max-sm:col-span-2 max-sm:col-start-3 max-sm:!text-left", PHONE_LABEL)} data-label="Minimum">{cents(totalMin)}</td>
                    <td className={cn(td, "max-sm:hidden")} />
                    <td className={cn(tdNum, PHONE_CELL, "max-sm:order-3 max-sm:col-span-2 max-sm:col-start-7 max-sm:!text-left", PHONE_LABEL)} data-label="A day">{cents(totalDaily)}</td>
                    <td className={cn(tdNum, "whitespace-nowrap", PHONE_CELL, "max-sm:order-3 max-sm:col-span-2 max-sm:col-start-9 max-sm:!text-left", PHONE_LABEL)} data-label="Gone">
                      {serverPayoff
                        ? fri.debtFreeDate
                          ? monthOfIso(fri.debtFreeDate)
                          : "—"
                        : sim.ranOutOfTime || !sim.debtFreeDate
                          ? "—"
                          : fmtMonth(sim.debtFreeDate)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        ) : (
          <ClosedList
            debts={filter === "paid" ? closed.paidOff : closed.archived}
            closed={closed}
            kind={filter}
            onRestore={(id) => handleSave(id, { status: "active" })}
          />
        )}
      </Card>

      {/* Add dialog */}
      <DebtDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        title="Add debt"
        onSubmit={async (data) => {
          await createDebt.mutateAsync({ data });
          setAddOpen(false);
          toast({ title: "Debt added" });
        }}
      />

      {/* Edit dialog (Archive and Delete live here) */}
      <DebtDialog
        open={!!editing}
        onOpenChange={(o) => !o && setEditing(null)}
        title={`Edit ${editing?.name ?? "debt"}`}
        initial={editing ?? undefined}
        onArchive={
          editing
            ? async () => {
                await handleSave(editing.id, { status: "archived" });
                setEditing(null);
                toast({ title: "Archived" });
              }
            : undefined
        }
        onDelete={
          editing
            ? async () => {
                if (!confirm(`Delete "${editing.name}"? This can't be undone.`)) return;
                await deleteDebt.mutateAsync({ id: editing.id });
                setEditing(null);
                toast({ title: "Debt deleted" });
              }
            : undefined
        }
        onSubmit={async (data) => {
          if (!editing) return;
          await updateDebt.mutateAsync({ id: editing.id, data });
          setEditing(null);
          toast({ title: "Saved" });
        }}
      />

      {/* Pay dialog */}
      <PayDialog
        open={!!paying}
        onOpenChange={(o) => !o && setPaying(null)}
        debt={paying}
        isTarget={paying ? planTargetIds.has(paying.id) : false}
        suggestedExtra={paying ? (planTargets.length > 1 ? planTargets.find((t) => t.id === paying.id)?.extraForTarget ?? 0 : extra) : 0}
        defaultAccount={appSettings?.primaryAccount ?? ""}
        submitting={createPayment.isPending}
        onSubmit={async (data) => {
          if (!paying) return;
          try {
            const payingDebt = paying;
            const result = await createPayment.mutateAsync({ id: payingDebt.id, data });
            setPaying(null);
            if (result?.killed) {
              setKilledBanner({ id: payingDebt.id, name: payingDebt.name });
              toast({ title: `${payingDebt.name} is paid off`, description: "Archived. The next target is set." });
            } else {
              toast({ title: "Payment recorded" });
            }
          } catch (e) {
            toast({ title: "Couldn't record payment", description: (e as Error).message, variant: "destructive" });
          }
        }}
      />
    </div>
  );
}

/** One debt, opened in place: what it costs, its month-by-month schedule, and what you can do to it. */
function DebtDetail({
  debt,
  schedule,
  onPay,
  onEdit,
  onArchive,
  onClose,
}: {
  debt: Debt;
  schedule: Array<{ date: Date; startBalance: number; interest: number; minPaid: number; extraPaid: number; endBalance: number; paidOff: boolean }>;
  onPay: () => void;
  onEdit: () => void;
  onArchive: () => void;
  onClose: () => void;
}) {
  const cardNames = useCardNames();
  const sim = debtToSim(debt);
  const minOnly = monthsIfMinOnly(sim);
  const minInterest = interestIfMinOnly(sim);
  return (
    <div className="sticky left-0 w-[calc(100vw-4.5rem)] max-w-full space-y-3 md:w-auto" onClick={(e) => e.stopPropagation()}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-2 text-title font-medium text-foreground">{cardNames.debtName(debt)}</h3>
        <button type="button" className={btn} onClick={onPay} data-testid="btn-pay-debt">
          Pay
        </button>
        <button type="button" className={btnSecondary} onClick={onEdit} data-testid="btn-edit-debt">
          Edit
        </button>
        <DebtPlaidActions debt={debt} onEdit={onEdit} hideRefresh />
        <button type="button" className={btnSecondary} onClick={onArchive} data-testid="btn-archive-debt">
          Archive
        </button>
        <button type="button" className={cn(btnLink, "ml-auto")} onClick={onClose} aria-label="Close">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-micro text-secondary-ink">
        {debt.type ? <span className="capitalize">{debt.type.replace(/_/g, " ")}</span> : null}
        <DebtPlaidSource debt={debt} />
        <DebtLastSynced debt={debt} />
      </div>
      <div className="flex flex-wrap gap-3">
        <Stat label="Min only" value={minOnly === null ? "Never" : `${minOnly} mo`} />
        <Stat label="Min-only interest" value={minInterest === null ? "—" : cents(minInterest)} tone="bad" />
        <Stat label="A day" value={cents(dailyInterest(sim))} />
      </div>
      {/* The schedule is part of the page, never a box that scrolls on its own. On a phone each month is two short lines
          (month and end balance; then start, interest, min, extra under their small labels) so nothing needs sideways room. */}
      <div className="border-t border-brand-line" data-testid="debt-schedule">
        <table className={cn(table, "max-sm:block")}>
          <thead className="max-sm:sr-only">
            <tr>
              <th className={th}>Month</th>
              <th className={cn(th, "text-right")}>Start</th>
              <th className={cn(th, "text-right")}>Interest</th>
              <th className={cn(th, "text-right")}>Min</th>
              <th className={cn(th, "text-right")}>Extra</th>
              <th className={cn(th, "text-right")}>End</th>
            </tr>
          </thead>
          <tbody className="max-sm:block">
            {schedule.map((r, i) => (
              <tr key={i} className={cn(r.paidOff && "font-medium", "max-sm:grid max-sm:grid-cols-4 max-sm:gap-x-2 max-sm:gap-y-1 max-sm:border-b max-sm:border-brand-line max-sm:py-2.5")}>
                <td className={cn(td, "whitespace-nowrap", PHONE_CELL, "max-sm:order-1 max-sm:col-span-2")}>{fmtMonth(r.date)}</td>
                <td className={cn(tdNum, PHONE_CELL, "max-sm:order-3", PHONE_LABEL)} data-label="Start">{cents(r.startBalance)}</td>
                <td className={cn(tdNum, PHONE_CELL, "max-sm:order-3", PHONE_LABEL)} data-label="Interest">{cents(r.interest)}</td>
                <td className={cn(tdNum, PHONE_CELL, "max-sm:order-3", PHONE_LABEL)} data-label="Min">{cents(r.minPaid)}</td>
                <td className={cn(tdNum, PHONE_CELL, "max-sm:order-3", PHONE_LABEL)} data-label="Extra">{cents(r.extraPaid)}</td>
                <td className={cn(tdNum, PHONE_CELL, "max-sm:order-2 max-sm:col-span-2 max-sm:!text-right")}>{r.paidOff ? cents(0) : cents(r.endBalance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Phone: a schedule cell is a plain block with no padding or hairline of its own (the row draws the hairline). */
const PHONE_CELL = "max-sm:block max-sm:border-0 max-sm:!p-0 max-sm:text-left";
/** Phone: one payoff-order row is a short card: number, debt and balance; the bar; then APR, Minimum, Due, A day, Gone under their small labels. */
const DEBT_ROW_PHONE = "max-sm:grid max-sm:grid-cols-10 max-sm:items-center max-sm:gap-x-2 max-sm:gap-y-2 max-sm:border-b max-sm:border-brand-line max-sm:px-1 max-sm:py-3";
/** Phone: the small label above a figure, from its `data-label`. */
const PHONE_LABEL = "max-sm:before:block max-sm:before:text-micro max-sm:before:font-normal max-sm:before:text-secondary-ink max-sm:before:content-[attr(data-label)]";

/** Paid off / Archived: the old Debts page's rows, in the same table style. */
export function ClosedList({
  debts,
  closed,
  kind,
  onRestore,
}: {
  debts: Debt[];
  closed: ReturnType<typeof useClosedDebts>;
  kind: Filter;
  onRestore: (id: string) => void;
}) {
  const cardNames = useCardNames();
  return (
    <div className="overflow-x-auto px-5 pb-4 md:px-6">
      <table className={cn(table, "min-w-[560px]")}>
        <thead>
          <tr>
            <th className={th}>Debt</th>
            <th className={cn(th, "text-right")}>APR</th>
            <th className={cn(th, "text-right")}>Balance</th>
            <th className={cn(th, "text-right")}>{kind === "paid" ? "Paid off" : ""}</th>
            <th className={th}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {debts.length === 0 && (
            <tr>
              <td colSpan={5} className={emptyNote} data-testid="text-debts-empty-state">
                None
              </td>
            </tr>
          )}
          {debts.map((d) => {
            const archived = d.status !== "active";
            return (
              <tr key={d.id} data-testid={kind === "paid" ? "debt-card-paid-off" : "debt-card-archived"} data-debt-id={d.id}>
                <td className={td}>{cardNames.debtName(d)}</td>
                <td className={cn(tdNum, "text-secondary-ink")}>{isBlank(d.apr) ? "—" : fmtPct(Number(d.apr))}</td>
                <td className={tdNum}>{kind === "paid" ? cents(0) : closed.words(d) == null ? "" : cents(effectiveDebtBalance(d))}</td>
                <td className={cn(td, "text-right text-secondary-ink")} data-testid="debt-card-paid-off-month" data-debt-id={d.id}>
                  {kind === "paid" ? (closed.killLabel(d.id) ?? "") : ""}
                </td>
                <td className={cn(td, "text-right")}>
                  {archived ? (
                    <button type="button" className={btnLink} onClick={() => onRestore(d.id)}>
                      Restore
                    </button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function DebtDialog({
  open,
  onOpenChange,
  title,
  initial,
  onSubmit,
  onArchive,
  onDelete,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  initial?: Debt;
  onSubmit: (data: {
    name: string;
    apr: string;
    balance: string;
    minPayment: string;
    type?: string | null;
    dueDay?: number | null;
    notes?: string | null;
    status?: string;
    payFirst?: boolean;
  }) => Promise<void>;
  onArchive?: () => void | Promise<void>;
  onDelete?: () => void | Promise<void>;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [aprPct, setAprPct] = useState(
    initial ? (Number(initial.apr) * 100).toString() : "0",
  );
  const [balance, setBalance] = useState(initial?.balance ?? "0");
  const [minPayment, setMinPayment] = useState(initial?.minPayment ?? "0");
  const [type, setType] = useState(initial?.type ?? "");
  const [dueDay, setDueDay] = useState(initial?.dueDay?.toString() ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [payFirst, setPayFirst] = useState(initial?.payFirst === true);
  const [submitting, setSubmitting] = useState(false);

  // Reset on open
  useMemo(() => {
    if (open && initial) {
      setName(initial.name);
      setAprPct((Number(initial.apr) * 100).toString());
      setBalance(initial.balance);
      setMinPayment(initial.minPayment);
      setType(initial.type ?? "");
      setDueDay(initial.dueDay?.toString() ?? "");
      setNotes(initial.notes ?? "");
      setPayFirst(initial.payFirst === true);
    } else if (open && !initial) {
      setName("");
      setAprPct("0");
      setBalance("0");
      setMinPayment("0");
      setType("");
      setDueDay("");
      setNotes("");
      setPayFirst(false);
    }
  }, [open, initial]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {initial?.plaidAccountId ? (
          <p className="rounded-control bg-bad-bg px-3 py-2 text-micro text-neutral-600 ring-1 ring-bad/25">
            Linked to Plaid. Editing balance, APR or minimum switches that field
            to a manual override and stops auto-syncing it.
          </p>
        ) : null}
        <div>
          <Field label="Creditor">
            <input className={input} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="APR (%)">
              <input
                className={input}
                type="number"
                step="0.01"
                value={aprPct}
                onChange={(e) => setAprPct(e.target.value)}
              />
            </Field>
            <Field label="Type">
              <input
                className={input}
                value={type}
                placeholder="card, loan, …"
                onChange={(e) => setType(e.target.value)}
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Balance ($)">
              <input
                className={input}
                type="number"
                step="0.01"
                value={balance}
                onChange={(e) => setBalance(e.target.value)}
              />
            </Field>
            <Field label="Min payment ($)">
              <input
                className={input}
                type="number"
                step="0.01"
                value={minPayment}
                onChange={(e) => setMinPayment(e.target.value)}
              />
            </Field>
          </div>
          <Field label="Due day (1-31)">
            <input
              className={input}
              type="number"
              min="1"
              max="31"
              value={dueDay}
              onChange={(e) => setDueDay(e.target.value)}
            />
          </Field>
          <Field label="Notes">
            <input className={input} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={payFirst} onChange={(e) => setPayFirst(e.target.checked)} data-testid="debt-pay-first" />
            Pay first
          </label>
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          <div className="flex gap-2">
            {onArchive && (
              <button type="button" className={btnLink} onClick={onArchive}>
                Archive
              </button>
            )}
            {onDelete && (
              <button type="button" className={btnLinkDanger} onClick={onDelete} aria-label="Delete debt">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button type="button" className={btnSecondary} onClick={() => onOpenChange(false)}>
              Cancel
            </button>
            <button
              type="button"
              className={btn}
              disabled={!name || submitting}
              onClick={async () => {
                setSubmitting(true);
                try {
                  const aprNum = Number(aprPct) / 100;
                  await onSubmit({
                    name: name.trim(),
                    apr: aprNum.toFixed(4),
                    balance: Number(balance || 0).toFixed(2),
                    minPayment: Number(minPayment || 0).toFixed(2),
                    type: type.trim() || null,
                    dueDay: dueDay ? Number(dueDay) : null,
                    notes: notes.trim() || null,
                    // Only sent when it changed, so an edit that leaves it alone writes what it always wrote.
                    ...(payFirst !== (initial?.payFirst === true) ? { payFirst } : {}),
                  });
                } finally {
                  setSubmitting(false);
                }
              }}
            >
              Save
            </button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function daysUntilDue(dueDay: number | null): number | null {
  if (!dueDay || dueDay < 1 || dueDay > 31) return null;
  const today = new Date();
  const y = today.getFullYear();
  const m = today.getMonth();
  const lastDayThisMonth = new Date(y, m + 1, 0).getDate();
  const lastDayNextMonth = new Date(y, m + 2, 0).getDate();
  const todayD = today.getDate();
  let target: Date;
  if (dueDay >= todayD) {
    target = new Date(y, m, Math.min(dueDay, lastDayThisMonth));
  } else {
    target = new Date(y, m + 1, Math.min(dueDay, lastDayNextMonth));
  }
  const ms = target.setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0);
  return Math.round(ms / 86400000);
}


function PayDialog({
  open,
  onOpenChange,
  debt,
  isTarget,
  suggestedExtra,
  defaultAccount,
  submitting,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  debt: Debt | null;
  isTarget: boolean;
  suggestedExtra: number;
  defaultAccount: string;
  submitting: boolean;
  onSubmit: (data: {
    amount: string;
    occurredOn: string;
    account?: string | null;
    notes?: string | null;
  }) => Promise<void>;
}) {
  const min = debt ? Number(debt.minPayment) : 0;
  const recommendedTopUp = isTarget ? suggestedExtra : 0;
  const [payExtra, setPayExtra] = useState(false);
  const [amount, setAmount] = useState((min + (isTarget ? suggestedExtra : 0)).toFixed(2));
  // Defaults to the household's today (America/Chicago). The UTC date is
  // already tomorrow after 7pm Central, which would record the payment a day late.
  const [occurredOn, setOccurredOn] = useState(() => householdToday());
  const [account, setAccount] = useState(defaultAccount);
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (open && debt) {
      const m = Number(debt.minPayment);
      const prefillExtra = isTarget && suggestedExtra > 0;
      setPayExtra(prefillExtra);
      setAmount((m + (prefillExtra ? suggestedExtra : 0)).toFixed(2));
      setOccurredOn(householdToday());
      setAccount(defaultAccount);
      setNotes("");
    }
  }, [open, debt, defaultAccount, isTarget, suggestedExtra]);

  const togglePayExtra = (next: boolean) => {
    setPayExtra(next);
    setAmount(((next ? min + recommendedTopUp : min) || 0).toFixed(2));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Pay {debt?.name ?? "debt"}</DialogTitle>
        </DialogHeader>
        <table className="w-full">
          <tbody>
            <tr>
              <td className={cn(td, "text-neutral-500")}>Current balance</td>
              {/* Same netted basis as the row this dialog was opened from —
                  it used to print the RAW balance, so the dialog contradicted
                  the table one click away from it. */}
              <td className={tdNum}>
                {debt ? fmtMoney(effectiveDebtBalance(debt)) : "—"}
                {debt ? <DebtPendingHint debt={debt} fmt={fmtMoney} /> : null}
              </td>
            </tr>
            <tr>
              <td className={cn(td, "text-neutral-500")}>Minimum</td>
              <td className={tdNum}>{fmtMoney(min)}</td>
            </tr>
            {isTarget && recommendedTopUp > 0 && (
              <tr>
                <td className={cn(td, "text-neutral-500")}>Avalanche top-up</td>
                <td className={cn(tdNum, "text-brand-navy")}>{fmtMoney(recommendedTopUp, { signed: true })}</td>
              </tr>
            )}
          </tbody>
        </table>
        <div>
          {isTarget && recommendedTopUp > 0 && (
            <label className="mb-3 flex items-center gap-2 text-body text-neutral-600">
              <input
                type="checkbox"
                checked={payExtra}
                onChange={(e) => togglePayExtra(e.target.checked)}
              />
              Pay extra ({fmtMoney(min + recommendedTopUp)})
            </label>
          )}
          <Field label="Amount ($)">
            <input
              className={input}
              type="number"
              step="0.01"
              min="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Date">
              <input
                className={input}
                type="date"
                value={occurredOn}
                onChange={(e) => setOccurredOn(e.target.value)}
              />
            </Field>
            <Field label="Account">
              <input
                className={input}
                value={account}
                placeholder="e.g. Checking"
                onChange={(e) => setAccount(e.target.value)}
              />
            </Field>
          </div>
          <Field label="Notes">
            <input className={input} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
        <DialogFooter>
          <button type="button" className={btnSecondary} onClick={() => onOpenChange(false)}>
            Cancel
          </button>
          <button
            type="button"
            className={btn}
            disabled={submitting || !amount || Number(amount) <= 0}
            onClick={() =>
              onSubmit({
                amount: Number(amount).toFixed(2),
                occurredOn,
                account: account.trim() || null,
                notes: notes.trim() || null,
              })
            }
          >
            Record payment
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
