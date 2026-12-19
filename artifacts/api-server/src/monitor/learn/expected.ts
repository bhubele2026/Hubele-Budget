import { and, eq, gte, isNull, sql } from "drizzle-orm";
import { agentFindingsTable, db, watchExpectedTable, type AgentFinding, type WatchExpected } from "@workspace/db";
import { SEVERITY_RANK, type Finding, type FindingKind, type FindingSeverity } from "../types";

// (Watch W3) LEARNING FROM ANSWERS.
//
//   "expected"  A member answered "this is expected" on a finding. A `watch_expected` rule is stored for the finding's
//               kind + key (a merchant hash for a charge, a category id for a line, a debt id for a card), and for the
//               charge kinds its amount. Before a new finding is stored the Watch drops it when an active rule covers
//               it: same kind, same key, and (when the rule has an amount) an amount within the rule's 10%.
//   "dismiss"   Three dismiss answers of one kind inside 30 days lowers that kind's severity one step for this
//               household: high becomes watch. Never below watch (so only a kind that speaks as high can move:
//               a weekly line that is over). Never for the protected four or the weekly total.
//
// ⭐ NEVER SUPPRESSED, WHATEVER WAS ANSWERED: bill_late, cash_under_cushion, shortfall_before_income, debt_pace, and
// weekly_total when it is actually over. (My call, listed in the report: a weekly_line that is actually over, severity
// high, is held to the same rule; a rule on a line only ever silences its heads-up and pace findings.) The learning
// writes only `watch_expected`; it changes no money.

export const NEVER_SUPPRESS: ReadonlySet<string> = new Set(["bill_late", "cash_under_cushion", "shortfall_before_income", "debt_pace"]);
/** Kinds protected only while they are actually over (severity high). */
export const PROTECTED_WHEN_OVER: ReadonlySet<string> = new Set(["weekly_total", "weekly_line"]);
export const EXPECTED_TOLERANCE = 0.1;
export const DISMISS_LOWER_COUNT = 3;
export const DISMISS_LOWER_DAYS = 30;
/** Kinds whose finding carries a charge amount worth matching. */
const AMOUNT_KINDS: ReadonlySet<string> = new Set(["big_charge", "repeat_unplanned", "new_subscription", "price_creep", "renewal_ahead", "fees_interest"]);

export const isProtected = (kind: string, severity: string): boolean =>
  NEVER_SUPPRESS.has(kind) || (PROTECTED_WHEN_OVER.has(kind) && severity === "high");

/** Kinds whose severity is never lowered by dismissals: the protected four, and the household total (it is a cap). */
export const isNeverLowered = (kind: string): boolean => NEVER_SUPPRESS.has(kind) || kind === "weekly_total";

const asNum = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** What a finding is "about": the key a rule is stored under, and the amount in whole cents for the charge kinds. */
export function expectedKeyOf(f: { kind: string; payload: Record<string, unknown> }): { key: string; amountCents: number | null } | null {
  const p = (f.payload ?? {}) as Record<string, unknown>;
  const facts = (p.facts && typeof p.facts === "object" ? p.facts : p) as Record<string, unknown>;
  const key =
    (typeof facts.merchantHash === "string" && facts.merchantHash) ||
    (typeof facts.categoryId === "string" && facts.categoryId) ||
    (typeof facts.debtId === "string" && facts.debtId) ||
    (f.kind === "weekly_total" ? "household" : null);
  if (!key) return null;
  let amount: number | null = null;
  if (AMOUNT_KINDS.has(f.kind)) {
    amount = asNum(facts.amount);
    if (amount === null && Array.isArray(facts.amounts)) amount = asNum(facts.amounts[facts.amounts.length - 1]);
  }
  return { key, amountCents: amount === null ? null : Math.round(amount * 100) };
}

export interface ExpectedRule {
  kind: string;
  key: string;
  amountCents: number | null;
  tolerance: number;
}

/** True when `rule` covers this finding: same kind and key, and an amount within the rule's tolerance when the rule has one. */
export function ruleCovers(rule: ExpectedRule, f: { kind: string; severity: string; payload: Record<string, unknown> }): boolean {
  if (rule.kind !== f.kind || isProtected(f.kind, f.severity)) return false;
  const k = expectedKeyOf(f);
  if (!k || k.key !== rule.key) return false;
  if (rule.amountCents === null) return true;
  if (k.amountCents === null) return true;
  // integer cents: |a - r| <= tolerance x r  (tolerance in 1/10000ths)
  const tol = Math.round(rule.tolerance * 10000);
  return Math.abs(k.amountCents - rule.amountCents) * 10000 <= rule.amountCents * tol;
}

/** One step down, never below watch: high becomes watch; watch and info stay where they are. */
export function lowerOneStep(severity: FindingSeverity): FindingSeverity {
  return severity === "high" ? "watch" : severity;
}

export interface LearningResult {
  kept: Finding[];
  suppressed: Array<{ kind: string; dedupeKey: string }>;
  lowered: Array<{ kind: string; dedupeKey: string }>;
}

/** Pure: drop what an active rule covers; lower the severity of kinds a household keeps dismissing. */
export function applyLearning(findings: Finding[], rules: readonly ExpectedRule[], loweredKinds: ReadonlySet<string>): LearningResult {
  const kept: Finding[] = [];
  const suppressed: LearningResult["suppressed"] = [];
  const lowered: LearningResult["lowered"] = [];
  for (const f of findings) {
    if (rules.some((r) => ruleCovers(r, f))) {
      suppressed.push({ kind: f.kind, dedupeKey: f.dedupeKey });
      continue;
    }
    if (loweredKinds.has(f.kind) && !isNeverLowered(f.kind) && SEVERITY_RANK[f.severity] > SEVERITY_RANK.watch) {
      kept.push({ ...f, severity: lowerOneStep(f.severity) });
      lowered.push({ kind: f.kind, dedupeKey: f.dedupeKey });
      continue;
    }
    kept.push(f);
  }
  return { kept, suppressed, lowered };
}

export const toRule = (r: Pick<WatchExpected, "kind" | "key" | "amountCents" | "tolerance">): ExpectedRule => ({
  kind: r.kind,
  key: r.key,
  amountCents: r.amountCents,
  tolerance: Number(r.tolerance),
});

export async function loadActiveRules(householdId: string): Promise<WatchExpected[]> {
  return db.select().from(watchExpectedTable).where(and(eq(watchExpectedTable.householdId, householdId), isNull(watchExpectedTable.removedAt)));
}

/** Kinds this household dismissed 3 or more times in the last 30 days (never a protected kind). */
export async function loadLoweredKinds(householdId: string, now: Date = new Date()): Promise<string[]> {
  const since = new Date(now.getTime() - DISMISS_LOWER_DAYS * 86_400_000);
  const rows = await db
    .select({ kind: agentFindingsTable.kind, n: sql<number>`count(*)::int` })
    .from(agentFindingsTable)
    .where(and(eq(agentFindingsTable.householdId, householdId), eq(agentFindingsTable.answer, "dismiss"), gte(agentFindingsTable.dismissedAt, since)))
    .groupBy(agentFindingsTable.kind);
  return rows.filter((r) => r.n >= DISMISS_LOWER_COUNT && !isNeverLowered(r.kind)).map((r) => r.kind).sort();
}

/** Run before the findings are stored. */
export async function learnFromAnswers(householdId: string, findings: Finding[], now: Date = new Date()): Promise<LearningResult> {
  const [rules, lowered] = await Promise.all([loadActiveRules(householdId), loadLoweredKinds(householdId, now)]);
  return applyLearning(findings, rules.map(toRule), new Set(lowered));
}

/** A member's "expected" answer becomes a rule. Returns the rule, or null when this kind is protected or has nothing to key on. */
export async function createExpectedRule(householdId: string, finding: AgentFinding, userId: string): Promise<WatchExpected | null> {
  if (NEVER_SUPPRESS.has(finding.kind)) return null;
  const k = expectedKeyOf({ kind: finding.kind, payload: (finding.payload ?? {}) as Record<string, unknown> });
  if (!k) return null;
  const existing = await loadActiveRules(householdId);
  const dup = existing.find((r) => r.kind === finding.kind && r.key === k.key && r.amountCents === k.amountCents);
  if (dup) return dup;
  const p = (finding.payload ?? {}) as Record<string, unknown>;
  const label = (typeof p.summary === "string" ? p.summary : "").slice(0, 200);
  const [row] = await db
    .insert(watchExpectedTable)
    .values({ householdId, kind: finding.kind, key: k.key, amountCents: k.amountCents, tolerance: EXPECTED_TOLERANCE.toFixed(4), createdFromFindingId: finding.id, createdBy: userId, label })
    .returning();
  return row ?? null;
}

/** Forget a rule (stays on file with `removed_at`). Another household's rule is not found. */
export async function removeExpectedRule(householdId: string, id: string, now: Date = new Date()): Promise<boolean> {
  const rows = await db
    .update(watchExpectedTable)
    .set({ removedAt: now })
    .where(and(eq(watchExpectedTable.id, id), eq(watchExpectedTable.householdId, householdId), isNull(watchExpectedTable.removedAt)))
    .returning({ id: watchExpectedTable.id });
  return rows.length > 0;
}

export type { FindingKind };
