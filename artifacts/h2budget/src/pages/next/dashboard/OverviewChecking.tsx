import { lazy, Suspense, useMemo } from "react";
import { useSpine } from "@/hooks/useSpine";
import { bankMatches } from "@/lib/bankMatches";
import { shortDateOfInstant } from "@/lib/dates";
import { bankBalanceView } from "@/lib/bankBalance";
import { lastKnown } from "@/lib/lastKnown";
import { lowPointView } from "@/lib/lowPoint";
import { BigNumber, Card, Chip, Label, whole } from "@/ui";
import { GhostDiv } from "@/components/ui/skeleton";
import { useCashSignalQ } from "./queries";
import { dayLabel } from "./shared";
import { GoCard } from "./overviewParts";
import { Clickable } from "@/components/details/Clickable";
import { useDetails } from "@/components/details/useDetails";
import { piecesSource } from "@/components/details/piecesSource";
import { checkingPieces } from "@/lib/clickIn/checking";

// The chart is its own lazy chunk (one small SVG, no chart library) behind a same-size placeholder.
const ForecastLine = lazy(() => import("./ForecastLine"));

const LINE_H = "h-[190px]";

/** The next paycheck: the cash signal's own answer (one payday rule; one-time deposits never count), or null. */
export function nextPayday(proj: { payday?: { date: string } | null } | undefined): string | null {
  return proj?.payday ? proj.payday.date.slice(0, 10) : null;
}

/**
 * ⭐ STAGE 2, CHECKING. Every figure is the spine's (`useSpine()`): the balance, the matches-bank state (Banking's
 * own rule, `lib/bankMatches`, over the spine's copy of Banking's check), the low point. The payday and the line
 * come from the cash signal the dashboard already loads (90 days). Missing means a dash or nothing, never $0.
 */
export default function OverviewChecking() {
  const spine = useSpine();
  const s = spine.data;
  const cash = useCashSignalQ(90);
  // The device's last numbers (lib/lastKnown.ts) are painted at once and said to be updating until the fresh spine lands.
  const lk = lastKnown();
  const updating = !!s && ((!!lk && spine.updatedAt === new Date(lk.t).toISOString()) || spine.older);

  const v = s ? bankBalanceView(s.bank) : null;
  // (SAVINGS) What is spendable, when a raise is held in checking: as the old dashboard's Checking box said it.
  const sv = s?.savings && Number(s.savings.held) > 0 ? s.savings : null;
  const shown = s && v?.balance != null ? (sv?.spendable ?? s.bank.balance) : null;

  const match = useMemo(() => {
    const bc = s?.bankConfidence;
    return bc ? bankMatches({ status: bc.check.status, difference: bc.check.difference, checkedAt: bc.check.checkedAt, bank: bc.bankBalance, h2: bc.h2Balance }) : null;
  }, [s]);

  const f = s?.forecast;
  const low = f && s ? lowPointView(f, { buffer: f.cashBuffer, stale: s.bank.stale }) : null;
  const lowDay = low?.date ? dayLabel(low.date) : null;
  const payday = nextPayday(cash.data);

  // ⭐ Click-in: the Checking figure opens the parts that add up to it (the bank's reading, what rolled since, what savings holds).
  const details = useDetails();
  const parts = s ? checkingPieces(s) : null;
  const checkingSource = () =>
    piecesSource({
      id: "overview-checking",
      title: "Checking",
      noun: { one: "part", many: "parts" },
      empty: "No bank balance yet.",
      pieces: parts?.pieces ?? [],
      labelHead: "Part",
      subHead: "Day",
    });

  const proj = cash.data;
  const points = useMemo(
    () => (proj?.daily ?? []).map((d) => ({ date: d.date.slice(0, 10), balance: Number(d.balance) })).filter((d) => Number.isFinite(d.balance)),
    [proj],
  );
  const cushion = proj && Number.isFinite(Number(proj.cashBuffer)) ? Number(proj.cashBuffer) : null;
  const lowLine = proj && proj.lowestDate && Number.isFinite(Number(proj.lowestProjected)) ? { date: proj.lowestDate.slice(0, 10), value: Number(proj.lowestProjected) } : null;
  const hasLine = !!proj && proj.status !== "no_data" && points.length > 1;

  return (
    <>
    <GoCard href="/forecast" label="Checking" className="span-6" data-testid="overview-checking">
      <Card hero className="h-full">
        <Label>Checking</Label>
        {/* One structure whether or not the parts are ready (so the number never re-mounts and rolls twice): until they are, the button is off. */}
        <Clickable
          label="Show what makes up the checking balance"
          disabled={!parts || parts.pieces.length === 0 || updating}
          onOpen={(el) => details.open(checkingSource(), el)}
          onWarm={() => details.warm(checkingSource())}
          className="-ml-2 mt-2 justify-start px-2 hover:bg-hero-chip focus-visible:ring-hero-ink/60 disabled:cursor-default disabled:hover:bg-transparent"
          data-testid="overview-checking-open"
        >
          <BigNumber
            value={shown == null ? "—" : whole(shown)}
            unit={updating ? "Updating…" : s ? "today" : null}
            tone={s && !updating && shown != null && Number(shown) < 0 ? "bad" : "ink"}
            data-testid="overview-checking-value"
          />
        </Clickable>
        <div className="mt-3 flex min-h-7 flex-wrap gap-2" data-testid="overview-checking-chips">
          {match?.state === "matches" ? (
            <Chip tone="good" data-testid="overview-matches">Matches bank</Chip>
          ) : match?.state === "off" ? (
            <Chip tone="bad" data-testid="overview-matches">Off {whole(match.difference)}</Chip>
          ) : match ? (
            <Chip data-testid="overview-matches">Not checked</Chip>
          ) : null}
          {match?.history ? (
            <span className="self-center text-micro text-hero-ink" data-testid="overview-check-history">
              Earlier check{match.history.checkedAt ? ` ${shortDateOfInstant(match.history.checkedAt)}` : ""}: off {whole(match.history.difference)}
            </span>
          ) : null}
          {low && low.kind !== "none" && low.value != null && lowDay ? (
            <Chip tone={low.value < 0 ? "bad" : "plain"} data-testid="overview-low">Low {whole(low.value)} · {lowDay}</Chip>
          ) : null}
          {payday ? <Chip data-testid="overview-payday">Payday {dayLabel(payday)}</Chip> : null}
        </div>
        <div className={`mt-4 ${LINE_H}`}>
          {hasLine ? (
            <Suspense fallback={<GhostDiv className={`skeleton-hero w-full rounded-control ${LINE_H}`} />}>
              <ForecastLine points={points} cushion={cushion} low={lowLine} hero />
            </Suspense>
          ) : !proj && !cash.isError ? (
            <GhostDiv className={`skeleton-hero w-full rounded-control ${LINE_H}`} />
          ) : null}
        </div>
      </Card>
    </GoCard>
    {/* Outside the card: a click inside the pop-up must never reach the card's own "go to Forecast". */}
    {details.node}
    </>
  );
}

