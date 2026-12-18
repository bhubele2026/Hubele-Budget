import { useMemo, type ReactNode } from "react";
import type { AmexSummaryCard, Debt, DebtBalanceHistoryEntry, Transaction } from "@workspace/api-client-react";
import { MerchantRenamePopover } from "@/components/merchant-rename-popover";
import { CardPayModeChip } from "@/components/amex-pay-mode";
import { Chip, whole } from "@/ui";
import { fmtPct } from "@/lib/avalanche";
import type { DayBar } from "@/lib/cardsPeriod";

/**
 * (Stage 4) The Cards page's pieces: one card's line in "Owed", the by-day bars, the balance history that opens under a
 * balance, and a row's "more". Pure display: every figure arrives ready from the server's answers; nothing here adds
 * money up except laying bars against the longest.
 */

const ACTION =
  "press inline-flex min-h-8 items-center rounded-full bg-chip-bg px-3 text-micro font-semibold text-foreground hover:bg-chrome-press disabled:opacity-50";

/** The card's name ••last4, as its tab and the summary word it. */
export function cardLabelOf(c: Pick<AmexSummaryCard, "name" | "mask">): string {
  return c.mask ? `${c.name} ••${c.mask}` : c.name;
}

/** One card in the Owed card: name, balance (click for its history), bar, then the chips. A missing figure stays blank. */
export function OwedCardLine({
  card,
  debt,
  max,
  historyOpen,
  onToggleHistory,
  addNode,
  history,
}: {
  card: AmexSummaryCard;
  debt: Debt | undefined;
  /** The largest balance of the cards, for the bar. */
  max: number;
  historyOpen: boolean;
  onToggleHistory: () => void;
  addNode?: ReactNode;
  history: ReactNode;
}) {
  const owed = card.owed == null ? null : Number(card.owed);
  const apr = debt && Number(debt.apr) > 0 ? fmtPct(Number(debt.apr)) : null;
  const statement = debt?.statement?.balance != null && Number(debt.statement.balance) > 0 ? whole(debt.statement.balance) : null;
  const minimum = debt && Number(debt.minPayment) > 0 ? whole(debt.minPayment) : null;
  const pct = owed != null && max > 0 ? Math.max(2, Math.min(100, (owed / max) * 100)) : 0;
  return (
    <div className="border-t border-brand-line pt-4" data-testid={`cards-owed-${card.accountId}`}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-title font-semibold text-foreground">{cardLabelOf(card)}</h3>
        <button
          type="button"
          onClick={onToggleHistory}
          aria-expanded={historyOpen}
          aria-label={`${cardLabelOf(card)} balance history`}
          data-testid={`cards-balance-${card.accountId}`}
          className="press fig rounded-control text-[1.375rem] font-bold leading-tight text-foreground hover:bg-chrome-hover"
        >
          {whole(card.owed)}
        </button>
      </div>
      <div className="my-2 h-2.5 rounded-full bg-chip-bg" aria-hidden>
        <div className="h-full rounded-full bg-money-in" style={{ width: `${pct}%` }} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {apr ? <Chip>{apr}</Chip> : null}
        {statement ? <Chip>Statement {statement}</Chip> : minimum ? <Chip>Minimum {minimum}</Chip> : null}
        <CardPayModeChip card={card} addNode={addNode} />
      </div>
      {historyOpen ? history : null}
    </div>
  );
}

/** The bars of a period (one per day, or per month for a year), against the tallest. HTML text, so labels stay 12 px. */
export function ChargeBars({ bars }: { bars: ReadonlyArray<DayBar> }) {
  const max = useMemo(() => bars.reduce((m, b) => Math.max(m, b.value), 0), [bars]);
  return (
    <div className="flex h-28 items-end gap-1" role="img" aria-label="Charged by day" data-testid="cards-day-bars">
      {bars.map((b) => {
        const h = max > 0 ? Math.max(2, (b.value / max) * 100) : 2;
        return (
          <div key={b.key} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end" title={`${b.key}: ${whole(b.value)}`}>
            <div className="w-full rounded-sm bg-brand-fill" style={{ height: `calc(${h}% - 1.25rem)`, minHeight: 2 }} />
            <span className="mt-1 h-4 whitespace-nowrap text-micro leading-4 text-secondary-ink">{b.label}</span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * The balance history that opens under a balance: the balances the card's debt row recorded, the last of each month
 * (`GET /debts/balance-history`), twelve months at most. Nothing is estimated: no entries, no bars.
 */
export function BalanceHistory({ entries, current }: { entries: ReadonlyArray<DebtBalanceHistoryEntry>; current: string | null }) {
  const months = useMemo(() => {
    const last = new Map<string, { on: string; balance: number }>();
    for (const e of [...entries].sort((a, b) => a.recordedOn.localeCompare(b.recordedOn))) {
      last.set(e.recordedOn.slice(0, 7), { on: e.recordedOn, balance: Number(e.balance) });
    }
    return [...last.entries()].slice(-12).map(([key, v]) => ({ key, ...v }));
  }, [entries]);
  const max = months.reduce((m, x) => Math.max(m, x.balance), 0);
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return (
    <div className="mt-3 rounded-card bg-chrome-hover p-3" data-testid="cards-balance-history">
      {months.length === 0 ? (
        <p className="text-micro text-secondary-ink">{current == null ? "—" : "No history yet"}</p>
      ) : (
        <div className="flex h-24 items-end gap-1">
          {months.map((m) => (
            <div key={m.key} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end" title={`${m.on}: ${whole(m.balance)}`}>
              <div
                className="w-full rounded-sm bg-money-in"
                style={{ height: `calc(${max > 0 ? Math.max(2, (m.balance / max) * 100) : 2}% - 1.25rem)`, minHeight: 2 }}
              />
              <span className="mt-1 h-4 whitespace-nowrap text-micro leading-4 text-secondary-ink">{names[Number(m.key.slice(5, 7)) - 1]}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * A row's more, opened under it: rename the merchant, split by category, count a transfer as spending, mark a card
 * payment as going to a card outside the debt plan, mark reviewed. Each calls the handler the page already had.
 */
export function RowMore({
  t,
  disabled,
  onSplit,
  onClearTransfer,
  onSetExternal,
  onSetReviewed,
}: {
  t: Transaction;
  disabled: boolean;
  onSplit: () => void;
  onClearTransfer: () => void;
  onSetExternal: (v: boolean) => void;
  onSetReviewed: (next: boolean) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 py-2" data-testid={`cards-row-more-${t.id}`}>
      <MerchantRenamePopover tx={t} triggerLabel="Rename" />
      <button type="button" className={ACTION} onClick={onSplit} data-testid={`split-category-${t.id}`}>
        Split
      </button>
      {t.isTransfer ? (
        <button type="button" className={ACTION} disabled={disabled} onClick={onClearTransfer} data-testid={`button-clear-transfer-${t.id}`}>
          Count as spending
        </button>
      ) : null}
      {t.isExternalCardPayment || t.isTransfer ? (
        t.isExternalCardPayment ? (
          <button type="button" className={ACTION} disabled={disabled} onClick={() => onSetExternal(false)} data-testid={`button-clear-external-card-${t.id}`}>
            Outside the plan · Clear
          </button>
        ) : (
          <button type="button" className={ACTION} disabled={disabled} onClick={() => onSetExternal(true)} data-testid={`button-mark-external-card-${t.id}`}>
            Card outside the plan
          </button>
        )
      ) : null}
      <button type="button" className={ACTION} disabled={disabled} onClick={() => onSetReviewed(!t.reviewed)} data-testid={`button-row-reviewed-${t.id}`}>
        {t.reviewed ? "Not reviewed" : "Reviewed"}
      </button>
    </div>
  );
}
