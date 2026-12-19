import type { CheckSkip, Finding, MonitorFacts, WatchFacts } from "../types";

// (Watch W1) What every new check shares: the way it reads its facts, how it says a figure, and the one shape a
// check returns (findings, or why it did not run).

export type CheckResult = Finding[] | CheckSkip;

export const isSkip = (r: CheckResult): r is CheckSkip => !Array.isArray(r);

/** The Watch facts, or a skip when this run did not load them. */
export function needWatch(facts: MonitorFacts): WatchFacts | CheckSkip {
  return facts.watch ?? { skipped: "the watch facts were not loaded" };
}

export const cents = (n: number): number => Math.round(n * 100);
export const dollars = (c: number): number => Math.round(c) / 100;

/** "$1,240" / "$85": whole dollars, for the one-line summary only (the facts keep the cents). */
export function say(n: number): string {
  const r = Math.round(n);
  return `${r < 0 ? "-" : ""}$${Math.abs(r).toLocaleString("en-US")}`;
}

/** A finding's summary line lives in its payload next to its numbers. */
export function withSummary(summary: string, facts: Record<string, unknown>): Record<string, unknown> {
  return { summary, facts };
}
