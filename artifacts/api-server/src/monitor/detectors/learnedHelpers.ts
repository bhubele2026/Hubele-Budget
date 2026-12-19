import type { CheckSkip, LearnedFacts, MonitorFacts } from "../types";

// (Watch W3) What every learned check shares: the learned facts, or why the check cannot run yet.

/** The learned facts, or a skip when this run did not load them or the nightly pass has not stored anything yet. */
export function needLearned(facts: MonitorFacts): LearnedFacts | CheckSkip {
  if (!facts.learned) return { skipped: "the learned facts were not loaded" };
  if (!facts.learned.hasBaselines) return { skipped: "H2 has not learned this household yet (no baselines stored)" };
  return facts.learned;
}

export const monthKeyOf = (iso: string): string => iso.slice(0, 7);
export const dayOfWeek = (iso: string): number => new Date(`${iso}T00:00:00Z`).getUTCDay();
export const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
