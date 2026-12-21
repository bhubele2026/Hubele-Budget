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
  /** The right-hand words for the chain alone: "$X left after" or "$X short after" (no minus sign). */
  afterWords: string;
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
  /** "left over", or "short" when the month takes more than take-home. */
  spoutWords: string;
  /** The month has ended: the words are past tense and nothing is "so far". */
  ended: boolean;
}

const NAME: Record<FunnelKey, string> = {
  bills: "Bills",
  minimums: "Card and loan minimums",
  everyday: "Everyday",
  extra: "Extra debt payment",
};
const dollars = (c: number): number => c / 100;
/** Whole dollars, rounding half away from zero (the same as the screen's whole-dollar format). */
const whole = (c: number): number => Math.sign(c) * Math.round(Math.abs(c) / 100);

export function funnelModel(p: Picture): FunnelModel {
  const takeC = toCents(p.funnel.takeHome);
  // An ended month has nothing more coming: no figure in it is "so far".
  const soFar = p.today > p.monthEnd ? "" : " so far";
  // A layer with no plan and nothing paid has nothing to draw: it gets no glass and no row. The "left after" chain is the server's
  // running figure (take-home less each layer's take), which an empty layer leaves unchanged, so it stays right for the layers shown.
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
      afterWords: whole(afterC) < 0 ? `${usd(-whole(afterC))} short after` : `${usd(whole(afterC))} left after`,
      // Over keeps priority; a chain below zero at this layer reads "short after", never a minus sign.
      rightFigure: overC > 0 ? `Over by ${usd(dollars(overC))}` : whole(afterC) < 0 ? `${usd(-whole(afterC))} short after` : `${usd(whole(afterC))} left after`,
      rightSub: noPlan ? `No plan · paid ${usd(dollars(paidC))}${soFar}` : `paid ${usd(dollars(paidC))}${soFar}`,
    };
  });
  // ⭐ The server's month: every line takes the larger of its plan and what was paid, so the "left after" chain, the spout and the
  // headline are one figure and a month with lines over plan cannot look roomier than it is.
  const leftC = toCents(p.funnel.leftOver);
  // The month has ended once the household's today is past its last day: nothing more is coming, so the words are past tense.
  const ended = p.today > p.monthEnd;
  // Lines over plan, line by line (the Boxes' own count and total); the layers' overs add up to this.
  const ov = overSummary(p);
  const overWords = overSentence(ov.count, ov.cents, "plan", !ended);
  // Whole dollars decide the words: a figure that rounds to $0 is "even", never "$0 short" or "with $0 left over".
  const wholeLeft = whole(leftC);
  const lead = ended ? "Ended the month" : "On pace to end the month";
  const pace = wholeLeft < 0 ? `${lead} ${usd(-wholeLeft)} short.` : wholeLeft > 0 ? `${lead} with ${usd(wholeLeft)} left over.` : `${lead} even.`;
  const headline = takeC <= 0 ? "No take-home is planned this month" : overWords ? `${pace} ${overWords}.` : pace;
  return {
    stages,
    takeHome: dollars(takeC),
    toCardsAndLoans: dollars(toCents(p.funnel.toCardsAndLoans)),
    leftOver: dollars(leftC),
    headline,
    description: `This month in ${countWord(stages.length).toLowerCase()} ${stages.length === 1 ? "layer" : "layers"}, the same groups as the River. Each glass fills as that layer is paid. ${ended ? "A line counts what was paid." : "A line counts its plan, or what was paid once it is over."} Take-home ${usd(dollars(takeC))}, ${wholeLeft < 0 ? "short" : "left over"} ${usd(Math.abs(wholeLeft))}.`,
    spoutWords: wholeLeft < 0 ? "short" : "left over",
    ended,
  };
}
