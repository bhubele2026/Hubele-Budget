import { useCardNames } from "@/hooks/use-card-names";
import { useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { Collapse, GlideHeight } from "@/components/collapse";
import {
  useListTransactions,
  getListTransactionsQueryKey,
  type BudgetLineWithActual,
  type Transaction,
} from "@workspace/api-client-react";
import { CategoryChooser } from "@/components/category-chooser";
import { Chip, cents, whole } from "@/ui";
import { addDaysISO } from "@/lib/householdDay";
import { groupTxnsByCategory } from "@/lib/splitParts";
import { dayWord } from "./monthMath";
import { FigInline, type Fig } from "./rows";
import { input as inputControl, btnSm, btnLink, btnLinkDanger, btnSecondarySm } from "@/ui";

/** How many charges an opened row lists. One more is asked for, so a cut list is known and said on screen. */
export const CHARGE_CAP = 25;

// Phone: date, merchant, amount on the first line and the category picker under the merchant. From `sm`: five columns.
const CHARGE_GRID =
  "grid grid-cols-[3.75rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[4.5rem_minmax(0,1.6fr)_minmax(0,1fr)_minmax(9rem,12rem)_5.5rem] sm:gap-x-4";
const head = "text-micro font-medium uppercase tracking-label text-secondary-ink";

export interface PlanEdit {
  categoryId: string;
  amount: string;
}

/**
 * ⭐ AN OPENED ROW (mockup 07): the envelope's budget, then its charges for the month, each with a category picker.
 * Charges are fetched by category and month with a small limit, never the whole ledger; a list cut at the cap says so.
 */
export function OpenRow(props: {
  line: BudgetLineWithActual;
  header: ReactNode;
  monthStart: string;
  monthEnd: string;
  categories: ReadonlyArray<{ id: string; name: string }>;
  /** The server's pairing for this month: pending rows a posted row replaced, and the category a bare posted row inherited. */
  replacedPendingIds: readonly string[];
  inheritedCategories: ReadonlyArray<{ transactionId: string; categoryId: string }>;
  onSetPlan: (edit: PlanEdit) => void;
  planSaving: boolean;
  /** Income rows: a deposit shows as a plain amount, not a minus. */
  incoming?: boolean;
  /** The plan is set elsewhere (the weekly spending amount): shown, never edited here. */
  planReadOnly?: boolean;
  onReassign: (txId: string, next: string, prev: string | null) => void;
  reassigning: boolean;
  /** Rename and delete exist only for an envelope planned by hand (not backed by a bill or a debt). */
  onRename?: (name: string) => void;
  onDelete?: () => void;
  /** False while the row is closing: its details glide shut (height + fade) and `onClosed` says when it is gone. */
  open?: boolean;
  onClosed?: () => void;
  /** (click-in 2) The Spent chip opens the charges behind it. */
  spentFig?: Fig;
  /** (card paid) The payments to a linked card left out of this line: "Paid $X" opens them. */
  paidFig?: Fig;
}) {
  const { line } = props;
  const cardNames = useCardNames();
  // The details mount closed and glide open on the next frame (Collapse never animates its own first paint).
  const [shown, setShown] = useState(false);
  const wantOpen = props.open ?? true;
  useLayoutEffect(() => setShown(wantOpen), [wantOpen]);
  const params = {
    categoryId: line.categoryId,
    from: props.monthStart,
    to: props.monthEnd,
    excludeTransfers: true,
    limit: CHARGE_CAP + 1,
  };
  const q = useListTransactions(params, { query: { queryKey: getListTransactionsQueryKey(params) } });
  const loading = (q.isLoading && !q.data) || q.isPlaceholderData === true;
  const raw: Transaction[] = loading ? [] : (q.data ?? []);
  const capped = raw.length > CHARGE_CAP;
  const rows = useMemo(() => {
    const kept = capped ? raw.slice(0, CHARGE_CAP) : raw;
    // The same filing the server's actual uses: a replaced pending row counts nowhere, a split counts its part.
    const byCat = groupTxnsByCategory(kept, {
      replaced: new Set(props.replacedPendingIds),
      inherited: new Map(props.inheritedCategories.map((x) => [x.transactionId, x.categoryId] as const)),
      start: props.monthStart,
      end: addDaysISO(props.monthEnd, 1),
    });
    return byCat.get(line.categoryId) ?? [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, capped, props.replacedPendingIds, props.inheritedCategories, props.monthStart, props.monthEnd, line.categoryId]);

  const planned = Number.parseFloat(line.plannedAmount) || 0;
  const isExtra = line.categoryName === "Avalanche payment";
  const sources = line.plannedSource?.bills ?? [];

  return (
    <div
      className={`row-open relative -mx-2 -mt-2 p-2 ring-1 ${wantOpen ? "mb-3 bg-brand-wash/5 ring-brand-line" : "-mb-2 bg-transparent ring-transparent"}`}
      data-testid={`open-${line.categoryId}`}
    >
      {props.header}
      <Collapse open={shown} onClosed={props.onClosed}>
      <div className="px-2 pb-2 pt-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="text-micro font-medium uppercase tracking-label text-neutral-700">Budget</span>
          {isExtra || props.planReadOnly ? (
            <span className="fig text-body font-medium text-foreground">{whole(planned)}</span>
          ) : (
            <PlanField key={`${line.categoryId}-${line.plannedAmount}`} planned={planned} saving={props.planSaving} onSet={(amount) => props.onSetPlan({ categoryId: line.categoryId, amount })} />
          )}
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <FigInline fig={props.spentFig} className="rounded-full hover:bg-transparent hover:ring-2 hover:ring-brand-navy/25">
              <Chip>Spent {whole(line.actualAmount)}</Chip>
            </FigInline>
            {Number.parseFloat(line.cardPaidAmount) > 0 ? (
              <FigInline fig={props.paidFig} className="rounded-full hover:bg-transparent hover:ring-2 hover:ring-brand-navy/25">
                <Chip tone="good" data-testid="open-paid">Paid {whole(line.cardPaidAmount)}</Chip>
              </FigInline>
            ) : null}
            <Chip className="min-w-[7rem] justify-center" data-testid="open-count">{loading ? "…" : capped ? `Newest ${CHARGE_CAP} shown` : `${rows.length} ${rows.length === 1 ? "charge" : "charges"}`}</Chip>
          </span>
        </div>
        {sources.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5" data-testid="open-sources">
            {sources.map((b) => (
              <Chip key={b.id}>
                {b.name} · {whole(b.amount)}
              </Chip>
            ))}
          </div>
        ) : null}
        <GlideHeight className="mt-3">
        <div role="table" aria-label="Charges">
          <div role="row" className={`${CHARGE_GRID} hidden border-b border-brand-line pb-2 sm:grid`}>
            <span role="columnheader" className={head}>Date</span>
            <span role="columnheader" className={head}>Merchant</span>
            <span role="columnheader" className={head}>Paid with</span>
            <span role="columnheader" className={head}>Category</span>
            <span role="columnheader" className={`${head} text-right`}>Amount</span>
          </div>
          {rows.map((t) => (
            <div key={t.id} role="row" data-testid={`charge-${t.id}`} className={`${CHARGE_GRID} border-b border-brand-line py-2 text-label`}>
              <span role="cell" className="whitespace-nowrap">{dayWord(t.occurredOn)}</span>
              <span role="cell" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-medium">
                {cardNames.inLabel(t.displayName || t.description)}
                {t.pending ? <Chip>Pending</Chip> : null}
              </span>
              <span role="cell" className="hidden truncate text-secondary-ink sm:block">{t.account ?? ""}</span>
              <span role="cell" className="col-span-2 col-start-2 row-start-2 sm:col-span-1 sm:col-start-auto sm:row-start-auto">
                <CategoryChooser
                  value={line.categoryId}
                  categories={props.categories}
                  direction={props.incoming ? "in" : "out"}
                  ariaLabel={`Category for ${cardNames.inLabel(t.displayName || t.description)}`}
                  onChange={(next) => {
                    if (next !== line.categoryId) props.onReassign(t.id, next, t.categoryId ?? null);
                  }}
                  className={`w-full ${props.reassigning ? "pointer-events-none opacity-60" : ""}`}
                />
              </span>
              <span role="cell" className="fig text-right font-medium sm:col-start-auto">
                {cents((props.incoming ? 1 : -1) * (Number.parseFloat(t.amount) || 0))}
              </span>
            </div>
          ))}
          {!loading && rows.length === 0 ? <div className="py-3 text-label text-secondary-ink">No charges</div> : null}
        </div>
        </GlideHeight>
        {props.onRename || props.onDelete ? (
          <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
            {props.onRename ? <RenameField name={line.categoryName} onRename={props.onRename} /> : null}
            {props.onDelete ? (
              <button type="button" className={btnLinkDanger} onClick={props.onDelete} data-testid={`delete-${line.categoryId}`}>
                Delete
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      </Collapse>
    </div>
  );
}

/** `$ [ 0 ] a month [Set]`: type a number and Set (or Enter). */
function PlanField(props: { planned: number; saving: boolean; onSet: (amount: string) => void }) {
  const [text, setText] = useState(props.planned.toFixed(0) === String(props.planned) ? String(props.planned) : props.planned.toFixed(2));
  const parsed = Number.parseFloat(text);
  const valid = Number.isFinite(parsed) && parsed >= 0;
  const changed = valid && Math.round(parsed * 100) !== Math.round(props.planned * 100);
  const commit = () => {
    if (valid && changed) props.onSet(parsed.toFixed(2));
  };
  return (
    <span className="inline-flex items-center gap-2">
      <label className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-body text-secondary-ink">$</span>
        <input
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
          }}
          aria-label="Budget a month"
          data-testid="open-plan-input"
          className={`${inputControl} fig w-32 pl-6`}
        />
      </label>
      <span className="whitespace-nowrap text-micro text-secondary-ink">a month</span>
      <button type="button" className={btnSm} disabled={!changed || props.saving} onClick={commit} data-testid="open-plan-set">
        Set
      </button>
    </span>
  );
}

function RenameField(props: { name: string; onRename: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(props.name);
  if (!editing) {
    return (
      <button type="button" className={btnLink} onClick={() => { setDraft(props.name); setEditing(true); }} data-testid="rename-open">
        Rename
      </button>
    );
  }
  const save = () => {
    const next = draft.trim();
    setEditing(false);
    if (next && next !== props.name) props.onRename(next);
  };
  return (
    <span className="inline-flex items-center gap-2">
      <input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") save();
          if (e.key === "Escape") setEditing(false);
        }}
        aria-label="Envelope name"
        className={`${inputControl} w-44`}
        data-testid="rename-input"
      />
      <button type="button" className={btnSm} onClick={save}>
        Save
      </button>
      <button type="button" className={btnSecondarySm} onClick={() => setEditing(false)}>
        Cancel
      </button>
    </span>
  );
}
