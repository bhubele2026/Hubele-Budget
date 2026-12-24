// "Get it back": what a card costs and what it gives back. Pure functions over the household's own rules, posted rows
// and hand-made marks: no database, no clock, no model, and no merchant, card or figure of anyone's. Money is whole
// cents inside; a row's amount is CARD-SIGNED (a charge is positive, money back is negative).

import { addDaysISO, monthBounds } from "./householdTime";
import { matchesCardPaymentPattern, matchesTransferPhrase } from "./spendingRule";

export type GibPeriod = "monthly" | "quarterly" | "halfyear" | "yearly" | "once";
/** What a row did: the card ledger's own words (`classifyCardCredit`). */
export type GibMoney = "purchase" | "other_charge" | "refund" | "payment" | "other_credit";
export type GibSource = "rows" | "charge" | "mark" | "not_linked";
export type GibState = "used" | "partial" | "missed" | "open" | "coming" | "not_linked";
export type GibVerdict = "keep" | "use_credits" | "ask_offer";

/** How far back a purchase may be for a credit under the same merchant name to count as its refund. */
export const REFUND_LOOKBACK_DAYS = 120;
/** The next fee is this close: the renewal is shown. */
export const RENEWAL_SHOW_DAYS = 45;
/** A charged fee within this many days of a fee date IS that date's fee. */
export const FEE_MATCH_DAYS = 45;
/** Charges near a fee date that reach this share of the yearly fee are that fee, in full. */
export const FEE_PAID_SHARE = 0.8;

export interface GibAccount {
  key: string;
  label: string;
  linked: boolean;
  isCard: boolean;
  annualFee: number | null;
  feeMonth: number | null;
  feeDay: number | null;
  rewardKind: "cash" | "points" | null;
  /** Dollars one point is worth. */
  pointValue: number | null;
  /** No fee date before this day is charged (a card opened, or its fee changed, on it). */
  feeFrom?: string | null;
  /** Lower-cased words on the card's own fee charge rows. */
  feeTerms?: string[];
}

export interface GibRule {
  ref: string;
  kind: string;
  label: string;
  accountKey: string | null;
  /** Lower-cased. */
  terms: string[];
  categoryName: string | null;
  creditTerms: string[];
  amount: number | null;
  period: GibPeriod | null;
  fromDate: string | null;
  dueDate: string | null;
  needsEnroll: boolean;
  how: string | null;
  rate: number | null;
  count: number | null;
  /** The household day the rule was last saved. */
  savedOn?: string | null;
}

export interface GibRow {
  id: string;
  date: string;
  /** The plan account the row is on, if one matched. */
  accountKey: string | null;
  /** True when the row came from a linked bank or card account. */
  onAccount: boolean;
  /** Card-signed cents: a charge is positive. */
  cents: number;
  money: GibMoney;
  /** Lower-cased description and category name. */
  text: string;
  category: string | null;
  /** A fee or interest charge: no reward is paid on it. */
  noReward: boolean;
  /** The merchant's names a refund may match on (none when unreadable), and the linked account the row is on. */
  keys: string[];
  account: string | null;
  /** The household's records or the bank already call this credit a refund. */
  refundLinked: boolean;
}

export interface GibMark {
  id: string;
  ruleRef: string;
  usedOn: string;
}

export interface GibInput {
  today: string;
  accounts: GibAccount[];
  rules: GibRule[];
  rows: GibRow[];
  marks: GibMark[];
  /** The read was cut at its cap: totals may be short, so no renewal verdict is given. */
  rowsCut?: boolean;
}

/** One row's part of a figure. */
export interface GibItem {
  /** The row's id; a mark's id for `kind: "mark"`. */
  id: string;
  date: string;
  accountKey: string | null;
  ruleRef: string | null;
  /** What it adds to the figure. */
  cents: number;
  /** The spend counted (refunds negative); null when the figure is not spend. */
  spendCents: number | null;
  /** `scheduled`: a yearly fee not seen as a row. `stated`: the issuer's own rewards figure. Neither is a transaction, and neither has a day when unknown (`date` ""). */
  kind: "purchase" | "refund" | "credit" | "mark" | "scheduled" | "stated";
}

const toCents = (n: number): number => Math.round(n * 100);
const dollars = (c: number): number => (c === 0 ? 0 : c / 100);
const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const byDate = <T extends { date: string; id: string }>(a: T, b: T): number => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const sum = <T>(list: T[], f: (x: T) => number): number => list.reduce((t, x) => t + f(x), 0);
const pad = (n: number): string => String(n).padStart(2, "0");

/** A row matches by any of the words in its description (a word starting with "=" must equal the whole description), or by its category. */
export function matchesRule(rule: { terms: string[]; categoryName: string | null }, r: { text: string; category: string | null }): boolean {
  if (rule.terms.some((t) => (t.startsWith("=") ? t.slice(1).trim() !== "" && r.text.trim() === t.slice(1).trim() : t !== "" && r.text.includes(t)))) return true;
  return !!rule.categoryName && r.category === rule.categoryName;
}
const hasMatcher = (r: GibRule): boolean => r.terms.length > 0 || !!r.categoryName;

/** The calendar month, quarter, half-year or year that holds `day`. */
export function periodBounds(period: GibPeriod | null, day: string): { start: string; end: string } {
  const year = day.slice(0, 4);
  if (period === "yearly") return { start: `${year}-01-01`, end: `${year}-12-31` };
  if (period === "quarterly" || period === "halfyear") {
    const span = period === "quarterly" ? 3 : 6;
    const first = Math.floor((Number(day.slice(5, 7)) - 1) / span) * span + 1;
    return { start: `${year}-${pad(first)}-01`, end: monthBounds(`${year}-${pad(first + span - 1)}-01`).end };
  }
  const { start, end } = monthBounds(day);
  return { start, end };
}

/** Every period of one calendar year, in order. */
export function periodsOfYear(period: GibPeriod | null, year: number): { start: string; end: string }[] {
  const out: { start: string; end: string }[] = [];
  for (let day = `${year}-01-01`; day.startsWith(String(year)); ) {
    const p = periodBounds(period, day);
    out.push(p);
    day = addDaysISO(p.end, 1);
  }
  return out;
}

// ── Refunds ─────────────────────────────────────────────────────────────────

const cardOf = (r: GibRow): string => r.accountKey ?? r.account ?? "";
const targets = new WeakMap<GibInput, Map<string, GibRow>>();
const REFUND_WORD = /\b(refund|return)\b/i;

/**
 * Which purchase each refund takes money back from, by refund row id. A credit is a refund only of an earlier purchase on
 * the same card, within 120 days, with at least that much of it not yet refunded, and with a reason to believe it: the same
 * merchant name, or the records, the bank or the row's own words ("refund", "return") calling it one. The word "credit"
 * alone is never a reason. A row one of the card's credit rules claims is not a refund.
 */
export function refundTargets(input: GibInput): Map<string, GibRow> {
  const known = targets.get(input);
  if (known) return known;
  const out = new Map<string, GibRow>();
  const open = new Map<string, number>();
  const purchases = new Map<string, GibRow[]>();
  for (const r of input.rows) {
    if (r.money !== "purchase" || r.cents <= 0 || r.noReward) continue;
    const list = purchases.get(cardOf(r));
    if (list) list.push(r);
    else purchases.set(cardOf(r), [r]);
    open.set(r.id, r.cents);
  }
  const claims = input.rules.filter((r) => r.kind === "credit" && r.creditTerms.length > 0);
  const refunds = input.rows
    .filter((r) => r.money === "refund" && r.cents < 0 && !r.noReward && r.date <= input.today && !claims.some((c) => c.accountKey === r.accountKey && matchesRule({ terms: c.creditTerms, categoryName: null }, r)))
    .sort(byDate);
  // Name matches first, so a credit that only says "refund" never takes the purchase another one names.
  for (const byName of [true, false]) {
    for (const refund of refunds) {
      if (out.has(refund.id) || (!byName && !refund.refundLinked && !REFUND_WORD.test(refund.text))) continue;
      const need = -refund.cents;
      const from = addDaysISO(refund.date, -REFUND_LOOKBACK_DAYS);
      const fits = (purchases.get(cardOf(refund)) ?? []).filter((p) => p.date >= from && p.date <= refund.date && open.get(p.id)! >= need && (!byName || p.keys.some((k) => refund.keys.includes(k))));
      // The same amount first, then the latest purchase.
      const hit = fits.sort((a, b) => Number(b.cents === need) - Number(a.cents === need) || byDate(b, a))[0];
      if (!hit) continue;
      open.set(hit.id, open.get(hit.id)! - need);
      out.set(refund.id, hit);
    }
  }
  targets.set(input, out);
  return out;
}

// ── Credits and perks ───────────────────────────────────────────────────────

const allocated = new WeakMap<GibInput, Map<string, GibItem[]>>();

/** The length of the longest of a rule's words found on the row; 0 when none is. */
const matchLength = (terms: string[], row: GibRow): number => terms.reduce((best, t) => (matchesRule({ terms: [t], categoryName: null }, row) ? Math.max(best, t.replace(/^=/, "").length) : best), 0);

/** The row's own words say it is a card payment or a transfer: never money back, whatever it was filed as. */
const movesMoney = (r: { text: string }): boolean => matchesCardPaymentPattern(r.text) || matchesTransferPhrase(r.text);
/** A rule's "=" word is the row's whole description: the household named exactly this row. */
const namesExactly = (terms: string[], r: GibRow): boolean => matchesRule({ terms: terms.filter((t) => t.startsWith("=")), categoryName: null }, r);
/**
 * Is this money-back row one a credit rule can claim? Not a row whose words are a payment or transfer, unless the rule
 * names it exactly. And a row that carries the card's fee words is a fee row, unless the rule's word is the longer one.
 */
const claimsCredit = (account: Pick<GibAccount, "feeTerms">, rule: { creditTerms: string[] }, r: GibRow): boolean =>
  r.cents < 0 && (!movesMoney(r) || namesExactly(rule.creditTerms, r)) && matchLength(rule.creditTerms, r) > matchLength(account.feeTerms ?? [], r);

/**
 * Each money-back row is handed out ONCE across a card's credit rules: the most specific match first (the longest word,
 * then the rule's ref), each rule only up to the room left in its period, never more than the row's own amount.
 */
function creditAllocations(input: GibInput): Map<string, GibItem[]> {
  const known = allocated.get(input);
  if (known) return known;
  const out = new Map<string, GibItem[]>();
  const rules = creditRules(input).filter((r) => r.creditTerms.length > 0);
  const used = new Map<string, number>();
  for (const account of input.accounts.filter((a) => a.linked)) {
    const own = rules.filter((r) => r.accountKey === account.key);
    if (own.length === 0) continue;
    // Money back that names a credit IS that credit, however the row was filed (a debt, a transfer, a "payment"),
    // within what `claimsCredit` allows.
    const rows = input.rows.filter((r) => r.accountKey === account.key && r.date <= input.today && r.cents < 0).sort(byDate);
    // Rows only one rule can take go first, so a row with a choice never strands them; then the most specific match.
    const matched = rows
      .map((row) => ({
        row,
        hits: own
          .filter((rule) => claimsCredit(account, rule, row))
          .map((rule) => ({ rule, length: matchLength(rule.creditTerms, row) }))
          .sort((a, b) => b.length - a.length || (a.rule.ref < b.rule.ref ? -1 : 1)),
      }))
      .filter((m) => m.hits.length > 0)
      .sort((a, b) => Number(a.hits.length > 1) - Number(b.hits.length > 1) || (a.hits.length > 1 ? b.hits[0]!.length - a.hits[0]!.length : 0) || byDate(a.row, b.row));
    for (const { row, hits } of matched) {
      let left = -row.cents;
      for (const { rule } of hits) {
        const period = `${rule.ref}|${periodBounds(rule.period, row.date).start}`;
        const take = Math.min(left, toCents(rule.amount!) - (used.get(period) ?? 0));
        if (take <= 0) continue;
        used.set(period, (used.get(period) ?? 0) + take);
        left -= take;
        const item: GibItem = { id: row.id, date: row.date, accountKey: account.key, ruleRef: rule.ref, cents: take, spendCents: null, kind: "credit" };
        const list = out.get(rule.ref);
        if (list) list.push(item);
        else out.set(rule.ref, [item]);
      }
    }
  }
  allocated.set(input, out);
  return out;
}

export interface GibCreditPeriod {
  start: string;
  end: string;
  state: GibState;
  source: GibSource;
  gotCents: number;
  amountCents: number;
  uses: number;
  marks: GibMark[];
  items: GibItem[];
  /** Every row that matched, for a line that opens them. */
  matchedIds: string[];
}

const marksIn = (marks: GibMark[], ref: string, start: string, end: string): GibMark[] =>
  marks.filter((m) => m.ruleRef === ref && m.usedOn >= start && m.usedOn <= end).sort((a, b) => (a.usedOn < b.usedOn ? -1 : a.usedOn > b.usedOn ? 1 : a.id < b.id ? -1 : 1));

/**
 * What one credit rule got in one period. With `creditTerms`: the money-back rows on the card that match them, capped at
 * the amount. Without: the whole amount once a matching charge exists. A mark counts as the whole amount, on any card. An
 * account the app does not link cannot be judged without one.
 */
export function creditPeriod(input: GibInput, rule: GibRule, start: string, end: string): GibCreditPeriod {
  const amountCents = toCents(rule.amount ?? 0);
  const marks = marksIn(input.marks, rule.ref, start, end);
  const base = { start, end, amountCents, uses: marks.length, marks, items: [] as GibItem[], matchedIds: [] as string[] };
  const account = input.accounts.find((a) => a.key === rule.accountKey);
  const linked = !!account?.linked;
  if (!linked && marks.length === 0) return { ...base, state: "not_linked", source: "not_linked", gotCents: 0 };
  const rows = input.rows.filter((r) => linked && r.accountKey === rule.accountKey && r.date >= start && r.date <= end && r.date <= input.today).sort(byDate);
  let source: GibSource = rule.creditTerms.length > 0 ? "rows" : "charge";
  const items: GibItem[] = [];
  let got = 0;
  let matched: GibRow[] = [];
  if (rule.creditTerms.length > 0) {
    matched = rows.filter((r) => claimsCredit(account!, rule, r));
    for (const item of creditAllocations(input).get(rule.ref) ?? []) {
      if (item.date < start || item.date > end) continue;
      got += item.cents;
      items.push(item);
    }
  } else if (hasMatcher(rule)) {
    matched = rows.filter((r) => r.cents > 0 && r.money !== "payment" && matchesRule(rule, r));
    const first = matched[0];
    if (first && amountCents > 0) {
      got = amountCents;
      items.push({ id: first.id, date: first.date, accountKey: rule.accountKey, ruleRef: rule.ref, cents: got, spendCents: null, kind: "purchase" });
    }
  }
  if (got < amountCents && marks.length > 0) {
    const m = marks[0]!;
    items.push({ id: m.id, date: m.usedOn, accountKey: rule.accountKey, ruleRef: rule.ref, cents: amountCents - got, spendCents: null, kind: "mark" });
    got = amountCents;
    source = "mark";
  }
  const state: GibState = start > input.today ? "coming" : got >= amountCents ? "used" : got > 0 ? "partial" : end < input.today ? "missed" : "open";
  return { ...base, state, source, gotCents: got, items, matchedIds: matched.map((r) => r.id) };
}

const creditRules = (input: GibInput): GibRule[] => input.rules.filter((r) => r.kind === "credit" && (r.amount ?? 0) > 0 && !!r.period && r.period !== "once" && input.accounts.some((a) => a.key === r.accountKey));

export interface GibPerkPeriod {
  start: string;
  /** Null: a one-time perk with no last day. */
  end: string | null;
  state: GibState;
  uses: number;
  marks: GibMark[];
}

/** A perk is used by hand. `once` runs from its start to its due day; every mark ever made counts. */
export function perkPeriod(input: GibInput, rule: GibRule, start: string, end: string | null): GibPerkPeriod {
  const marks = rule.period === "once" ? marksIn(input.marks, rule.ref, "0000-00-00", "9999-99-99") : marksIn(input.marks, rule.ref, start, end ?? "9999-99-99");
  const need = rule.count ?? 1;
  const state: GibState = start > input.today ? "coming" : marks.length >= need ? "used" : marks.length > 0 ? "partial" : end !== null && end < input.today ? "missed" : "open";
  return { start, end, state, uses: marks.length, marks };
}

/** A period's marks as the page reads them: newest first, at most 50. */
const markRefs = (marks: GibMark[]): { id: string; usedOn: string }[] => [...marks].reverse().slice(0, 50).map((m) => ({ id: m.id, usedOn: m.usedOn }));

const perkNow = (input: GibInput, rule: GibRule): GibPerkPeriod => {
  if (rule.period === "once") return perkPeriod(input, rule, rule.fromDate ?? `${input.today.slice(0, 4)}-01-01`, rule.dueDate);
  const p = periodBounds(rule.period, input.today);
  return perkPeriod(input, rule, p.start, p.end);
};

export interface GibPerkNow {
  ref: string;
  label: string;
  cardKey: string;
  period: GibPeriod;
  count: number | null;
  uses: number;
  periodStart: string;
  periodEnd: string | null;
  daysLeft: number | null;
  how: string | null;
  marks: { id: string; usedOn: string }[];
}

/** Each perk in the period that holds today. */
export function perksNow(input: GibInput): GibPerkNow[] {
  return input.rules
    .filter((r) => r.kind === "perk" && !!r.accountKey && !!r.period)
    .map((r) => {
      const p = perkNow(input, r);
      return {
        ref: r.ref,
        label: r.label,
        cardKey: r.accountKey!,
        period: r.period!,
        count: r.count,
        uses: p.uses,
        periodStart: p.start,
        periodEnd: p.end,
        daysLeft: p.end === null || p.end < input.today ? null : daysBetween(input.today, p.end),
        how: r.how,
        marks: markRefs(p.marks),
      };
    });
}

// ── Rewards ─────────────────────────────────────────────────────────────────

/** Dollars per dollar of spend. A cash rate is already that; a point rate is worth its point value; with no reward kind, nothing. */
const unitOf = (account: GibAccount): number => (account.rewardKind === "points" ? (account.pointValue ?? 0) : account.rewardKind === "cash" ? 1 : 0);
const bestFirst = (a: GibRule, b: GibRule): number => (b.rate ?? 0) - (a.rate ?? 0) || (a.ref < b.ref ? -1 : 1);
const earnRulesOf = (input: GibInput, key: string): GibRule[] => input.rules.filter((r) => r.kind === "earn" && r.accountKey === key && (r.rate ?? 0) > 0).sort(bestFirst);
/** A rule that names the row beats the base rule; among matches the highest rate wins. */
const pickEarn = (rules: GibRule[], row: { text: string; category: string | null }): GibRule | undefined => rules.find((r) => hasMatcher(r) && matchesRule(r, row)) ?? rules.find((r) => !hasMatcher(r));
/** Where spend goes past a cap: the next base rate, never one already passed through. */
const nextBase = (rules: GibRule[], seen: ReadonlySet<string>): GibRule | undefined => rules.find((r) => !hasMatcher(r) && !seen.has(r.ref));

export interface GibEarnRuleTotal {
  ref: string;
  label: string;
  rate: number;
  spendCents: number;
  earnedCents: number;
  points: number;
  capCents: number | null;
  capUsedCents: number | null;
}

export interface GibEarnAccount {
  /** Net real spend on the account. */
  spendCents: number;
  earnedCents: number;
  points: number;
  rules: GibEarnRuleTotal[];
  /** One per row and rule; `cents` is the reward, adding up to each rule's total. */
  items: GibItem[];
}

/**
 * One calendar year's rewards on one account. Spend is purchases less proven refunds (a row that is one of the card's
 * credits is not a refund). A capped rule applies its rate up to the cap, in date order; the rest earns the base rate. Each rule's
 * total is rounded to the cent once, and the rows' shares are apportioned so they add up to it.
 */
export function earnForYear(input: GibInput, account: GibAccount, year: number): GibEarnAccount {
  const rules = earnRulesOf(input, account.key);
  const refunds = refundTargets(input);
  const inYear = (day: string) => day >= `${year}-01-01` && day <= `${year}-12-31`;
  // A refund counts in the year of the purchase it refunds, even when it posts after that year ends.
  const rows = input.rows
    .filter((r) => r.accountKey === account.key && r.date <= input.today && !r.noReward)
    .filter((r) => (r.money === "purchase" && r.cents > 0 && inYear(r.date)) || (refunds.has(r.id) && inYear(refunds.get(r.id)!.date)))
    .sort(byDate);

  const used = new Map<string, number>();
  const spilled = new Map<string, number>();
  const allocations: { row: GibRow; ref: string | null; cents: number }[] = [];
  const capOf = (r: GibRule): number | null => (r.amount != null && r.amount > 0 ? toCents(r.amount) : null);

  for (const row of rows) {
    const parts = new Map<string | null, number>();
    const put = (ref: string | null, cents: number) => cents !== 0 && parts.set(ref, (parts.get(ref) ?? 0) + cents);
    const seen = new Set<string>();
    let rule = pickEarn(rules, row);
    let left = Math.abs(row.cents);
    if (row.cents > 0) {
      while (left > 0) {
        if (!rule) {
          put(null, left);
          break;
        }
        seen.add(rule.ref);
        const cap = capOf(rule);
        if (cap === null) {
          put(rule.ref, left);
          break;
        }
        const now = used.get(rule.ref) ?? 0;
        const take = Math.min(left, Math.max(0, cap - now));
        used.set(rule.ref, now + take);
        put(rule.ref, take);
        left -= take;
        if (left > 0) {
          spilled.set(rule.ref, (spilled.get(rule.ref) ?? 0) + left);
          rule = nextBase(rules, seen);
        }
      }
    } else {
      // A refund comes back out of what spilled past a cap first (and out of wherever it spilled to), then out of the capped spend.
      const giveBack = (from: GibRule | undefined, cents: number): void => {
        if (!from) return void put(null, -cents);
        seen.add(from.ref);
        if (capOf(from) === null) return void put(from.ref, -cents);
        const over = Math.min(cents, spilled.get(from.ref) ?? 0);
        if (over > 0) {
          spilled.set(from.ref, spilled.get(from.ref)! - over);
          giveBack(nextBase(rules, seen), over);
        }
        // May go below zero (a refund before its purchase): the cap is on the year's net spend.
        used.set(from.ref, (used.get(from.ref) ?? 0) - (cents - over));
        put(from.ref, -(cents - over));
      };
      giveBack(rule, left);
    }
    for (const [ref, cents] of parts) allocations.push({ row, ref, cents });
  }

  const unit = unitOf(account);
  const items: GibItem[] = [];
  const running = new Map<string, { spend: number; earned: number }>();
  for (const a of allocations) {
    const rule = rules.find((r) => r.ref === a.ref);
    let earned = 0;
    if (rule) {
      const t = running.get(rule.ref) ?? { spend: 0, earned: 0 };
      t.spend += a.cents;
      const total = Math.round(t.spend * rule.rate! * unit);
      earned = total - t.earned;
      t.earned = total;
      running.set(rule.ref, t);
    }
    items.push({ id: a.row.id, date: a.row.date, accountKey: account.key, ruleRef: a.ref, cents: earned, spendCents: a.cents, kind: a.row.cents > 0 ? "purchase" : "refund" });
  }

  const totals: GibEarnRuleTotal[] = rules.map((r) => {
    const t = running.get(r.ref) ?? { spend: 0, earned: 0 };
    const cap = capOf(r);
    return { ref: r.ref, label: r.label, rate: r.rate!, spendCents: t.spend, earnedCents: t.earned, points: account.rewardKind === "points" ? Math.round(t.spend * r.rate!) / 100 : 0, capCents: cap, capUsedCents: cap === null ? null : Math.max(0, used.get(r.ref) ?? 0) };
  });
  return {
    spendCents: sum(rows, (r) => r.cents),
    earnedCents: sum(totals, (t) => t.earnedCents),
    points: Math.round(sum(totals, (t) => t.points) * 100) / 100,
    rules: totals,
    items,
  };
}

// ── Money left on the table ─────────────────────────────────────────────────

/**
 * Purchases a `merchant_account` rule puts on one account that landed on another: what that account would have earned
 * for the row, less what the row earned where it landed (nothing off the plan). Never negative. A proven refund on the
 * landing account takes the refunded part of the purchase back out.
 */
export function leftOnTable(input: GibInput, year: number): GibItem[] {
  const merchants = input.rules.filter((r) => r.kind === "merchant_account" && hasMatcher(r) && input.accounts.some((a) => a.key === r.accountKey));
  if (merchants.length === 0) return [];
  const earned = new Map(input.accounts.map((a) => [a.key, earnForYear(input, a, year)] as const));
  const rateOf = new Map(input.rules.filter((r) => r.kind === "earn").map((r) => [r.ref, r.rate ?? 0] as const));
  const diverted = new Map<string, number>();
  const out: { item: GibItem; row: GibRow; lost: number; open: number }[] = [];
  const rows = input.rows.filter((r) => r.onAccount && r.money === "purchase" && r.cents > 0 && !r.noReward && r.date >= `${year}-01-01` && r.date <= `${year}-12-31` && r.date <= input.today).sort(byDate);
  for (const row of rows) {
    const hits = merchants.filter((m) => (!m.fromDate || row.date >= m.fromDate) && matchesRule(m, row));
    if (hits.length === 0 || hits.some((m) => m.accountKey === row.accountKey)) continue;
    const landed = input.accounts.find((a) => a.key === row.accountKey);
    const actual = landed ? sum(earned.get(landed.key)!.items.filter((i) => i.id === row.id), (i) => (i.spendCents ?? 0) * (rateOf.get(i.ruleRef ?? "") ?? 0) * unitOf(landed)) : 0;
    let best: { lost: number; cap: string | null; eligible: number } | null = null;
    for (const m of hits) {
      const target = input.accounts.find((a) => a.key === m.accountKey)!;
      const rules = earnRulesOf(input, target.key);
      const rule = pickEarn(rules, row);
      if (!rule) continue;
      let eligible = row.cents;
      let spillRate = 0;
      const capped = rule.amount != null && rule.amount > 0;
      if (capped) {
        const spent = sum(earned.get(target.key)!.items.filter((i) => i.ruleRef === rule.ref && i.date <= row.date), (i) => i.spendCents ?? 0);
        eligible = Math.min(row.cents, Math.max(0, toCents(rule.amount!) - spent - (diverted.get(rule.ref) ?? 0)));
        spillRate = nextBase(rules, new Set([rule.ref]))?.rate ?? 0;
      }
      const lost = Math.max(0, Math.round((eligible * rule.rate! + (row.cents - eligible) * spillRate) * unitOf(target) - actual));
      if (!best || lost > best.lost) best = { lost, cap: capped ? rule.ref : null, eligible };
    }
    if (!best || best.lost === 0) continue;
    if (best.cap) diverted.set(best.cap, (diverted.get(best.cap) ?? 0) + best.eligible);
    out.push({ item: { id: row.id, date: row.date, accountKey: row.accountKey, ruleRef: null, cents: best.lost, spendCents: row.cents, kind: "purchase" }, row, lost: best.lost, open: row.cents });
  }
  for (const [id, bought] of refundTargets(input)) {
    const p = out.find((o) => o.row.id === bought.id);
    const refund = p && input.rows.find((r) => r.id === id)!;
    if (!p || !refund) continue;
    p.open = Math.max(0, p.open + refund.cents);
    p.item.spendCents = p.open;
    p.item.cents = Math.round((p.lost * p.open) / p.row.cents);
  }
  return out.map((p) => p.item).filter((i) => i.cents > 0);
}

// ── The fee year ────────────────────────────────────────────────────────────

/** The day the yearly fee posts in `year` (a day past the month's end posts on its last day). */
export function feeDateOf(account: Pick<GibAccount, "annualFee" | "feeMonth" | "feeDay">, year: number): string | null {
  if (account.annualFee == null || account.feeMonth == null) return null;
  const month = `${year}-${pad(account.feeMonth)}`;
  const last = monthBounds(`${month}-01`).end;
  const day = `${month}-${pad(account.feeDay ?? 1)}`;
  return day > last ? last : day;
}

const nearFee = (date: string, day: string): boolean => Math.abs(daysBetween(date, day)) <= FEE_MATCH_DAYS;
const feeChargeable = (account: Pick<GibAccount, "feeFrom">, day: string): boolean => !account.feeFrom || day >= account.feeFrom;

/** A fee the card charged: the day and the cents. */
export interface GibFeeCharge {
  date: string;
  cents: number;
}

/**
 * The card's own fee rows: rows on a linked card whose words match its `feeTerms`, up to today. Charges, and money back
 * that names the fee (a reversal or refund), unless a credit rule claims that row or its words say it is a payment.
 */
export function postedFeeRows(input: GibInput, account: GibAccount): GibRow[] {
  const terms = account.feeTerms ?? [];
  if (!account.linked || terms.length === 0) return [];
  const credits = creditRules(input).filter((r) => r.accountKey === account.key);
  return input.rows
    .filter((r) => r.accountKey === account.key && r.date <= input.today && matchesRule({ terms, categoryName: null }, r))
    .filter((r) => (r.cents > 0 ? r.money !== "payment" : r.cents < 0 && !movesMoney(r) && !credits.some((c) => claimsCredit(account, c, r))))
    .sort(byDate);
}

const chargesOf = (rows: GibRow[]): GibRow[] => rows.filter((r) => r.cents > 0);
/** What was charged for one fee date. A reversal does not take a charge off its date: the yearly fee does not come back. */
const chargedFor = (day: string, charges: readonly GibFeeCharge[]): number => sum(charges.filter((c) => nearFee(c.date, day)), (c) => c.cents);
/** Charged in full: nothing of the yearly fee is still to come for that date. */
const paidFor = (day: string, charges: readonly GibFeeCharge[], annual: number): boolean => {
  const charged = chargedFor(day, charges);
  return charged > 0 && charged >= annual * FEE_PAID_SHARE;
};
/** The charge that dates a fee: the largest near the fee date, then the latest. */
const anchorOf = (day: string, charges: readonly GibFeeCharge[]): string | null =>
  charges.filter((c) => nearFee(c.date, day)).sort((a, b) => b.cents - a.cents || (a.date < b.date ? 1 : -1))[0]?.date ?? null;

/**
 * What a card's fees are for one calendar year: every fee row in it, net, plus what of the yearly fee (`annualFee`: all
 * the fees expected on that date) is still to come. On a linked card with fee words, what was charged near the date comes
 * off it (80% or more is the whole fee); once the date is more than 45 days gone the rest is no longer counted, and with
 * nothing charged at all the fee reads "not seen". That takes the card's history reaching 45 days before the date and a
 * whole read; without both, a charge may simply be out of sight, so the rest stays. Otherwise the fee counts on its date. A fee with no month on record counts once unless one was charged.
 */
export function feesOfYear(input: GibInput, account: GibAccount, year: number): { items: GibItem[]; cents: number; scheduledOn: string | null; postedOn: string | null; notSeen: boolean } {
  const posted = postedFeeRows(input, account);
  const inYear = posted.filter((r) => r.date.startsWith(`${year}-`));
  const items: GibItem[] = inYear.map((r) => ({ id: r.id, date: r.date, accountKey: account.key, ruleRef: null, cents: r.cents, spendCents: null, kind: r.cents > 0 ? "purchase" : "refund" }));
  let scheduledOn: string | null = null;
  let notSeen = false;
  if ((account.annualFee ?? 0) > 0) {
    const day = feeDateOf(account, year);
    const annual = toCents(account.annualFee!);
    let due = 0;
    if (!day) {
      if (chargesOf(inYear).length === 0 && (!account.feeFrom || year >= Number(account.feeFrom.slice(0, 4)))) due = annual;
    } else if (feeChargeable(account, day)) {
      if (!account.linked || (account.feeTerms ?? []).length === 0) due = annual;
      else {
        const charges = chargesOf(posted);
        const seenFrom = addDaysISO(day, -FEE_MATCH_DAYS);
        const gone = input.today > addDaysISO(day, FEE_MATCH_DAYS) && !input.rowsCut && input.rows.some((r) => r.accountKey === account.key && r.date <= seenFrom);
        if (!gone) due = paidFor(day, charges, annual) ? 0 : Math.max(0, annual - chargedFor(day, charges));
        else notSeen = chargedFor(day, charges) === 0 && chargesOf(inYear).length === 0;
      }
    }
    if (due > 0) {
      scheduledOn = day;
      items.push({ id: `fee:${account.key}:${year}`, date: day ?? "", accountKey: account.key, ruleRef: null, cents: due, spendCents: null, kind: "scheduled" });
    }
  }
  return { items, cents: sum(items, (i) => i.cents), scheduledOn, postedOn: chargesOf(inYear).at(-1)?.date ?? null, notSeen };
}

/**
 * The fee year that today is in. It ends the day before the next fee: the next fee date on or after `feeFrom` that is not
 * already charged in full (80% or more of it). It starts at the charge made for the fee date before that (within 45 days of it), else at that
 * date, else at `feeFrom`. A fee row anywhere else in the year moves nothing. Today's fee closes the year before it.
 */
export function feeWindow(account: Pick<GibAccount, "annualFee" | "feeMonth" | "feeDay" | "feeFrom">, today: string, charges: readonly GibFeeCharge[] = []): { start: string; end: string; next: string; daysToFee: number } | null {
  const first = Math.max(Number(today.slice(0, 4)), account.feeFrom ? Number(account.feeFrom.slice(0, 4)) : 0);
  if (!feeDateOf(account, first)) return null;
  const paid = (day: string): boolean => paidFor(day, charges, toCents(account.annualFee!));
  let nextYear = first;
  let next = feeDateOf(account, nextYear)!;
  while (nextYear < first + 2 && (next < today || !feeChargeable(account, next) || paid(next))) next = feeDateOf(account, (nextYear += 1))!;
  const passed = feeDateOf(account, nextYear - 1)!;
  const opened = account.feeFrom && account.feeFrom <= today && account.feeFrom < next ? account.feeFrom : null;
  const start = anchorOf(passed, charges) ?? (feeChargeable(account, passed) ? passed : (opened ?? passed));
  return { start, end: addDaysISO(next, -1), next, daysToFee: daysBetween(today, next) };
}

// ── The issuer's own figure ─────────────────────────────────────────────────

/** What the issuer says a card earned in one calendar year (a `stated_reward` rule), in dollar cents and its own unit. */
export function statedReward(input: GibInput, account: GibAccount, year: number): { ref: string; amount: number; cents: number } | null {
  const rule = input.rules.filter((r) => r.kind === "stated_reward" && r.accountKey === account.key && r.fromDate === `${year}-01-01` && (r.amount ?? 0) > 0).sort((a, b) => (a.ref < b.ref ? -1 : 1))[0];
  if (!rule || unitOf(account) <= 0) return null;
  return { ref: rule.ref, amount: rule.amount!, cents: Math.round(rule.amount! * unitOf(account) * 100) };
}

const statedItem = (account: GibAccount, s: { ref: string; cents: number }): GibItem => ({ id: `stated:${s.ref}`, date: "", accountKey: account.key, ruleRef: s.ref, cents: s.cents, spendCents: null, kind: "stated" });

/** The credit and reward rows dated inside a window, for one account. */
export function windowItems(input: GibInput, account: GibAccount, from: string, to: string): { credits: GibItem[]; earned: GibItem[] } {
  const credits: GibItem[] = [];
  const earned: GibItem[] = [];
  const inside = (i: GibItem) => i.date >= from && i.date <= to;
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year += 1) {
    for (const rule of creditRules(input).filter((r) => r.accountKey === account.key)) {
      for (const p of periodsOfYear(rule.period, year)) credits.push(...creditPeriod(input, rule, p.start, p.end).items.filter(inside));
    }
    earned.push(...earnForYear(input, account, year).items.filter((i) => i.ruleRef !== null && inside(i)));
  }
  // A refund early in the window may belong to the year before it.
  earned.push(...earnForYear(input, account, Number(from.slice(0, 4)) - 1).items.filter((i) => i.ruleRef !== null && inside(i)));
  return { credits, earned };
}

export interface GibRenewal {
  show: boolean;
  /** Null: there is not enough the app can see to judge. */
  verdict: GibVerdict | null;
  daysToFee: number;
  feeDate: string;
  windowStart: string;
  windowEnd: string;
  backCents: number;
  feeCents: number;
  unusedCents: number;
  items: GibItem[];
  /** The issuer's figure covers part of this fee year and cannot be split, and H2's own count does not already say keep. */
  issuerUnsplit: boolean;
}

/** Keep the card when it has paid its fee; else whether the credits still claimable would; else ask for an offer. */
export function renewalOf(input: GibInput, account: GibAccount): GibRenewal | null {
  const w = feeWindow(account, input.today, chargesOf(postedFeeRows(input, account)));
  if (!w) return null;
  const { credits, earned } = windowItems(input, account, w.start, w.end);
  // The issuer's figure covers one calendar year. A fee year that is exactly that year takes it; any other fee year
  // cannot be split from it, so it keeps H2's own estimate.
  const year = Number(w.start.slice(0, 4));
  const stated = w.start === `${year}-01-01` && w.end === `${year}-12-31` ? statedReward(input, account, year) : null;
  const items = [...credits, ...(stated ? [statedItem(account, stated)] : earned)];
  const backCents = sum(items, (i) => i.cents);
  const feeCents = toCents(account.annualFee!);
  // On the fee day the card year has already ended: nothing more can be claimed against this fee.
  let unusedCents = 0;
  for (const rule of creditRules(input).filter((r) => r.accountKey === account.key && w.end >= input.today)) {
    for (let p = periodBounds(rule.period, input.today); p.start <= w.end; p = periodBounds(rule.period, addDaysISO(p.end, 1))) {
      unusedCents += p.start <= input.today ? Math.max(0, toCents(rule.amount!) - creditPeriod(input, rule, p.start, p.end).gotCents) : toCents(rule.amount!);
    }
  }
  // No verdict from data the app cannot see: an unlinked card is judged only when marks alone cover the fee, and a cut read not at all.
  const seen: GibVerdict = backCents >= feeCents ? "keep" : backCents + unusedCents >= feeCents ? "use_credits" : "ask_offer";
  // H2's count can be short of the issuer's: with a figure that covers part of this fee year, only "keep" is said.
  let overlaps = false;
  for (let y = year; y <= Number(w.end.slice(0, 4)); y += 1) if (statedReward(input, account, y)) overlaps = true;
  const issuerUnsplit = overlaps && !stated && seen !== "keep";
  const verdict = input.rowsCut || issuerUnsplit || (!account.linked && seen !== "keep") ? null : seen;
  return { show: w.daysToFee <= RENEWAL_SHOW_DAYS, verdict, daysToFee: w.daysToFee, feeDate: w.next, windowStart: w.start, windowEnd: w.end, backCents, feeCents, unusedCents, items, issuerUnsplit };
}

// ── The page ────────────────────────────────────────────────────────────────

const merged = (items: GibItem[]): GibItem[] => {
  const out = new Map<string, GibItem>();
  for (const i of items) {
    const key = `${i.kind}:${i.id}`;
    const at = out.get(key);
    if (!at) out.set(key, { ...i });
    else {
      at.cents += i.cents;
      at.spendCents = at.spendCents === null && i.spendCents === null ? null : (at.spendCents ?? 0) + (i.spendCents ?? 0);
    }
  }
  return [...out.values()];
};

/** The whole page for one calendar year, and the rows behind each of its figures. */
export function computeGetItBack(input: GibInput, year: number) {
  const { today } = input;
  const credits = creditRules(input);
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;

  const creditCells = new Map(credits.map((r) => [r.ref, periodsOfYear(r.period, year).map((p) => creditPeriod(input, r, p.start, p.end))] as const));
  const shown = input.accounts.filter((a) => a.isCard || a.annualFee != null || a.rewardKind != null || (a.feeTerms?.length ?? 0) > 0 || input.rules.some((r) => r.accountKey === a.key && (r.kind === "credit" || r.kind === "earn" || r.kind === "perk" || r.kind === "stated_reward")));
  const cardData = shown.map((account) => {
    const creditItems = credits.filter((r) => r.accountKey === account.key).flatMap((r) => creditCells.get(r.ref)!.flatMap((c) => c.items));
    return { account, creditItems, earn: earnForYear(input, account, year), stated: statedReward(input, account, year), fee: feesOfYear(input, account, year), renewal: renewalOf(input, account) };
  });
  const left = leftOnTable(input, year);

  const cards = cardData.map(({ account, creditItems, earn, stated, fee, renewal }) => {
    const creditCents = sum(creditItems, (i) => i.cents);
    // The issuer's own figure beats H2's estimate (spend x rate over the rows it has).
    const cashCents = stated ? stated.cents : earn.earnedCents;
    const backCents = creditCents + cashCents;
    return {
      key: account.key,
      label: account.label,
      linked: account.linked,
      rewardKind: account.rewardKind,
      pointValue: account.pointValue,
      annualFee: account.annualFee,
      fee: dollars(fee.cents),
      feeDate: fee.scheduledOn,
      feePostedOn: fee.postedOn,
      feeNotSeen: fee.notSeen,
      credits: dollars(creditCents),
      cashBack: dollars(cashCents),
      estimated: dollars(earn.earnedCents),
      stated: stated ? dollars(stated.cents) : null,
      statedAsOf: stated ? (input.rules.find((r) => r.ref === stated.ref)?.savedOn ?? null) : null,
      cashBackSource: stated ? ("stated" as const) : ("estimated" as const),
      points: stated && account.rewardKind === "points" ? stated.amount : earn.points,
      back: dollars(backCents),
      net: dollars(backCents - fee.cents),
      spend: dollars(earn.spendCents),
      renewal: renewal && {
        show: renewal.show,
        verdict: renewal.verdict,
        daysToFee: renewal.daysToFee,
        windowStart: renewal.windowStart,
        windowEnd: renewal.windowEnd,
        back: dollars(renewal.backCents),
        fee: dollars(renewal.feeCents),
        unusedCredits: dollars(renewal.unusedCents),
      },
      earn: earn.rules.map((t) => ({ ref: t.ref, label: t.label, rate: t.rate, spend: dollars(t.spendCents), earned: dollars(t.earnedCents), points: t.points, cap: t.capCents === null ? null : dollars(t.capCents), capUsed: t.capUsedCents === null ? null : dollars(t.capUsedCents) })),
    };
  });

  const doNow = credits
    .flatMap((rule) => {
      const p = periodBounds(rule.period, today);
      const c = creditPeriod(input, rule, p.start, p.end);
      if (c.gotCents >= c.amountCents) return [];
      return [{ ref: rule.ref, label: rule.label, cardKey: rule.accountKey!, amount: dollars(c.amountCents), got: dollars(c.gotCents), left: dollars(c.amountCents - c.gotCents), periodStart: p.start, periodEnd: p.end, daysLeft: daysBetween(today, p.end), needsEnroll: rule.needsEnroll, how: rule.how, source: c.source }];
    })
    .sort((a, b) => Number(b.needsEnroll) - Number(a.needsEnroll) || a.periodEnd.localeCompare(b.periodEnd) || a.ref.localeCompare(b.ref));

  const span = (start: string, end: string) => {
    const from = start < yearStart ? 1 : Number(start.slice(5, 7));
    const to = end > yearEnd ? 12 : Number(end.slice(5, 7));
    return { monthStart: from, monthSpan: Math.max(1, to - from + 1) };
  };
  const schedule = [
    ...credits.map((rule) => ({
      ref: rule.ref,
      label: rule.label,
      cardKey: rule.accountKey!,
      kind: "credit" as const,
      period: rule.period!,
      amount: rule.amount,
      count: rule.count,
      cells: creditCells.get(rule.ref)!.map((c) => ({ periodStart: c.start, periodEnd: c.end, ...span(c.start, c.end), state: c.state, got: dollars(c.gotCents), amount: rule.amount, uses: c.uses, marks: markRefs(c.marks) })),
    })),
    ...input.rules
      .filter((r) => r.kind === "perk" && !!r.accountKey && !!r.period)
      .map((rule) => {
        const periods: { start: string; end: string }[] =
          rule.period === "once"
            ? [{ start: rule.fromDate ?? yearStart, end: rule.dueDate ?? yearEnd }].filter((p) => p.start <= yearEnd && p.end >= yearStart)
            : periodsOfYear(rule.period, year);
        return {
          ref: rule.ref,
          label: rule.label,
          cardKey: rule.accountKey!,
          kind: "perk" as const,
          period: rule.period!,
          amount: rule.amount,
          count: rule.count,
          cells: periods.map((p) => {
            const at = perkPeriod(input, rule, p.start, p.end);
            return { periodStart: p.start, periodEnd: p.end, ...span(p.start, p.end), state: at.state, got: 0, amount: rule.amount, uses: at.uses, marks: markRefs(at.marks) };
          }),
        };
      }),
  ];

  const whichCard = input.rules
    .filter((r) => r.kind === "merchant_account" && !!r.accountKey)
    .flatMap((rule) => {
      const account = input.accounts.find((a) => a.key === rule.accountKey);
      if (!account) return [];
      const like = { text: rule.terms.map((t) => t.replace(/^=/, "")).join(" "), category: rule.categoryName };
      const earn = pickEarn(earnRulesOf(input, account.key), like);
      return [{ ref: rule.ref, label: rule.label, cardKey: account.key, earnRef: earn?.ref ?? null, rate: earn?.rate ?? null, rewardKind: account.rewardKind }];
    });

  const totalOf = (f: (c: (typeof cards)[number]) => number): number => sum(cards, (c) => toCents(f(c)));
  const fees = sum(cardData, (c) => c.fee.cents);
  const creditTotal = totalOf((c) => c.credits);
  const cashTotal = totalOf((c) => c.cashBack);
  const summary = {
    fees: dollars(fees),
    credits: dollars(creditTotal),
    cashBack: dollars(cashTotal),
    back: dollars(creditTotal + cashTotal),
    net: dollars(creditTotal + cashTotal - fees),
    leftOnTable: dollars(sum(left, (i) => i.cents)),
    creditsAvailable: dollars(sum(doNow, (d) => toCents(d.left))),
  };

  const view = { asOf: today, year, rowsCut: input.rowsCut ?? false, summary, cards, doNow, schedule, whichCard, perks: perksNow(input).map(({ periodStart: _s, ...p }) => p) };

  /** The rows behind a figure (`cents` adds up to it), or null when the key names nothing. */
  const itemsFor = (key: string): GibItem[] | null => {
    const earnedRows = (list: typeof cardData) => list.flatMap((c) => merged(c.earn.items.filter((i) => i.ruleRef !== null)));
    const creditRows = (list: typeof cardData) => list.flatMap((c) => merged(c.creditItems));
    const cashRows = (list: typeof cardData) => list.flatMap((c) => (c.stated ? [statedItem(c.account, c.stated)] : earnedRows([c])));
    const feeRows = (list: typeof cardData) => list.flatMap((c) => c.fee.items);
    if (key === "summary:credits") return creditRows(cardData);
    if (key === "summary:cashBack") return cashRows(cardData);
    if (key === "summary:fees") return feeRows(cardData);
    if (key === "summary:leftOnTable") return left;
    const [kind, ref, part, ...rest] = key.split(":");
    if (rest.length > 0 || !ref) return null;
    if (kind === "card") {
      const c = cardData.filter((x) => x.account.key === ref);
      if (c.length === 0) return null;
      if (part === "credits") return creditRows(c);
      if (part === "cashBack") return cashRows(c);
      if (part === "estimated") return earnedRows(c);
      if (part === "fees") return feeRows(c);
      if (part === "spend") return merged(c[0]!.earn.items.map((i) => ({ ...i, cents: i.spendCents ?? 0 })));
      return null;
    }
    if (kind === "credit") {
      const cell = creditCells.get(ref)?.find((c) => c.start === part);
      return cell ? cell.items : null;
    }
    if (part !== undefined) return null;
    if (kind === "earn") {
      const c = cardData.find((x) => x.earn.rules.some((r) => r.ref === ref));
      return c ? c.earn.items.filter((i) => i.ruleRef === ref) : null;
    }
    if (kind === "renewal") {
      const c = cardData.find((x) => x.account.key === ref);
      return c?.renewal ? merged(c.renewal.items) : null;
    }
    return null;
  };

  return { view, itemsFor };
}
