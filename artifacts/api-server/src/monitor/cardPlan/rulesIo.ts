import { and, eq, notInArray } from "drizzle-orm";
import { cardPlanAccountsTable, cardPlanRulesTable, db } from "@workspace/db";

// (Watch: card plan) Reading and writing the household's card-plan rules. The rules are DATA: this file validates their
// shape and stores them; it knows no merchant, card or figure. A write touches only these two tables.

export const RULE_KINDS = ["merchant_account", "credit", "cap", "plan_recurring", "expected_posting"] as const;
export const MAX_ACCOUNTS = 100;
export const MAX_RULES = 500;

export interface AccountInput {
  key: string;
  label: string;
  mask?: string | null;
  nameContains?: string | null;
  retiringAfter?: string | null;
}
export interface RuleInput {
  ref: string;
  kind: (typeof RULE_KINDS)[number];
  label: string;
  accountKey?: string | null;
  terms?: string[];
  categoryName?: string | null;
  amount?: number | null;
  period?: "monthly" | "yearly" | null;
  dueDate?: string | null;
  fromDate?: string | null;
  active?: boolean;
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
const optDay = (v: unknown): boolean => v === undefined || v === null || isDay(v);

/** The first problem with a body, in one plain line, or null. `known` = account keys that already exist (for an upsert). */
export function validateRules(body: unknown, known: ReadonlySet<string> = new Set()): string | null {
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
  for (const [i, r] of rules.entries()) {
    const at = `rules[${i}]`;
    if (typeof r !== "object" || r === null) return `${at} must be an object.`;
    if (typeof r.ref !== "string" || !REF_RE.test(r.ref)) return `${at}.ref must be 1 to 60 of a-z, 0-9, _ or -.`;
    if (seenRefs.has(r.ref)) return `${at}.ref is used twice.`;
    seenRefs.add(r.ref);
    if (!RULE_KINDS.includes(r.kind)) return `${at}.kind must be one of ${RULE_KINDS.join(", ")}.`;
    if (!text(r.label, 160)) return `${at}.label is required (up to 160 characters).`;
    const terms = r.terms ?? [];
    if (!Array.isArray(terms) || terms.length > 20 || terms.some((t) => !text(t, 80))) return `${at}.terms must be a list of up to 20 words.`;
    if (!optText(r.categoryName, 80)) return `${at}.categoryName is too long.`;
    if (r.accountKey != null && !keys.has(r.accountKey)) return `${at}.accountKey names no account.`;
    if (r.amount != null && (typeof r.amount !== "number" || !Number.isFinite(r.amount) || Math.abs(r.amount) > 1e9)) return `${at}.amount must be a number.`;
    if (r.period != null && r.period !== "monthly" && r.period !== "yearly") return `${at}.period must be monthly or yearly.`;
    if (r.active !== undefined && typeof r.active !== "boolean") return `${at}.active must be true or false.`;
    if (!optDay(r.dueDate) || !optDay(r.fromDate)) return `${at}.dueDate and fromDate must be YYYY-MM-DD.`;
    const matcher = terms.length > 0 || !!r.categoryName;
    if (r.kind === "merchant_account" && (!r.accountKey || !matcher)) return `${at}: a merchant_account rule needs accountKey and terms or categoryName.`;
    if (r.kind === "credit" && (!r.accountKey || !(r.amount != null && r.amount > 0) || !r.period || !matcher)) return `${at}: a credit rule needs accountKey, a positive amount, a period and terms or categoryName.`;
    if (r.kind === "cap" && (!r.accountKey || !(r.amount != null && r.amount > 0) || !matcher)) return `${at}: a cap rule needs accountKey, a positive amount and terms or categoryName.`;
    if (r.kind === "plan_recurring" && terms.length === 0) return `${at}: a plan_recurring rule needs terms.`;
    if (r.kind === "expected_posting" && (!r.accountKey || r.amount == null || r.amount <= 0 || !r.dueDate)) return `${at}: an expected_posting rule needs accountKey, a positive amount and dueDate.`;
  }
  return null;
}

const accountRow = (householdId: string, a: AccountInput) => ({
  householdId,
  key: a.key,
  label: a.label.trim(),
  mask: a.mask?.trim() || null,
  nameContains: a.nameContains?.trim() || null,
  retiringAfter: a.retiringAfter ?? null,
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
  updatedAt: new Date(),
});

/** Write the body. `replace`: the household's whole set becomes the body; otherwise each row is added or updated by its key/ref. */
export async function writeRules(householdId: string, body: RulesBody, replace: boolean): Promise<{ accounts: number; rules: number }> {
  const accounts = body.accounts ?? [];
  const rules = body.rules ?? [];
  await db.transaction(async (tx) => {
    for (const a of accounts) {
      const v = accountRow(householdId, a);
      await tx.insert(cardPlanAccountsTable).values(v).onConflictDoUpdate({ target: [cardPlanAccountsTable.householdId, cardPlanAccountsTable.key], set: { label: v.label, mask: v.mask, nameContains: v.nameContains, retiringAfter: v.retiringAfter, updatedAt: v.updatedAt } });
    }
    for (const r of rules) {
      const v = ruleRow(householdId, r);
      await tx.insert(cardPlanRulesTable).values(v).onConflictDoUpdate({ target: [cardPlanRulesTable.householdId, cardPlanRulesTable.ref], set: { kind: v.kind, label: v.label, accountKey: v.accountKey, terms: v.terms, categoryName: v.categoryName, amount: v.amount, period: v.period, dueDate: v.dueDate, fromDate: v.fromDate, active: v.active, updatedAt: v.updatedAt } });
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
    accounts: accounts.map((a) => ({ key: a.key, label: a.label, mask: a.mask, nameContains: a.nameContains, retiringAfter: a.retiringAfter })),
    rules: rules.map((r) => ({ ref: r.ref, kind: r.kind, label: r.label, accountKey: r.accountKey, terms: r.terms, categoryName: r.categoryName, amount: r.amount == null ? null : Number(r.amount), period: r.period, dueDate: r.dueDate, fromDate: r.fromDate, active: r.active })),
  };
}

export async function knownKeys(householdId: string): Promise<Set<string>> {
  const rows = await db.select({ key: cardPlanAccountsTable.key }).from(cardPlanAccountsTable).where(eq(cardPlanAccountsTable.householdId, householdId));
  return new Set(rows.map((r) => r.key));
}
