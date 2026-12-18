// (PR-A) The deterministic pipeline for one row — pure, no I/O.
import { guardDirection } from "./direction";
import { heuristicStage, refundStage } from "./stages/heuristic";
import { inheritedStage } from "./stages/inherited";
import { lockedStage } from "./stages/locked";
import { memoryStage } from "./stages/memory";
import { recurringStage } from "./stages/recurring";
import { ruleStage } from "./stages/rule";
import type { EngineContext, EngineRow, StageResult } from "./types";

/**
 * locked → refund → memory → rule → recurring → inherited → heuristic. The
 * first stage that yields wins. (Round 2) memory precedes rule: a memory row
 * exists only because a person corrected or confirmed that merchant, so it is
 * the more specific, more recent signal; a rule is a broad pattern. Memory
 * still applies only to rows that arrived after it was learned. `inherited`
 * overrides an earlier automatic pick only where the read-time
 * `effectiveFiling` would (see stages/inherited.ts). The model stage is not
 * here: it sees only what this returns nothing (or a queue decision) for.
 *
 * ⭐ (B6) A credit that links to an earlier purchase (`refundStage`) is a
 * refund, and a refund is never auto-filed: its queue decision comes before
 * memory, rules and recurring items, which would otherwise file it as the
 * purchase it returns. Only the filing of the pending row it replaced still
 * carries (`inherited`, as the readers' `effectiveFiling` already counts it).
 *
 * ⭐ (WP5c) DIRECTION. A memory, rule or recurring pick that would file money
 * in under an expense category, or money out under an income one
 * (`categoryDirectionConflict`), is downgraded to the queue band — same
 * NO category suggested, same rule / memory / recurring id — with an explanation
 * that says which way the money went (`guardDirection`). A broad rule such as
 * "EXACT SCIENCES" can then never file a paycheck under Dining, nor a cafeteria
 * charge under the paycheck. `inherited` is guarded the same way (the carried filing is
 * not written when it goes against the money's direction).
 */
export function decideRow(row: EngineRow, ctx: EngineContext): StageResult | null {
  const locked = lockedStage(row);
  if (locked) return locked;
  const refund = refundStage(row, ctx);
  if (refund) return inheritedStage(row, null, ctx) ?? refund;
  const earlier = memoryStage(row, ctx) ?? ruleStage(row, ctx) ?? recurringStage(row, ctx);
  const inherited = inheritedStage(row, earlier, ctx);
  if (inherited) return guardDirection(row, inherited, ctx);
  if (earlier) return guardDirection(row, earlier, ctx);
  return heuristicStage(row, ctx);
}
