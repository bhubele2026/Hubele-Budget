import { and, eq, notInArray } from "drizzle-orm";
import { cardPlanAccountsTable, cardPlanRulesTable, db } from "@workspace/db";

// (Watch: card plan) Reading and writing the household's card-plan rules. The rules are DATA: this file validates their
// shape and stores them; it knows no merchant, card or figure. A write touches only these two tables.

export const RULE_KINDS = ["merchant_account", "credit", "cap", "plan_recurring", "expected_posting", "earn", "perk", "stated_reward"] as const;
export const RULE_PERIODS = ["monthly", "quarterly", "halfyear", "yearly", "once"] as const;
export const REWARD_KINDS = ["cash", "points"] as const;
export const MAX_ACCOUNTS = 100;
export const MAX_RULES = 500;

export interface AccountInput {
  key: string;
  label: string;
  mask?: string | null;
  nameContains?: string | null;
  retiringAfter?: string | null;
  annualFee?: number | null;
  feeMonth?: number | null;
  feeDay?: number | null;
  rewardKind?: (typeof REWARD_KINDS)[number] | null;
  pointValue?: number | null;
  feeFrom?: string | null;
  feeTerms?: string[] | null;
}
export interface RuleInput {
  ref: string;
  kind: (typeof RULE_KINDS)[number];
  label: string;
  accountKey?: string | null;
  terms?: string[];
  categoryName?: string | null;
  amount?: number | null;
  period?: (typeof RULE_PERIODS)[number] | null;
  dueDate?: string | null;
  fromDate?: string | null;
  active?: boolean;
  creditTerms?: string[];
  needsEnroll?: boolean;
  how?: string | null;
  rate?: number | null;
  count?: number | null;
}
export interface RulesBody {
  accounts?: AccountInput[];
  rules?: RuleInput[];
}

const REF_RE = /^[a-z0-9][a-z0-9_-]{0,59}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (s: unknown): s is string => {
  if (typeof s !== "string" || !DAY_RE.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
};
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.trim() !== "" && v.length <= max;
const optText = (v: unknown, max: number): boolean => v === undefined || v === null || (typeof v === "string" && v.length <= max);
const optNum = (v: unknown, min: number, max: number): boolean => v === undefined || v === null || (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max);
const optInt = (v: unknown, min: number, max: number): boolean => v === undefined || v === null || (Number.isInteger(v) && optNum(v, min, max));
const wordList = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 20 && v.every((t) => text(t, 80));
const optDay = (v: unknown): boolean => v === undefined || v === null || isDay(v);

type Stored = Awaited<ReturnType<typeof readRules>>;
export type StoredRules = Pick<Stored, "accounts" | "rules">;

const ACCOUNT_KEEPS = ["mask", "nameContains", "retiringAfter", "annualFee", "feeMonth", "feeDay", "rewardKind", "pointValue", "feeFrom", "feeTerms"] as const;
const RULE_KEEPS = ["accountKey", "terms", "categoryName", "amount", "period", "dueDate", "fromDate", "active", "creditTerms", "needsEnroll", "how", "rate", "count"] as const;

/** `item` with each field it leaves out taken from the stored row: omitted means unchanged, an explicit null clears. */
function keep(item: unknown, old: object | undefined, fields: readonly string[]): unknown {
  if (!old || typeof item !== "object" || item === null) return item;
  const out: Record<string, unknown> = { ...(item as Record<string, unknown>) };
  for (const f of fields) if (out[f] === undefined) out[f] = (old as Record<string, unknown>)[f];
  return out;
}

/** An upsert's body merged over what is stored, for every optional field a writer does not send. */
export function mergeUpsert(body: unknown, stored: StoredRules): unknown {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return body;
  const b = body as { accounts?: unknown; rules?: unknown };
  return {
    ...b,
    ...(Array.isArray(b.accounts) ? { accounts: b.accounts.map((a) => keep(a, stored.accounts.find((s) => s.key === (a as AccountInput | null)?.key), ACCOUNT_KEEPS)) } : {}),
    ...(Array.isArray(b.rules) ? { rules: b.rules.map((r) => keep(r, stored.rules.find((s) => s.ref === (r as RuleInput | null)?.ref), RULE_KEEPS)) } : {}),
  };
}

/** A reward rate means nothing without knowing what it is paid in, and a point needs a value. */
function rewardProblem(accounts: AccountInput[], rules: RuleInput[], stored: StoredRules | undefined): string | null {
  const refs = new Set(rules.map((r) => r.ref));
  const touched = new Set(accounts.map((a) => a.key));
  const earns = [
    ...rules.map((r, i) => ({ at: `rules[${i}]`, kind: r.kind as string, accountKey: r.accountKey })),
    ...(stored?.rules ?? []).filter((r) => !refs.has(r.ref) && !!r.accountKey && touched.has(r.accountKey)).map((r) => ({ at: `rule ${r.ref}`, kind: r.kind, accountKey: r.accountKey })),
  ].filter((r) => r.kind === "earn" || r.kind === "stated_reward");
  for (const rule of earns) {
    const account = accounts.find((a) => a.key === rule.accountKey) ?? stored?.accounts.find((a) => a.key === rule.accountKey);
    if (!account) continue;
    if (!account.rewardKind) return `${rule.at}: an earn or stated_reward rule needs its account's rewardKind (cash or points).`;
    if (account.rewardKind === "points" && !(typeof account.pointValue === "number" && account.pointValue > 0)) return `${rule.at}: a points account needs a pointValue above 0.`;
  }
  return null;
}

/**
 * The first problem with a body, in one plain line, or null. `known` = account keys that already exist (for an upsert);
 * `sent` = the body as the writer sent it, before stored fields were merged in.
 */
export function validateRules(body: unknown, known: ReadonlySet<string> = new Set(), stored?: StoredRules, sent: unknown = body): string | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return "The body must be an object with accounts and rules.";
  const b = body as RulesBody;
  const accounts = b.accounts ?? [];
  const rules = b.rules ?? [];
  if (!Array.isArray(accounts) || !Array.isArray(rules)) return "accounts and rules must be lists.";
  if (accounts.length > MAX_ACCOUNTS) return `At most ${MAX_ACCOUNTS} accounts.`;
  if (rules.length > MAX_RULES) return `At most ${MAX_RULES} rules.`;
  const keys = new Set<string>(known);
  const seenKeys = new Set<string>();
  for (const [i, a] of accounts.entries()) {
    const at = `accounts[${i}]`;
    if (typeof a !== "object" || a === null) return `${at} must be an object.`;
    if (typeof a.key !== "string" || !REF_RE.test(a.key)) return `${at}.key must be 1 to 60 of a-z, 0-9, _ or -.`;
    if (seenKeys.has(a.key)) return `${at}.key is used twice.`;
    seenKeys.add(a.key);
    keys.add(a.key);
    if (!text(a.label, 120)) return `${at}.label is required (up to 120 characters).`;
    if (!optText(a.mask, 8) || !optText(a.nameContains, 80)) return `${at}.mask or nameContains is too long.`;
    if (!optDay(a.retiringAfter)) return `${at}.retiringAfter must be YYYY-MM-DD.`;
    if (typeof a.mask === "string" && a.mask !== "" && !/^\d{1,8}$/.test(a.mask.trim())) return `${at}.mask must be 1 to 8 digits.`;
    if (!optNum(a.annualFee, 0, 1e9)) return `${at}.annualFee must be a number, 0 or more.`;
    if (!optInt(a.feeMonth, 1, 12)) return `${at}.feeMonth must be 1 to 12.`;
    if (!optInt(a.feeDay, 1, 31)) return `${at}.feeDay must be 1 to 31.`;
    if (a.rewardKind != null && !REWARD_KINDS.includes(a.rewardKind)) return `${at}.rewardKind must be cash or points.`;
    if (!optNum(a.pointValue, 0, 100)) return `${at}.pointValue must be dollars per point, 0 to 100.`;
    if (!optDay(a.feeFrom)) return `${at}.feeFrom must be YYYY-MM-DD.`;
    if (!wordList(a.feeTerms ?? [])) return `${at}.feeTerms must be a list of up to 20 words.`;
    // A word this short would match ordinary charges.
    if ((a.feeTerms ?? []).some((t) => t.trim().replace(/^=/, "").trim().length < 3)) return `${at}.feeTerms words need at least 3 characters.`;
  }
  // Two accounts with the same last digits must each say a name to tell them apart; otherwise neither can be linked.
  const byMask = new Map<string, number[]>();
  for (const [i, a] of accounts.entries()) {
    const m = typeof a.mask === "string" ? a.mask.trim() : "";
    if (m !== "") byMask.set(m, [...(byMask.get(m) ?? []), i]);
  }
  for (const [m, idx] of byMask) {
    if (idx.length > 1 && idx.some((i) => !(typeof accounts[i]!.nameContains === "string" && accounts[i]!.nameContains!.trim() !== ""))) {
      return `accounts[${idx.find((i) => !(typeof accounts[i]!.nameContains === "string" && accounts[i]!.nameContains!.trim() !== ""))}]: two accounts share the last digits ${m}, so each needs nameContains to tell them apart.`;
    }
  }
  const seenRefs = new Set<string>();
  // The account-years that already have the issuer's figure: the stored rules this body leaves alone.
  const inBody = new Set(rules.map((r) => (r as RuleInput | null)?.ref));
  const statedYears = new Set((stored?.rules ?? []).filter((r) => r.kind === "stated_reward" && r.active && !inBody.has(r.ref)).map((r) => `${r.accountKey}|${r.fromDate}`));
  for (const [i, r] of rules.entries()) {
    const at = `rules[${i}]`;
    if (typeof r !== "object" || r === null) return `${at} must be an object.`;
    if (typeof r.ref !== "string" || !REF_RE.test(r.ref)) return `${at}.ref must be 1 to 60 of a-z, 0-9, _ or -.`;
    if (seenRefs.has(r.ref)) return `${at}.ref is used twice.`;
    seenRefs.add(r.ref);
    if (!RULE_KINDS.includes(r.kind)) return `${at}.kind must be one of ${RULE_KINDS.join(", ")}.`;
    if (!text(r.label, 160)) return `${at}.label is required (up to 160 characters).`;
    const terms = r.terms ?? [];
    if (!wordList(terms)) return `${at}.terms must be a list of up to 20 words.`;
    const creditTerms = r.creditTerms ?? [];
    if (!wordList(creditTerms)) return `${at}.creditTerms must be a list of up to 20 words.`;
    if (r.needsEnroll != null && typeof r.needsEnroll !== "boolean") return `${at}.needsEnroll must be true or false.`;
    if (!optText(r.how, 500)) return `${at}.how is too long.`;
    if (r.rate != null && !(typeof r.rate === "number" && Number.isFinite(r.rate) && r.rate > 0 && r.rate <= 1000)) return `${at}.rate must be a number above 0.`;
    if (!optInt(r.count, 1, 1000)) return `${at}.count must be a whole number, 1 or more.`;
    if (!optText(r.categoryName, 80)) return `${at}.categoryName is too long.`;
    if (r.accountKey != null && !keys.has(r.accountKey)) return `${at}.accountKey names no account.`;
    if (r.amount != null && (typeof r.amount !== "number" || !Number.isFinite(r.amount) || Math.abs(r.amount) > 1e9)) return `${at}.amount must be a number.`;
    if (r.period != null && !RULE_PERIODS.includes(r.period)) return `${at}.period must be one of ${RULE_PERIODS.join(", ")}.`;
    if (r.active != null && typeof r.active !== "boolean") return `${at}.active must be true or false.`;
    if (!optDay(r.dueDate) || !optDay(r.fromDate)) return `${at}.dueDate and fromDate must be YYYY-MM-DD.`;
    const matcher = terms.length > 0 || !!r.categoryName;
    if (r.kind === "merchant_account" && (!r.accountKey || !matcher)) return `${at}: a merchant_account rule needs accountKey and terms or categoryName.`;
    if (r.kind === "credit" && (!r.accountKey || !(r.amount != null && r.amount > 0) || !r.period || r.period === "once" || !(matcher || creditTerms.length > 0))) return `${at}: a credit rule needs accountKey, a positive amount, a period (monthly, quarterly, halfyear or yearly) and terms or categoryName or creditTerms.`;
    if (r.kind === "cap" && (!r.accountKey || !(r.amount != null && r.amount > 0) || !matcher)) return `${at}: a cap rule needs accountKey, a positive amount and terms or categoryName.`;
    if (r.kind === "plan_recurring" && terms.length === 0) return `${at}: a plan_recurring rule needs terms.`;
    if (r.kind === "expected_posting" && (!r.accountKey || r.amount == null || r.amount <= 0 || !r.dueDate)) return `${at}: an expected_posting rule needs accountKey, a positive amount and dueDate.`;
    if (r.kind === "earn" && (!r.accountKey || r.rate == null || (r.amount != null && r.amount <= 0))) return `${at}: an earn rule needs accountKey and a rate above 0; amount, when given, is a positive yearly spend cap.`;
    if (r.kind === "perk" && (!r.accountKey || !r.period)) return `${at}: a perk rule needs accountKey and a period.`;
    if (r.kind === "stated_reward") {
      if (!r.accountKey || !(r.amount != null && r.amount >= 0.01) || !r.fromDate?.endsWith("-01-01")) return `${at}: a stated_reward rule needs accountKey, an amount of at least 0.01 and fromDate on January 1 of its year.`;
      if (r.active === false) continue;
      const year = `${r.accountKey}|${r.fromDate}`;
      if (statedYears.has(year)) return `${at}: this account already has the issuer's figure for that year.`;
      statedYears.add(year);
    }
  }
  // The issuer's figure is in the card's reward unit: changing the unit would silently re-read it.
  const sentRules = (sent as RulesBody | null)?.rules ?? [];
  const restated = new Set(sentRules.filter((r) => typeof r.amount === "number").map((r) => r.ref));
  for (const [i, a] of accounts.entries()) {
    const old = stored?.accounts.find((s) => s.key === a.key);
    if (!old || (a.rewardKind ?? null) === old.rewardKind) continue;
    const held = stored!.rules.find((r) => r.kind === "stated_reward" && r.active && r.accountKey === a.key && !restated.has(r.ref));
    if (held) return `accounts[${i}].rewardKind cannot change while rule ${held.ref} holds the issuer's figure: send that rule with its amount in the same write.`;
  }
  return rewardProblem(accounts, rules, stored);
}

const accountRow = (householdId: string, a: AccountInput) => ({
  householdId,
  key: a.key,
  label: a.label.trim(),
  mask: a.mask?.trim() || null,
  nameContains: a.nameContains?.trim() || null,
  retiringAfter: a.retiringAfter ?? null,
  annualFee: a.annualFee == null ? null : a.annualFee.toFixed(2),
  feeMonth: a.feeMonth ?? null,
  feeDay: a.feeDay ?? null,
  rewardKind: a.rewardKind ?? null,
  pointValue: a.pointValue == null ? null : a.pointValue.toFixed(4),
  feeFrom: a.feeFrom ?? null,
  feeTerms: (a.feeTerms ?? []).map((t) => t.trim()),
  updatedAt: new Date(),
});
const ruleRow = (householdId: string, r: RuleInput) => ({
  householdId,
  ref: r.ref,
  kind: r.kind,
  label: r.label.trim(),
  accountKey: r.accountKey ?? null,
  terms: (r.terms ?? []).map((t) => t.trim()),
  categoryName: r.categoryName?.trim() || null,
  amount: r.amount == null ? null : r.amount.toFixed(2),
  period: r.period ?? null,
  dueDate: r.dueDate ?? null,
  fromDate: r.fromDate ?? null,
  active: r.active ?? true,
  creditTerms: (r.creditTerms ?? []).map((t) => t.trim()),
  needsEnroll: r.needsEnroll ?? false,
  how: r.how?.trim() || null,
  rate: r.rate == null ? null : r.rate.toFixed(4),
  count: r.count ?? null,
  updatedAt: new Date(),
});

/** Write the body. `replace`: the household's whole set becomes the body; otherwise each row is added or updated by its key/ref. */
export async function writeRules(householdId: string, body: RulesBody, replace: boolean): Promise<{ accounts: number; rules: number }> {
  const accounts = body.accounts ?? [];
  const rules = body.rules ?? [];
  await db.transaction(async (tx) => {
    for (const a of accounts) {
      const v = accountRow(householdId, a);
      await tx.insert(cardPlanAccountsTable).values(v).onConflictDoUpdate({ target: [cardPlanAccountsTable.householdId, cardPlanAccountsTable.key], set: { label: v.label, mask: v.mask, nameContains: v.nameContains, retiringAfter: v.retiringAfter, annualFee: v.annualFee, feeMonth: v.feeMonth, feeDay: v.feeDay, rewardKind: v.rewardKind, pointValue: v.pointValue, feeFrom: v.feeFrom, feeTerms: v.feeTerms, updatedAt: v.updatedAt } });
    }
    for (const r of rules) {
      const v = ruleRow(householdId, r);
      await tx.insert(cardPlanRulesTable).values(v).onConflictDoUpdate({ target: [cardPlanRulesTable.householdId, cardPlanRulesTable.ref], set: { kind: v.kind, label: v.label, accountKey: v.accountKey, terms: v.terms, categoryName: v.categoryName, amount: v.amount, period: v.period, dueDate: v.dueDate, fromDate: v.fromDate, active: v.active, creditTerms: v.creditTerms, needsEnroll: v.needsEnroll, how: v.how, rate: v.rate, count: v.count, updatedAt: v.updatedAt } });
    }
    if (replace) {
      const refs = rules.map((r) => r.ref);
      const keys = accounts.map((a) => a.key);
      await tx.delete(cardPlanRulesTable).where(refs.length ? and(eq(cardPlanRulesTable.householdId, householdId), notInArray(cardPlanRulesTable.ref, refs)) : eq(cardPlanRulesTable.householdId, householdId));
      await tx.delete(cardPlanAccountsTable).where(keys.length ? and(eq(cardPlanAccountsTable.householdId, householdId), notInArray(cardPlanAccountsTable.key, keys)) : eq(cardPlanAccountsTable.householdId, householdId));
    }
  });
  return { accounts: accounts.length, rules: rules.length };
}

export async function readRules(householdId: string) {
  const [accounts, rules] = await Promise.all([
    db.select().from(cardPlanAccountsTable).where(eq(cardPlanAccountsTable.householdId, householdId)).orderBy(cardPlanAccountsTable.key),
    db.select().from(cardPlanRulesTable).where(eq(cardPlanRulesTable.householdId, householdId)).orderBy(cardPlanRulesTable.ref),
  ]);
  return {
    accounts: accounts.map((a) => ({ key: a.key, label: a.label, mask: a.mask, nameContains: a.nameContains, retiringAfter: a.retiringAfter, annualFee: a.annualFee == null ? null : Number(a.annualFee), feeMonth: a.feeMonth, feeDay: a.feeDay, rewardKind: a.rewardKind, pointValue: a.pointValue == null ? null : Number(a.pointValue), feeFrom: a.feeFrom, feeTerms: a.feeTerms })),
    rules: rules.map((r) => ({ ref: r.ref, kind: r.kind, label: r.label, accountKey: r.accountKey, terms: r.terms, categoryName: r.categoryName, amount: r.amount == null ? null : Number(r.amount), period: r.period, dueDate: r.dueDate, fromDate: r.fromDate, active: r.active, creditTerms: r.creditTerms, needsEnroll: r.needsEnroll, how: r.how, rate: r.rate == null ? null : Number(r.rate), count: r.count })),
  };
}

export async function knownKeys(householdId: string): Promise<Set<string>> {
  const rows = await db.select({ key: cardPlanAccountsTable.key }).from(cardPlanAccountsTable).where(eq(cardPlanAccountsTable.householdId, householdId));
  return new Set(rows.map((r) => r.key));
}
