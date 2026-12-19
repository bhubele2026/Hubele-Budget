// THE PICTURE (Debt page): the plan as a Mountain (debt falling to $0 month by month) or a Race (one lane per debt).
// LAZY ONLY (`React.lazy` from the Debt page): it never rides on the landing chunk.
// Every figure is a reading of the page's own plan run (`usePayoffPlan().sim`, the shared avalanche-core engine);
// nothing is simulated or typed in here. A weekly household's plan is the server's weekly plan, which carries no
// per-debt balances, so the card stays out of the way there rather than draw a date the page does not print.
import { useCallback, useMemo, useState } from "react";
import { Card, ChoiceChips, whole } from "@/ui";
import { useCardNames } from "@/hooks/use-card-names";
import { usePayoffPlan } from "./../usePayoffPlan";
import { useGetAvalancheWeeklyPicture } from "@workspace/api-client-react/features";
import { Skeleton } from "@/components/ui/skeleton";
import { buildPicture, buildWeeklyPicture, longMonth, aprWords, type PictureData } from "./pictureData";
import { Mountain } from "./Mountain";
import { Race } from "./Race";
import { TableDisclosure } from "./chartKit";
import { useDetails } from "@/components/details/useDetails";
import { piecesSource } from "@/components/details/piecesSource";
import { debtMarkPieces, monthPieces } from "@/lib/clickIn/picture";

export type PictureView = "mountain" | "race";
export const VIEW_KEY = "h2.debt.picture.view";

export function readView(): PictureView {
  try {
    return window.localStorage.getItem(VIEW_KEY) === "race" ? "race" : "mountain";
  } catch {
    return "mountain";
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
export function headline(view: PictureView, p: PictureData): string {
  if (view === "mountain") return `${whole(p.total)} today, gone by ${longMonth(p.debtFreeDate)}`;
  const first = p.debts[0]!;
  const last = p.debts[p.debts.length - 1]!;
  if (p.debts.length === 1) return `${first.name} is gone in ${plural(p.months, "month")}`;
  return `${first.name} finishes first, ${last.name} last: ${plural(p.months, "month")} in all`;
}

export function PictureTable({ p, view }: { p: PictureData; view: PictureView }) {
  return (
    <table className="w-full text-label" data-testid="picture-table-grid">
      <caption className="sr-only">{view === "mountain" ? "Each debt's balance today and the month it is gone" : "Each debt's payoff month, in the order they finish"}</caption>
      <thead>
        <tr className="text-left text-micro font-medium text-secondary-ink">
          <th scope="col" className="py-1 pr-3 font-medium">Debt</th>
          <th scope="col" className="py-1 pr-3 text-right font-medium">Balance today</th>
          <th scope="col" className="py-1 text-right font-medium">Payoff month</th>
        </tr>
      </thead>
      <tbody>
        {p.debts.map((d) => (
          <tr key={d.id} className="border-t border-brand-line">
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
  const [view, setView] = useState<PictureView>(readView);
  const [switched, setSwitched] = useState(false);
  const [hidden, setHidden] = useState(0);
  const onHidden = useCallback((n: number) => setHidden(n), []);

  const details = useDetails();
  const { debts, sim, settings } = plan;
  const weeklyOn = settings?.extraCadence === "weekly";
  // Weekly households: the weekly plan the page's own date comes from; monthly: the page's monthly run.
  const wq = useGetAvalancheWeeklyPicture({ query: { enabled: weeklyOn, staleTime: 5 * 60_000, gcTime: 30 * 60_000 } as never });
  const weekly = weeklyOn ? wq.data : undefined;
  const p = useMemo(() => {
    if (!debts) return null;
    const info = new Map(
      debts.map((d) => {
        const apr = Number(d.apr);
        return [d.id, { name: names.debtName(d), apr: Number.isFinite(apr) ? apr : 0 }] as const;
      }),
    );
    if (weeklyOn) return weekly ? buildWeeklyPicture(weekly, info) : null;
    return buildPicture(sim, info);
  }, [debts, sim, names, weeklyOn, weekly]);

  // ⭐ Click-in 2b: a month of the Mountain opens each debt's balance then; a Race bar opens that debt's payments and payoff month.
  const openMonth = (index: number, el: Element | null) => {
    if (!p) return;
    const m = monthPieces(p, index);
    details.open(
      piecesSource({ id: `picture-month-${index}-${p.totals[index]}`, title: m.title, noun: { one: "debt", many: "debts" }, empty: "Nothing left then.", pieces: m.pieces, labelHead: "Debt", subHead: index === 0 ? "" : "This month", amountHead: "Balance" }),
      el as HTMLElement | null,
    );
  };
  const openDebt = (id: string, el: Element | null) => {
    const d = p?.debts.find((x) => x.id === id);
    if (!d) return;
    const m = debtMarkPieces(d);
    details.open(
      piecesSource({ id: `picture-debt-${id}`, title: m.title, noun: { one: "part", many: "parts" }, empty: "Nothing paid.", pieces: m.pieces, note: m.note, labelHead: "Payments", amountHead: "Total" }),
      el as HTMLElement | null,
    );
  };

  if (weeklyOn && !weekly && wq.isLoading) return <Skeleton className="h-[520px] w-full rounded-card" />;
  if (!debts || !settings || !p) return null;

  const pick = (v: PictureView) => {
    setView(v);
    setSwitched(true);
    saveView(v);
  };
  const outside = plan.totalBalance - p.total > 1;
  const n = p.debts.length;
  const aria =
    view === "mountain"
      ? `Stacked area of ${plural(n, "debt")} falling from ${whole(p.total)} to zero by ${longMonth(p.debtFreeDate)}`
      : `Timeline of ${plural(n, "debt")}, each bar ending at its payoff month, all done by ${longMonth(p.debtFreeDate)}`;
  const sub =
    view === "mountain"
      ? `Every card and loan is a layer, worn away in the plan's order.${hidden > 0 ? ` Labels show for the largest layers, and ${hidden} more ${hidden === 1 ? "is" : "are"} in the table.` : ""}${outside ? " Cards paid in full each month are not in it." : ""}`
      : "One lane for each debt. The bar turns solid when the extra payment reaches it.";

  return (
    <Card
      title="Picture"
      aside={
        <ChoiceChips<PictureView>
          ariaLabel="Picture view"
          value={view}
          onChange={pick}
          options={[
            { value: "mountain", label: "Mountain" },
            { value: "race", label: "Race" },
          ]}
        />
      }
      data-testid="debt-picture"
    >
      <div key={view} className={switched ? "body-in" : undefined}>
        <h3 className="text-body font-medium text-foreground" data-testid="picture-headline">
          {headline(view, p)}
        </h3>
        <p className="mt-1 text-label text-secondary-ink" data-testid="picture-sub">
          {sub}
        </p>
        <div className="mt-4">
          {view === "mountain" ? <Mountain p={p} label={aria} onHidden={onHidden} onMonth={openMonth} /> : <Race p={p} label={aria} onDebt={openDebt} />}
        </div>
        <TableDisclosure label={view === "mountain" ? "the debt mountain" : "the payoff race"}>
          <PictureTable p={p} view={view} />
        </TableDisclosure>
      </div>
      {details.node}
    </Card>
  );
}
