import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, householdFactsTable, transactionsTable } from "@workspace/db";
import { merchantSignature } from "../../lib/merchantNameExtract";
import { shortHash } from "../../monitor/hash";
import type { Finding, FindingKind } from "../../monitor/types";

// (Watch W6) "Do not raise this again." A member tells the Brain (a taught fact or a decision with `neverFlag`) that a
// store or a category is not worth a finding. The Watch consults these keys before it files a finding.
//
// ⭐ NEVER SILENCED: a bill that is late, cash under the cushion, a shortfall before income, a debt that is behind its
// pace, and the weekly total when it is actually over. Those say money is at risk; no note a member typed hides them.
// (Nor can the others be hidden by a store or category they do not carry: a finding with neither is never touched.)

export const PROTECTED_KINDS: readonly FindingKind[] = ["bill_late", "cash_under_cushion", "shortfall_before_income", "debt_pace", "weekly_total"];

export interface NeverFlagKeys {
  /** `merchantSignature` of each store marked "never flag". */
  storeSignatures: string[];
  /** Budget category ids marked "never flag". */
  categoryIds: string[];
}

export async function neverFlagKeys(householdId: string): Promise<NeverFlagKeys> {
  const rows = await db
    .select({ data: householdFactsTable.data })
    .from(householdFactsTable)
    .where(
      and(
        eq(householdFactsTable.householdId, householdId),
        inArray(householdFactsTable.origin, ["taught", "decision"]),
        isNull(householdFactsTable.supersededAt),
        sql`${householdFactsTable.data} ->> 'neverFlag' = 'true'`,
      ),
    );
  const stores = new Set<string>();
  const cats = new Set<string>();
  for (const r of rows) {
    const about = (r.data as { about?: { type?: string; key?: string } } | null)?.about;
    if (!about?.key) continue;
    if (about.type === "store") stores.add(about.key);
    else if (about.type === "category") cats.add(about.key);
  }
  return { storeSignatures: [...stores].sort(), categoryIds: [...cats].sort() };
}

type Tx = Pick<typeof db, "select">;
const factsOf = (f: Finding): Record<string, unknown> => {
  const p = f.payload as { facts?: unknown } | null;
  return (p?.facts && typeof p.facts === "object" ? p.facts : (p ?? {})) as Record<string, unknown>;
};

/**
 * Drop the findings a member said never to raise. Pure over its inputs apart from one bounded read: the signatures of
 * the charges a `big_charge` / `duplicate_charge` finding names (they carry transaction ids, not a merchant).
 */
export async function withoutNeverFlagged(tx: Tx, householdId: string, findings: Finding[], keys?: NeverFlagKeys): Promise<{ kept: Finding[]; dropped: number }> {
  const k = keys ?? (await neverFlagKeys(householdId));
  if (k.storeSignatures.length === 0 && k.categoryIds.length === 0) return { kept: findings, dropped: 0 };
  const stores = new Set(k.storeSignatures);
  const hashes = new Set(k.storeSignatures.map(shortHash));
  const cats = new Set(k.categoryIds);

  const needTxn = findings.filter((f) => stores.size > 0 && !PROTECTED_KINDS.includes(f.kind) && (f.kind === "big_charge" || f.kind === "duplicate_charge"));
  const sigByTxn = new Map<string, string>();
  const ids = [...new Set(needTxn.flatMap((f) => (Array.isArray(factsOf(f).txnIds) ? (factsOf(f).txnIds as unknown[]).filter((x): x is string => typeof x === "string") : [])))];
  if (ids.length > 0) {
    const rows = await tx
      .select({ id: transactionsTable.id, description: transactionsTable.description })
      .from(transactionsTable)
      .where(and(eq(transactionsTable.householdId, householdId), inArray(transactionsTable.id, ids)));
    for (const r of rows) sigByTxn.set(r.id, merchantSignature(r.description));
  }

  const kept: Finding[] = [];
  for (const f of findings) {
    if (PROTECTED_KINDS.includes(f.kind)) {
      kept.push(f);
      continue;
    }
    const facts = factsOf(f);
    const catId = typeof facts.categoryId === "string" ? facts.categoryId : typeof (f.payload as { categoryId?: unknown })?.categoryId === "string" ? ((f.payload as { categoryId: string }).categoryId) : null;
    const hash = typeof facts.merchantHash === "string" ? facts.merchantHash : null;
    const txnIds = Array.isArray(facts.txnIds) ? (facts.txnIds as unknown[]).filter((x): x is string => typeof x === "string") : [];
    const byCategory = catId !== null && cats.has(catId);
    const byHash = hash !== null && hashes.has(hash);
    const byTxn = txnIds.length > 0 && txnIds.every((id) => stores.has(sigByTxn.get(id) ?? "\u0000"));
    if (byCategory || byHash || byTxn) continue;
    kept.push(f);
  }
  return { kept, dropped: findings.length - kept.length };
}
