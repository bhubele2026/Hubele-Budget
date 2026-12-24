// ⭐ (Get it back) Cards › Get it back: what the cards cost and give back. Every figure is the server's own
// (`GET /cards/get-it-back`); the page only lays it out, and every figure opens its rows. A lazy chunk, no chart library.
import { useMemo } from "react";
import { Link } from "wouter";
import { useGetGetItBack, getGetGetItBackQueryKey } from "@workspace/api-client-react/features";
import { Band } from "@/components/get-it-back/Band";
import { CardTile } from "@/components/get-it-back/CardTile";
import { DoNow } from "@/components/get-it-back/DoNow";
import { FreeStuff } from "@/components/get-it-back/FreeStuff";
import { Schedule } from "@/components/get-it-back/Schedule";
import { WhichCard } from "@/components/get-it-back/WhichCard";
import { asOfDay, cardIds, cardOf, isEmptyPlan, PAGE_CACHE, ROWS_CUT } from "@/components/get-it-back/model";
import { Bones, OpenerCtx } from "@/components/get-it-back/parts";
import { useMarks } from "@/components/get-it-back/useMarks";
import { useDetails } from "@/components/details/useDetails";
import { useUrlState } from "@/hooks/useUrlState";
import { swapUntilReady } from "@/lib/motion";
import { useSwapDim } from "@/lib/motion-page";
import { householdToday } from "@/lib/householdDay";
import { btnSecondary, Card, errorBanner } from "@/ui";

const YEAR_CODEC = {
  read: (raw: string | null) => (raw && /^\d{4}$/.test(raw) ? Number(raw) : null),
  write: (v: number | null) => (v == null ? null : String(v)),
};

export default function GetItBackPage() {
  const [year, setYear] = useUrlState<number | null>("year", YEAR_CODEC, null);
  const params = year == null ? undefined : { year };
  const q = useGetGetItBack(params, { query: { queryKey: getGetGetItBackQueryKey(params), ...PAGE_CACHE } });
  useSwapDim(q.isPlaceholderData && q.isFetching);
  // Another year's answer is not this year's: it shows only while the switch is in flight, never under an error.
  const own = q.data && (year == null || q.data.year === year);
  const data = own || q.isPlaceholderData ? q.data : undefined;
  const details = useDetails();
  const marks = useMarks();
  const ids = useMemo(() => cardIds(data?.cards ?? []), [data]);
  const currentYear = Number((data ? asOfDay(data.asOf) : householdToday(new Date())).slice(0, 4));
  const opener = useMemo(() => ({ open: details.open, warm: details.warm, removeMark: marks.remove }), [details.open, details.warm, marks.remove]);
  const empty = !!data && isEmptyPlan(data);

  return (
    <OpenerCtx.Provider value={opener}>
      <div className="space-y-4" data-testid="get-it-back-page">
        <h1 className="sr-only">Get it back</h1>
        {details.node}
        {q.isError && !data ? (
          <div className={errorBanner} role="alert" data-testid="gib-error">
            Get it back did not load.{" "}
            <button type="button" className={btnSecondary} onClick={() => void q.refetch()}>
              Try again
            </button>
          </div>
        ) : empty ? (
          <Card data-testid="gib-empty" className="flex min-h-[18rem] flex-col items-center justify-center gap-4 text-center">
            <p className="text-title font-medium text-foreground">No card rules yet</p>
            <Link href="/watch" className={btnSecondary}>
              Card plan
            </Link>
          </Card>
        ) : (
          <>
            {data?.rowsCut ? (
              <p className="text-micro text-secondary-ink" data-testid="gib-rows-cut">
                {ROWS_CUT}
              </p>
            ) : null}
            <Band
              data={data}
              year={year ?? undefined}
              years={data?.years ?? []}
              currentYear={currentYear}
              onYear={(y) => swapUntilReady(() => setYear(y))}
              cardLabel={(k) => cardOf(ids, k).label}
            />
            <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
              <DoNow data={data} ids={ids} onUsed={marks.used} pending={marks.pending} canMark={!!data && data.year === currentYear} />
              <Schedule data={data} ids={ids} />
            </div>
            <div className="grid gap-4 lg:grid-cols-2" data-testid="gib-cards">
              {data
                ? data.cards.map((c) => <CardTile key={c.key} c={c} ids={ids} data={data} />)
                : [0, 1].map((i) => (
                    <Card key={i}>
                      <Bones rows={7} height={44} />
                    </Card>
                  ))}
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <WhichCard data={data} ids={ids} />
              <FreeStuff pending={marks.pending} data={data} ids={ids} onUsed={marks.used} onRemoveMark={marks.remove} canMark={!!data && data.year === currentYear} />
            </div>
          </>
        )}
      </div>
    </OpenerCtx.Provider>
  );
}
