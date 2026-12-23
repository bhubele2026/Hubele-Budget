// THE PICTURE (Debt page): the plan as a Mountain (debt falling to $0 month by month) or a Race (one lane per debt).
// LAZY ONLY (`React.lazy` from the Debt page): it never rides on the landing chunk.
// Every figure is a reading of the page's own plan run (`usePayoffPlan().sim`, the shared avalanche-core engine);
// nothing is simulated or typed in here. A weekly household's plan is the server's weekly plan, which carries no
// per-debt balances, so the card stays out of the way there rather than draw a date the page does not print.
import { useMemo, useState } from "react";
import { useClock } from "./useClock";
import { PictureControls } from "./PictureControls";
import { Card, ChoiceChips, whole } from "@/ui";
import { GlideHeight } from "@/components/collapse";
import { swapTransition } from "@/lib/motion";
import { useCardNames } from "@/hooks/use-card-names";
import { usePayoffPlan } from "./../usePayoffPlan";
import { useGetAvalancheWeeklyPicture } from "@workspace/api-client-react/features";
import { Skeleton } from "@/components/ui/skeleton";
import { payoffBasisOf } from "@workspace/avalanche-core/pendingDebt";
import { buildPicture, buildWeeklyPicture, longMonth, aprWords, paidSoFar, shortDate, withPaidDebts, type PictureData } from "./pictureData";
import { nextToPop, piecePlan, type NextToPop } from "./bubbleLayout";
import { pieceName } from "./pieceNames";
import { Bubbles } from "./Bubbles";
import { Mountain } from "./Mountain";
import { Race } from "./Race";
import { HeatLegend, TableDisclosure } from "./chartKit";

export type PictureView = "bubbles" | "race" | "mountain";
/** The saved choice. A new name (2026-12-19) so that every browser opens on Bubbles once, whatever the old key held; the key `h2.debt.picture.view` is no longer read. */
export const VIEW_KEY = "h2.debt.picture.view.v2";

export function readView(): PictureView {
  try {
    const v = window.localStorage.getItem(VIEW_KEY);
    return v === "race" || v === "mountain" ? v : "bubbles";
  } catch {
    return "bubbles";
  }
}
function saveView(v: PictureView) {
  try {
    window.localStorage.setItem(VIEW_KEY, v);
  } catch {
    /* private mode: the choice just is not remembered */
  }
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The one-line finding for each view. */
export function headline(view: PictureView, p: PictureData, paid = 0): string {
  if (view === "bubbles" && paid >= 0.5) return `${whole(paid)} paid so far. ${whole(p.total)} left, gone by ${longMonth(p.debtFreeDate)}.`;
  if (view !== "race") return `${whole(p.total)} today, gone by ${longMonth(p.debtFreeDate)}`;
  const first = p.debts[0]!;
  const last = p.debts[p.debts.length - 1]!;
  if (p.debts.length === 1) return `${first.name} is gone in ${plural(p.months, "month")}`;
  return `${first.name} finishes first, ${last.name} last: ${plural(p.months, "month")} in all`;
}

/** The line under the Bubbles headline: which debt goes next, which piece of it (if it is split), its dollars and the date it goes. */
export function nextLine(p: PictureData, n: NextToPop): string {
  const count = piecePlan(p).count[n.debt]!;
  return `Next: ${[p.debts[n.debt]!.name, count > 1 ? pieceName(n.slot, count) : null, whole(n.dollars), shortDate(p, n.date)].filter(Boolean).join(" \u00b7 ")}`;
}

export function PictureTable({ p, view, next = -1 }: { p: PictureData; view: PictureView; next?: number }) {
  return (
    <table className="w-full text-label" data-testid="picture-table-grid">
      <caption className="sr-only">{view !== "race" ? "Each debt's balance today and the month it is gone" : "Each debt's payoff month, in the order they finish"}</caption>
      <thead>
        <tr className="text-left text-micro font-medium text-secondary-ink">
          <th scope="col" className="w-20 py-1 pr-2 font-medium">#</th>
          <th scope="col" className="py-1 pr-3 font-medium">Debt</th>
          <th scope="col" className="py-1 pr-3 text-right font-medium">Balance today</th>
          <th scope="col" className="py-1 text-right font-medium">Payoff month</th>
        </tr>
      </thead>
      <tbody>
        {p.debts.map((d, j) => (
          <tr key={d.id} className="border-t border-brand-line">
            <td className="fig py-1.5 pr-2 text-left text-secondary-ink">
              {j + 1}
              {j === next ? <span className="ml-2 font-medium text-foreground">Next</span> : null}
            </td>
            <th scope="row" className="py-1.5 pr-3 text-left font-normal text-foreground">
              {d.name}
              <span className="ml-2 text-micro text-secondary-ink">{aprWords(d.apr)}</span>
            </th>
            <td className="fig py-1.5 pr-3 text-right">{whole(d.balance)}</td>
            <td className="fig py-1.5 text-right">{longMonth(d.payoffDate)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function PicturePanel({ draftManualExtra = null }: { draftManualExtra?: number | null }) {
  const plan = usePayoffPlan(draftManualExtra);
  const names = useCardNames();
  const { debts, sim, settings } = plan;
  const weeklyOn = settings?.extraCadence === "weekly";
  // Weekly households: the weekly plan the page's own date comes from; monthly: the page's monthly run.
  const wq = useGetAvalancheWeeklyPicture({ query: { enabled: weeklyOn, staleTime: 5 * 60_000, gcTime: 30 * 60_000 } as never });
  const weekly = weeklyOn ? wq.data : undefined;
  const paid = useMemo(() => (debts ? paidSoFar(debts).paid : 0), [debts]);
  const p = useMemo(() => {
    if (!debts) return null;
    const info = new Map(
      debts.map((d) => {
        const apr = Number(d.apr);
        return [d.id, { name: names.debtName(d), apr: Number.isFinite(apr) ? apr : 0, basis: payoffBasisOf(d), payFirst: d.payFirst === true }] as const;
      }),
    );
    const built = weeklyOn ? (weekly ? buildWeeklyPicture(weekly, info) : null) : buildPicture(sim, info);
    return built ? withPaidDebts(built, debts, (d) => names.debtName(d as never)) : null;
  }, [debts, sim, names, weeklyOn, weekly]);

  if (weeklyOn && !weekly && wq.isLoading) return <Skeleton className="h-[568px] w-full rounded-card" />;
  if (!debts || !settings || !p) return null;
  return <PictureCard p={p} paid={paid} outside={plan.totalBalance - p.total > 1} />;
}

export function PictureCard({ p, paid, outside }: { p: PictureData; paid: number; outside: boolean }) {
  const clock = useClock(p);
  const next = useMemo(() => nextToPop(p, p.xs[clock.idx]!), [p, clock.idx]);
  const [view, setView] = useState<PictureView>(readView);
  const [switched, setSwitched] = useState(false);

  const pick = (v: PictureView) => {
    swapTransition(() => {
      setView(v);
    });
    saveView(v);
  };
  const n = p.debts.length;
  const aria =
    view === "bubbles"
      ? `Bubbles, one for each debt: ${plural(n, "debt")}, ${whole(p.total)} today, all gone by ${longMonth(p.debtFreeDate)}`
      : view === "mountain"
        ? `Stacked area of ${plural(n, "debt")} falling from ${whole(p.total)} to zero by ${longMonth(p.debtFreeDate)}`
        : `One lane for each debt: ${plural(n, "debt")}, each running to $0, all done by ${longMonth(p.debtFreeDate)}`;
  // "Paid so far" counts every debt; the plan, and so "left", leaves out cards paid in full each month: said once, in the same words, under both headlines.
  const sub = (view === "bubbles" || view === "mountain") && outside ? "Cards paid in full each month are not in it." : "";

  return (
    <Card
      title="Picture"
      aside={
        <ChoiceChips<PictureView>
          ariaLabel="Picture view"
          value={view}
          onChange={pick}
          options={[
            { value: "bubbles", label: "Bubbles" },
            { value: "race", label: "Race" },
            { value: "mountain", label: "Mountain" },
          ]}
        />
      }
      data-testid="debt-picture"
    >
      <GlideHeight>
      <div key={view}>
        <h3 className="text-body font-medium text-foreground" data-testid="picture-headline">
          {headline(view, p, paid)}
        </h3>
        {view === "bubbles" && next ? (
          <p className="mt-1 text-label text-foreground" data-testid="picture-next-line">
            {nextLine(p, next)}
          </p>
        ) : null}
        {sub ? (
          <p className="mt-1 text-label text-secondary-ink" data-testid="picture-sub">
            {sub}
          </p>
        ) : null}
        <div className="mt-3">
          <HeatLegend extra={view !== "mountain"} />
        </div>
        <div className="mt-4">
          {view === "bubbles" ? <Bubbles p={p} clock={clock} label={aria} /> : view === "mountain" ? <Mountain p={p} clock={clock} label={aria} /> : <Race p={p} clock={clock} label={aria} />}
        </div>
        <PictureControls p={p} clock={clock} />
        <TableDisclosure label={view === "bubbles" ? "the debt bubbles" : view === "mountain" ? "the debt mountain" : "the payoff race"}>
          <PictureTable p={p} view={view} next={view === "bubbles" && next ? next.debt : -1} />
        </TableDisclosure>
      </div>
      </GlideHeight>
    </Card>
  );
}
