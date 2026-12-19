import type { Spine } from "@workspace/api-client-react";
import { bankBalanceView } from "@/lib/bankBalance";
import { shortDate } from "@/lib/dates";
import type { DetailsPiece } from "@/components/details/types";
import { piece, toCents } from "@/components/details/piecesSource";

/**
 * ⭐ (click-in 2b) CHECKING, as pieces. The Overview's figure is `spine.savings.spendable` when a raise is held in
 * checking, else `spine.bank.balance` (OverviewChecking). Its parts are the spine's own: the bank's reading, what the ledger
 * added since that reading (`snapshot.balance + since.net = balance`, held by the server's parity test), and what savings
 * holds back. Nothing is computed beyond picking and signing: when the parts the spine carries do not add up to the figure
 * to the cent, the figure is shown as one piece rather than as parts that disagree with it.
 */
export function checkingPieces(s: Pick<Spine, "bank" | "savings">): { figure: string | null; pieces: DetailsPiece[] } {
  const v = bankBalanceView(s.bank);
  if (v.balance == null) return { figure: null, pieces: [] };
  const held = s.savings && Number(s.savings.held) > 0 ? s.savings : null;
  const figure = held?.spendable ?? v.balance;
  const parts: DetailsPiece[] = [];
  if (v.snapshot && v.since && toCents(v.snapshot.balance) + toCents(v.since.net) === toCents(v.balance)) {
    parts.push(piece("reading", "Bank reading", v.snapshot.balance, shortDate(v.snapshot.day)));
    const n = v.since.count;
    parts.push(piece("since", n === 1 ? "1 entry since" : `${n} entries since`, v.since.net, `through ${shortDate(v.since.through)}`));
  } else {
    parts.push(piece("balance", "Checking today", v.balance));
  }
  if (held) parts.push(piece("held", `Held back: ${held.name}`, -Number(held.held)));
  const sum = parts.reduce((t, p) => t + toCents(p.value ?? 0), 0);
  if (sum !== toCents(figure)) return { figure, pieces: [piece("balance", "Checking", figure)] };
  return { figure, pieces: parts };
}
