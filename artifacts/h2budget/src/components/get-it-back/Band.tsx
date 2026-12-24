import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { GetItBack } from "@workspace/api-client-react/features";
import { Skeleton } from "@/components/ui/skeleton";
import { reducedMotion } from "@/lib/motion";
import { BigNumber, Card, ChoiceChips, Chip, GrowFill, Label, whole } from "@/ui";
import { DASH, balanced, listSource, piece, rowsSource } from "./model";
import { Fig } from "./parts";
import { shortDate } from "@/lib/dates";

const COUNT_MS = 600;

/** The hero figure runs up from zero once, after a cold load's answer is in. A figure already held shows at once; reduced motion never runs. */
function useCountUp(value: number | null): number | null {
  const [cold] = useState(value == null);
  const done = useRef(false);
  const [run, setRun] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (value == null || done.current || !cold || reducedMotion() || typeof requestAnimationFrame !== "function") return;
    setRun(0);
  }, [value, cold]);
  useEffect(() => {
    if (run === null || value == null || done.current) return;
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / COUNT_MS);
      if (t >= 1) {
        done.current = true;
        setRun(null);
        return;
      }
      setRun(value * (1 - (1 - t) ** 3));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // Runs once per cold load: the frames drive `run`, not this effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run === null, value]);
  return run ?? value;
}

const chipBtn = "!min-h-8 !min-w-0 rounded-full p-0 hover:bg-transparent hover:opacity-80 focus-visible:ring-hero-ink/60";

export function Band({
  data,
  year,
  years,
  onYear,
  currentYear,
  cardLabel,
}: {
  data: GetItBack | undefined;
  year: number | undefined;
  years: number[];
  onYear: (y: number) => void;
  currentYear: number | undefined;
  cardLabel: (key: string) => string;
}) {
  const s = data?.summary;
  // No card linked: there is nothing read yet, so the figures are blank, never zero.
  const blank = !!data && data.cards.length > 0 && data.cards.every((c) => !c.linked);
  const shown = useCountUp(s && !blank ? s.back : null);
  const y = data?.year ?? year ?? 0;
  const money = (n: number | undefined) => (blank || n == null ? DASH : whole(n));
  const rows = (rowKey: string, title: string) => () => rowsSource({ rowKey, year: y, title, cardLabel });

  const feeSource = () =>
    listSource({
      id: `fees-${y}`,
      title: "Annual fees",
      one: "card",
      many: "cards",
      empty: "No fees.",
      pieces: balanced(
        data!.cards
          .filter((c) => (c.annualFee ?? 0) > 0)
          .map((c) => ({ ...piece(c.key, c.label, c.annualFee!), note: c.feeDate ? `Posts ${shortDate(c.feeDate)}` : undefined })),
        data!.summary.fees,
      ),
    });
  const backSource = () =>
    listSource({
      id: `back-${y}`,
      title: `Back in ${y}`,
      one: "part",
      many: "parts",
      empty: "Nothing back yet.",
      pieces: balanced(
        [
          { ...piece("credits", "Credits", s!.credits), drill: rows("summary:credits", "Credits")() },
          { ...piece("cash", "Cash back", s!.cashBack), drill: rows("summary:cashBack", "Cash back")() },
        ],
        s!.back,
      ),
    });
  const openSource = () =>
    listSource({
      id: `open-${y}`,
      title: "Still open",
      one: "credit",
      many: "credits",
      empty: "Nothing open.",
      pieces: balanced(
        data!.doNow.map((d) => ({
          ...piece(`${d.ref}:${d.periodStart}`, d.label, d.left),
          note: `${cardLabel(d.cardKey)} · ends ${shortDate(d.periodEnd)}`,
          drill: rows(`credit:${d.ref}:${d.periodStart}`, d.label)(),
        })),
        s!.creditsAvailable,
      ),
    });

  // The meter runs to the fees; past them it runs to the money back, with a mark where the fees were passed.
  const fees = s?.fees ?? 0;
  const back = s?.back ?? 0;
  const past = !blank && fees > 0 && back > fees;
  const fill = blank || fees <= 0 ? 0 : Math.min(100, (back / fees) * 100);
  const mark = past ? (fees / back) * 100 : null;

  return (
    <Card hero data-testid="gib-band">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <Label>{y && currentYear && y !== currentYear ? `Back in ${y}` : "Back this year"}</Label>
        <div className="flex min-h-8 items-center">
          {years.length > 0 ? (
            <ChoiceChips ariaLabel="Year" value={String(y)} onChange={(v) => onYear(Number(v))} options={years.map((v) => ({ value: String(v), label: String(v) }))} />
          ) : null}
        </div>
      </div>

      <div className="mt-2 flex min-h-[3.75rem] flex-wrap items-end gap-x-3 gap-y-1">
        {s ? (
          <>
            <Fig label="Show what came back" source={backSource} className="-ml-2 justify-start px-2 hover:bg-hero-chip focus-visible:ring-hero-ink/60" data-testid="gib-hero">
              <BigNumber as="span" value={blank ? DASH : whole(shown ?? s.back)} className="fade-swap" />
            </Fig>
            <Fig label="Show the annual fees" source={feeSource} className="mb-1.5 justify-start px-1.5 hover:bg-hero-chip focus-visible:ring-hero-ink/60" data-testid="gib-of-fees">
              <span className="text-title text-hero-ink-2">of {whole(s.fees)} in fees</span>
            </Fig>
            {past ? (
              <span className="mb-2.5">
                <Chip tone="good">Past fees</Chip>
              </span>
            ) : null}
          </>
        ) : (
          <Skeleton className="skeleton-hero h-12 w-64 rounded-card" />
        )}
      </div>

      <div className="mt-3">
        {s ? (
          <Fig label="Show money back against fees" source={backSource} className="flex w-full min-w-0 hover:bg-transparent focus-visible:ring-hero-ink/60" data-testid="gib-meter">
            <span
              className="relative block h-3 w-full rounded-full bg-hero-track"
              role="img"
              aria-label={blank ? "Not linked" : past ? "Back is past the fees" : `${Math.round(fill)}% of fees back`}
              data-past={past || undefined}
            >
              <GrowFill pct={fill} className={past ? "bg-hero-good" : "bg-hero-fill"} data-testid="gib-meter-fill" />
              {mark != null ? (
                <span aria-hidden className="absolute -top-1 h-5 w-0.5 rounded-full bg-hero-ink" style={{ left: `calc(${mark}% - 1px)` }} data-testid="gib-meter-mark" />
              ) : null}
            </span>
          </Fig>
        ) : (
          <div className="flex h-8 items-center">
            <div className="h-3 w-full rounded-full bg-hero-track" />
          </div>
        )}
      </div>

      <div className="mt-2 flex min-h-8 flex-wrap items-center gap-2" data-testid="gib-chips">
        {s ? (
          <>
            {(
              [
                ["gib-chip-fees", "Fees", whole(s.fees), feeSource, "Show the annual fees"],
                ["gib-chip-credits", "Credits", money(s.credits), rows("summary:credits", "Credits"), "Show the credits"],
                ["gib-chip-cash", "Cash back", money(s.cashBack), rows("summary:cashBack", "Cash back"), "Show the cash back"],
                ["gib-chip-left", "Left on the table", money(s.leftOnTable), rows("summary:leftOnTable", "Left on the table"), "Show what was left on the table"],
              ] as const
            ).map(([id, name, value, source, label]) => (
              <Fig key={id} label={label} source={source} className={chipBtn} data-testid={id}>
                <Chip>
                  {name} {value}
                </Chip>
              </Fig>
            ))}
            <Fig label="Show the open credits" source={openSource} className={`${chipBtn} sm:ml-auto`} data-testid="gib-chip-open">
              <Chip tone="good">Still open {money(s.creditsAvailable)}</Chip>
            </Fig>
          </>
        ) : (
          <Skeleton className="skeleton-hero h-6 w-full max-w-md rounded-full" />
        )}
      </div>
    </Card>
  );
}
