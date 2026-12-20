import { FadeSwap } from "@/components/fade-swap";
import { swapTransition, swapUntilReady } from "@/lib/motion";
import { useCardNames } from "@/hooks/use-card-names";
import { cleanChargeName } from "@/lib/cleanChargeName";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearch, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  useGetBudgetMonth,
  useUpsertBudgetLine,
  useListCategories,
  useCreateCategory,
  useDeleteCategory,
  useUpdateCategory,
  useSeedDefaultBudget,
  usePinBudgetLine,
  usePinBudgetMonth,
  useListTransactions,
  useGetWeeklySplit,
  useUpdateTransaction,
  getBudgetMonth,
  getGetBudgetMonthQueryKey,
  getListCategoriesQueryKey,
  getListTransactionsQueryKey,
  type BudgetLineWithActual,
} from "@workspace/api-client-react";
import { useSwapDim } from "@/lib/motion-page";
import { QueryRefreshBanner } from "@/components/query-refresh-banner";
import { PageGrid } from "@/components/next";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { householdToday } from "@/lib/householdDay";
import { isCountedSpend, withoutPaymentTwins } from "@/lib/countedRows";
import { formatCurrency } from "@/lib/utils";
import {
  envelopeRow,
  envelopesFromLines,
  summarizeEnvelopes,
  weeklyCategoryIdsOf,
  type EnvelopeRow,
  type GroupTotals,
} from "@/lib/envelopeOver";
import { BigNumber, Card, ChoiceChips, Chip, GrowFill, Label, PlanBar, btnHeroSm, btnSecondarySm, btnSm, input as inputControl, whole } from "@/ui";
import { GhostDiv } from "@/components/ui/skeleton";
import { monthLastDay, monthProgress, monthWord, percentSpent } from "./budget/monthMath";
import { AllRow, FigInline, FoldRow, GroupCard, OverRow, type Fig } from "./budget/rows";
import { Clickable } from "@/components/details/Clickable";
import { useDetails } from "@/components/details/useDetails";
import type { RowsSource } from "@/components/details/types";
import { budgetRowsSource } from "@/components/details/clickInSources";
import { groupPlanSource, groupSpentSource, heroSource, incomeSource, lineSource, linePlanSource, overChipSource, overOfSource, paidSource } from "./budget/clickIn";
import { OpenRow } from "./budget/openRow";
import { BIGGEST_LIMIT, BUDGET_MIN_MONTH, biggestParams as biggestParamsOf } from "./budget/warm";
import { importBudgetPicture } from "@/lib/routePrefetch";
import { WhenLoaded, lazyWithPreload } from "@/lib/lazyWithPreload";
import { BiggestCharges, ByGroupCard, type BigCharge } from "./budget/sideCards";

const MIN_MONTH = BUDGET_MIN_MONTH;
/** The group a hand-made envelope is filed under (the server's name for it). */
const MY_BUDGET_GROUP = "My budget";
const BIGGEST_SHOWN = 7;
/** The debt card shows its biggest rows and folds the rest into one row (an open row is never folded; a debt row is never over). */
const DEBT_ROWS_SHOWN = 6;

/** ⭐ The Picture card (funnel, river, boxes, calendar): lazy, so none of it is on the landing path. */
// (PERF) Loaded WITH the page's own chunk (routePrefetch.importBudget): the frame is never an empty box waiting on it.
const PictureCard = lazyWithPreload(importBudgetPicture);

type View = "over" | "all";

function thisMonthStart(): string {
  return `${householdToday(new Date()).slice(0, 7)}-01`;
}

export default function BudgetPage() {
  const search = useSearch();
  const [, navigateRoot] = useLocation();
  const [currentMonth, setCurrentMonth] = useState(() => {
    const m = new URLSearchParams(search).get("month");
    if (m && /^\d{4}-\d{2}-01$/.test(m)) return m < MIN_MONTH ? MIN_MONTH : m;
    const tm = thisMonthStart();
    return tm < MIN_MONTH ? MIN_MONTH : tm;
  });
  const [view, setView] = useState<View>("over");
  const [openId, setOpenId] = useState<string | null>(null);
  // The row that is gliding shut (its details stay mounted until the close has played).
  const [closingId, setClosingId] = useState<string | null>(null);
  const [showEmpty, setShowEmpty] = useState<Record<string, boolean>>({});
  const [foldOpen, setFoldOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");

  useEffect(() => {
    const m = new URLSearchParams(search).get("month");
    if (m && /^\d{4}-\d{2}-01$/.test(m) && m !== currentMonth) setCurrentMonth(m);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  // The previous month stays on screen while the next loads (the QueryClient's keepPreviousData default).
  const budgetQ = useGetBudgetMonth(currentMonth);
  useSwapDim(budgetQ.isPlaceholderData === true);
  const { data: budgetData, isLoading: isLoadingBudget } = budgetQ;
  const { data: categories, isLoading: isLoadingCategories } = useListCategories();

  // Warm the neighbouring months so the arrows feel instant.
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!budgetData) return;
    const y = Number(currentMonth.slice(0, 4));
    const m = Number(currentMonth.slice(5, 7));
    for (const offset of [-1, 1]) {
      const d = new Date(Date.UTC(y, m - 1 + offset, 1));
      const next = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
      if (offset < 0 && next < MIN_MONTH) continue;
      queryClient.prefetchQuery({
        queryKey: getGetBudgetMonthQueryKey(next),
        queryFn: ({ signal }) => getBudgetMonth(next, { signal }),
      });
    }
  }, [currentMonth, queryClient, !!budgetData]);

  const upsertLine = useUpsertBudgetLine();
  const pinLine = usePinBudgetLine();
  const pinMonth = usePinBudgetMonth();
  const createCat = useCreateCategory();
  const deleteCat = useDeleteCategory();
  const updateCat = useUpdateCategory();
  const seedDefaults = useSeedDefaultBudget();
  const updateTx = useUpdateTransaction();
  const { toast } = useToast();
  // (click-in 2) Every figure opens what makes it: one opener for the page, its pop-up rendered once at the bottom.
  const details = useDetails();
  const figOf = (label: string, make: () => RowsSource): Fig => ({
    label,
    open: (t) => details.open(make(), t),
    warm: () => details.warm(make()),
  });

  const monthEnd = useMemo(() => monthLastDay(currentMonth), [currentMonth]);

  // The month's biggest charges: this month only, a floor and a small limit (never the whole ledger).
  const biggestParams = biggestParamsOf(currentMonth);
  const biggestQ = useListTransactions(biggestParams, { query: { queryKey: getListTransactionsQueryKey(biggestParams) } });

  // Auto-seed a brand-new household's default envelopes, once.
  const seededRef = useRef(false);
  useEffect(() => {
    if (seededRef.current || isLoadingCategories) return;
    const realCount = categories?.filter((c) => !c.excludeFromBudget).length ?? 0;
    if (realCount > 0) return;
    seededRef.current = true;
    seedDefaults.mutate(undefined, {
      onSuccess: (res) => {
        queryClient.invalidateQueries({ queryKey: getListCategoriesQueryKey() });
        invalidate();
        if (!res.alreadySeeded) toast({ title: "Loaded default budget" });
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoadingCategories, categories?.length]);

  const changeMonth = (offset: number) => {
    const y = Number(currentMonth.slice(0, 4));
    const m0 = Number(currentMonth.slice(5, 7)) - 1;
    const targetY = y + Math.floor((m0 + offset) / 12);
    const targetM = (((m0 + offset) % 12) + 12) % 12;
    const raw = `${targetY}-${String(targetM + 1).padStart(2, "0")}-01`;
    const next = raw < MIN_MONTH ? MIN_MONTH : raw;
    if (next === currentMonth) return;
    swapUntilReady(() => {
      setCurrentMonth(next);
      setOpenId(null);
      const params = new URLSearchParams(search);
      params.set("month", next);
      navigateRoot(`/budget?${params.toString()}`, { replace: true });
    });
  };
  const atFloor = currentMonth <= MIN_MONTH;

  // Every cached budget month, not just this one: the neighbours are prefetched and would go stale.
  const invalidate = () => {
    queryClient.invalidateQueries({
      predicate: (q) => {
        const k = q.queryKey?.[0];
        return typeof k === "string" && k.startsWith("/api/budget/months/");
      },
    });
  };
  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: getListTransactionsQueryKey() });
    invalidate();
  };

  // ── data → figures ─────────────────────────────────────────────────────────
  const lines = budgetData?.lines ?? [];
  const lineById = useMemo(() => new Map<string, BudgetLineWithActual>(lines.map((l) => [l.categoryId, l])), [lines]);
  // The weekly spending amount: which envelopes it feeds (read from the month's own bills) and each one's weekly share.
  const splitQ = useGetWeeklySplit();
  const split = splitQ.data;
  const weeklySet = useMemo(() => weeklyCategoryIdsOf(lines, split?.weeklyItemId), [lines, split?.weeklyItemId]);
  const weeklyShare = (categoryId: string): number | null => {
    if (!split || !weeklySet.has(categoryId)) return null;
    if (split.lines.length > 0) {
      const l = split.lines.find((x) => x.categoryId === categoryId);
      return l ? Number.parseFloat(l.amount) || 0 : null;
    }
    return split.weeklyAmount != null ? Number.parseFloat(split.weeklyAmount) || 0 : null;
  };
  const summary = useMemo(() => summarizeEnvelopes(envelopesFromLines(lines, weeklySet)), [lines, weeklySet]);
  const replacedPendingIds = budgetData?.replacedPendingIds ?? EMPTY;
  const inheritedCategories = budgetData?.inheritedCategories ?? EMPTY_PAIRS;

  const incomeRows = useMemo<EnvelopeRow[]>(
    () =>
      lines
        .filter((l) => l.kind === "income" || l.planSource === "income")
        .map((l) => ({
          ...envelopeRow({ id: l.categoryId, name: l.categoryName, group: "bills", plan: l.plannedAmount, spent: l.actualAmount }),
          over: 0,
          noBudget: false,
        }))
        .sort((a, b) => b.plan - a.plan || a.name.localeCompare(b.name)),
    [lines],
  );

  const cardNames = useCardNames();
  const bigCharges = useMemo<BigCharge[]>(() => {
    const replaced = new Set(replacedPendingIds);
    const out: BigCharge[] = [];
    // A recorded payment and the bank row that confirmed it are one charge: the bank row is left out.
    for (const t of withoutPaymentTwins(biggestQ.data ?? [])) {
      const a = Number.parseFloat(t.amount) || 0;
      if (a >= 0 || t.isTransfer || replaced.has(t.id) || !isCountedSpend(t)) continue;
      if (t.occurredOn < currentMonth || t.occurredOn > monthEnd) continue;
      out.push({
        id: t.id,
        name: cardNames.inLabel(cleanChargeName(t.displayName || t.description)),
        amount: -a,
        date: t.occurredOn,
        pending: t.pending,
        accountLabel: t.account ? cardNames.inLabel(t.account) : "Account",
      });
    }
    return out.sort((x, y) => y.amount - x.amount).slice(0, BIGGEST_SHOWN);
  }, [biggestQ.data, replacedPendingIds, currentMonth, monthEnd, cardNames]);
  const biggestCapped = (biggestQ.data?.length ?? 0) >= BIGGEST_LIMIT;

  // ── writes ─────────────────────────────────────────────────────────────────
  // Setting a plan on a row backed by a bill or a debt (the weekly split included) also pins that line, as the
  // page always did, so the typed number is not overwritten by the next Bills / Debts recompute.
  const handleSetPlan = (categoryId: string, amount: string) => {
    const line = lineById.get(categoryId);
    upsertLine.mutate(
      { data: { monthStart: currentMonth, categoryId, plannedAmount: amount || "0" } },
      { onSuccess: () => invalidate() },
    );
    const kind = line?.plannedSource?.kind;
    if ((kind === "bills" || kind === "derived") && line && !line.pinned && line.categoryName !== "Avalanche payment") {
      pinLine.mutate({ data: { monthStart: currentMonth, categoryId, pinned: true } }, { onSuccess: () => invalidate() });
    }
  };

  const handleReassign = async (txId: string, nextCategoryId: string, prevCategoryId: string | null) => {
    if (nextCategoryId === prevCategoryId) return;
    try {
      await updateTx.mutateAsync({ id: txId, data: { categoryId: nextCategoryId } });
      invalidateAll();
      const t = toast({
        title: "Categorized",
        action: (
          <ToastAction
            altText="Undo categorize"
            data-testid={`action-undo-reassign-${txId}`}
            onClick={async () => {
              t.dismiss();
              try {
                await updateTx.mutateAsync({ id: txId, data: { categoryId: prevCategoryId } });
                invalidateAll();
                toast({ title: "Reverted category" });
              } catch (err) {
                toast({ title: "Couldn't undo", description: (err as Error).message, variant: "destructive" });
              }
            }}
          >
            Undo
          </ToastAction>
        ),
      });
    } catch (e) {
      toast({ title: "Couldn't categorize", description: (e as Error).message, variant: "destructive" });
    }
  };

  const handleAddEnvelope = () => {
    const name = newName.trim();
    if (!name) return;
    createCat.mutate(
      { data: { name, kind: "expense", groupName: MY_BUDGET_GROUP, sourceKind: "manual", sortOrder: 9999 } },
      {
        onSuccess: (created) => {
          queryClient.invalidateQueries({ queryKey: getListCategoriesQueryKey() });
          invalidate();
          setNewName("");
          setAdding(false);
          setView("all");
          setShowEmpty((s) => ({ ...s, everyday: true }));
          if (created?.id) setOpenId(created.id);
          toast({ title: "Envelope added" });
        },
      },
    );
  };

  const handleRename = (categoryId: string, name: string) => {
    updateCat.mutate(
      { id: categoryId, data: { name } },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListCategoriesQueryKey() });
          invalidate();
          toast({ title: "Renamed" });
        },
        onError: (err: unknown) =>
          toast({ title: "Rename failed", description: err instanceof Error ? err.message : "Could not rename", variant: "destructive" }),
      },
    );
  };

  // Deleting un-files this month's charges, so an envelope with spending asks first.
  const handleDelete = (line: BudgetLineWithActual) => {
    const spent = Math.abs(Number.parseFloat(line.actualAmount) || 0);
    if (spent > 0) {
      const ok = confirm(
        `Delete this envelope? About ${formatCurrency(spent.toFixed(2))} of charges this month will become uncategorized and drop off the monthly roll-up.`,
      );
      if (!ok) return;
    }
    deleteCat.mutate(
      { id: line.categoryId },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListCategoriesQueryKey() });
          invalidate();
          setOpenId(null);
          toast({ title: "Category deleted" });
        },
      },
    );
  };

  if ((isLoadingBudget && !budgetData) || (isLoadingCategories && !categories)) {
    return (
      <PageGrid>
        <GhostDiv className="skeleton span-7 h-96 w-full rounded-card" aria-busy="true" />
        <GhostDiv className="skeleton span-5 h-96 w-full rounded-card" aria-busy="true" />
      </PageGrid>
    );
  }

  // ── the headline: the server's own household plan-vs-actual pair (all in: bills, everyday, debt payments) ──
  const expenses = budgetData?.summary.expenses;
  const headSpent = expenses ? Number.parseFloat(expenses.actual) || 0 : null;
  const headPlan = expenses ? Number.parseFloat(expenses.budget) || 0 : null;
  const overHead = headSpent != null && headPlan != null && (headPlan > 0 ? headSpent > headPlan : headSpent > 0);
  const pct = headSpent != null && headPlan != null ? percentSpent(headSpent, headPlan) : null;

  const shownMonth = budgetData?.monthStart ?? currentMonth;
  const today = householdToday(new Date());
  const prog = monthProgress(shownMonth, today);
  const tick = prog.started ? prog.share : undefined;
  const monthLong = monthWord(shownMonth, "long");
  const thisYear = today.slice(0, 4);
  const monthShort = monthWord(shownMonth, "short") + (shownMonth.slice(0, 4) === thisYear ? "" : ` ${shownMonth.slice(0, 4)}`);
  const income = budgetData?.planBySource.income;

  // Pin month: the month's auto-pulled lines hold their planned amounts instead of tracking Bills and Debts.
  const monthPinned = budgetData?.monthPinned === true;
  const pinChip = (
    <span data-testid="button-toggle-pin-month">
      <ChoiceChips
        ariaLabel="Pin month"
        value={monthPinned ? "pinned" : ""}
        onChange={() => {
          if (!pinMonth.isPending) pinMonth.mutate({ monthStart: currentMonth, data: { pinned: !monthPinned } }, { onSuccess: () => invalidate() });
        }}
        options={[{ value: "pinned", label: <span className="inline-block min-w-[3.25rem] text-center">{monthPinned ? "Pinned" : "Pin"}</span> }]}
      />
    </span>
  );

  const stepper0 = (
    <span className="inline-flex items-center rounded-full bg-hero-chip text-micro font-medium text-hero-ink" data-testid="month-stepper">
      <button
        type="button"
        className="press grid h-7 w-7 place-items-center rounded-full disabled:opacity-30"
        onClick={() => changeMonth(-1)}
        disabled={atFloor}
        aria-label="Previous month"
        data-testid="button-prev-month"
      >
        <ChevronLeft className="h-3.5 w-3.5" />
      </button>
      <span className="min-w-[4.75rem] text-center" data-testid="month-label">{monthShort}</span>
      <button type="button" className="press grid h-7 w-7 place-items-center rounded-full" onClick={() => changeMonth(1)} aria-label="Next month" data-testid="button-next-month">
        <ChevronRight className="h-3.5 w-3.5" />
      </button>
    </span>
  );
  const stepper = (
    <span className="inline-flex items-center gap-2">
      {pinChip}
      {stepper0}
    </span>
  );

  const choice = (
    <ChoiceChips
      ariaLabel="Envelopes"
      value={view}
      onChange={(v) => {
        // Over and All are two layouts of different height: one soft cross-fade in place, so the Picture card below does not jump.
        swapTransition(() => {
          setView(v);
          setOpenId(null);
        });
      }}
      options={[
        { value: "over", label: <>Over <FadeSwap value={summary.overCount} /></> },
        { value: "all", label: "All" },
      ]}
    />
  );

  const overSrc = () => overChipSource(shownMonth, summary);
  const overChip =
    summary.overCount > 0 ? (
      <Clickable
        label={"Show them"}
        onOpen={(t) => details.open(overSrc(), t)}
        onWarm={() => details.warm(overSrc())}
        className="min-h-0 min-w-0 rounded-full hover:bg-transparent hover:ring-2 hover:ring-hero-ink/40 focus-visible:ring-hero-ink/70"
        data-testid="over-chip-button"
      >
        <Chip tone="bad" data-testid="over-chip">
          {whole(summary.overTotal)} over · {summary.overCount} {summary.overCount === 1 ? "envelope" : "envelopes"}
        </Chip>
      </Clickable>
    ) : (
      <Chip tone="good" data-testid="over-chip">Nothing over</Chip>
    );

  const openPanel = (line: BudgetLineWithActual, header: React.ReactNode, incoming = false, open = true) => {
    const handByHand = line.planSource === "unbacked" && line.sourceKind === "manual";
    return (
      <OpenRow
        key={`open-${line.categoryId}`}
        line={line}
        header={header}
        monthStart={shownMonth}
        monthEnd={monthLastDay(shownMonth)}
        categories={categories ?? []}
        replacedPendingIds={replacedPendingIds}
        inheritedCategories={inheritedCategories}
        incoming={incoming}
        open={open}
        onClosed={() => setClosingId((c) => (c === line.categoryId ? null : c))}
        planReadOnly={weeklySet.has(line.categoryId)}
        onSetPlan={(e) => handleSetPlan(e.categoryId, e.amount)}
        planSaving={upsertLine.isPending}
        onReassign={handleReassign}
        reassigning={updateTx.isPending}
        spentFig={figOf(incoming ? `Show the deposits on ${line.categoryName}` : `Show the charges on ${line.categoryName}`, () =>
          lineSource(shownMonth, line.categoryId, line.categoryName, incoming),
        )}
        paidFig={figOf(`Show the payments to ${line.categoryName}`, () => paidSource(shownMonth, line.categoryId, line.categoryName))}
        onRename={handByHand ? (name) => handleRename(line.categoryId, name) : undefined}
        onDelete={handByHand ? () => handleDelete(line) : undefined}
      />
    );
  };

  const toggle = (id: string) => {
    // The one that was open (this one, or the one this click replaces) glides shut while the new one opens.
    if (openId) setClosingId(openId);
    setOpenId((cur) => (cur === id ? null : id));
  };

  // ── rows ───────────────────────────────────────────────────────────────────
  const overList = (
    <div data-testid="over-list" className="mt-1">
      {summary.overRows.length === 0 ? <div className="py-3 text-body text-secondary-ink">Nothing over</div> : null}
      {summary.overRows.map((r, i) => {
        const line = lineById.get(r.id);
        const bar = (
          <OverRow
            row={r}
            max={summary.overRows[0]?.over ?? 0}
            open={openId === r.id}
            onToggle={() => toggle(r.id)}
            index={i}
            overFig={figOf(`Show what makes ${r.name} over`, () => overOfSource(shownMonth, r))}
          />
        );
        return (openId === r.id || closingId === r.id) && line ? <div key={r.id}>{openPanel(line, bar, false, openId === r.id)}</div> : <div key={r.id}>{bar}</div>;
      })}
    </div>
  );

  const noteFor = (r: EnvelopeRow, incoming: boolean) => {
    if (incoming) {
      const line = lineById.get(r.id);
      const n = (line?.plannedSource?.bills ?? []).reduce((t, b) => t + (b.eventCount || 0), 0);
      return n > 0 ? <Chip data-testid={`paydays-${r.id}`}>{n} {n === 1 ? "payday" : "paydays"}</Chip> : null;
    }
    const w = weeklyShare(r.id);
    return w != null && r.weekly ? <Chip data-testid={`weekly-${r.id}`}>{whole(w)} a week</Chip> : null;
  };

  const rowList = (rows: readonly EnvelopeRow[], groupKey: string, tone?: "ink" | "money", incoming = false, fold = false) => {
    // A card that was paid this month is never an "empty" row and never folded away, even with no plan and nothing counted as spent.
    const paidOf = (r: EnvelopeRow) => Number.parseFloat(lineById.get(r.id)?.cardPaidAmount ?? "0") || 0;
    const live = rows.filter((r) => r.plan > 0 || r.spent > 0 || paidOf(r) > 0 || r.id === openId);
    const empty = rows.length - live.length;
    const shown = showEmpty[groupKey] ? rows : live;
    const keep = (r: EnvelopeRow, i: number) => !fold || foldOpen || i < DEBT_ROWS_SHOWN || r.over > 0 || paidOf(r) > 0 || r.id === openId;
    const visible = shown.filter(keep);
    const hidden = shown.filter((r, i) => !keep(r, i));
    const folded = fold && hidden.length >= 2;
    const drawn = folded ? visible : shown;
    return (
      <>
        {drawn.map((r, i) => {
          const line = lineById.get(r.id);
          const row = (
            <AllRow
              row={r}
              todayShare={tick}
              tone={tone}
              open={openId === r.id}
              onToggle={() => toggle(r.id)}
              note={noteFor(r, incoming)}
              index={i}
              spentFig={figOf(incoming ? `Show the deposits on ${r.name}` : `Show the charges on ${r.name}`, () => lineSource(shownMonth, r.id, r.name, incoming))}
              planFig={line ? figOf(`Show what makes the ${r.name} plan`, () => linePlanSource(shownMonth, line)) : undefined}
              paid={line ? Number.parseFloat(line.cardPaidAmount) || 0 : 0}
              paidFig={figOf(`Show the payments to ${r.name}`, () => paidSource(shownMonth, r.id, r.name))}
            />
          );
          return (openId === r.id || closingId === r.id) && line ? <div key={r.id}>{openPanel(line, row, incoming, openId === r.id)}</div> : <div key={r.id}>{row}</div>;
        })}
        {fold && (folded || foldOpen) && shown.length > DEBT_ROWS_SHOWN ? (
          <FoldRow
            testId="fold-debt"
            label={`${hidden.length} smaller minimums`}
            spent={(folded ? hidden : shown.slice(DEBT_ROWS_SHOWN)).reduce((t, r) => t + r.spent, 0)}
            plan={(folded ? hidden : shown.slice(DEBT_ROWS_SHOWN)).reduce((t, r) => t + r.plan, 0)}
            todayShare={tick}
            open={foldOpen}
            onToggle={() => setFoldOpen((o) => !o)}
            spentFig={figOf(`Show the charges on the smaller minimums`, () =>
              budgetRowsSource({
                monthStart: shownMonth,
                categoryIds: (folded ? hidden : shown.slice(DEBT_ROWS_SHOWN)).map((r) => r.id),
                title: "Smaller minimums",
              }),
            )}
          />
        ) : null}
        {empty > 0 ? (
          <button
            type="button"
            onClick={() => setShowEmpty((s) => ({ ...s, [groupKey]: !s[groupKey] }))}
            className="press mt-2 rounded-full bg-chip-bg px-3 py-1 text-micro font-medium text-foreground"
            data-testid={`empty-${groupKey}`}
          >
            {showEmpty[groupKey] ? "Hide empty" : `${empty} empty`}
          </button>
        ) : null}
      </>
    );
  };

  const addForm = adding ? (
    <div className="span-12 flex flex-wrap items-center gap-2 rounded-card bg-card px-5 py-3 shadow-card" data-testid="add-envelope-form">
      <input
        autoFocus
        placeholder="Envelope name"
        value={newName}
        onChange={(e) => setNewName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") handleAddEnvelope();
          if (e.key === "Escape") {
            setAdding(false);
            setNewName("");
          }
        }}
        className={`${inputControl} max-w-[16rem]`}
        aria-label="Envelope name"
        data-testid="input-new-envelope"
      />
      <button type="button" className={btnSm} onClick={handleAddEnvelope} disabled={!newName.trim() || createCat.isPending} data-testid="button-confirm-add-envelope">
        Add
      </button>
      <button
        type="button"
        className={btnSecondarySm}
        onClick={() => {
          setAdding(false);
          setNewName("");
        }}
      >
        Cancel
      </button>
    </div>
  ) : null;

  const refresh = (
    <div className="span-12 empty:hidden">
      <QueryRefreshBanner q={budgetQ} data-testid="budget-refresh-banner" />
    </div>
  );

  const heroSrc = () => heroSource(shownMonth, monthLong);
  const bigNumber =
    headSpent != null && headPlan != null ? (
      <Clickable
        label={`Show the charges spent in ${monthLong}`}
        onOpen={(t) => details.open(heroSrc(), t)}
        onWarm={() => details.warm(heroSrc())}
        className="-mx-2 min-h-0 min-w-0 px-2 hover:bg-hero-chip focus-visible:ring-hero-ink/70"
        data-testid="headline-button"
      >
        <BigNumber
          as="span"
          value={whole(headSpent)}
          unit={`of ${whole(headPlan)} plan`}
          tone="ink"
          size={view === "all" ? "medium" : "big"}
          data-testid="headline"
        />
      </Clickable>
    ) : (
      <BigNumber value="—" size={view === "all" ? "medium" : "big"} data-testid="headline" />
    );

  const picture = budgetData ? (
    <Suspense fallback={<GhostDiv className="skeleton span-12 h-[711px] w-full rounded-card" aria-busy="true" />}>
      <WhenLoaded importer={importBudgetPicture} fallback={<GhostDiv className="skeleton span-12 h-[711px] w-full rounded-card" aria-busy="true" />}>
        <PictureCard monthStart={shownMonth} />
      </WhenLoaded>
    </Suspense>
  ) : null;

  // ── ALL (mockup 06) ────────────────────────────────────────────────────────
  if (view === "all") {
    const g = (key: "bills" | "everyday" | "debt") => summary.groups.find((x) => x.group === key)!;
    const bills = g("bills");
    const everyday = g("everyday");
    const debt = g("debt");
    const groupFigs = (t: GroupTotals) => ({
      spentFig: figOf(`Show the charges behind ${t.label} spending`, () => groupSpentSource(shownMonth, t)),
      planFig: figOf(`Show what makes the ${t.label} plan`, () => groupPlanSource(shownMonth, t)),
    });
    return (
      <PageGrid data-testid="budget-page">
        {refresh}
        <Card hero className="span-12" data-testid="budget-strip">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <Label>Spent · {monthLong}</Label>
            {bigNumber}
            {overChip}
            <Chip data-testid="day-chip">{prog.started ? `Day ${prog.day} of ${prog.days}` : `${prog.days} days`}</Chip>
            <span className="inline-flex items-center gap-1.5 text-micro text-hero-ink-2">
              <span aria-hidden className="inline-block h-3 w-0.5 rounded-full bg-hero-ink" />
              today
            </span>
            <span className="ml-auto flex flex-wrap items-center gap-3">
              {choice}
              {stepper}
              <button type="button" className={btnHeroSm} onClick={() => setAdding((a) => !a)} data-testid="button-add-envelope">
                Add envelope
              </button>
            </span>
          </div>
        </Card>
        {addForm}
        {picture}
        <div className="span-6 space-y-4">
          <GroupCard title="Bills" spent={bills.spent} plan={bills.plan} testId="group-card-bills" {...groupFigs(bills)}>
            {rowList(bills.rows, "bills")}
          </GroupCard>
          {incomeRows.length > 0 ? (
            <Card
              title="Income"
              aside={
                <>
                  <FigInline fig={figOf(`Show the income lines and deposits`, () => incomeSource(shownMonth, incomeRows, income?.actual))}>
                    <span className="font-medium text-foreground">{whole(income?.actual)}</span>
                  </FigInline>{" "}
                  <FigInline
                    fig={figOf(`Show what makes the income plan`, () =>
                      groupPlanSource(shownMonth, { group: "income" as never, label: "Income", plan: Number(income?.planned) || 0, rows: incomeRows }),
                    )}
                  >
                    of {whole(income?.planned)}
                  </FigInline>
                </>
              }
              data-testid="group-card-income"
            >
              {rowList(incomeRows, "income", "money", true)}
            </Card>
          ) : null}
        </div>
        <div className="span-6 space-y-4">
          <GroupCard title="Everyday" spent={everyday.spent} plan={everyday.plan} testId="group-card-everyday" {...groupFigs(everyday)}>
            {rowList(everyday.rows, "everyday")}
          </GroupCard>
          <GroupCard title="Debt payments" spent={debt.spent} plan={debt.plan} testId="group-card-debt" {...groupFigs(debt)}>
            {rowList(debt.rows, "debt", undefined, false, true)}
          </GroupCard>
        </div>
        {details.node}
      </PageGrid>
    );
  }

  // ── OVER (mockup 05 and 07) ────────────────────────────────────────────────
  return (
    <PageGrid data-testid="budget-page">
      {refresh}
      <div className="span-7 space-y-4">
        <Card hero data-testid="budget-headline-card">
          <div className="flex items-start justify-between gap-3">
            <Label>Spent · {monthLong}</Label>
            {stepper}
          </div>
          <div className="mt-4">{bigNumber}</div>
          <div className="mt-5 space-y-2">
            <div className="grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-4 text-body">
              <span className="text-hero-ink-2">Month</span>
              <div className="h-1.5 rounded-full bg-hero-track" aria-hidden>
                <GrowFill pct={prog.share * 100} className="bg-hero-ink-2" data-testid="month-bar" />
              </div>
              <span className="fig min-w-24 text-right font-medium text-hero-ink" data-testid="day-label">
                {prog.started ? `Day ${prog.day} of ${prog.days}` : `${prog.days} days`}
              </span>
            </div>
            <div className="grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-4 text-body">
              <span className="text-hero-ink-2">Plan</span>
              <PlanBar spent={headSpent ?? 0} plan={headPlan ?? 0} index={1} data-testid="plan-bar" />
              <span className={`fig min-w-24 text-right font-medium ${overHead ? "text-brand-orange" : "text-hero-ink"}`} data-testid="percent-label">
                {pct != null ? `${pct}% spent` : "—"}
              </span>
            </div>
          </div>
          {budgetData ? (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {overChip}
              {income ? (
                <Clickable
                  label={"Show the income lines and deposits"}
                  onOpen={(t) => details.open(incomeSource(shownMonth, incomeRows, income.actual), t)}
                  onWarm={() => details.warm(incomeSource(shownMonth, incomeRows, income.actual))}
                  className="min-h-0 min-w-0 rounded-full hover:bg-transparent hover:ring-2 hover:ring-hero-ink/40 focus-visible:ring-hero-ink/70"
                  data-testid="income-chip-button"
                >
                  <Chip data-testid="income-chip">
                    Income {whole(income.actual)} of {whole(income.planned)}
                  </Chip>
                </Clickable>
              ) : null}
            </div>
          ) : null}
        </Card>
      </div>
      <div className="span-5 space-y-4">
        {budgetData ? (
          <ByGroupCard
            groups={summary.groups}
            todayShare={tick}
            spentFig={(t) => figOf(`Show the charges behind ${t.label} spending`, () => groupSpentSource(shownMonth, t))}
            planFig={(t) => figOf(`Show what makes the ${t.label} plan`, () => groupPlanSource(shownMonth, t))}
          />
        ) : null}
      </div>
      {picture}
      <div className="span-7 space-y-4">
        {budgetData ? (
          <Card data-testid="budget-over-card">
            <div className="flex items-center justify-between gap-3 border-b border-brand-line pb-3">
              {choice}
              <span className="text-micro text-secondary-ink">over by</span>
            </div>
            {overList}
          </Card>
        ) : null}
      </div>
      {details.node}
      <div className="span-5 space-y-4">
        <BiggestCharges
          charges={bigCharges}
          aside={biggestCapped ? `${monthLong} · newest ${BIGGEST_LIMIT}` : monthLong}
          onOpen={(c) =>
            details.openTx({ id: c.id, date: c.date ?? shownMonth, name: c.name, amount: String(-c.amount), pending: c.pending === true, accountLabel: c.accountLabel ?? "Account" })
          }
        />
      </div>
    </PageGrid>
  );
}

const EMPTY: string[] = [];
const EMPTY_PAIRS: { transactionId: string; categoryId: string }[] = [];
