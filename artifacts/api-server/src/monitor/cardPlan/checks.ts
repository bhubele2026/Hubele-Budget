import {
  creditPeriod,
  matchesRule as matches,
  periodBounds,
  perksNow,
  plainDay,
  renewalOf,
  wholePercent,
  type GibInput,
} from "@workspace/avalanche-core";
import { addDaysISO } from "../../lib/householdClock";
import { isItsCategorysPlan, similarAmount, steadySpacing, REPEAT_MIN_DOLLARS } from "../detectors/repeatUnplanned";
import { shortHash } from "../hash";
import { toGibInput } from "./gib";
import type { CardPlanFacts, CardPlanReport, PlanAccountFacts, PlanLine, PlanRow, PlanRuleFacts } from "./types";

// (Watch: card plan) The checks, as pure functions of `CardPlanFacts`. Every line is fixed wording around a stored
// row's figures and a household rule's own label; nothing here calls a model, a database, the clock or the bank.

/** How far back a "recent" row is looked at, in household days. */
export const RECENT_DAYS = 14;
/** A periodic credit unused is flagged from this many days before its period ends. */
export const CREDIT_WARN_DAYS = 5;
/** A yearly fee is flagged from this many days before it posts. */
export const FEE_WARN_DAYS = 30;
/** A perk not used up is flagged from this many days before its period ends. */
export const PERK_WARN_DAYS = 5;
/** A cap tally speaks at this share of the cap, and again at the cap. */
export const CAP_WARN_PERCENT = 80;
/** The most rows one line carries. */
export const LINE_ROWS_MAX = 100;
/** An expected posting matches within this many dollars or 1%, whichever is more. */
export const POSTING_SLACK_DOLLARS = 1;

const cents = (n: number): number => Math.round(n * 100);
export const say = (n: number): string => `${n < 0 ? "-" : ""}$${Math.abs(Math.round(n)).toLocaleString("en-US")}`;
const ids = (rows: PlanRow[]): string[] => rows.slice(0, LINE_ROWS_MAX).map((r) => r.id);
const word = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

const isSpend = (r: PlanRow): boolean => r.amount < 0 && !r.isTransfer;

/** The core's one match: any word in the description, or the category. */
export function matchesRule(rule: Pick<PlanRuleFacts, "terms" | "categoryName">, r: PlanRow): boolean {
  return matches(rule, r);
}
const hasMatcher = (rule: PlanRuleFacts): boolean => rule.terms.length > 0 || !!rule.categoryName;

const accountOf = (facts: CardPlanFacts, key: string | null): PlanAccountFacts | undefined => (key ? facts.accounts.find((a) => a.key === key) : undefined);
const onAccount = (a: PlanAccountFacts) => (r: PlanRow): boolean => r.plaidAccountId !== null && a.plaidAccountIds.includes(r.plaidAccountId);
const labelOf = (facts: CardPlanFacts, key: string | null): string => accountOf(facts, key)?.label ?? "an account that is not in the plan";

/** The one line for a rule whose account the app does not link. */
function unlinked(rule: PlanRuleFacts, acct: PlanAccountFacts | undefined, key: string | null): PlanLine {
  return {
    check: "not_linked",
    key: `not_linked:${rule.ref}`,
    text: `${rule.label}: ${acct?.label ?? key ?? "its account"} is not linked: cannot see.`,
    ruleRef: rule.ref,
    txnIds: [],
    flag: false,
    severity: "info",
    accountKey: acct?.key ?? key,
    accountLabel: acct?.label ?? key ?? null,
    ruleLabel: rule.label,
  };
}

interface Out {
  followed: PlanLine[];
  broken: PlanLine[];
  comingUp: PlanLine[];
  cannotSee: PlanLine[];
}

const sinceRecent = (facts: CardPlanFacts): string => addDaysISO(facts.today, -(RECENT_DAYS - 1));

/** True when `r` is on a retiring account, dated after its date: the retiring check owns it. */
function pastRetirement(facts: CardPlanFacts, r: PlanRow): boolean {
  const a = accountOf(facts, r.accountKey);
  return !!a && !!a.retiringAfter && r.date > a.retiringAfter;
}

/** 1. Wrong account: a recent charge of a merchant or category with a rule, landed on another account. */
function wrongAccount(facts: CardPlanFacts, out: Out): void {
  const since = sinceRecent(facts);
  for (const rule of facts.rules.filter((r) => r.kind === "merchant_account" && hasMatcher(r) && r.accountKey)) {
    const target = accountOf(facts, rule.accountKey);
    const hits = facts.rows.filter((r) => isSpend(r) && r.plaidAccountId !== null && r.date >= since && r.date <= facts.today && (!rule.fromDate || r.date >= rule.fromDate) && matchesRule(rule, r));
    const wrong = hits.filter((r) => r.accountKey !== rule.accountKey && !pastRetirement(facts, r));
    const right = hits.filter((r) => r.accountKey === rule.accountKey);
    if (wrong.length > 0) {
      const total = wrong.reduce((t, r) => t + cents(-r.amount), 0) / 100;
      const where = [...new Set(wrong.map((r) => r.accountKey ? labelOf(facts, r.accountKey) : r.accountLabel))].join(", ");
      out.broken.push({
        check: "wrong_account",
        key: `wrong:${rule.ref}`,
        text: `${rule.label}: ${word(wrong.length, "charge", "charges")}, ${say(total)}, on ${where}. The plan says ${target?.label ?? rule.accountKey}.`,
        ruleRef: rule.ref,
        txnIds: ids(wrong),
        flag: true,
        severity: "watch",
        figures: { count: wrong.length, amount: total },
      });
    }
    if (!target || !target.linked) {
      out.cannotSee.push(unlinked(rule, target, rule.accountKey));
    } else if (right.length > 0 && wrong.length === 0) {
      out.followed.push({ check: "wrong_account", key: `wrong:${rule.ref}`, text: `${rule.label}: ${word(right.length, "charge", "charges")} on ${target.label}, as planned.`, ruleRef: rule.ref, txnIds: ids(right), flag: false, severity: "info" });
    }
  }
}

/** 2. Retiring accounts: nothing new after the date; and a rule's merchant still paid through an account it should have left. */
function retiring(facts: CardPlanFacts, out: Out): void {
  const since = sinceRecent(facts);
  for (const acct of facts.accounts.filter((a) => a.retiringAfter)) {
    const after = acct.retiringAfter!;
    if (!acct.linked) {
      out.cannotSee.push({ check: "not_linked", key: `not_linked:retiring:${acct.key}`, text: `${acct.label} is retiring after ${plainDay(after)}. It is not linked: cannot see.`, ruleRef: null, txnIds: [], flag: false, severity: "info", accountKey: acct.key, accountLabel: acct.label, ruleLabel: null });
      continue;
    }
    if (after >= facts.today) {
      out.comingUp.push({ check: "retiring", key: `retiring:${acct.key}`, text: `${acct.label} is retiring after ${plainDay(after)}.`, ruleRef: null, txnIds: [], flag: false, severity: "info" });
      continue;
    }
    const fresh = facts.rows.filter((r) => onAccount(acct)(r) && isSpend(r) && r.date > after && r.date >= since && r.date <= facts.today);
    // A rule's merchant still on the account is its own line (a subscription that never moved).
    const left = new Set<string>();
    for (const rule of facts.rules.filter((x) => (x.kind === "merchant_account" || x.kind === "plan_recurring") && hasMatcher(x) && !!x.accountKey && x.accountKey !== acct.key)) {
      const hit = fresh.filter((r) => (!rule.fromDate || r.date >= rule.fromDate) && matchesRule(rule, r));
      if (hit.length === 0) continue;
      hit.forEach((r) => left.add(r.id));
      out.broken.push({
        check: "left_account",
        key: `left:${rule.ref}`,
        text: `${rule.label} is still paid through ${acct.label}, which retired after ${plainDay(after)}.${rule.accountKey ? ` The plan says ${labelOf(facts, rule.accountKey)}.` : ""}`,
        ruleRef: rule.ref,
        txnIds: ids(hit),
        flag: true,
        severity: "watch",
        figures: { count: hit.length, amount: hit.reduce((t, r) => t + cents(-r.amount), 0) / 100 },
      });
    }
    const rest = fresh.filter((r) => !left.has(r.id));
    if (rest.length > 0) {
      out.broken.push({
        check: "retiring",
        key: `retiring:${acct.key}`,
        text: `${acct.label}: ${word(rest.length, "new charge", "new charges")}, ${say(rest.reduce((t, r) => t + cents(-r.amount), 0) / 100)}, after ${plainDay(after)}.`,
        ruleRef: null,
        txnIds: ids(rest),
        flag: true,
        severity: "watch",
        figures: { count: rest.length },
      });
    } else if (left.size === 0) {
      out.followed.push({ check: "retiring", key: `retiring:${acct.key}`, text: `${acct.label}: nothing new in the last ${RECENT_DAYS} days.`, ruleRef: null, txnIds: [], flag: false, severity: "info" });
    }
  }
}

function periodOf(rule: PlanRuleFacts, today: string): { start: string; end: string } {
  return periodBounds(rule.period, today);
}

const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

const PER: Record<string, string> = { monthly: "this month", quarterly: "this quarter", halfyear: "this half-year", yearly: "this year" };
const endsIn = (end: string, left: number): string => (left === 0 ? "Ends today" : `Ends ${plainDay(end)}, ${word(left, "day", "days")} left`);

/** 3. Periodic credits: used, part used, or not yet; flagged from 5 days before the period ends. */
function credits(facts: CardPlanFacts, out: Out, input: GibInput): void {
  // A credit rule names the merchant, category or money-back row that uses it; one with none (old data) cannot be judged and raises no line.
  for (const rule of facts.rules.filter((r) => r.kind === "credit" && (hasMatcher(r) || (r.creditTerms?.length ?? 0) > 0))) {
    const acct = accountOf(facts, rule.accountKey);
    const { start, end } = periodOf(rule, facts.today);
    const at = creditPeriod(input, input.rules.find((r) => r.ref === rule.ref)!, start, end);
    // A hand mark says it was used, linked card or not.
    if ((!acct || !acct.linked) && at.source !== "mark") {
      out.cannotSee.push(unlinked(rule, acct, rule.accountKey));
      continue;
    }
    const per = PER[rule.period ?? "monthly"] ?? "this month";
    const amt = rule.amount != null ? `${say(rule.amount)} ` : "";
    const byRows = (rule.creditTerms?.length ?? 0) > 0;
    // Without money-back words any matching row in the period is the use; with them, the money-back rows are.
    const matched =
      byRows || !acct?.linked
        ? facts.rows.filter((r) => at.matchedIds.includes(r.id))
        : facts.rows.filter((r) => onAccount(acct)(r) && r.date >= start && r.date <= facts.today && r.date <= end && matchesRule(rule, r));
    const txnIds = ids([...matched].sort((a, b) => (a.date < b.date ? 1 : -1)));
    const used = byRows ? (at.items.length > 0 || at.source === "mark") && at.gotCents >= at.amountCents : matched.length > 0 || at.source === "mark";
    if (used) {
      const last = (matched.length > 0 ? matched.map((r) => r.date) : at.marks.map((m) => m.usedOn)).sort().pop()!;
      out.followed.push({ check: "credit", key: `credit:${rule.ref}:${start}`, text: `${rule.label}: ${amt}credit used ${per}, ${plainDay(last)}.`, ruleRef: rule.ref, txnIds, flag: false, severity: "info" });
      continue;
    }
    const left = daysBetween(facts.today, end);
    const partLeft = (at.amountCents - at.gotCents) / 100;
    const partial = byRows && at.gotCents > 0;
    out.comingUp.push({
      check: "credit",
      key: `credit:${rule.ref}:${start}`,
      text: `${rule.label}: ${partial ? `${say(at.gotCents / 100)} of ${amt}credit used ${per}: ${say(partLeft)} left` : `${amt}credit not used ${per}`}. ${endsIn(end, left)}.`,
      ruleRef: rule.ref,
      txnIds,
      flag: left <= CREDIT_WARN_DAYS,
      severity: "info",
      figures: partial ? { daysLeft: left, periodEnd: end, left: partLeft } : { daysLeft: left, periodEnd: end },
    });
  }
}

/** 8. A yearly fee about to post, with what the card gave back this fee year. */
function fees(out: Out, input: GibInput): void {
  for (const account of input.accounts) {
    const r = renewalOf(input, account);
    if (!r || r.daysToFee > FEE_WARN_DAYS) continue;
    // Near the fee, whole dollars could round "back" up to it: say the cents.
    const near = r.backCents !== r.feeCents && Math.abs(r.feeCents - r.backCents) <= 100;
    const back = near ? `$${(r.backCents / 100).toFixed(2)}` : say(r.backCents / 100);
    const verdict = r.issuerUnsplit
      ? ""
      : r.verdict === null
        ? input.rowsCut
          ? "Too many rows to total this card year."
          : "The card is not linked: cannot see what it gave back."
        : r.verdict === "keep"
        ? `It has paid for itself: ${back} back this card year.`
        : r.verdict === "use_credits"
          ? `${back} back this card year; the unused credits, ${say(r.unusedCents / 100)}, would cover it.`
          : `${back} back this card year. Ask for a retention offer.`;
    out.comingUp.push({
      check: "fee",
      key: `fee:${account.key}:${r.feeDate}`,
      text: `${account.label}: the ${say(r.feeCents / 100)} yearly fee posts ${r.daysToFee === 0 ? "today" : plainDay(r.feeDate)}. ${verdict}`.trimEnd(),
      ruleRef: null,
      txnIds: [],
      flag: true,
      severity: "info",
      figures: { fee: r.feeCents / 100, back: r.backCents / 100, daysToFee: r.daysToFee },
    });
  }
}

/** 9. A perk whose period is ending with uses left. */
function perks(out: Out, input: GibInput): void {
  for (const p of perksNow(input)) {
    const need = p.count ?? 1;
    if (p.periodEnd === null || p.daysLeft === null || p.daysLeft > PERK_WARN_DAYS || p.periodStart > input.today || p.uses >= need) continue;
    out.comingUp.push({
      check: "perk",
      key: `perk:${p.ref}:${p.periodStart}`,
      text: `${p.label}: ${p.uses} of ${need} used. ${endsIn(p.periodEnd, p.daysLeft)}.`,
      ruleRef: p.ref,
      txnIds: [],
      flag: true,
      severity: "info",
      figures: { daysLeft: p.daysLeft, periodEnd: p.periodEnd },
    });
  }
}

/** 4. Caps: the year's running tally against the cap; a flag at 80% and at 100%. */
function caps(facts: CardPlanFacts, out: Out): void {
  for (const rule of facts.rules.filter((r) => r.kind === "cap")) {
    const acct = accountOf(facts, rule.accountKey);
    if (!acct || !acct.linked) {
      out.cannotSee.push(unlinked(rule, acct, rule.accountKey));
      continue;
    }
    if (rule.amount == null || rule.amount <= 0 || !hasMatcher(rule)) continue;
    const year = facts.today.slice(0, 4);
    const rows = facts.rows.filter((r) => onAccount(acct)(r) && !r.isTransfer && r.date >= `${year}-01-01` && r.date <= facts.today && matchesRule(rule, r));
    // The tally is what was charged, net of refunds on the same rows.
    const tally = -rows.reduce((t, r) => t + cents(r.amount), 0) / 100;
    const pct = (tally / rule.amount) * 100;
    // The line reads the rounded whole percent (the one rule); the thresholds below compare the unrounded value.
    const shown = wholePercent(pct);
    const text = `${rule.label}: ${say(tally)} of the ${say(rule.amount)} cap so far this year (${shown}%).`;
    const figures = { tally, cap: rule.amount, percent: shown };
    const base = { check: "cap" as const, ruleRef: rule.ref, txnIds: ids(rows.filter((r) => r.amount < 0)), figures };
    if (pct >= 100) out.broken.push({ ...base, key: `cap:${rule.ref}:${year}:100`, text: `${text} At the cap.`, flag: true, severity: "watch" });
    else if (pct >= CAP_WARN_PERCENT) out.comingUp.push({ ...base, key: `cap:${rule.ref}:${year}:80`, text: `${text} Nearing the cap.`, flag: true, severity: "info" });
    else out.followed.push({ ...base, key: `cap:${rule.ref}:${year}`, text, flag: false, severity: "info" });
  }
}

/** 5. A recurring charge (two months running, the same amount, a steady day) that no `plan_recurring` rule names. */
function recurring(facts: CardPlanFacts, out: Out): void {
  const plan = facts.rules.filter((r) => r.kind === "plan_recurring");
  if (plan.length === 0) return;
  const since = addDaysISO(facts.today, -75);
  const bySig = new Map<string, PlanRow[]>();
  for (const r of facts.rows) {
    if (!isSpend(r) || r.plaidAccountId === null || r.signature === "" || r.date < since || r.date > facts.today || -r.amount < REPEAT_MIN_DOLLARS) continue;
    bySig.set(r.signature, [...(bySig.get(r.signature) ?? []), r]);
  }
  const recent = sinceRecent(facts);
  for (const [sig, list] of bySig) {
    const sorted = [...list].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
    const latest = sorted[sorted.length - 1]!;
    const earlier = sorted.filter((r) => r.date.slice(0, 7) !== latest.date.slice(0, 7)).pop();
    if (!earlier || latest.date < recent) continue;
    if (!similarAmount(-earlier.amount, -latest.amount) || !steadySpacing(earlier.date, latest.date)) continue;
    if (plan.some((p) => matchesRule(p, latest) || matchesRule(p, earlier))) continue;
    // What the household's plan already covers, decided the way `repeat_unplanned` decides it.
    const planned = facts.planned;
    if (planned && (planned.signatures.includes(sig) || sorted.some((r) => planned.txnIds.includes(r.id)) || [earlier, latest].some((r) => isItsCategorysPlan({ categoryId: r.categoryId, spend: -r.amount }, planned.items)))) continue;
    out.broken.push({
      check: "recurring",
      key: `recurring:${shortHash(sig)}`,
      text: `A recurring charge, ${say(-latest.amount)} on ${plainDay(latest.date)}, is not on the plan.`,
      ruleRef: null,
      txnIds: [earlier.id, latest.id],
      flag: true,
      severity: "watch",
      figures: { amount: -latest.amount },
    });
  }
}

/** 6. Any interest charge on any linked card. */
function interest(facts: CardPlanFacts, out: Out): void {
  if (facts.cardAccountIds.length === 0) return;
  const since = sinceRecent(facts);
  const hits = facts.rows.filter(
    (r) => r.amount < 0 && r.plaidAccountId !== null && facts.cardAccountIds.includes(r.plaidAccountId) && r.date >= since && r.date <= facts.today && (r.interestHint || /\b(purchase interest|interest charge[d]?|finance charge|interest on)\b/.test(r.text)),
  );
  for (const r of hits) {
    out.broken.push({
      check: "interest",
      key: `interest:${r.id}`,
      text: `${r.accountLabel}: interest of ${say(-r.amount)} charged on ${plainDay(r.date)}.`,
      ruleRef: null,
      txnIds: [r.id],
      flag: true,
      severity: "watch",
      figures: { amount: -r.amount, date: r.date },
    });
  }
  if (hits.length === 0) out.followed.push({ check: "interest", key: "interest:none", text: `No interest charged on a card in the last ${RECENT_DAYS} days.`, ruleRef: null, txnIds: [], flag: false, severity: "info" });
}

/** 7. Expected postings: arrived (matched) or overdue. */
function postings(facts: CardPlanFacts, out: Out): void {
  for (const rule of facts.rules.filter((r) => r.kind === "expected_posting")) {
    const acct = accountOf(facts, rule.accountKey);
    if (!acct || !acct.linked) {
      out.cannotSee.push(unlinked(rule, acct, rule.accountKey));
      continue;
    }
    if (rule.amount == null || !rule.dueDate) continue;
    const from = rule.fromDate ?? addDaysISO(rule.dueDate, -30);
    // The loaded rows start at `rowsFrom`: an older look-back can no longer be judged (a posting that is out of reach is not "missing").
    if (facts.rowsFrom && from < facts.rowsFrom) continue;
    const slack = Math.max(POSTING_SLACK_DOLLARS * 100, Math.round(Math.abs(cents(rule.amount)) * 0.01));
    const hit = facts.rows.find(
      (r) => onAccount(acct)(r) && r.amount > 0 && r.date >= from && r.date <= facts.today && Math.abs(cents(r.amount) - cents(rule.amount!)) <= slack && (rule.terms.length === 0 || matchesRule(rule, r)),
    );
    if (hit) {
      out.followed.push({ check: "posting", key: `posting:${rule.ref}`, text: `${rule.label}: ${say(hit.amount)} arrived on ${acct.label}, ${plainDay(hit.date)}.`, ruleRef: rule.ref, txnIds: [hit.id], flag: false, severity: "info" });
    } else if (facts.today > rule.dueDate) {
      out.broken.push({
        check: "posting",
        key: `posting:${rule.ref}`,
        text: `${rule.label}: ${say(rule.amount)} was due on ${acct.label} by ${plainDay(rule.dueDate)} and has not arrived.`,
        ruleRef: rule.ref,
        txnIds: [],
        flag: true,
        severity: "watch",
        figures: { amount: rule.amount, due: rule.dueDate },
      });
    } else {
      out.comingUp.push({ check: "posting", key: `posting:${rule.ref}`, text: `${rule.label}: ${say(rule.amount)} due on ${acct.label} by ${plainDay(rule.dueDate)}.`, ruleRef: rule.ref, txnIds: [], flag: false, severity: "info" });
    }
  }
}

/** The day's whole card-plan report. Pure: the same facts give the same report. */
export function buildCardPlanReport(facts: CardPlanFacts): CardPlanReport {
  const out: Out = { followed: [], broken: [], comingUp: [], cannotSee: [] };
  wrongAccount(facts, out);
  retiring(facts, out);
  const input = toGibInput(facts);
  credits(facts, out, input);
  caps(facts, out);
  recurring(facts, out);
  interest(facts, out);
  postings(facts, out);
  fees(out, input);
  perks(out, input);
  // Unlinked accounts that no rule line already said (a retiring account is said above).
  const seen = new Set<string>();
  out.cannotSee = out.cannotSee.filter((l) => (seen.has(l.key) ? false : (seen.add(l.key), true)));
  return { date: facts.today, ...out };
}

/** The report as plain text: fixed headings, one line per item, every number a row's. */
export function renderCardPlanText(r: CardPlanReport): string {
  const sect = (title: string, lines: PlanLine[]): string[] =>
    lines.length === 0 ? [`${title}`, "  None."] : [title, ...lines.map((l) => `  - ${l.text}${l.txnIds.length > 0 ? ` (${word(l.txnIds.length, "row", "rows")})` : ""}`)];
  return [`Card plan, ${plainDay(r.date)}`, "", ...sect("Broken", r.broken), "", ...sect("Coming up", r.comingUp), "", ...sect("Followed", r.followed), "", ...sect("Cannot see", r.cannotSee), ""].join("\n");
}
