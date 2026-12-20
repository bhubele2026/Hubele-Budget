import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListTransactionsQueryKey,
  useBulkUpdateTransactions,
  useListCategories,
  useListTransactions,
  useUpdateTransaction,
  type Transaction,
} from "@workspace/api-client-react";
import { LedgerColumns } from "@/components/account-page/ledger-columns";
import { LEDGER_GRID_REGISTER_CARD } from "@/components/account-page/ledger-grid";
import { AccountTransactionRow } from "@/components/account-page/transaction-row";
import { SplitByCategoryHost } from "@/components/splits/SplitByCategoryHost";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { toast } from "@/hooks/use-toast";
import { useReviewInboxSplit } from "@/hooks/useReviewInboxCount";
import { useNeedsYouMark } from "@/hooks/useNeedsYouMark";
import { cn, formatCurrency } from "@/lib/utils";
import { fmtMoney } from "@/lib/money";
import { shiftedRange } from "@/lib/registerRange";
import type { RangeMode } from "@/lib/timeRange";
import { CategoryChooser } from "@/components/category-chooser";
import { Chip, emptyNote } from "@/ui";
import type { AccountEntry } from "@/pages/next/accounts/entries";
import { RegisterFrame, RegisterGroup } from "./RegisterFrame";
import { RegisterToolbar } from "./RegisterToolbar";
import { dayWords } from "./words";

/**
 * (Stage 3) A CARD IN THE REGISTER: the card's rows in the same flat table as a bank's (date, merchant, category,
 * amount, `⋯`), through the same row component and toolbar. One bounded read of the window (newest first, 100 rows at
 * most, the server's `search`). A card has no running balance in the app, so that column is not drawn: never invented.
 * A row takes a category and nothing else; `⋯` keeps split, count a transfer as spending, a card outside the plan, reviewed.
 */
const LIMIT = 100;

export function CardRegister({ entry }: { entry: AccountEntry }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<RangeMode>("wk");
  const [shift, setShift] = useState(0);
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchText.trim()), 250);
    return () => clearTimeout(t);
  }, [searchText]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [splitTx, setSplitTx] = useState<Transaction | null>(null);
  const paneRef = useRef<HTMLDivElement | null>(null);

  const range = useMemo(() => shiftedRange(mode, shift), [mode, shift]);
  const params = useMemo(
    () => ({ plaidAccountId: entry.plaidAccountId, from: range.from, to: range.to, limit: LIMIT, ...(search ? { search } : {}) }),
    [entry.plaidAccountId, range, search],
  );
  const listQ = useListTransactions(params, { query: { queryKey: getListTransactionsQueryKey(params) } });
  const rows = listQ.data;
  const categoriesQ = useListCategories();
  const categories = categoriesQ.data;
  const needsYou = useReviewInboxSplit()?.card ?? null;
  const counted = useNeedsYouMark();
  const updateTx = useUpdateTransaction();
  const bulk = useBulkUpdateTransactions();

  useEffect(() => setSelected(new Set()), [entry.plaidAccountId, mode, shift, search]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: getListTransactionsQueryKey() });
    void qc.invalidateQueries({ queryKey: ["/api/amex/summary"] });
  };
  const setCategory = async (t: Transaction, categoryId: string | null) => {
    try {
      await updateTx.mutateAsync({ id: t.id, data: { categoryId } });
      refresh();
    } catch (e) {
      toast({ title: "Couldn't update category", description: (e as Error).message, variant: "destructive" });
    }
  };
  const setFlag = (t: Transaction, data: { isTransfer: false } | { isExternalCardPayment: boolean }) =>
    updateTx.mutate({ id: t.id, data }, { onSuccess: refresh });
  const setReviewed = async (t: Transaction, next: boolean) => {
    try {
      await bulk.mutateAsync({ data: { ids: [t.id], patch: { reviewed: next } } });
      refresh();
    } catch (e) {
      toast({ title: "Couldn't update", description: (e as Error).message, variant: "destructive" });
    }
  };
  const bulkCategory = async (categoryId: string) => {
    const ids = [...selected];
    if (ids.length === 0 || !categoryId) return;
    try {
      await bulk.mutateAsync({ data: { ids, patch: { categoryId } } });
      toast({ title: `Filed ${ids.length} ${ids.length === 1 ? "row" : "rows"}` });
      setSelected(new Set());
      refresh();
    } catch (e) {
      toast({ title: "Couldn't update", description: (e as Error).message, variant: "destructive" });
    }
  };
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const nextDisabled = shift >= 0;
  const list = rows ?? [];
  const capped = list.length >= LIMIT;
  const toolbar = (
    <RegisterToolbar
      mode={mode}
      onMode={(m) => {
        setMode(m);
        setShift(0);
      }}
      label={range.label}
      onPrev={() => setShift((n) => n - 1)}
      onNext={() => setShift((n) => Math.min(0, n + 1))}
      nextDisabled={nextDisabled}
      search={searchText}
      onSearch={setSearchText}
      needsYou={needsYou}
      rows={rows === undefined ? "" : `${list.length}${capped ? "+" : ""} ${list.length === 1 ? "row" : "rows"}`}
    >
      {selected.size > 0 ? (
        <CategoryChooser
          ariaLabel="Category for the selected rows"
          value=""
          placeholder={`Category · ${selected.size}`}
          categories={categories}
          onChange={(v) => void bulkCategory(v)}
        />
      ) : null}
    </RegisterToolbar>
  );
  return (
    <>
      <RegisterFrame pane={toolbar} paneRef={paneRef} data-testid="card-register">
        <RegisterGroup columnHeader={<LedgerColumns gridClass={LEDGER_GRID_REGISTER_CARD} cardLabel={null} bucketsLabel={null} dateLabel="Date" amountLabel="Amount" caps />}>
          {rows === undefined ? (
            <div className="skeleton m-4 h-32 rounded-card" aria-busy="true" />
          ) : list.length === 0 ? (
            <p className={cn(emptyNote, "px-5 py-6")} data-testid="card-register-none">—</p>
          ) : (
            list.map((t) => {
              const amount = Number(t.amount);
              return (
                <AccountTransactionRow
                  key={t.id}
                  tx={t}
                  testId={`row-card-${t.id}`}
                  selected={selected.has(t.id)}
                  onToggleSelect={() => toggle(t.id)}
                  categories={categories}
                  onCategoryChange={(id) => void setCategory(t, id)}
                  onQuickDate={() => {}}
                  hideDate
                  onSplit={() => setSplitTx(t)}
                  gridClass={`${LEDGER_GRID_REGISTER_CARD} min-h-12 border-t border-brand-line`}
                  showCard={false}
                  bucketsNode={null}
                  nameRenames
                  metaNode={null}
                  dateNode={t.pending ? <Chip>Pending</Chip> : <span className="fig">{dayWords(t.occurredOn.slice(0, 10))}</span>}
                  unsure={counted(t.id)}
                  amountNode={
                    <span className={cn("fig font-medium", amount > 0 ? "text-chip-good-ink" : "text-foreground")} data-testid={`amount-${t.id}`}>
                      {fmtMoney(amount, { signed: true })}
                    </span>
                  }
                  menuExtra={
                    <>
                      <DropdownMenuItem data-testid={`button-split-tx-${t.id}`} onSelect={() => setSplitTx(t)}>Split</DropdownMenuItem>
                      {t.isTransfer ? (
                        <DropdownMenuItem data-testid={`button-clear-transfer-${t.id}`} onSelect={() => setFlag(t, { isTransfer: false })}>Count as spending</DropdownMenuItem>
                      ) : null}
                      {t.isExternalCardPayment || t.isTransfer ? (
                        <DropdownMenuItem data-testid={`button-external-card-${t.id}`} onSelect={() => setFlag(t, { isExternalCardPayment: !t.isExternalCardPayment })}>
                          {t.isExternalCardPayment ? "Card outside the plan · Clear" : "Card outside the plan"}
                        </DropdownMenuItem>
                      ) : null}
                      <DropdownMenuItem data-testid={`button-row-reviewed-${t.id}`} onSelect={() => void setReviewed(t, !t.reviewed)}>
                        {t.reviewed ? "Mark unreviewed" : "Mark reviewed"}
                      </DropdownMenuItem>
                    </>
                  }
                />
              );
            })
          )}
        </RegisterGroup>
        {capped ? (
          <p className="border-t border-brand-line px-5 py-2 text-micro text-secondary-ink" data-testid="card-register-cap">
            The newest {LIMIT} rows of {range.label}.
          </p>
        ) : null}
      </RegisterFrame>
      <SplitByCategoryHost tx={splitTx} categories={categories ?? []} onClose={() => setSplitTx(null)} />
    </>
  );
}
