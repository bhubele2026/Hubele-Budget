import type { Finding, MonitorFacts } from "../types";
import { needWatch, say, withSummary, type CheckResult } from "./watchHelpers";
import { monthKeyOf, needLearned } from "./learnedHelpers";

// line_habit: a weekly line that ended OVER its weekly amount in 5 or more of the last 8 full weeks (the same 8 weeks the Brain's weekly-line facts read). One finding per
// line per month, with the count and the average overshoot of the weeks it ended over (`watch_baselines` kind `line`).
// "Over" is the Overview card's own rule (spend above the amount, to the cent), measured against the line's amount
// as of last night's pass; if the amount changed since, the check waits for the next pass.

export const HABIT_OVER_WEEKS = 5;
export const HABIT_WEEKS = 8;

export function detectLineHabit(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  if (!w.week.lines) return { skipped: "no weekly split is set" };
  const L = needLearned(facts);
  if ("skipped" in L) return L;
  const measured = w.week.lines.filter((l) => (L.lines[l.categoryId]?.habitWeeks ?? 0) >= HABIT_WEEKS);
  if (measured.length === 0) return { skipped: `fewer than ${HABIT_WEEKS} full weeks of history` };
  const out: Finding[] = [];
  for (const l of measured) {
    const b = L.lines[l.categoryId]!;
    if (Math.round(b.plan * 100) !== Math.round(l.amount * 100)) continue;
    if (b.overWeeks < HABIT_OVER_WEEKS) continue;
    out.push({
      kind: "line_habit",
      dedupeKey: `line_habit:${l.categoryId}:${monthKeyOf(facts.todayISO)}`,
      severity: "watch",
      confidence: "confirmed",
      payload: withSummary(`${l.name} ended over in ${b.overWeeks} of the last ${b.habitWeeks} weeks, by about ${say(b.avgOvershoot)} on average.`, {
        categoryId: l.categoryId,
        line: l.name,
        month: monthKeyOf(facts.todayISO),
        overWeeks: b.overWeeks,
        weeks: b.habitWeeks,
        avgOvershoot: b.avgOvershoot,
        amount: b.plan,
      }),
    });
  }
  return out;
}
