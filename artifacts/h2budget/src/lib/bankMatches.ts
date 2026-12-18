/**
 * ⭐ DOES H2 MATCH THE BANK? The ONE rule behind Banking's `=` / `Matches` chip, as a pure function.
 *
 * Banking's Reconcile top card (`pages/command-center.tsx`, `BankAndH2`) reads the review's `balanceCheck` and its
 * two figures and says:
 *     same  = check.status === "matches"
 *             || (both figures known && check.status !== "off_by" && the two agree to the cent)
 * The spine carries that same check and the same two figures for the forecast account, field for field
 * (`spine.bankConfidence`: `check`, `bankBalance`, `h2Balance`), so the Overview reads the spine and asks THIS rule.
 * Nothing is recomputed: the check status and the difference are the server's. Words match Banking's chip:
 * Matches · Off $N · Differs · Not checked.
 */
export type MatchState = "matches" | "off" | "differs" | "unknown";

export interface MatchInput {
  status: "matches" | "off_by" | "resolved_since" | "not_checked" | string;
  /** |bank - H2| at the check, from the server; null when not compared. */
  difference: string | null;
  /** The bank's reading, and H2's balance today. */
  bank: string | null | undefined;
  h2: string | null | undefined;
}

const cents = (v: string | null | undefined): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

export function bankMatches(i: MatchInput): { state: MatchState; difference: number | null } {
  const bank = cents(i.bank);
  const h2 = cents(i.h2);
  const known = bank != null && h2 != null;
  if (i.status === "matches" || (known && i.status !== "off_by" && bank === h2)) return { state: "matches", difference: null };
  if (known && i.status === "off_by" && i.difference != null && Number.isFinite(Number(i.difference))) {
    return { state: "off", difference: Math.abs(Number(i.difference)) };
  }
  return { state: known ? "differs" : "unknown", difference: null };
}
