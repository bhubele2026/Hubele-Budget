import type { Picture } from "./words";
import { wholePercent } from "@workspace/avalanche-core";
import { overSentence, overSummary } from "./boxesModel";
import { countWord, toCents, usd } from "./words";

export type FunnelKey = "bills" | "minimums" | "everyday" | "extra";

export interface FunnelStage {
  key: FunnelKey;
  name: string;
  /** "42% of take-home" */
  share: string;
  /** The layer's plan this month: the dollars on the glass. */
  plan: number;
  /** Paid or spent so far. */
  paid: number;
  /** How full the glass stands: paid as a share of plan, 0 to 1 (1 rests just under the rim). */
  level: number;
  over: number;
  /** Spending with no plan behind it: the glass is drawn full with an orange rim and says so. */
  noPlan: boolean;
  /** The dollars on the glass: the plan, or what was spent when there is no plan. */
  shown: number;
  leftAfter: number;
  /** "$4,250 left after" or "Over by $X" */
  rightFigure: string;
  rightSub: string;
}

export interface FunnelModel {
  stages: FunnelStage[];
  takeHome: number;
  toCardsAndLoans: number;
  leftOver: number;
  headline: string;
  description: string;
  /** "left over", or "short" when the plan runs past take-home. */
  spoutWords: string;
}

const NAME: Record<FunnelKey, string> = {
  bills: "Bills",
  minimums: "Card and loan minimums",
  everyday: "Everyday",
  extra: "Extra debt payment",
};
const dollars = (c: number): number => c / 100;

export function funnelModel(p: Picture): FunnelModel {
  const takeC = toCents(p.funnel.takeHome);
  // A layer with no plan and nothing paid has nothing to draw: it gets no glass and no row. The "left after" chain is the server's
  // running figure, which an empty layer leaves unchanged, so it stays right for the layers shown.
  const stages = p.funnel.layers.filter((l) => toCents(l.plan) > 0 || toCents(l.paid) > 0).map((l): FunnelStage => {
    const planC = toCents(l.plan);
    const paidC = toCents(l.paid);
    const overC = toCents(l.over);
    const afterC = toCents(l.leftAfter);
    const key = l.key as FunnelKey;
    const noPlan = planC <= 0;
    const pct = takeC > 0 ? wholePercent((planC / takeC) * 100) : 0;
    return {
      key,
      name: NAME[key],
      share: `${pct}% of take-home`,
      plan: dollars(planC),
      paid: dollars(paidC),
      level: noPlan ? 1 : Math.min(1, Math.max(0, paidC / planC)),
      over: dollars(overC),
      noPlan,
      shown: dollars(noPlan ? paidC : planC),
      leftAfter: dollars(afterC),
      rightFigure: overC > 0 ? `Over by ${usd(dollars(overC))}` : `${usd(dollars(afterC))} left after`,
      rightSub: noPlan ? `No plan · paid ${usd(dollars(paidC))} so far` : `paid ${usd(dollars(paidC))} so far`,
    };
  });
  const leftC = toCents(p.funnel.leftOver);
  // With lines over plan the plan's left-over alone would flatter the month: say how many lines are over, and by how much (the Boxes' own count).
  const ov = overSummary(p);
  const overWords = overSentence(ov.count, ov.cents, "it");
  const headline =
    takeC <= 0
      ? "No take-home is planned this month"
      : leftC >= 0
        ? overWords
          ? `The plan leaves ${usd(dollars(leftC))}. ${overWords}.`
          : `After everything, ${usd(dollars(leftC))} of a ${usd(dollars(takeC))} month is left`
        : `The plan runs ${usd(dollars(-leftC))} past a ${usd(dollars(takeC))} month${overWords ? `. ${overWords}.` : ""}`;
  return {
    stages,
    takeHome: dollars(takeC),
    toCardsAndLoans: dollars(toCents(p.funnel.toCardsAndLoans)),
    leftOver: dollars(leftC),
    headline,
    description: `This month's plan in ${countWord(stages.length).toLowerCase()} ${stages.length === 1 ? "layer" : "layers"}, the same groups as the River. Each glass fills as that layer is paid.`,
    spoutWords: leftC >= 0 ? "left over" : "short",
  };
}
