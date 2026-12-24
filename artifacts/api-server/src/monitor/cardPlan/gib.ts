import { matchesRule, type GibInput, type GibRow } from "@workspace/avalanche-core";
import { refundSignature } from "../../lib/merchantNameExtract";
import type { CardPlanFacts, PlanRow } from "./types";

// (Get it back) The card-plan facts as the pure core reads them. A row with no card reading of its own (a hand-built
// fact) is read from its sign: money out is a purchase, money in is a credit, a transfer is neither.

/** Words before "*" that name the payment processor, not the merchant. */
const PROCESSORS = new Set(["sq", "tst", "sp", "paypal", "pp", "py", "dd", "in", "cke", "toast", "square", "stripe", "google", "venmo", "cashapp", "sumup", "zettle", "clover", "fsp", "ls", "wpy"]);

/** The names a refund may match on: the refund signature, and the name before "*" without store and order numbers. */
export function refundKeys(text: string): string[] {
  const parts = text.toLowerCase().split("*");
  const name = parts.length > 1 && PROCESSORS.has(parts[0]!.trim()) ? parts[1]! : parts[0]!;
  const plain = name.split(/\s+/).filter((w) => !/\d/.test(w)).join(" ");
  return [...new Set([refundSignature(text), refundSignature(plain)].filter((k) => k !== ""))];
}

function toGibRow(r: PlanRow): GibRow {
  const cents = r.cardCents ?? -Math.round(r.amount * 100);
  const money = r.money ?? (r.isTransfer ? (cents > 0 ? "other_charge" : "payment") : cents > 0 ? "purchase" : "refund");
  return { id: r.id, date: r.date, accountKey: r.accountKey, onAccount: r.plaidAccountId !== null, cents, money, text: r.text, category: r.category, noReward: r.noReward ?? r.interestHint, keys: refundKeys(r.text), account: r.plaidAccountId, refundLinked: r.refundLinked ?? false };
}

export function toGibInput(facts: CardPlanFacts): GibInput {
  const feeTerms = new Map(facts.accounts.map((a) => [a.key, a.feeTerms ?? []] as const));
  // A card's own fee row, charged or given back, is outside its rewards, whatever words the household gave for it.
  const row = (r: PlanRow): GibRow => {
    const out = toGibRow(r);
    const terms = (out.accountKey && feeTerms.get(out.accountKey)) || [];
    return out.cents !== 0 && matchesRule({ terms, categoryName: null }, out) ? { ...out, noReward: true } : out;
  };
  return {
    today: facts.today,
    accounts: facts.accounts.map((a) => ({
      key: a.key,
      label: a.label,
      linked: a.linked,
      isCard: a.isCard ?? false,
      annualFee: a.annualFee ?? null,
      feeMonth: a.feeMonth ?? null,
      feeDay: a.feeDay ?? null,
      rewardKind: a.rewardKind ?? null,
      pointValue: a.pointValue ?? null,
      feeFrom: a.feeFrom ?? null,
      feeTerms: a.feeTerms ?? [],
    })),
    rules: facts.rules.map((r) => ({ ...r, creditTerms: r.creditTerms ?? [], needsEnroll: r.needsEnroll ?? false, how: r.how ?? null, rate: r.rate ?? null, count: r.count ?? null, savedOn: r.savedOn ?? null })),
    rows: facts.rows.map(row),
    marks: facts.marks ?? [],
    rowsCut: facts.rowsCut ?? false,
  };
}
