import { useEffect, useMemo, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetBillsSummary,
  useCreateRecurringItem,
  useUpdateRecurringItem,
  useDeleteRecurringItem,
  useListDebts,
  useListCategories,
  useGetAvalancheSettings,
  useGetAvalancheExtra,
  getListRecurringItemsQueryKey,
  getGetBillsSummaryQueryKey,
  getGetDashboardQueryKey,
  type RecurringItem,
  type RecurringItemInput,
  type BillsSummaryRow,
  type BillsDebtMinRow,
} from "@workspace/api-client-react";
import { useSwapDim } from "@/lib/motion-page";
import { simulate, type SimDebt, type Strategy } from "@/lib/avalanche";
import { debtToSim } from "@/lib/debtBalance";
import { findBillsIssues } from "@/components/bills-health-check";
import { computePayoffsByDebt, filterDebtMinRowsByPayoff } from "@/lib/forecastDebts";
import { householdToday } from "@/lib/householdDay";
import { shortDate } from "@/lib/dates";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { btn, btnDanger, btnSecondary, btnSm, Card, cents, Chip, ChoiceChips, Field, fieldLabel, Help, input, Label, table, td, tdNum, th, whole } from "@/ui";
import { useToast } from "@/hooks/use-toast";
import { invalidateForecastFamily } from "@/lib/invalidateForecast";
import { MonthStrip } from "./bills/MonthStrip";
import { billStatus, everyLabel, monthDayBars } from "./bills/billsView";

type Frequency =
  | "weekly"
  | "biweekly"
  | "semimonthly"
  | "monthly"
  | "quarterly"
  | "annual"
  | "onetime";

type ItemKind = "income" | "bill";

type FormState = {
  name: string;
  kind: ItemKind;
  amount: string;
  frequency: Frequency;
  dayOfMonth: string;
  anchorDate: string;
  oneTimeDate: string;
  active: boolean;
  // (#690) Optional link to a Budget category. Persisted as
  // `recurring_items.category_id` and consumed by the Budget page's
  // bill-rollup so manually entered bills feed their planned amount
  // into the right envelope. Empty string = "— None —" (unlinked).
  categoryId: string;
  // (D13) The stored amount kind and, for cadences that do not edit one, the
  // stored day of month. Carried through an edit so a save never rewrites them.
  amountKind: "fixed" | "estimate";
  keptDayOfMonth: number | null;
};

// (#690) Sentinel used in the Select since shadcn/ui's <Select> forbids
// an empty-string item value. We round-trip through this token in the
// dropdown and convert back to "" / null at the form/payload boundary.
const NO_CATEGORY = "__none__";

function parseISODate(s: string): Date | null {
  if (!s) return null;
  const [y, m, d] = s.split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

const isActive = (item: RecurringItem): boolean => item.active === "true";

// Task #690 — name of the dedicated manual bucket on /budget. Bills must
// never auto-link into "My budget" (it's the home for personal envelopes
// that are explicitly NOT tied to a bill), so the Bills modal filters
// these categories out of the picker entirely. Keep this in lockstep
// with `MY_BUDGET_GROUP` on the server (api-server/src/routes/budget.ts)
// and the frontend Budget page.
const MY_BUDGET_GROUP = "My budget";

const DEFAULT_FORM: FormState = {
  name: "",
  kind: "bill",
  amount: "",
  frequency: "monthly",
  dayOfMonth: "1",
  anchorDate: "",
  oneTimeDate: "",
  active: true,
  categoryId: "",
  amountKind: "fixed",
  keptDayOfMonth: null,
};

function buildPayload(form: FormState): RecurringItemInput {
  const base: RecurringItemInput = {
    name: form.name.trim(),
    kind: form.kind,
    amount: form.amount || "0",
    frequency: form.frequency,
    active: form.active ? "true" : "false",
    dayOfMonth: null,
    anchorDate: null,
    categoryId: form.categoryId ? form.categoryId : null,
    amountKind: form.amountKind,
  };
  if (form.frequency === "quarterly" || form.frequency === "annual") {
    base.dayOfMonth = form.keptDayOfMonth;
    base.anchorDate = form.anchorDate || null;
  } else if (form.frequency === "monthly" || form.frequency === "semimonthly") {
    const day = parseInt(form.dayOfMonth, 10);
    base.dayOfMonth = Number.isFinite(day) && day >= 1 && day <= 31 ? day : 1;
    base.anchorDate = form.anchorDate || null;
  } else if (form.frequency === "onetime") {
    base.anchorDate = form.oneTimeDate || null;
  } else {
    base.anchorDate = form.anchorDate || null;
  }
  return base;
}

function toFormState(item: RecurringItem): FormState {
  const freq = (["weekly", "biweekly", "semimonthly", "monthly", "quarterly", "annual", "onetime"].includes(item.frequency)
    ? item.frequency
    : "monthly") as Frequency;
  return {
    name: item.name,
    kind: item.kind === "income" ? "income" : "bill",
    amount: item.amount,
    frequency: freq,
    dayOfMonth: item.dayOfMonth ? String(item.dayOfMonth) : "1",
    anchorDate: freq === "onetime" ? "" : item.anchorDate ?? "",
    oneTimeDate: freq === "onetime" ? item.anchorDate ?? "" : "",
    active: isActive(item),
    categoryId: item.categoryId ?? "",
    amountKind: item.amountKind === "estimate" ? "estimate" : "fixed",
    keptDayOfMonth: item.dayOfMonth ?? null,
  };
}

const MIN_BILLS_MONTH = "2026-04-01";

function thisMonthStart(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

export default function BillsPage() {
  const search = useSearch();
  const [, setLocation] = useLocation();

  // (#500) Month picker state mirrors the Budget page: prev/next chevrons +
  // ?month=YYYY-MM-01 URL param. Defaults to the current calendar month.
  const [currentMonth, setCurrentMonth] = useState(() => {
    const params = new URLSearchParams(search);
    const m = params.get("month");
    if (m && /^\d{4}-\d{2}-01$/.test(m)) {
      return m < MIN_BILLS_MONTH ? MIN_BILLS_MONTH : m;
    }
    const tm = thisMonthStart();
    return tm < MIN_BILLS_MONTH ? MIN_BILLS_MONTH : tm;
  });

  useEffect(() => {
    const params = new URLSearchParams(search);
    const m = params.get("month");
    if (m && /^\d{4}-\d{2}-01$/.test(m) && m !== currentMonth) {
      setCurrentMonth(m);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const changeMonth = (offset: number) => {
    const [yStr, mStr] = currentMonth.split("-");
    const y = Number(yStr);
    const m0 = Number(mStr) - 1;
    const targetY = y + Math.floor((m0 + offset) / 12);
    const targetM = ((m0 + offset) % 12 + 12) % 12;
    const raw = `${targetY}-${String(targetM + 1).padStart(2, "0")}-01`;
    const next = raw < MIN_BILLS_MONTH ? MIN_BILLS_MONTH : raw;
    if (next === currentMonth) return;
    setCurrentMonth(next);
    const params = new URLSearchParams(search);
    params.set("month", next);
    setLocation(`/bills?${params.toString()}`, { replace: true });
  };

  const atFloor = currentMonth <= MIN_BILLS_MONTH;

  const monthName = useMemo(() => {
    const d = new Date(currentMonth + "T00:00:00");
    return new Intl.DateTimeFormat("en-US", {
      month: "long",
      year: "numeric",
    }).format(d);
  }, [currentMonth]);

  const summaryQ = useGetBillsSummary({ month: currentMonth });
  const { data: summary, isLoading } = summaryQ;
  // (Q4) The summary has no month echo: a placeholder is the last month's answer. It stays
  // on screen (no blank page) but is SAID to be that month's until this one lands.
  const billsSwitching = summaryQ.isPlaceholderData === true;
  useSwapDim(billsSwitching); // (Every click glides) the month's panels dim, then the new month comes up
  const [shownMonth, setShownMonth] = useState(currentMonth);
  useEffect(() => {
    if (summaryQ.data && !summaryQ.isPlaceholderData) setShownMonth(currentMonth);
  }, [summaryQ.data, summaryQ.isPlaceholderData, currentMonth]);
  const { data: debts } = useListDebts();
  const { data: avaSettings } = useGetAvalancheSettings();
  const { data: resolvedExtra } = useGetAvalancheExtra();
  const qc = useQueryClient();
  const { toast } = useToast();

  const createItem = useCreateRecurringItem();
  const updateItem = useUpdateRecurringItem();
  const deleteItem = useDeleteRecurringItem();
  // (#690) Budget categories drive the Category picker in the
  // Add/Edit dialog so users can link a new or existing bill to the
  // envelope it should roll up into on the Budget page.
  const { data: categories } = useListCategories();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<RecurringItem | null>(null);
  const [form, setForm] = useState<FormState>(DEFAULT_FORM);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const invalidateAll = () => {
    // Invalidate all keyed variants of the summary so a save reflects on
    // every month a user has paged through, not just the current one.
    qc.invalidateQueries({ queryKey: getGetBillsSummaryQueryKey().slice(0, 1) });
    qc.invalidateQueries({ queryKey: getListRecurringItemsQueryKey() });
    invalidateForecastFamily(qc);
    qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
    // Bill edits feed Budget auto-pulled lines (bills/debts → planned
    // amounts on /budget). With the global 30s staleTime we now use,
    // returning to /budget within that window would otherwise show
    // stale cached month data; invalidate every cached budget month.
    qc.invalidateQueries({
      predicate: (q) => {
        const k = q.queryKey?.[0];
        return typeof k === "string" && k.startsWith("/api/budget/months/");
      },
    });
  };

  // (#691) When the user clicks the "No category" chip on a bill row,
  // we open the edit modal and want to drop them right at the Category
  // picker (scroll it into view + focus its trigger). A simple flag
  // consumed by a post-mount effect inside the dialog is enough — we
  // clear it as soon as it's been applied so subsequent opens don't
  // re-focus the picker unexpectedly.
  const [focusCategoryOnOpen, setFocusCategoryOnOpen] = useState(false);

  // (#691) After the edit dialog mounts with focusCategoryOnOpen set
  // (i.e. the user clicked the "No category" chip), wait a tick for
  // the dialog's enter animation to commit so the trigger is actually
  // in the DOM, then scroll the Category select into view and focus
  // it. Cleared via the `if (!open) setFocusCategoryOnOpen(false)`
  // branch on the Dialog's onOpenChange.
  useEffect(() => {
    if (!dialogOpen || !focusCategoryOnOpen) return;
    const t = window.setTimeout(() => {
      const el = document.getElementById("bill-category");
      if (el) {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        (el as HTMLElement).focus();
      }
      setFocusCategoryOnOpen(false);
    }, 50);
    return () => window.clearTimeout(t);
  }, [dialogOpen, focusCategoryOnOpen]);

  const openNew = () => {
    setEditing(null);
    setForm({ ...DEFAULT_FORM });
    setDialogOpen(true);
  };
  const openEdit = (
    item: RecurringItem,
    opts?: { focus?: "category" },
  ) => {
    setEditing(item);
    setForm(toFormState(item));
    setFocusCategoryOnOpen(opts?.focus === "category");
    setDialogOpen(true);
  };

  // ⭐ (One-time bill move) Editing a one-time item offers two different acts:
  //   - "Move this bill" (the default save, labelled so once the date changes):
  //     the SAME bill on a new date. The server keeps its match, skip and
  //     history on the new date, and asks for review when the new date is too far
  //     from the bank row that paid it;
  //   - "Create another bill": a NEW one-time item with the edited fields. The
  //     bill being edited is not touched.
  const editingOneTime = !!editing && editing.frequency === "onetime" && form.frequency === "onetime";
  const movesOneTime =
    editingOneTime && !!form.oneTimeDate && form.oneTimeDate !== (editing?.anchorDate ?? "");
  const itemNoun = form.kind === "income" ? "item" : "bill";
  // (Review L3) "Create another bill" is offered only once the date, name or
  // amount differs from the bill being edited — otherwise it would just copy it.
  const differsFromEditing =
    editingOneTime &&
    (form.oneTimeDate !== (editing?.anchorDate ?? "") ||
      form.name.trim() !== (editing?.name ?? "").trim() ||
      Number(form.amount) !== Number(editing?.amount));

  const validateForm = (): boolean => {
    if (!form.name.trim()) {
      toast({ title: "Name is required", variant: "destructive" });
      return false;
    }
    const amt = parseFloat(form.amount);
    if (!Number.isFinite(amt) || amt < 0) {
      toast({ title: "Amount must be a positive number", variant: "destructive" });
      return false;
    }
    if (form.frequency === "onetime" && !form.oneTimeDate) {
      toast({ title: "Pick a date for the one-time item", variant: "destructive" });
      return false;
    }
    return true;
  };

  const onCreateAnother = () => {
    if (!differsFromEditing || !validateForm()) return;
    createItem.mutate(
      // (Review L3) A new bill is active, whatever the paused original says.
      { data: { ...buildPayload(form), active: "true" } },
      {
        onSuccess: () => {
          invalidateAll();
          setDialogOpen(false);
          toast({ title: `Added another ${itemNoun}` });
        },
      },
    );
  };

  // (One-time bill move, round 3) What the save did to the bill's match, in plain
  // words, from the server's `moveResult`. Nothing to say when every answer was
  // carried or none was re-checked.
  const moveResultText = (
    r: { needsReview: number; cleared: number } | null | undefined,
  ): string | null => {
    if (!r) return null;
    const parts: string[] = [];
    if (r.needsReview === 1) parts.push("1 match needs review.");
    else if (r.needsReview > 1) parts.push(`${r.needsReview} matches need review.`);
    if (r.cleared === 1) parts.push(`Its match was cleared, so the ${itemNoun} shows unpaid.`);
    else if (r.cleared > 1) parts.push(`${r.cleared} matches were cleared, so the ${itemNoun} shows unpaid.`);
    return parts.length > 0 ? parts.join(" ") : null;
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateForm()) return;
    const payload = buildPayload(form);
    if (editing) {
      const moved = movesOneTime;
      updateItem.mutate(
        { id: editing.id, data: payload },
        {
          onSuccess: (saved) => {
            invalidateAll();
            setDialogOpen(false);
            const description = moveResultText(saved?.moveResult);
            toast({
              title: moved ? `Moved this ${itemNoun}` : "Saved",
              ...(description ? { description } : {}),
            });
          },
        },
      );
    } else {
      createItem.mutate(
        { data: payload },
        {
          onSuccess: () => {
            invalidateAll();
            setDialogOpen(false);
            toast({ title: "Added" });
          },
        },
      );
    }
  };

  const onToggleActive = (item: RecurringItem) => {
    const nextActive = !isActive(item);
    setTogglingId(item.id);
    const payload: RecurringItemInput = {
      name: item.name,
      kind: item.kind,
      amount: item.amount,
      frequency: item.frequency,
      active: nextActive ? "true" : "false",
      dayOfMonth: item.dayOfMonth ?? null,
      anchorDate: item.anchorDate ?? null,
      // (#690) Preserve the Budget-category and debt linkage when
      // pausing/resuming an item — otherwise toggling would silently
      // unlink the bill from its envelope (and from any backing debt).
      categoryId: item.categoryId ?? null,
      debtId: item.debtId ?? null,
      amountKind: item.amountKind,
    };
    updateItem.mutate(
      { id: item.id, data: payload },
      {
        onSuccess: () => {
          invalidateAll();
          toast({ title: nextActive ? "Resumed" : "Paused" });
        },
        onSettled: () => {
          setTogglingId((cur) => (cur === item.id ? null : cur));
        },
      },
    );
  };

  const deleteRecurring = (item: RecurringItem, opts?: { closeDialog?: boolean }) => {
    if (!confirm(`Delete "${item.name}"? This can't be undone.`)) return;
    deleteItem.mutate(
      { id: item.id },
      {
        onSuccess: () => {
          invalidateAll();
          if (opts?.closeDialog) setDialogOpen(false);
          toast({ title: "Deleted" });
        },
      },
    );
  };

  const onDelete = () => {
    if (!editing) return;
    deleteRecurring(editing, { closeDialog: true });
  };

  const onDeleteRow = (item: RecurringItem) => {
    deleteRecurring(item);
  };

  // Run the same avalanche simulation the Forecast uses so Bills hides debt
  // minimum rows whose next due date is past the avalanche-predicted payoff
  // month. Keeps Bills and Forecast in agreement on which debts are still alive.
  const strategy: Strategy = (avaSettings?.strategy as Strategy) ?? "avalanche";
  const extraPerMonth = useMemo(() => {
    const r = Number(resolvedExtra?.amount);
    if (Number.isFinite(r)) return r;
    return Number(avaSettings?.manualExtra ?? 0) || 0;
  }, [resolvedExtra?.amount, avaSettings?.manualExtra]);

  const payoffsByDebt = useMemo(() => {
    // (C10) `debtToSim` nets tagged-unposted payments. Inline and raw, this
    // sim disagreed with the Avalanche page about when each debt dies, so a
    // debt-minimum row could keep showing here for months after /avalanche had
    // already called it paid off — the opposite of the "Bills and Forecast
    // agree on which debts are still alive" promise above.
    const simDebts: SimDebt[] = (debts ?? []).map(debtToSim);
    const sim = simulate({ debts: simDebts, extraPerMonth, strategy });
    return computePayoffsByDebt(sim);
  }, [debts, extraPerMonth, strategy]);

  const allDebtMinRows = summary?.debtMins ?? [];
  const debtMinRows = useMemo(
    () => filterDebtMinRowsByPayoff(allDebtMinRows, payoffsByDebt),
    [allDebtMinRows, payoffsByDebt],
  );
  const categoryById = useMemo(() => new Map((categories ?? []).map((c) => [c.id, c])), [categories]);
  const [sortBy, setSortBy] = useState<"date" | "size">("date");
  const [showAll, setShowAll] = useState(false);
  const today = householdToday();

  // The month by day: the planned items' own dates, and each debt minimum on its due day.
  const stripItems = useMemo(() => (summary ? [...summary.income, ...summary.bills].map((r) => r.item) : []), [summary]);
  const debtDays = useMemo(
    () =>
      debtMinRows.flatMap((r) => {
        const day = r.dueDay ?? (r.nextOccurrence ? Number(r.nextOccurrence.slice(8, 10)) : null);
        const amount = Math.abs(Number(r.amount) || 0);
        return day && amount > 0 ? [{ day, amount }] : [];
      }),
    [debtMinRows],
  );
  const bars = useMemo(() => monthDayBars(currentMonth, stripItems, debtDays, today), [currentMonth, stripItems, debtDays, today]);
  const issues = useMemo(() => (summary ? findBillsIssues(summary).issues : []), [summary]);

  // Gate on data only — global keepPreviousData keeps the previous
  // month's summary visible during refetches so we never flash a
  // skeleton after the first load.
  if (!summary) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-9 w-40" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  // ── The month's three figures: the summary's own, as before (income and bills at their monthly rate, debt minimums) ──
  const incomeMonthly = Number(summary.monthly.income) || 0;
  const billsMonthly = Number(summary.monthly.bills) || 0;
  const debtMin = debtMinRows.reduce((s, r) => s + Math.abs(Number(r.amount) || 0), 0);
  const monthShort = new Intl.DateTimeFormat("en-US", { month: "short", year: Number(currentMonth.slice(0, 4)) === Number(today.slice(0, 4)) ? undefined : "numeric" }).format(new Date(currentMonth + "T00:00:00"));
  const monthLong = new Intl.DateTimeFormat("en-US", { month: "long" }).format(new Date(currentMonth + "T00:00:00"));
  const statusHead = new Intl.DateTimeFormat("en-US", { month: "short" }).format(new Date(currentMonth + "T00:00:00")).toUpperCase();

  // ── The bills table: planned bills and debt minimums together ──
  const billRowsAll: BillRow[] = [
    ...summary.bills.map((r): BillRow => {
      const item = r.item;
      const linkedDebt = item.debtId ? (debts ?? []).find((d) => d.id === item.debtId) : null;
      const cat = item.categoryId ? categoryById.get(item.categoryId) : null;
      return {
        key: item.id,
        date: r.nextOccurrence,
        name: item.name,
        envelope: linkedDebt ? "Debt" : (cat?.name ?? ""),
        every: everyLabel(item),
        amount: Math.abs(Number(item.amount) || 0),
        active: isActive(item),
        status: billStatus({ active: isActive(item), planned: Number(r.monthlyAmount) || 0, actual: Number(r.actualAmount) || 0, nextOccurrence: r.nextOccurrence, today }),
        actual: Number(r.actualAmount) || 0,
        item,
      };
    }),
    ...debtMinRows.map((r: BillsDebtMinRow): BillRow => ({
      key: `debt-${r.debtId}`,
      date: r.nextOccurrence ?? null,
      name: `${r.debtName}`,
      envelope: "Debt",
      every: r.dueDay ? ordinalOf(r.dueDay) : "Month",
      amount: Math.abs(Number(r.amount) || 0),
      active: true,
      status: null,
      actual: 0,
      debtId: r.debtId,
    })),
  ];
  const sorted = [...billRowsAll].sort((a, b) => {
    if (sortBy === "size") return b.amount - a.amount || a.name.localeCompare(b.name);
    if (a.date && b.date) return a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name);
    if (a.date) return -1;
    if (b.date) return 1;
    return a.name.localeCompare(b.name);
  });
  const PAGE = 10;
  const shown = showAll ? sorted : sorted.slice(0, PAGE);

  const incomeRows = [...summary.income].sort((a, b) => {
    const ad = a.nextOccurrence ?? "";
    const bd = b.nextOccurrence ?? "";
    if (ad && bd) return ad < bd ? -1 : ad > bd ? 1 : a.item.name.localeCompare(b.item.name);
    if (ad) return -1;
    if (bd) return 1;
    return a.item.name.localeCompare(b.item.name);
  });

  const openRow = (r: BillRow) => {
    if (r.item) openEdit(r.item);
    else if (r.debtId) setLocation(r.debtId === "avalanche-extra" ? "/debt" : `/debt?focus=${r.debtId}`);
  };
  const addNew = (kind: ItemKind) => {
    setEditing(null);
    setForm({ ...DEFAULT_FORM, kind });
    setDialogOpen(true);
  };

  return (
    <div className="space-y-4" data-testid="bills-screen">
      {/* ⚠️ The one heading that reads "Bills" is the list's own (e2e looks for it by role and name). */}
      <Card data-testid="bills-month-strip">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <Label>{monthLong} · day by day</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone="good" data-testid="chip-in">In {whole(incomeMonthly)}</Chip>
            <Chip data-testid="chip-bills">Bills {whole(billsMonthly)}</Chip>
            <Chip data-testid="chip-debt">Debt {whole(debtMin)}</Chip>
            <span className="ml-1 inline-flex items-center rounded-full bg-chip-bg text-micro font-semibold text-foreground">
              <button
                type="button"
                className="press rounded-full px-2.5 py-1 disabled:opacity-40"
                onClick={() => changeMonth(-1)}
                disabled={atFloor}
                aria-label="Previous month"
                data-testid="button-prev-month"
              >
                ‹
              </button>
              <span className="min-w-[2.5rem] text-center" data-testid="text-current-month" aria-live="polite">
                {monthShort}
              </span>
              <button type="button" className="press rounded-full px-2.5 py-1" onClick={() => changeMonth(1)} aria-label="Next month" data-testid="button-next-month">
                ›
              </button>
            </span>
          </div>
        </div>
        {billsSwitching ? (
          <span role="status" className="sr-only" data-testid="bills-switching">
            {monthName}
          </span>
        ) : null}
        <div className="mt-4">
          <MonthStrip bars={bars} />
        </div>
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
        <Card data-testid="bills-list">
          <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 className="text-title font-semibold text-foreground">Bills</h2>
            <Chip data-testid="bills-count">{sorted.length}</Chip>
            <ChoiceChips<"date" | "size">
              ariaLabel="Order"
              value={sortBy}
              onChange={setSortBy}
              options={[
                { value: "date", label: "By date" },
                { value: "size", label: "By size" },
              ]}
            />
            <button type="button" className={`${btnSm} ml-auto`} onClick={() => addNew("bill")} data-testid="button-add-bill">
              Add
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className={`${table} sm:min-w-[40rem] [&_td]:px-2 [&_th]:px-2 sm:[&_td]:px-4 sm:[&_th]:px-4`}>
              <thead>
                <tr>
                  <th className={th}>Next</th>
                  <th className={th}>Bill</th>
                  <th className={`${th} hidden sm:table-cell`}>Envelope</th>
                  <th className={`${th} hidden sm:table-cell`}>Every</th>
                  <th className={`${th} text-right`}>Amount</th>
                  <th className={`${th} text-right`}>{statusHead}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr
                    key={r.key}
                    onClick={() => openRow(r)}
                    data-testid={r.item ? `row-bill-${r.item.id}` : `row-debt-min-${r.debtId}`}
                    className="cursor-pointer hover:bg-chrome-hover"
                  >
                    <td className={`${td} whitespace-nowrap`}>{r.date ? shortDate(r.date) : "—"}</td>
                    <td className={`${td} font-semibold ${r.active ? "text-foreground" : "text-secondary-ink line-through"}`}>
                      <span className="block max-w-[5.5rem] truncate sm:max-w-[18rem]">{r.name}</span>
                    </td>
                    <td className={`${td} hidden text-secondary-ink sm:table-cell`}>
                      {r.item ? (
                        <span data-testid={`chip-category-${r.item.id}`}>{r.envelope}</span>
                      ) : (
                        r.envelope
                      )}
                    </td>
                    <td className={`${td} hidden whitespace-nowrap text-secondary-ink sm:table-cell`}>{r.every}</td>
                    <td className={`${tdNum} whitespace-nowrap font-semibold`}>{cents(r.amount)}</td>
                    <td className={`${td} whitespace-nowrap text-right`} data-testid={r.item ? `status-${r.item.id}` : undefined}>
                      <StatusChip row={r} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex items-center justify-between text-micro text-secondary-ink">
            <span className="fig">{showAll || sorted.length <= PAGE ? `${sorted.length} of ${sorted.length}` : `${PAGE} of ${sorted.length}`}</span>
            {sorted.length > PAGE ? (
              <button type="button" className="press rounded-control text-label font-semibold text-foreground hover:underline" onClick={() => setShowAll((v) => !v)} data-testid="bills-show-all">
                {showAll ? "Show fewer" : "Show all"}
              </button>
            ) : null}
          </div>
        </Card>

        <div className="space-y-4">
          <Card data-testid="money-in">
            <div className="mb-3 flex items-center gap-3">
              <h2 className="text-title font-semibold text-foreground">Money in</h2>
              <Chip data-testid="money-in-count">{incomeRows.length}</Chip>
              <button type="button" className={`${btnSecondary} ml-auto`} onClick={() => addNew("income")} data-testid="button-add-income">
                Add
              </button>
            </div>
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>
                    <span className="sr-only">Item</span>
                  </th>
                  <th className={th}>Next</th>
                  <th className={`${th} text-right`}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {incomeRows.map((r) => (
                  <MoneyInRow key={r.item.id} row={r} today={today} onOpen={() => openEdit(r.item)} />
                ))}
              </tbody>
            </table>
          </Card>

          {issues.length > 0 ? (
            <Card data-testid="bills-fix">
              <Label>Fix</Label>
              <ul className="mt-2 space-y-2">
                {issues.map((iss, i) => (
                  <li key={`${iss.kind}-${i}`} className="flex flex-wrap items-center gap-2" data-testid={`health-issue-${iss.kind}`}>
                    <span className="min-w-0 flex-1 text-body text-foreground">
                      {iss.title}{" "}
                      <Chip tone="bad" className="align-middle">
                        {iss.kind === "duplicate" ? "counted twice" : "no due day"}
                      </Chip>
                    </span>
                    <button
                      type="button"
                      className={btnSecondary}
                      data-testid={`button-fix-${iss.kind}`}
                      onClick={() => {
                        const it = iss.itemId ? summary.bills.find((b) => b.item.id === iss.itemId)?.item : undefined;
                        if (it) openEdit(it);
                        else if (iss.debtId) setLocation(`/debt?focus=${iss.debtId}`);
                      }}
                    >
                      Fix
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      </div>

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          // (#691) Clear the focus-on-open intent whenever the dialog
          // closes so the next plain "edit" doesn't auto-focus the
          // Category picker out of context.
          if (!open) setFocusCategoryOnOpen(false);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit item" : "Add income or bill"}</DialogTitle>
          </DialogHeader>
          <form onSubmit={onSubmit} className="space-y-1">
            <div className="mb-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() =>
                  setForm((f) => ({
                    ...f,
                    kind: "income",
                    // (#690) Clear any previously chosen expense category
                    // so we never persist a mismatched category_id when
                    // the user flips the bill kind after picking one.
                    categoryId: "",
                  }))
                }
                className={
                  form.kind === "income"
                    ? "press rounded-control bg-brand-navy px-3 py-2 text-body font-medium text-white"
                    : "press rounded-control bg-white px-3 py-2 text-body font-medium text-neutral-600 ring-1 ring-brand-line hover:bg-neutral-50"
                }
                aria-pressed={form.kind === "income"}
                data-testid="toggle-income"
              >
                Income
              </button>
              <button
                type="button"
                onClick={() =>
                  setForm((f) => ({
                    ...f,
                    kind: "bill",
                    // (#690) Same guard as the Income button — drop any
                    // income-side category selection when flipping to a
                    // bill so buildPayload can't ship a mismatched id.
                    categoryId: "",
                  }))
                }
                className={
                  form.kind === "bill"
                    ? "press rounded-control bg-brand-navy px-3 py-2 text-body font-medium text-white"
                    : "press rounded-control bg-white px-3 py-2 text-body font-medium text-neutral-600 ring-1 ring-brand-line hover:bg-neutral-50"
                }
                aria-pressed={form.kind === "bill"}
                data-testid="toggle-bill"
              >
                Bill
              </button>
            </div>

            <Field label="Name">
              <input
                id="bill-name"
                className={input}
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder={form.kind === "income" ? "Paycheck" : "Electric bill"}
                data-testid="input-name"
              />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <Field label="Amount">
                <input
                  id="bill-amount"
                  className={input}
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.amount}
                  onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
                  data-testid="input-amount"
                />
              </Field>
              <Field label="Frequency">
                <Select
                  value={form.frequency}
                  onValueChange={(v) =>
                    setForm((f) => ({ ...f, frequency: v as Frequency }))
                  }
                >
                  <SelectTrigger className={input} data-testid="select-frequency">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="weekly">Weekly</SelectItem>
                    <SelectItem value="biweekly">Bi-weekly</SelectItem>
                    <SelectItem value="semimonthly">Semi-monthly</SelectItem>
                    <SelectItem value="monthly">Monthly</SelectItem>
                    <SelectItem value="quarterly">Quarterly</SelectItem>
                    <SelectItem value="annual">Annual</SelectItem>
                    <SelectItem value="onetime">One time</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>

            {form.frequency === "monthly" || form.frequency === "semimonthly" ? (
              <Field label="Day of month">
                <input
                  id="bill-day"
                  className={input}
                  type="number"
                  min="1"
                  max="31"
                  value={form.dayOfMonth}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, dayOfMonth: e.target.value }))
                  }
                  data-testid="input-day-of-month"
                />
              </Field>
            ) : form.frequency === "onetime" ? (
              <Field label="Date">
                <input
                  id="bill-onetime-date"
                  className={input}
                  type="date"
                  value={form.oneTimeDate}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, oneTimeDate: e.target.value }))
                  }
                  data-testid="input-onetime-date"
                />
              </Field>
            ) : (
              <Field label="First occurrence">
                <input
                  id="bill-anchor"
                  className={input}
                  type="date"
                  value={form.anchorDate}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, anchorDate: e.target.value }))
                  }
                  data-testid="input-anchor-date"
                />
              </Field>
            )}

            {/* (#690) Category picker — links this bill/income item to a
                Budget envelope. The Budget page's bill-rollup sums every
                active recurring item linked to a category into that
                envelope's planned amount. Options are filtered by kind
                (income ↔ expense) and grouped by their Budget group so
                the list reads the same as on the Budget page. */}
            {(() => {
              const wantKind = form.kind === "income" ? "income" : "expense";
              const eligible = (categories ?? []).filter(
                // Task #690 — also exclude the "My budget" group: that bucket is
                // for personal envelopes explicitly NOT tied to a bill, so a bill
                // must never be able to link into it. Server-side guard in
                // /api/recurring-items enforces the same rule.
                (c) =>
                  c.kind === wantKind &&
                  !c.excludeFromBudget &&
                  c.groupName !== MY_BUDGET_GROUP,
              );
              const grouped = new Map<string, typeof eligible>();
              for (const c of eligible) {
                const arr = grouped.get(c.groupName) ?? [];
                arr.push(c);
                grouped.set(c.groupName, arr);
              }
              for (const arr of grouped.values()) {
                arr.sort(
                  (a, b) =>
                    a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
                );
              }
              // Bills auto-linked to a debt take their Budget category
              // from the debt's matched "Debt — Minimum Payments" row,
              // not from this picker. Keep the dropdown visible (so the
              // user sees what's wired) but read-only with a hint.
              const debtLinked = !!editing?.debtId;
              return (
                <Field label="Category">
                  <Select
                    value={form.categoryId ? form.categoryId : NO_CATEGORY}
                    onValueChange={(v) =>
                      setForm((f) => ({
                        ...f,
                        categoryId: v === NO_CATEGORY ? "" : v,
                      }))
                    }
                    disabled={debtLinked}
                  >
                    <SelectTrigger
                      id="bill-category"
                      className={input}
                      data-testid="select-category"
                    >
                      <SelectValue placeholder="— None —" />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      <SelectItem value={NO_CATEGORY} data-testid="select-category-none">
                        — None —
                      </SelectItem>
                      {Array.from(grouped.entries()).map(([groupName, cats]) => (
                        <SelectGroup key={groupName}>
                          <SelectLabel className={`px-2 pb-1 pt-2 ${fieldLabel}`}>
                            {groupName}
                          </SelectLabel>
                          {cats.map((c) => (
                            <SelectItem
                              key={c.id}
                              value={c.id}
                              data-testid={`select-category-option-${c.id}`}
                            >
                              {c.name}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      ))}
                    </SelectContent>
                  </Select>
                  {/* ⚠️ These two captions are MUTUALLY EXCLUSIVE and an e2e spec
                      asserts it: when the item is debt-linked the envelope
                      sentence must have count 0 on the page. */}
                  {debtLinked ? (
                    <p className="text-micro text-neutral-500">
                      Linked to a debt — category comes from its Debt — Minimum
                      Payments row.
                    </p>
                  ) : (
                    <p className="text-micro text-neutral-500">
                      Pick an envelope to roll this item into on the Budget page.
                    </p>
                  )}
                </Field>
              );
            })()}

            <label className="mb-3 flex items-center gap-2 text-body text-neutral-700">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))}
                data-testid="checkbox-active"
              />
              Active
            </label>

            <DialogFooter className="!justify-between gap-2">
              {editing ? (
                <button
                  type="button"
                  className={btnDanger}
                  onClick={onDelete}
                  data-testid="button-delete"
                >
                  Delete
                </button>
              ) : (
                <span />
              )}
              <span className="flex flex-wrap items-center justify-end gap-2">
                {editingOneTime && (
                  <>
                    <Help>{`Move this ${itemNoun} keeps its match, skip and history on the new date; a far move asks for review, and so does a new amount. Create another ${itemNoun} adds a separate one with these details and leaves this one as it is.`}</Help>
                    {differsFromEditing && (
                      <button
                        type="button"
                        className={btnSecondary}
                        disabled={createItem.isPending || updateItem.isPending}
                        onClick={onCreateAnother}
                        data-testid="button-create-another"
                      >
                        Create another {itemNoun}
                      </button>
                    )}
                  </>
                )}
                <button
                  type="submit"
                  className={btn}
                  disabled={createItem.isPending || updateItem.isPending}
                  data-testid="button-save"
                >
                  {editing ? (movesOneTime ? `Move this ${itemNoun}` : "Save changes") : "Add item"}
                </button>
              </span>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

type BillRow = {
  key: string;
  date: string | null;
  name: string;
  envelope: string;
  every: string;
  amount: number;
  active: boolean;
  /** Null for a debt minimum: the summary serves no matched amount for it. */
  status: ReturnType<typeof billStatus> | null;
  actual: number;
  item?: RecurringItem;
  debtId?: string;
};

function ordinalOf(n: number): string {
  return everyLabel({ frequency: "monthly", dayOfMonth: n, anchorDate: null });
}

/** This month's status of a bill: Due, Late, Paid, Paid $X when it is not the plan, Paused. A debt minimum shows none. */
function StatusChip({ row }: { row: BillRow }) {
  const s = row.status;
  if (!s) return null;
  if (s.kind === "paused") return <Chip className="font-normal text-secondary-ink">Paused</Chip>;
  if (s.kind === "paid") return <Chip tone="good">Paid</Chip>;
  if (s.kind === "off") return <Chip tone="bad">Paid {cents(row.actual)}</Chip>;
  if (s.kind === "late") return <Chip tone="bad">Late</Chip>;
  return <Chip>Due</Chip>;
}

/** One money-in row. "not in": its day passed and nothing has matched it this month. */
function MoneyInRow({ row, today, onOpen }: { row: BillsSummaryRow; today: string; onOpen: () => void }) {
  const item = row.item;
  const active = isActive(item);
  const notIn = active && !(Number(row.actualAmount) > 0) && row.nextOccurrence != null && row.nextOccurrence < today;
  return (
    <tr onClick={onOpen} data-testid={`row-bill-${item.id}`} className="cursor-pointer hover:bg-chrome-hover">
      <td className={`${td} font-semibold ${active ? "text-foreground" : "text-secondary-ink line-through"}`}>
        <span className="inline-flex flex-wrap items-center gap-2">
          {item.name}
          {notIn ? <Chip tone="bad" className="font-normal" data-testid={`not-in-${item.id}`}>not in</Chip> : null}
          {!active ? <Chip className="font-normal text-secondary-ink">Paused</Chip> : null}
        </span>
      </td>
      <td className={`${td} whitespace-nowrap text-secondary-ink`}>{row.nextOccurrence ? shortDate(row.nextOccurrence) : "—"}</td>
      <td className={`${tdNum} whitespace-nowrap font-semibold text-chip-good-ink`}>{cents(Math.abs(Number(item.amount) || 0))}</td>
    </tr>
  );
}
