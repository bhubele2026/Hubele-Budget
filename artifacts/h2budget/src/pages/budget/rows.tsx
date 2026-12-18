import type { ReactNode } from "react";
import { Card, Chip, GrowFill, whole } from "@/ui";
import type { EnvelopeRow } from "@/lib/envelopeOver";
import { useCardNames } from "@/hooks/use-card-names";

/** A 6 px track with a fill (orange over, teal money in, navy otherwise) and the thin tick at today's share. It grows from zero once. */
export function MiniBar(props: { spent: number; plan: number; todayShare?: number; tone?: "ink" | "money"; over?: boolean; index?: number }) {
  const over = props.over ?? (props.plan > 0 ? props.spent > props.plan : props.spent > 0);
  const fill = props.plan > 0 ? Math.max(0, Math.min(1, props.spent / props.plan)) : props.spent > 0 ? 1 : 0;
  const color = over ? "bg-bad" : props.tone === "money" ? "bg-money-in" : "bg-brand-fill";
  return (
    <div className="relative h-1.5 w-full rounded-full bg-track" aria-hidden>
      <GrowFill pct={fill * 100} index={props.index} className={color} />
      {props.todayShare != null && props.todayShare > 0 ? (
        <span
          className="absolute -top-[3px] h-3 w-0.5 rounded-full bg-tick"
          style={{ left: `calc(${Math.max(0, Math.min(1, props.todayShare)) * 100}% - 1px)` }}
        />
      ) : null}
    </div>
  );
}

/** The orange "No budget" mark beside an envelope that has spending and no plan. */
export function NoBudgetChip() {
  return <Chip tone="bad">No budget</Chip>;
}

/**
 * One envelope on the "Over" view: name (with its mark), an orange bar sized against the biggest over, the amount over.
 * Its own grid, so the name may wrap on a phone instead of clipping its "No budget" mark.
 */
export function OverRow(props: { row: EnvelopeRow; max: number; open: boolean; onToggle: () => void; index?: number }) {
  const { row } = props;
  const cardNames = useCardNames();
  const pct = props.max > 0 ? Math.max(0, Math.min(100, (row.over / props.max) * 100)) : 0;
  return (
    <button
      type="button"
      onClick={props.onToggle}
      aria-expanded={props.open}
      data-testid={`row-${row.id}`}
      className="press grid w-full grid-cols-[minmax(0,1.5fr)_minmax(2rem,1fr)_auto] items-center gap-3 rounded-control py-2 text-left text-body hover:bg-chrome-hover sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] sm:gap-4"
    >
      <span className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-foreground ${props.open ? "font-medium" : ""}`}>
        {cardNames.savedName(row.name)}
        {row.noBudget ? <NoBudgetChip /> : null}
      </span>
      <span className="h-1.5 rounded-full bg-track" aria-hidden>
        <GrowFill pct={pct} index={props.index} className="bg-bad" />
      </span>
      <span className="fig min-w-[3.5rem] text-right font-medium text-foreground">{whole(row.over)}</span>
    </button>
  );
}

/**
 * One envelope on the "All" view: name, plan bar, spent, plan (or a `Set` chip when there is no plan).
 * The whole row is one button; it opens in place.
 */
export function AllRow(props: {
  row: EnvelopeRow;
  todayShare?: number;
  tone?: "ink" | "money";
  open: boolean;
  onToggle: () => void;
  /** A small chip after the name ("$350 a week", "2 paydays"). */
  note?: ReactNode;
  index?: number;
}) {
  const { row } = props;
  const cardNames = useCardNames();
  const over = row.over > 0;
  return (
    <button
      type="button"
      onClick={props.onToggle}
      aria-expanded={props.open}
      data-testid={`row-${row.id}`}
      className="press grid w-full grid-cols-[minmax(0,1fr)_minmax(3rem,0.8fr)_4rem_3.75rem] items-center gap-3 rounded-control py-2 text-left text-body hover:bg-chrome-hover sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_4.25rem_4.25rem] sm:gap-4"
    >
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-foreground">
        <span className="truncate">{cardNames.savedName(row.name)}</span>
        {props.note}
      </span>
      <MiniBar spent={row.spent} plan={row.plan} todayShare={props.todayShare} tone={props.tone} over={row.extraToDebt ? false : over} index={props.index} />
      <span className={`fig text-right font-medium ${over ? "text-bad" : "text-foreground"}`}>{whole(row.spent)}</span>
      <span className="fig text-right text-secondary-ink">
        {row.plan > 0 ? (
          whole(row.plan)
        ) : row.extraToDebt ? (
          whole(0)
        ) : (
          <span className="inline-block rounded-full bg-chip-bg px-2.5 py-0.5 text-micro font-medium text-foreground">Set</span>
        )}
      </span>
    </button>
  );
}

/** A group card: title, `spent of plan`, the Spent / Plan column heads, then its rows. */
export function GroupCard(props: {
  title: string;
  spent: number;
  plan: number;
  over?: boolean;
  testId: string;
  children: ReactNode;
}) {
  const over = props.over ?? (props.plan > 0 ? props.spent > props.plan : props.spent > 0);
  return (
    <Card
      data-testid={props.testId}
      title={props.title}
      aside={
        <>
          <span className={`font-medium ${over ? "text-bad" : "text-foreground"}`}>{whole(props.spent)}</span> of {whole(props.plan)}
        </>
      }
    >
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(3rem,0.8fr)_4rem_3.75rem] gap-3 pb-1 text-micro text-secondary-ink sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_4.25rem_4.25rem] sm:gap-4">
        <span />
        <span />
        <span className="text-right">Spent</span>
        <span className="text-right">Plan</span>
      </div>
      {props.children}
    </Card>
  );
}

/** The folded rows of a group as ONE row ("6 smaller minimums"): the sum of what it hides; click to open the rest in place. */
export function FoldRow(props: { label: string; spent: number; plan: number; todayShare?: number; open: boolean; onToggle: () => void; testId: string }) {
  return (
    <button
      type="button"
      onClick={props.onToggle}
      aria-expanded={props.open}
      data-testid={props.testId}
      className="press grid w-full grid-cols-[minmax(0,1fr)_minmax(3rem,0.8fr)_4rem_3.75rem] items-center gap-3 rounded-control py-2 text-left text-body hover:bg-chrome-hover sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_4.25rem_4.25rem] sm:gap-4"
    >
      <span className="truncate text-foreground">{props.open ? "Fewer" : props.label}</span>
      <MiniBar spent={props.spent} plan={props.plan} todayShare={props.todayShare} />
      <span className="fig text-right font-medium text-foreground">{whole(props.spent)}</span>
      <span className="fig text-right text-secondary-ink">{whole(props.plan)}</span>
    </button>
  );
}
