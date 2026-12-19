// (Watch W1) The Watch page's words and shapes, from what `GET /watch` and `GET /watch/record` returned. PRESENTATION
// ONLY: every figure is the server's (the hourly look and the nightly record); nothing here adds, rounds or re-derives
// one. Type-only imports: nothing here reaches the landing chunk.

import type { WatchFinding, WatchRecordDay, WatchRunRow } from "@workspace/api-client-react/features";
import { householdDateOf } from "@workspace/avalanche-core/householdTime";
import { stampDate } from "@/lib/dates";
import { syncStampTime } from "@/lib/syncStamp";

export const HOUSEHOLD_TZ = "America/Chicago";

const CLOCK = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: HOUSEHOLD_TZ });

/** "3:05 PM" today; "Dec 17, 3:05 PM" on another day. The household's clock, never the device's. */
export function clockWords(iso: string, now: Date = new Date()): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "";
  if (householdDateOf(t) === householdDateOf(now)) return CLOCK.format(t);
  return stampDate(t, { time: true, now, timeZone: HOUSEHOLD_TZ });
}

/** "Looked 3:05 PM. All clear." / "Looked 3:05 PM. 2 open." / "Not looked yet." */
export function lastLookLine(run: Pick<WatchRunRow, "ranAt" | "findingsOpen"> & { error?: string | null } | null | undefined, openNow: number, now: Date = new Date()): string {
  if (!run) return "Not looked yet.";
  if (run.error) return `Could not look at ${clockWords(run.ranAt, now)}.`;
  const open = openNow;
  return `Looked ${clockWords(run.ranAt, now)}. ${open === 0 ? "All clear." : `${open} open.`}`;
}

/** "Bank data from 5:00 PM" (or "…from Dec 15"): the top bar's stamp, in its own format. "No bank data yet" when no bank has synced. */
export function bankAgeLine(run: Pick<WatchRunRow, "bankDataAsOf"> | null | undefined): string {
  const at = run?.bankDataAsOf ? new Date(run.bankDataAsOf) : null;
  if (!at || Number.isNaN(at.getTime())) return "No bank data yet";
  return `Bank data from ${syncStampTime(at)}`;
}

export type SeverityMark = "high" | "watch" | "info";
export const severityMark = (s: string): SeverityMark => (s === "high" ? "high" : s === "watch" ? "watch" : "info");
export const SEVERITY_WORD: Record<SeverityMark, string> = { high: "High", watch: "Watch", info: "Info" };

/** "Dec 17" for a first-seen instant, in the household's calendar. */
export const seenWords = (iso: string, now: Date = new Date()): string => stampDate(iso, { now, timeZone: HOUSEHOLD_TZ });

/** The record's rows, newest first. */
export function recordRowsNewestFirst(days: readonly WatchRecordDay[], count: number): WatchRecordDay[] {
  return [...days].sort((a, b) => b.date.localeCompare(a.date)).slice(0, count);
}

/** A series for a sparkline: oldest first, days with no value left out. */
export function seriesOf(days: readonly WatchRecordDay[], pick: (d: WatchRecordDay) => number | null | undefined): number[] {
  return [...days]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(pick)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
}

/**
 * The Debt sparkline: the newest run of days that sum the SAME debts. A loan added (or paid off) changes what the total
 * sums, not what the household owes, so the line never draws that step as a change in debt. A day with no recorded
 * debt set (stored before the set was kept) counts as one basis with the other such days, and as a different one
 * from any day that has a set: the line starts after the switch.
 */
export function debtSeriesOf(days: readonly WatchRecordDay[], pick: (d: WatchRecordDay) => number | null | undefined): number[] {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const last = sorted[sorted.length - 1];
  if (!last) return [];
  const same: WatchRecordDay[] = [last];
  for (let i = sorted.length - 2; i >= 0; i--) {
    const d = sorted[i]!;
    if ((d.debtSet ?? "") !== (last.debtSet ?? "")) break;
    same.unshift(d);
  }
  return seriesOf(same, pick);
}

export type { WatchFinding };
