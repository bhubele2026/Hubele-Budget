import type { ReactNode } from "react";
import { Card, Chip, GrowFill, whole } from "@/ui";
import type { EnvelopeRow } from "@/lib/envelopeOver";
import { useCardNames } from "@/hooks/use-card-names";
import { Clickable } from "@/components/details/Clickable";
import { cn } from "@/lib/utils";

/** (click-in 2) What a figure opens: its words, the opener (gets the button so focus returns to it) and the warm-up on hover. */
export interface Fig {
  label: string;
  open: (trigger: HTMLButtonElement) => void;
  warm?: () => void;
}

/** A figure's hit area laid over the figure in a row (a sibling of the row's own button, never inside it): no layout change. */
function FigOver({ fig, className }: { fig: Fig; className: string }) {
  return (
    <Clickable
      label={fig.label}
      onOpen={fig.open}
      onWarm={fig.warm}
      className={cn("absolute inset-y-0.5 min-h-0 min-w-0 rounded-control hover:bg-transparent hover:ring-1 hover:ring-brand-navy/25", className)}
    >
      {""}
    </Clickable>
  );
}

/** A figure inside a header line (a group's "spent of plan"): the number itself is the button. */
export function FigInline({ fig, children, className }: { fig?: Fig; children: ReactNode; className?: string }) {
  if (!fig) return <>{children}</>;
  return (
    <Clickable label={fig.label} onOpen={fig.open} onWarm={fig.warm} className={cn("inline-flex min-h-0 min-w-0 justify-start px-1 -mx-1 py-0.5 -my-0.5 align-baseline", className)}>
      {children}
    </Clickable>
  );
}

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
export function OverRow(props: { row: EnvelopeRow; max: number; open: boolean; onToggle: () => void; index?: number; overFig?: Fig }) {
  const { row } = props;
  const cardNames = useCardNames();
  const pct = props.max > 0 ? Math.max(0, Math.min(100, (row.over / props.max) * 100)) : 0;
  return (
    <div className="relative">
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
    {props.overFig ? <FigOver fig={props.overFig} className="right-0 w-16" /> : null}
    </div>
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
  /** (click-in 2) The spent figure opens the charges; the plan figure opens what makes the plan. */
  spentFig?: Fig;
  planFig?: Fig;
  /** (card paid) Payments to a linked card the Budget left out of this line: it reads "Paid $X", and the chip opens them. */
  paid?: number;
  paidFig?: Fig;
}) {
  const { row } = props;
  const cardNames = useCardNames();
  const over = row.over > 0;
  const hasPaid = props.paid != null && props.paid > 0;
  const paidChip = (testId?: string) => (hasPaid ? <Chip tone="good" data-testid={testId}>Paid {whole(props.paid ?? 0)}</Chip> : null);
  const GRID = "grid grid-cols-[minmax(0,1fr)_minmax(3rem,0.8fr)_4rem_3.75rem] items-center gap-3 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_4.25rem_4.25rem] sm:gap-4";
  return (
    <div className="relative">
    <button
      type="button"
      onClick={props.onToggle}
      aria-expanded={props.open}
      data-testid={`row-${row.id}`}
      className="press grid w-full grid-cols-[minmax(0,1fr)_minmax(3rem,0.8fr)_4rem_3.75rem] items-center gap-3 rounded-control py-2 text-left text-body hover:bg-chrome-hover sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_4.25rem_4.25rem] sm:gap-4"
    >
      <span className="flex min-w-0 items-center gap-x-2 text-foreground">
        <span className="min-w-0 truncate" title={cardNames.savedName(row.name)}>{cardNames.savedName(row.name)}</span>
        {props.note ? <span className="shrink-0">{props.note}</span> : null}
        {/* Holds the chip's room; the chip itself is a figure laid over it (a button never sits inside the row's button). */}
        {hasPaid ? <span className="invisible shrink-0" aria-hidden>{paidChip()}</span> : null}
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
    {hasPaid ? (
      <div className={`pointer-events-none absolute inset-0 py-2 ${GRID}`}>
        <span className="flex min-w-0 items-center gap-x-2 text-body">
          <span className="invisible min-w-0 truncate" aria-hidden>{cardNames.savedName(row.name)}</span>
          {props.note ? <span className="invisible shrink-0" aria-hidden>{props.note}</span> : null}
          <span className="pointer-events-auto shrink-0">
            <FigInline fig={props.paidFig} className="rounded-full hover:bg-transparent hover:ring-2 hover:ring-brand-navy/25">{paidChip(`paid-${row.id}`)}</FigInline>
          </span>
        </span>
      </div>
    ) : null}
    {props.spentFig ? <FigOver fig={props.spentFig} className="right-[4.5rem] w-16 sm:right-[5.25rem] sm:w-[4.25rem]" /> : null}
    {props.planFig && row.plan > 0 ? <FigOver fig={props.planFig} className="right-0 w-[3.75rem] sm:w-[4.25rem]" /> : null}
    </div>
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
  spentFig?: Fig;
  planFig?: Fig;
}) {
  const over = props.over ?? (props.plan > 0 ? props.spent > props.plan : props.spent > 0);
  return (
    <Card
      data-testid={props.testId}
      title={props.title}
      aside={
        <>
          <FigInline fig={props.spentFig}>
            <span className={`font-medium ${over ? "text-bad" : "text-foreground"}`}>{whole(props.spent)}</span>
          </FigInline>{" "}
          <FigInline fig={props.planFig}>of {whole(props.plan)}</FigInline>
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
export function FoldRow(props: { label: string; spent: number; plan: number; todayShare?: number; open: boolean; onToggle: () => void; testId: string; spentFig?: Fig }) {
  return (
    <div className="relative">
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
    {props.spentFig ? <FigOver fig={props.spentFig} className="right-[4.5rem] w-16 sm:right-[5.25rem] sm:w-[4.25rem]" /> : null}
    </div>
  );
}
