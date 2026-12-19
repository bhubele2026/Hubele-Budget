import { dayItRunsOut, envelopeRow, WEEKDAY_NAMES } from "@workspace/avalanche-core";
import type { Finding, MonitorFacts } from "../types";
import { cents, needWatch, say, withSummary, type CheckResult } from "./watchHelpers";
import { dayOfWeek, needLearned } from "./learnedHelpers";
import { WEEKLY_WARN_FRACTION } from "./weeklyLine";

// pace_ahead: a weekly line that is NOT yet over but, at this household's usual shape of the week, will run out
// before Saturday. Projected week total = spent so far / the usual cumulative share reached by the end of today
// (the median over the last 8 full weeks, `watch_baselines` kind `line`). Fires when the projection is over the
// line by 10% or more. It needs 4 full weeks of history for the line (the baseline holds no shape before that) and
// skips a day so early in the week that the usual share is under 20% (a projection from a sliver is noise).
//
// ⭐ NEVER DOUBLE-TEXT WITH W1's HEADS-UP (`weekly_line:<line>:<week>:warn`). One finding per line per week from the
// pair, whichever speaks first:
//   * the heads-up is already open for this line and week            -> pace_ahead stays quiet;
//   * the heads-up would fire this run (80% spent) and pace_ahead is not open yet -> the heads-up owns it;
//   * pace_ahead is open and the 80% line is crossed later -> `runWatchChecks` drops the heads-up (`dropSharedHeadsUp`)
//     and pace_ahead keeps its one finding, until the line goes over (then weekly_line "over" speaks, high, and
//     pace_ahead clears by itself).

export const PACE_OVER_PERCENT = 110;
export const PACE_MIN_WEEKS = 4;
export const PACE_MIN_SHARE = 0.2;

export const paceKey = (categoryId: string, weekStart: string): string => `pace_ahead:${categoryId}:${weekStart}`;
export const warnKey = (categoryId: string, weekStart: string): string => `weekly_line:${categoryId}:${weekStart}:warn`;

export function detectPaceAhead(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  if (!w.week.lines) return { skipped: "no weekly split is set" };
  const L = needLearned(facts);
  if ("skipped" in L) return L;
  const shaped = w.week.lines.filter((l) => (L.lines[l.categoryId]?.shares ?? null) !== null && (L.lines[l.categoryId]?.shapeWeeks ?? 0) >= PACE_MIN_WEEKS);
  if (shaped.length === 0) return { skipped: `fewer than ${PACE_MIN_WEEKS} full weeks of history for every weekly line` };
  const day = dayOfWeek(facts.todayISO);
  if (day === 6) return []; // Saturday: the week is over, there is nothing left to project
  const open = new Set(L.openKeys);
  const out: Finding[] = [];
  for (const l of shaped) {
    const b = L.lines[l.categoryId]!;
    const share = b.shares![day]!;
    if (share < PACE_MIN_SHARE) continue;
    const row = envelopeRow({ id: l.categoryId, name: l.name, group: "everyday", plan: l.amount, spent: l.spent, weekly: true });
    const plan = cents(row.plan);
    const spent = cents(row.spent);
    if (cents(row.over) > 0 || plan <= 0 || spent <= 0) continue; // already over: weekly_line speaks
    const projectedC = Math.round(spent / share);
    if (projectedC * 100 < plan * PACE_OVER_PERCENT) continue;
    const mine = paceKey(l.categoryId, w.week.start);
    if (open.has(warnKey(l.categoryId, w.week.start))) continue;
    if (spent >= plan * WEEKLY_WARN_FRACTION && !open.has(mine)) continue;
    const runsOut = dayItRunsOut(projectedC / 100, row.plan, b.shares!, day + 1) ?? 6;
    out.push({
      kind: "pace_ahead",
      dedupeKey: mine,
      severity: "watch",
      confidence: "estimate",
      payload: withSummary(
        `${l.name}: ${say(row.spent)} spent of ${say(row.plan)}; at your usual pace the week ends near ${say(projectedC / 100)} and it runs out ${WEEKDAY_NAMES[runsOut]}.`,
        {
          categoryId: l.categoryId,
          line: l.name,
          weekStart: w.week.start,
          spent: row.spent,
          amount: row.plan,
          usualShare: share,
          projected: projectedC / 100,
          runsOutDay: runsOut,
          weeksUsed: b.shapeWeeks,
        },
      ),
    });
  }
  return out;
}
