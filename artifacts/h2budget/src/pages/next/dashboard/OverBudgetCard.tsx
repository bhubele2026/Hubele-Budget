// ⭐ STAGE 2: OVER BUDGET (lazy chunk). Shows nothing of its own: the Budget page's own month read and its own rule.
//   rows   = summarizeEnvelopes(envelopesFromLines(lines, weeklyCategoryIdsOf(lines, split?.weeklyItemId))).overRows
//   header = the server's household pair (`summary.expenses.actual` of `.budget`), the same pair the Budget headline shows.
import { useMemo } from "react";
import { Link } from "wouter";
import { useGetBudgetMonth, useGetWeeklySplit } from "@workspace/api-client-react";
import { householdToday } from "@/lib/householdDay";
import { envelopesFromLines, summarizeEnvelopes, weeklyCategoryIdsOf } from "@/lib/envelopeOver";
import { BarRow, Card, barGrid, whole } from "@/ui";
import { GhostDiv } from "@/components/ui/skeleton";
import { monthWord } from "@/pages/budget/monthMath";
import { GoCard } from "./overviewParts";
import { useCardNames } from "@/hooks/use-card-names";
import { Clickable } from "@/components/details/Clickable";
import { useDetails } from "@/components/details/useDetails";
import { piecesSource } from "@/components/details/piecesSource";
import { overLineBreakdown, overLinesPieces } from "@/lib/clickIn/spending";

/** The mockup shows seven; the rest are one quiet "N more" that opens Budget. */
export const OVER_SHOWN = 7;

/** The month the Overview reads: this household month, as the Budget page opens. */
export const thisMonthStart = () => `${householdToday(new Date()).slice(0, 7)}-01`;

/** The Overview's figures for one month, from the SAME hooks the Budget page calls. */
export function useOverBudget(monthStart: string) {
  const q = useGetBudgetMonth(monthStart);
  const split = useGetWeeklySplit();
  const lines = q.data?.lines;
  const summary = useMemo(
    () => (lines ? summarizeEnvelopes(envelopesFromLines(lines, weeklyCategoryIdsOf(lines, split.data?.weeklyItemId))) : null),
    [lines, split.data?.weeklyItemId],
  );
  const e = q.data?.summary.expenses;
  const spent = e ? Number.parseFloat(e.actual) || 0 : null;
  const plan = e ? Number.parseFloat(e.budget) || 0 : null;
  return { q, summary, spent, plan };
}

export default function OverBudgetCard() {
  const month = thisMonthStart();
  const { q, summary, spent, plan } = useOverBudget(month);
  // A card's envelope reads with the card's one name, as on Budget (display only).
  const cardNames = useCardNames();
  const rows = summary?.overRows ?? [];
  // ⭐ Click-in 2b: the month's figure opens every line that is over, each with its over amount; one line's amount opens
  // what it spent and what it planned (over = spent - planned: the Budget page's own rule, `envelopeRow`).
  const details = useDetails();
  const listSource = () =>
    piecesSource({
      id: `overview-over-${month}`,
      title: `Over budget in ${monthWord(month, "long")}`,
      noun: { one: "line", many: "lines" },
      empty: "Nothing over.",
      pieces: overLinesPieces(rows, cardNames.savedName),
      labelHead: "Line",
      subHead: "Spent of planned",
      amountHead: "Over",
    });
  const lineSource = (r: (typeof rows)[number]) =>
    piecesSource({
      id: `overview-over-line-${month}-${r.id}`,
      title: `${cardNames.savedName(r.name)}, over`,
      noun: { one: "part", many: "parts" },
      empty: "Nothing over.",
      pieces: overLineBreakdown(r),
      labelHead: "Part",
    });
  const shown = rows.slice(0, OVER_SHOWN);
  const more = rows.length - shown.length;
  const max = shown[0]?.over ?? 0;
  const asideText =
    spent != null && plan != null ? `${monthWord(month, "long")} · ${whole(spent)} of ${whole(plan)}` : monthWord(month, "long");
  const aside =
    rows.length > 0 ? (
      <Clickable
        label={`Show the ${rows.length} ${rows.length === 1 ? "line" : "lines"} over budget`}
        onOpen={(el) => details.open(listSource(), el)}
        onWarm={() => details.warm(listSource())}
        className="!min-h-0 !min-w-0 -mr-2 px-2"
        data-testid="overview-over-open"
      >
        {asideText}
      </Clickable>
    ) : (
      asideText
    );
  return (
    <>
    <GoCard href="/budget" label="Over budget" className="span-6" data-testid="overview-over">
      <Card title="Over budget" aside={aside} className="h-full">
        {summary == null ? (
          q.isError ? <div className="py-3 text-body text-secondary-ink">—</div> : <GhostDiv className="skeleton h-40 w-full rounded-control" aria-busy="true" />
        ) : rows.length === 0 ? (
          <div className="py-3 text-body text-secondary-ink" data-testid="overview-over-none">Nothing over</div>
        ) : (
          <div data-testid="overview-over-list" className={`body-in ${barGrid}`}>
            {shown.map((r, i) => (
              <BarRow key={r.id} name={cardNames.savedName(r.name)} value={r.over} max={max} amount={whole(r.over)} tone="over" index={i} shared data-testid={`overview-over-${r.id}`} onClick={() => details.open(lineSource(r))} />
            ))}
            {more > 0 ? (
              <Link href="/budget" className="col-span-3 mt-1 block text-micro font-medium text-secondary-ink hover:text-foreground" data-testid="overview-over-more">
                {more} more
              </Link>
            ) : null}
          </div>
        )}
      </Card>
    </GoCard>
    {/* Outside the card: a click inside the pop-up must never reach the card's own "go to Budget". */}
    {details.node}
    </>
  );
}
