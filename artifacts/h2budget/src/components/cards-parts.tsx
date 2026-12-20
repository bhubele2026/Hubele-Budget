import { useMemo, type CSSProperties, type ReactNode } from "react";
import type { AmexSummaryCard, Debt, DebtBalanceHistoryEntry, Transaction } from "@workspace/api-client-react";
import { MerchantRenamePopover } from "@/components/merchant-rename-popover";
import { CardPayModeChip } from "@/components/amex-pay-mode";
import { Clickable } from "@/components/details/Clickable";
import { Collapse } from "@/components/collapse";
import { useGrow } from "@/lib/useGrow";
import { Chip, GrowFill, useHero, whole } from "@/ui";
import { fmtPct } from "@/lib/avalanche";
import type { DayBar } from "@/lib/cardsPeriod";
import { nameWithMask } from "@/lib/accountIdentity";

/**
 * (Stage 4) The Cards page's pieces: one card's line in "Owed", the by-day bars, the balance history that opens under a
 * balance, and a row's "more". Pure display: every figure arrives ready from the server's answers; nothing here adds
 * money up except laying bars against the longest.
 */

const ACTION =
  "press inline-flex min-h-8 items-center rounded-full bg-chip-bg px-3 text-micro font-medium text-foreground hover:bg-chrome-press disabled:opacity-50";

/** The card's name ••last4, as its tab and the summary word it. */
export function cardLabelOf(c: Pick<AmexSummaryCard, "name" | "mask">): string {
  return nameWithMask(c.name, c.mask);
}

/** One card in the Owed card: name, balance (click for its history), bar, then the chips. A missing figure stays blank. */
export function OwedCardLine({
  card,
  name,
  debt,
  max,
  historyOpen,
  onToggleHistory,
  addNode,
  history,
}: {
  card: AmexSummaryCard;
  /** The name every place uses for this card (told apart from a card that reads alike); the card's own when absent. */
  name?: string;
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
  const hero = useHero();
  const label = cardLabelOf({ name: name ?? card.name, mask: card.mask });
  return (
    <div className={`border-t pt-4 ${hero ? "border-hero-grid" : "border-brand-line"}`} data-testid={`cards-owed-${card.accountId}`}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 title={label} className={`line-clamp-2 min-w-0 text-title font-medium [overflow-wrap:anywhere] ${hero ? "text-hero-ink" : "text-foreground"}`}>{label}</h3>
        <button
          type="button"
          onClick={onToggleHistory}
          aria-expanded={historyOpen}
          aria-label={`${label} balance history`}
          data-testid={`cards-balance-${card.accountId}`}
          className={`press fig shrink-0 rounded-control px-1.5 text-medium font-medium leading-tight tracking-figure ${hero ? "text-hero-ink hover:bg-hero-chip" : "text-foreground hover:bg-chrome-hover"}`}
        >
          {whole(card.owed)}
        </button>
      </div>
      <div className={`my-2.5 h-1.5 rounded-full ${hero ? "bg-hero-track" : "bg-track"}`} aria-hidden>
        <GrowFill pct={pct} className={hero ? "bg-hero-good" : "bg-money-in"} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {apr ? <Chip>{apr}</Chip> : null}
        {statement ? <Chip>Statement {statement}</Chip> : minimum ? <Chip>Minimum {minimum}</Chip> : null}
        <CardPayModeChip card={card} addNode={addNode} />
      </div>
      <Collapse open={historyOpen}>{history}</Collapse>
    </div>
  );
}

/** One upright bar: a soft rounded track with a fully rounded fill that grows from the base once (`useGrow`, as the row bars do). */
function UprightBar({ pct, index, tone }: { pct: number; index: number; tone: string }) {
  const hero = useHero();
  const grow = useGrow(pct, index);
  const style: CSSProperties = { height: grow.style.width, ["--bar-i" as string]: (grow.style as Record<string, string | number>)["--bar-i"] };
  return (
    <div className={`flex h-full w-1.5 items-end rounded-full sm:w-2.5 ${hero ? "bg-hero-track" : "bg-track"}`}>
      <div className={`bar-rise w-full rounded-full ${tone}`} style={style} onTransitionEnd={grow.onTransitionEnd} />
    </div>
  );
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The bars of a period (one per day, or per month for a year), against the tallest. HTML text, so labels stay 12 px.
 * With `onOpenDay` a bar that is a day (not a year's months) is a button over its WHOLE column, filled part or not, so
 * a $0 day opens too (click-in: the rows behind the bar); the hover tooltip stays.
 */
export function ChargeBars({
  bars,
  onOpenDay,
  onWarmDay,
  dayLabel,
}: {
  bars: ReadonlyArray<DayBar>;
  onOpenDay?: (bar: DayBar, trigger: HTMLElement) => void;
  onWarmDay?: (bar: DayBar) => void;
  dayLabel?: (bar: DayBar) => string;
}) {
  const max = useMemo(() => bars.reduce((m, b) => Math.max(m, b.value), 0), [bars]);
  return (
    <div className="flex h-28 items-stretch gap-1" role={onOpenDay ? "group" : "img"} aria-label="Charged by day" data-testid="cards-day-bars">
      {bars.map((b, i) => {
        const h = max > 0 && b.value > 0 ? Math.max(4, (b.value / max) * 100) : 0;
        const inner = (
          <>
            <div className="flex min-h-0 w-full flex-1 justify-center">
              <UprightBar pct={h} index={i} tone="bg-brand-fill" />
            </div>
            <span className="mt-1.5 h-4 whitespace-nowrap text-micro leading-4 text-secondary-ink">{b.label}</span>
          </>
        );
        if (onOpenDay && ISO_DAY.test(b.key)) {
          return (
            <Clickable
              key={b.key}
              label={dayLabel ? dayLabel(b) : `Show ${b.key}`}
              onOpen={(el) => onOpenDay(b, el)}
              onWarm={onWarmDay ? () => onWarmDay(b) : undefined}
              title={`${b.key}: ${whole(b.value)}`}
              data-testid={`cards-day-${b.key}`}
              className="h-full min-w-0 flex-1 flex-col items-center justify-start px-0"
            >
              {inner}
            </Clickable>
          );
        }
        return (
          <div key={b.key} className="flex h-full min-w-0 flex-1 flex-col items-center" title={`${b.key}: ${whole(b.value)}`}>
            {inner}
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
  const hero = useHero();
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return (
    <div className={`mt-3 border-t pt-3 ${hero ? "border-hero-grid" : "border-brand-line"}`} data-testid="cards-balance-history">
      {months.length === 0 ? (
        <p className={`text-micro ${hero ? "text-hero-ink-2" : "text-secondary-ink"}`}>{current == null ? "—" : "No history yet"}</p>
      ) : (
        <div className="flex h-24 items-stretch gap-1">
          {months.map((m, i) => (
            <div key={m.key} className="flex h-full min-w-0 flex-1 flex-col items-center" title={`${m.on}: ${whole(m.balance)}`}>
              <div className="flex min-h-0 w-full flex-1 justify-center">
                <UprightBar pct={max > 0 && m.balance > 0 ? Math.max(4, (m.balance / max) * 100) : 0} index={i} tone={hero ? "bg-hero-good" : "bg-money-in"} />
              </div>
              <span className={`mt-1.5 h-4 whitespace-nowrap text-micro leading-4 ${hero ? "text-hero-ink-2" : "text-secondary-ink"}`}>
                {names[Number(m.key.slice(5, 7)) - 1]}
              </span>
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
