import type { Picture } from "./words";
import { overSentence, overSummary } from "./boxesModel";
import { toCents, usd } from "./words";

export type FunnelKey = "bills" | "minimums" | "everyday" | "weekly" | "extra" | "savings";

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
  everyday: "Everyday spending",
  weekly: "Weekly spending",
  extra: "Extra debt payment",
  savings: "Savings",
};
const dollars = (c: number): number => c / 100;

export function funnelModel(p: Picture): FunnelModel {
  const takeC = toCents(p.funnel.takeHome);
  const stages = p.funnel.layers.map((l): FunnelStage => {
    const planC = toCents(l.plan);
    const paidC = toCents(l.paid);
    const overC = toCents(l.over);
    const afterC = toCents(l.leftAfter);
    const key = l.key as FunnelKey;
    const pct = takeC > 0 ? Math.round((planC / takeC) * 100) : 0;
    return {
      key,
      name: NAME[key],
      share: `${pct}% of take-home`,
      plan: dollars(planC),
      paid: dollars(paidC),
      level: planC > 0 ? Math.min(1, Math.max(0, paidC / planC)) : 0,
      over: dollars(overC),
      leftAfter: dollars(afterC),
      rightFigure: overC > 0 ? `Over by ${usd(dollars(overC))}` : `${usd(dollars(afterC))} left after`,
      rightSub: `paid ${usd(dollars(paidC))} so far`,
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
    description: `This month's plan in ${stages.length === 5 ? "five" : stages.length === 6 ? "six" : "four"} layers, the same groups as the River. Each glass fills as that layer is paid.`,
    spoutWords: leftC >= 0 ? "left over" : "short",
  };
}
