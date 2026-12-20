/**
 * ⭐ DOES H2 MATCH THE BANK? The ONE rule behind Banking's `=` / `Matches` chip and the Overview chip.
 *
 * It judges the PAIR it is given (the two figures on screen): equal to the cent = matches; unequal = off by their own
 * difference. A stored check never decides the verdict: when it disagrees with the pair it comes back as `history`
 * (a small dated line: when it was checked, what it found), nothing more.
 */
import { fmtMoney } from "./money";

/** The ONE way a reconcile difference prints, on Banking and the Overview alike: cents, so under a dollar never reads as a clean dollar. */
export const offAmount = (difference: number | null): string => fmtMoney(difference);

export type MatchState = "matches" | "off" | "differs" | "unknown";

export interface MatchInput {
  status: "matches" | "off_by" | "resolved_since" | "not_checked" | string;
  /** |bank - H2| at the stored check, from the server; null when not compared. */
  difference: string | null;
  /** When the stored check ran. */
  checkedAt?: string | null;
  /** The bank's reading, and H2's balance today. */
  bank: string | null | undefined;
  h2: string | null | undefined;
}

const cents = (v: string | null | undefined): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

export interface MatchResult {
  state: MatchState;
  /** |bank - H2| of the pair given; set only when `state` is "off". */
  difference: number | null;
  /** The stored check, only when it found an off figure that the pair on screen does not show. */
  history: { checkedAt: string | null; difference: number } | null;
}

export function bankMatches(i: MatchInput): MatchResult {
  const bank = cents(i.bank);
  const h2 = cents(i.h2);
  const stored = i.status === "off_by" && i.difference != null && Number.isFinite(Number(i.difference)) ? Math.abs(Number(i.difference)) : null;
  if (bank == null || h2 == null) return { state: "unknown", difference: null, history: null };
  const live = Math.abs(bank - h2) / 100;
  const history = stored != null && Math.round(stored * 100) !== Math.round(live * 100) ? { checkedAt: i.checkedAt ?? null, difference: stored } : null;
  if (bank === h2) return { state: "matches", difference: null, history };
  return { state: "off", difference: live, history };
}
