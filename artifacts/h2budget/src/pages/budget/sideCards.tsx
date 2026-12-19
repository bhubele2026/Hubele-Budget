import { Card, RankedBars, whole } from "@/ui";
import type { GroupTotals } from "@/lib/envelopeOver";
import { FigInline, MiniBar, type Fig } from "./rows";

/** The three groups, spent and plan, each on a plan bar with today's tick. */
export function ByGroupCard(props: { groups: readonly GroupTotals[]; todayShare?: number; spentFig?: (g: GroupTotals) => Fig; planFig?: (g: GroupTotals) => Fig }) {
  return (
    <Card
      title="By group"
      aside={
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-3 w-0.5 rounded-full bg-tick" />
          today
        </span>
      }
      data-testid="by-group"
    >
      <div className="space-y-3">
        {props.groups.map((g, gi) => {
          const over = g.plan > 0 ? g.spent > g.plan : g.spent > 0;
          return (
            <div
              key={g.group}
              data-testid={`group-${g.group}`}
              className="grid grid-cols-[auto_minmax(2rem,1fr)_3.75rem_3.5rem] items-center gap-3 text-body sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_4.25rem_4.25rem] sm:gap-4"
            >
              <span className="truncate text-foreground">{g.label}</span>
              <MiniBar spent={g.spent} plan={g.plan} todayShare={props.todayShare} over={over} index={gi} />
              <span className="fig flex justify-end font-medium text-foreground">
                <FigInline fig={props.spentFig?.(g)} className="justify-end">{whole(g.spent)}</FigInline>
              </span>
              <span className="fig flex justify-end text-secondary-ink">
                <FigInline fig={props.planFig?.(g)} className="justify-end">{whole(g.plan)}</FigInline>
              </span>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

export interface BigCharge {
  id: string;
  name: string;
  amount: number;
  date?: string;
  pending?: boolean;
  /** "Cedar Hollow Card ••1234": the card with its digits, for the one-charge sheet. */
  accountLabel?: string;
}

/** The month's biggest charges, longest bar first. */
export function BiggestCharges(props: { charges: readonly BigCharge[]; aside: string; onOpen?: (c: BigCharge) => void; onWarm?: () => void }) {
  return (
    <Card title="Biggest charges" aside={props.aside} data-testid="biggest-charges">
      {props.charges.length === 0 ? (
        <div className="text-body text-secondary-ink">None</div>
      ) : (
        <RankedBars tone="ink" rows={props.charges.map((c) => ({ key: c.id, name: c.name, value: c.amount, amount: whole(c.amount), onClick: props.onOpen ? () => props.onOpen!(c) : undefined }))} />
      )}
    </Card>
  );
}
