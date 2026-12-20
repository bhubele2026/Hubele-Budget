// (Watch: card plan) The seven checks as pure functions of invented facts: a made-up household ("Harbor Bank Everyday ··1234",
// "Corner Grocer", ...). Both the pass and the flag case of each, the household-day boundary, de-duplication, the
// not-linked case, and the fixed-wording / no-model guarantees.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { householdTodayISO } from "../lib/householdClock";
import { buildCardPlanReport, matchesRule, renderCardPlanText } from "../monitor/cardPlan/checks";
import { detectCardPlan, findingsOf } from "../monitor/cardPlan/detector";
import type { CardPlanFacts, PlanAccountFacts, PlanLine, PlanRow, PlanRuleFacts } from "../monitor/cardPlan/types";
import { dropSharedInterest, dropSharedRecurring } from "../monitor/detectors";
import { detectFeesInterest } from "../monitor/detectors/feesInterest";
import { calmFacts } from "./_helpers/monitorFacts";

const EVERYDAY = "plaid-everyday";
const REWARDS = "plaid-rewards";
const OLD = "plaid-old";

const accounts = (over: Partial<Record<string, Partial<PlanAccountFacts>>> = {}): PlanAccountFacts[] => [
  { key: "everyday", label: "Harbor Bank Everyday ··1234", retiringAfter: null, linked: true, plaidAccountIds: [EVERYDAY], ...over.everyday },
  { key: "rewards", label: "Lakeside Rewards Card ··5678", retiringAfter: null, linked: true, plaidAccountIds: [REWARDS], ...over.rewards },
  { key: "oldcard", label: "Pine Old Card ··9012", retiringAfter: "2026-11-30", linked: true, plaidAccountIds: [OLD], ...over.oldcard },
  { key: "ghost", label: "Ghost Card ··0000", retiringAfter: null, linked: false, plaidAccountIds: [], ...over.ghost },
];
const KEY: Record<string, string> = { [EVERYDAY]: "everyday", [REWARDS]: "rewards", [OLD]: "oldcard" };
const LABEL: Record<string, string> = { [EVERYDAY]: "Harbor Bank Everyday ··1234", [REWARDS]: "Lakeside Rewards Card ··5678", [OLD]: "Pine Old Card ··9012" };

let n = 0;
const row = (input: Partial<PlanRow> & { acct?: string; spend?: number; text?: string }): PlanRow => {
  const { acct: acctIn, spend, text: textIn, ...over } = input;
  const acct = acctIn ?? REWARDS;
  const text = (textIn ?? "corner grocer").toLowerCase();
  return {
    id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    date: "2026-12-10",
    amount: spend !== undefined ? -spend : -25,
    plaidAccountId: acct,
    accountKey: KEY[acct] ?? null,
    accountLabel: LABEL[acct] ?? "an account",
    text,
    signature: text.replace(/\s+/g, " ").trim(),
    category: null,
    categoryId: null,
    isTransfer: false,
    interestHint: false,
    ...over,
  };
};
const rule = (over: Partial<PlanRuleFacts> & Pick<PlanRuleFacts, "ref" | "kind">): PlanRuleFacts => ({
  label: over.ref,
  accountKey: null,
  terms: [],
  categoryName: null,
  amount: null,
  period: null,
  dueDate: null,
  fromDate: null,
  ...over,
});
const facts = (over: Partial<CardPlanFacts> = {}): CardPlanFacts => ({ today: "2026-12-20", accounts: accounts(), rules: [], rows: [], cardAccountIds: [REWARDS, OLD], ...over });
const of = (list: PlanLine[], ...checks: string[]) => list.filter((l) => checks.includes(l.check));

describe("1. wrong account for a merchant or category with a rule", () => {
  const groceries = rule({ ref: "groceries", kind: "merchant_account", label: "Corner Grocer", accountKey: "rewards", terms: ["corner grocer"] });
  it("flags a recent charge on another account and names its row", () => {
    const bad = row({ acct: EVERYDAY, spend: 42 });
    const r = buildCardPlanReport(facts({ rules: [groceries], rows: [bad] }));
    expect(r.broken).toHaveLength(1);
    expect(r.broken[0]!.check).toBe("wrong_account");
    expect(r.broken[0]!.txnIds).toEqual([bad.id]);
    expect(r.broken[0]!.text).toContain("Corner Grocer");
    expect(r.broken[0]!.text).toContain("Lakeside Rewards Card ··5678");
    expect(of(r.followed, "wrong_account")).toHaveLength(0);
  });
  it("is followed when every charge is on the planned account", () => {
    const good = row({ acct: REWARDS });
    const r = buildCardPlanReport(facts({ rules: [groceries], rows: [good] }));
    expect(r.broken).toHaveLength(0);
    expect(of(r.followed, "wrong_account")).toHaveLength(1);
    expect(of(r.followed, "wrong_account")[0]!.txnIds).toEqual([good.id]);
  });
  it("matches by category too, and ignores transfers, refunds and rows older than 14 days", () => {
    const byCat = rule({ ref: "dining", kind: "merchant_account", label: "Dining", accountKey: "rewards", categoryName: "dining" });
    const old = row({ acct: EVERYDAY, category: "dining", date: "2026-12-01" });
    const refund = row({ acct: EVERYDAY, category: "dining", amount: 20 });
    const transfer = row({ acct: EVERYDAY, category: "dining", isTransfer: true });
    expect(buildCardPlanReport(facts({ rules: [byCat], rows: [old, refund, transfer] })).broken).toHaveLength(0);
    const hit = row({ acct: EVERYDAY, category: "dining" });
    expect(buildCardPlanReport(facts({ rules: [byCat], rows: [hit] })).broken[0]!.txnIds).toEqual([hit.id]);
    expect(matchesRule({ terms: [], categoryName: null }, hit)).toBe(false);
  });
});

describe("2. retiring accounts", () => {
  it("flags a charge after the date, not one on the date or before", () => {
    const after = row({ acct: OLD, date: "2026-12-12", text: "pet shop" });
    const on = row({ acct: OLD, date: "2026-11-30", text: "gas station" });
    const r = buildCardPlanReport(facts({ rows: [after, on] }));
    expect(r.broken).toHaveLength(1);
    expect(r.broken[0]!.check).toBe("retiring");
    expect(r.broken[0]!.txnIds).toEqual([after.id]);
    const calm = buildCardPlanReport(facts({ rows: [on] }));
    expect(calm.broken).toHaveLength(0);
    expect(of(calm.followed, "retiring")).toHaveLength(1);
  });
  it("names a subscription still paid through an account it should have left", () => {
    const streaming = rule({ ref: "streaming", kind: "merchant_account", label: "Streaming Plus", accountKey: "rewards", terms: ["streaming plus"] });
    const stuck = row({ acct: OLD, date: "2026-12-12", text: "Streaming Plus" });
    const r = buildCardPlanReport(facts({ rules: [streaming], rows: [stuck] }));
    expect(r.broken.map((l) => l.check)).toEqual(["left_account"]);
    expect(r.broken[0]!.txnIds).toEqual([stuck.id]);
    expect(r.broken[0]!.text).toContain("Lakeside Rewards Card ··5678");
    // the wrong-account check leaves that row to the retiring check: one line, not two
    expect(r.broken.filter((l) => l.check === "wrong_account")).toHaveLength(0);
  });
  it("a plan-list entry without an account adds no second line for the same subscription", () => {
    const streaming = rule({ ref: "streaming", kind: "merchant_account", label: "Streaming Plus", accountKey: "rewards", terms: ["streaming plus"] });
    const listed = rule({ ref: "plan-streaming", kind: "plan_recurring", label: "Streaming Plus", terms: ["streaming plus"] });
    const stuck = row({ acct: OLD, date: "2026-12-12", text: "Streaming Plus" });
    expect(of(buildCardPlanReport(facts({ rules: [streaming, listed], rows: [stuck] })).broken, "left_account")).toHaveLength(1);
  });
  it("an account whose date has not come yet is coming up, not broken", () => {
    const r = buildCardPlanReport(facts({ accounts: accounts({ oldcard: { retiringAfter: "2026-12-31" } }), rows: [row({ acct: OLD, date: "2026-12-15" })] }));
    expect(r.broken).toHaveLength(0);
    expect(r.comingUp.map((l) => l.check)).toEqual(["retiring"]);
  });
});

describe("3. periodic credits", () => {
  const dining = rule({ ref: "dining-credit", kind: "credit", label: "Dining credit", accountKey: "rewards", amount: 10, period: "monthly", terms: ["bistro"] });
  it("not used and more than 5 days left: listed, not flagged", () => {
    const r = buildCardPlanReport(facts({ rules: [dining] }));
    expect(of(r.comingUp, "credit")).toHaveLength(1);
    expect(of(r.comingUp, "credit")[0]!.flag).toBe(false);
    expect(findingsOf(r)).toHaveLength(0);
  });
  it("not used with 5 days or fewer left: flagged (a finding)", () => {
    const r = buildCardPlanReport(facts({ today: "2026-12-26", rules: [dining] }));
    expect(r.comingUp[0]!.flag).toBe(true);
    expect(findingsOf(r).map((f) => f.dedupeKey)).toEqual(["card_plan:credit:dining-credit:2026-12-01"]);
    expect(buildCardPlanReport(facts({ today: "2026-12-25", rules: [dining] })).comingUp[0]!.flag).toBe(false);
    expect(buildCardPlanReport(facts({ today: "2026-12-24", rules: [dining] })).comingUp[0]!.flag).toBe(false);
  });
  it("marked used when the matching charge appears in the period", () => {
    const used = row({ acct: REWARDS, text: "Bistro 22", date: "2026-12-03" });
    const r = buildCardPlanReport(facts({ today: "2026-12-28", rules: [dining], rows: [used] }));
    expect(r.comingUp).toHaveLength(0);
    expect(of(r.followed, "credit")[0]!.txnIds).toEqual([used.id]);
    expect(findingsOf(r)).toHaveLength(0);
  });
  it("last month's matching charge does not count for this month; a yearly credit spans the year", () => {
    const lastMonth = row({ acct: REWARDS, text: "Bistro 22", date: "2026-11-29" });
    expect(of(buildCardPlanReport(facts({ rules: [dining], rows: [lastMonth] })).comingUp, "credit")).toHaveLength(1);
    const yearly = rule({ ref: "travel-credit", kind: "credit", label: "Travel credit", accountKey: "rewards", amount: 200, period: "yearly", terms: ["airline"] });
    const early = row({ acct: REWARDS, text: "Airline Co", date: "2026-02-02" });
    expect(of(buildCardPlanReport(facts({ rules: [yearly], rows: [early] })).followed, "credit")).toHaveLength(1);
  });
  it("the household day, not the UTC day, decides the last day: 9:30 pm Dec 31 Central is Jan 1 UTC", () => {
    const now = new Date("2027-01-01T03:30:00Z");
    const today = householdTodayISO(now);
    expect(today).toBe("2026-12-31");
    const r = buildCardPlanReport(facts({ today, rules: [dining] }));
    expect(r.comingUp[0]!.text).toContain("Ends today");
    expect(r.comingUp[0]!.flag).toBe(true);
    // on the UTC date the month would be January's, with 30 days left and no flag
    expect(buildCardPlanReport(facts({ today: "2027-01-01", rules: [dining] })).comingUp[0]!.flag).toBe(false);
  });
});

describe("4. category cap on a card per year", () => {
  const cap = rule({ ref: "grocery-cap", kind: "cap", label: "Grocery rewards cap", accountKey: "rewards", amount: 1000, terms: ["corner grocer"] });
  const spend = (amt: number, date = "2026-06-01") => row({ acct: REWARDS, spend: amt, date });
  it("under 80%: followed, with the running tally and the cap", () => {
    const r = buildCardPlanReport(facts({ rules: [cap], rows: [spend(700)] }));
    expect(of(r.followed, "cap")[0]!.text).toContain("$700 of the $1,000 cap");
    expect(findingsOf(r)).toHaveLength(0);
  });
  it("at 80%: flagged coming up; at 100%: flagged broken", () => {
    const eighty = buildCardPlanReport(facts({ rules: [cap], rows: [spend(800)] }));
    expect(eighty.comingUp[0]!.flag).toBe(true);
    expect(eighty.comingUp[0]!.key).toBe("cap:grocery-cap:2026:80");
    const full = buildCardPlanReport(facts({ rules: [cap], rows: [spend(600), spend(400, "2026-12-01")] }));
    expect(full.broken[0]!.key).toBe("cap:grocery-cap:2026:100");
    expect(full.broken[0]!.txnIds).toHaveLength(2);
    expect(full.comingUp).toHaveLength(0);
  });
  it("counts this year only, and nets a refund", () => {
    const lastYear = row({ acct: REWARDS, spend: 900, date: "2025-12-20" });
    const refund = row({ acct: REWARDS, amount: 150, date: "2026-07-01" });
    const r = buildCardPlanReport(facts({ rules: [cap], rows: [lastYear, spend(900), refund] }));
    expect(of(r.followed, "cap")[0]!.text).toContain("$750 of the");
  });
  it("the percent rounds, it does not drop: just over half a point reads the next whole number, in the text and in figures", () => {
    const r = buildCardPlanReport(facts({ rules: [cap], rows: [spend(509.3)] })); // 50.93%
    const line = of(r.followed, "cap")[0]!;
    expect(line.text).toContain("(51%)");
    expect(line.figures).toMatchObject({ percent: 51 });
    const low = buildCardPlanReport(facts({ rules: [cap], rows: [spend(504.9)] })); // 50.49%
    expect(of(low.followed, "cap")[0]!.figures).toMatchObject({ percent: 50 });
  });
  it("99.6% reads 99 and is not yet at the cap; the thresholds compare the unrounded value", () => {
    const near = buildCardPlanReport(facts({ rules: [cap], rows: [spend(996)] }));
    expect(near.broken).toHaveLength(0);
    expect(near.comingUp[0]!.text).toContain("(99%)");
    const at = buildCardPlanReport(facts({ rules: [cap], rows: [spend(1000)] }));
    expect(at.broken[0]!.text).toContain("(100%)");
    // 79.6% rounds to 80 but is below the warning line: still followed.
    const under = buildCardPlanReport(facts({ rules: [cap], rows: [spend(796)] }));
    expect(under.comingUp).toHaveLength(0);
    expect(of(under.followed, "cap")[0]!.text).toContain("(80%)");
  });
});

describe("5. a recurring charge not on the plan list", () => {
  const monthly = (text: string, amt: number) => [row({ text, spend: amt, date: "2026-10-12" }), row({ text, spend: amt, date: "2026-11-12" }), row({ text, spend: amt, date: "2026-12-12" })];
  const plan = rule({ ref: "plan-music", kind: "plan_recurring", label: "Music Hub", terms: ["music hub"] });
  it("flags a steady monthly charge nobody planned, naming its rows", () => {
    const rows = monthly("Garden Box", 14);
    const r = buildCardPlanReport(facts({ rules: [plan], rows }));
    expect(of(r.broken, "recurring")).toHaveLength(1);
    expect(r.broken[0]!.txnIds).toEqual([rows[1]!.id, rows[2]!.id]);
  });
  it("a charge on the plan list is not flagged, and a one-off is not recurring", () => {
    expect(of(buildCardPlanReport(facts({ rules: [plan], rows: monthly("Music Hub", 11) })).broken, "recurring")).toHaveLength(0);
    expect(of(buildCardPlanReport(facts({ rules: [plan], rows: [row({ text: "Garden Box", spend: 14, date: "2026-12-12" })] })).broken, "recurring")).toHaveLength(0);
  });
  it("while repeat_unplanned speaks for the same merchant, the card-plan finding is not filed too (the report still lists it)", () => {
    const rows = monthly("Garden Box", 14);
    const f = facts({ rules: [plan], rows });
    const mine = findingsOf(buildCardPlanReport(f)).filter((x) => x.dedupeKey.startsWith("card_plan:recurring:"));
    expect(mine).toHaveLength(1);
    const hash = mine[0]!.dedupeKey.slice("card_plan:recurring:".length);
    const repeat = { kind: "repeat_unplanned" as const, dedupeKey: `repeat_unplanned:${hash}`, severity: "watch" as const, confidence: "estimate" as const, payload: {} };
    expect(dropSharedRecurring([repeat, ...mine])).toEqual([repeat]);
    expect(dropSharedRecurring(mine, [`repeat_unplanned:${hash}`])).toEqual([]);
    expect(dropSharedRecurring(mine)).toEqual(mine);
    expect(buildCardPlanReport(f).broken.some((l) => l.check === "recurring")).toBe(true);
  });
  it("with no plan list the check does not run (nothing to compare to)", () => {
    expect(of(buildCardPlanReport(facts({ rules: [], rows: monthly("Garden Box", 14) })).broken, "recurring")).toHaveLength(0);
  });
});

describe("6. interest on any card", () => {
  it("flags an interest charge on a card, with its row", () => {
    const i = row({ acct: REWARDS, spend: 18.4, text: "Purchase Interest Charge", date: "2026-12-18" });
    const r = buildCardPlanReport(facts({ rows: [i] }));
    expect(r.broken.map((l) => l.check)).toEqual(["interest"]);
    expect(r.broken[0]!.txnIds).toEqual([i.id]);
    expect(findingsOf(r)[0]!.dedupeKey).toBe(`card_plan:interest:${i.id}`);
  });
  it("flags by the bank's own interest category; ignores a non-card account and an old charge", () => {
    expect(buildCardPlanReport(facts({ rows: [row({ acct: REWARDS, text: "monthly charge", interestHint: true })] })).broken).toHaveLength(1);
    expect(buildCardPlanReport(facts({ rows: [row({ acct: EVERYDAY, text: "interest charge" })] })).broken).toHaveLength(0);
    const r = buildCardPlanReport(facts({ rows: [row({ acct: REWARDS, text: "interest charge", date: "2026-11-01" })] }));
    expect(r.broken).toHaveLength(0);
    expect(of(r.followed, "interest")).toHaveLength(1);
  });
});

describe("7. expected postings", () => {
  const payoff = rule({ ref: "payoff", kind: "expected_posting", label: "Payoff to the old card", accountKey: "oldcard", amount: 500, dueDate: "2026-12-22", fromDate: "2026-12-15" });
  it("matched when the payment arrives within a dollar", () => {
    const pay = row({ acct: OLD, amount: 500.4, date: "2026-12-18", isTransfer: true });
    const r = buildCardPlanReport(facts({ rules: [payoff], rows: [pay] }));
    expect(of(r.followed, "posting").map((l) => l.txnIds)).toEqual([[pay.id]]);
    expect(r.broken).toHaveLength(0);
  });
  it("coming up before its date, overdue after", () => {
    expect(of(buildCardPlanReport(facts({ rules: [payoff] })).comingUp, "posting")).toHaveLength(1);
    const late = buildCardPlanReport(facts({ today: "2026-12-23", rules: [payoff] }));
    expect(late.broken.map((l) => l.check)).toEqual(["posting"]);
    expect(findingsOf(late)[0]!.dedupeKey).toBe("card_plan:posting:payoff");
  });
  it("a payment of the wrong size, before the window, or on another account does not match", () => {
    const wrong = [row({ acct: OLD, amount: 450, date: "2026-12-18" }), row({ acct: OLD, amount: 500, date: "2026-12-10" }), row({ acct: REWARDS, amount: 500, date: "2026-12-18" })];
    expect(buildCardPlanReport(facts({ today: "2026-12-23", rules: [payoff], rows: wrong })).broken).toHaveLength(1);
  });
});

describe("a rule whose account is not linked", () => {
  it("says so in one line and never reports it as followed", () => {
    const rules = [
      rule({ ref: "ghost-credit", kind: "credit", label: "Ghost credit", accountKey: "ghost", amount: 10, period: "monthly", terms: ["bistro"] }),
      rule({ ref: "ghost-cap", kind: "cap", label: "Ghost cap", accountKey: "ghost", amount: 500, terms: ["x"] }),
      rule({ ref: "ghost-pay", kind: "expected_posting", label: "Ghost payoff", accountKey: "ghost", amount: 50, dueDate: "2026-12-10" }),
      rule({ ref: "ghost-groceries", kind: "merchant_account", label: "Ghost groceries", accountKey: "ghost", terms: ["corner grocer"] }),
    ];
    const r = buildCardPlanReport(facts({ rules, rows: [row({ acct: REWARDS })] }));
    expect(r.cannotSee.map((l) => l.text).sort()).toEqual([

      "Ghost groceries: Ghost Card ··0000 is not linked: cannot see.",
      "Ghost credit: Ghost Card ··0000 is not linked: cannot see.",
      "Ghost cap: Ghost Card ··0000 is not linked: cannot see.",
      "Ghost payoff: Ghost Card ··0000 is not linked: cannot see.",
    ].sort());
    expect(r.followed.filter((l) => l.ruleRef?.startsWith("ghost"))).toHaveLength(0);
    expect(r.broken.filter((l) => l.check !== "wrong_account")).toHaveLength(0);
    expect(findingsOf(r).filter((f) => f.dedupeKey.includes("not_linked"))).toHaveLength(0);
  });

  it("(Polish Q2) every not-linked line carries the plan account's key and label and the rule's own label", () => {
    const rules = [
      rule({ ref: "ghost-credit", kind: "credit", label: "Ghost credit", accountKey: "ghost", amount: 10, period: "monthly", terms: ["bistro"] }),
      rule({ ref: "ghost-cap", kind: "cap", label: "Ghost cap", accountKey: "ghost", amount: 500, terms: ["x"] }),
      rule({ ref: "ghost-groceries", kind: "merchant_account", label: "Ghost groceries", accountKey: "ghost", terms: ["corner grocer"] }),
    ];
    const r = buildCardPlanReport(facts({ rules, rows: [row({ acct: REWARDS })] }));
    expect(r.cannotSee).toHaveLength(3);
    for (const l of r.cannotSee) {
      expect(l.check).toBe("not_linked");
      expect(l.accountKey).toBe("ghost");
      expect(l.accountLabel).toBe("Ghost Card ··0000");
    }
    expect(r.cannotSee.map((l) => l.ruleLabel).sort()).toEqual(["Ghost cap", "Ghost credit", "Ghost groceries"]);
    // The per-line words and the findings are as they were.
    expect(r.cannotSee.every((l) => l.text === `${l.ruleLabel}: Ghost Card ··0000 is not linked: cannot see.`)).toBe(true);
    expect(findingsOf(r).filter((f) => f.dedupeKey.includes("not_linked"))).toHaveLength(0);
  });
});

describe("findings, de-duplication and the daily gate", () => {
  const bad = row({ acct: EVERYDAY });
  const groceries = rule({ ref: "groceries", kind: "merchant_account", label: "Corner Grocer", accountKey: "rewards", terms: ["corner grocer"] });
  it("two runs on one household day make the same keys; severities are valid; the payload names the rows and a summary", () => {
    const f = facts({ rules: [groceries], rows: [bad] });
    const a = findingsOf(buildCardPlanReport(f));
    const b = findingsOf(buildCardPlanReport(f));
    expect(a.map((x) => x.dedupeKey)).toEqual(b.map((x) => x.dedupeKey));
    expect(new Set(a.map((x) => x.dedupeKey)).size).toBe(a.length);
    expect(a[0]!.kind).toBe("card_plan");
    const p = a[0]!.payload as { summary: string; facts: { txnIds: string[] } };
    expect(p.facts.txnIds).toEqual([bad.id]);
    expect(p.summary).toBe(buildCardPlanReport(f).broken[0]!.text);
  });
  it("the check is skipped with no rules, and when today's look is already made; otherwise it runs", () => {
    const f = facts({ rules: [groceries], rows: [bad] });
    expect(detectCardPlan(calmFacts({ cardPlan: { ...f, rules: [] } }))).toEqual({ skipped: "the household has no card-plan rules" });
    expect(detectCardPlan(calmFacts())).toEqual({ skipped: "the household has no card-plan rules" });
    expect(detectCardPlan(calmFacts({ cardPlan: { ...f, doneToday: true } }))).toEqual({ skipped: "today's card-plan look is already made" });
    expect(Array.isArray(detectCardPlan(calmFacts({ cardPlan: f })))).toBe(true);
  });
  it("every line is fixed wording: the plain-text report has the four headings and one line per item", () => {
    const f = facts({ rules: [groceries], rows: [bad, row({ acct: REWARDS })] });
    const t = renderCardPlanText(buildCardPlanReport(f));
    expect(t.split("\n").filter((l) => /^[A-Z][a-z ]+$/.test(l) || l.startsWith("Card plan"))).toEqual(["Card plan, Dec 20", "Broken", "Coming up", "Followed", "Cannot see"]);
  });
  it("does not double the debt feed's own interest check (it reads a different source) and never imports the bank or a model", () => {
    expect(typeof detectFeesInterest).toBe("function");
    const here = path.dirname(fileURLToPath(import.meta.url));
    for (const f of ["checks.ts", "detector.ts", "load.ts", "rulesIo.ts"]) {
      const text = readFileSync(path.join(here, "../monitor/cardPlan", f), "utf8");
      expect(text, f).not.toMatch(/from\s+["'][^"']*\/plaid["']|lib\/plaid|plaidSync|sendSms|anthropic|openai|ai\/|fetch\(/i);
    }
  });
});

describe("exact-match terms (a term starting with =)", () => {
  const ringRows = () => [row({ text: "Zib", acct: EVERYDAY, spend: 7.5 }), row({ text: "Zibber Co", acct: EVERYDAY, spend: 7.5 })];
  it("=zib matches the whole description only; substring terms behave as before", () => {
    const [ring, catering] = ringRows();
    const exact = { terms: ["=zib"], categoryName: null };
    expect(matchesRule(exact, ring!)).toBe(true);
    expect(matchesRule(exact, catering!)).toBe(false);
    expect(matchesRule({ terms: ["zib"], categoryName: null }, catering!)).toBe(true);
    expect(matchesRule({ terms: ["= zib "], categoryName: null }, ring!)).toBe(true);
  });
  it("a bare = matches nothing", () => {
    const [ring] = ringRows();
    expect(matchesRule({ terms: ["="], categoryName: null }, ring!)).toBe(false);
    expect(matchesRule({ terms: ["=  "], categoryName: null }, row({ text: "" }))).toBe(false);
  });
  it("merchant_account: only the exact merchant on the wrong account is flagged", () => {
    const r1 = rule({ ref: "zib", kind: "merchant_account", label: "Zib", accountKey: "rewards", terms: ["=zib"] });
    const rep = buildCardPlanReport(facts({ rules: [r1], rows: ringRows() }));
    expect(of(rep.broken, "wrong_account")).toHaveLength(1);
    expect(of(rep.broken, "wrong_account")[0]!.figures).toMatchObject({ count: 1 });
  });
  it("plan_recurring: the named charge is not flagged, a different one containing the word still is", () => {
    const plan = rule({ ref: "plan-zib", kind: "plan_recurring", label: "Zib", terms: ["=zib"] });
    const monthly = (text: string) => ["2026-10-12", "2026-11-12", "2026-12-12"].map((date) => row({ text, spend: 9, date }));
    expect(of(buildCardPlanReport(facts({ rules: [plan], rows: monthly("Zib") })).broken, "recurring")).toHaveLength(0);
    expect(of(buildCardPlanReport(facts({ rules: [plan], rows: monthly("Zibber Co") })).broken, "recurring")).toHaveLength(1);
  });
  it("credit and cap rules honour it", () => {
    const credit = rule({ ref: "c", kind: "credit", label: "Zib credit", accountKey: "rewards", amount: 10, period: "monthly", terms: ["=zib"] });
    const used = buildCardPlanReport(facts({ today: "2026-12-28", rules: [credit], rows: [row({ acct: REWARDS, text: "Zib", date: "2026-12-03" })] }));
    expect(of(used.followed, "credit")).toHaveLength(1);
    const notUsed = buildCardPlanReport(facts({ today: "2026-12-28", rules: [credit], rows: [row({ acct: REWARDS, text: "Zibber Co", date: "2026-12-03" })] }));
    expect(of(notUsed.followed, "credit")).toHaveLength(0);
    const cap = rule({ ref: "k", kind: "cap", label: "Zib cap", accountKey: "rewards", amount: 90, terms: ["=zib"] });
    const rows = [row({ acct: REWARDS, text: "Zib", spend: 37, date: "2026-06-01" }), row({ acct: REWARDS, text: "Zibber Co", spend: 411, date: "2026-06-02" })];
    expect(of(buildCardPlanReport(facts({ rules: [cap], rows })).followed, "cap")[0]!.text).toContain("$37 of the $90 cap");
  });
});

describe("a rule judges no row dated before its fromDate", () => {
  const mk = (fromDate: string | null) => rule({ ref: "groceries", kind: "merchant_account", label: "Corner Grocer", accountKey: "rewards", terms: ["corner grocer"], fromDate });
  it("wrong account: the day before raises nothing; on the date and after it raises the line", () => {
    const before = row({ acct: EVERYDAY, date: "2026-12-09" });
    expect(of(buildCardPlanReport(facts({ rules: [mk("2026-12-10")], rows: [before] })).broken, "wrong_account")).toHaveLength(0);
    const on = row({ acct: EVERYDAY, date: "2026-12-10" });
    expect(of(buildCardPlanReport(facts({ rules: [mk("2026-12-10")], rows: [on] })).broken, "wrong_account")).toHaveLength(1);
    const after = row({ acct: EVERYDAY, date: "2026-12-11" });
    expect(of(buildCardPlanReport(facts({ rules: [mk("2026-12-10")], rows: [after, before] })).broken, "wrong_account")[0]!.txnIds).toEqual([after.id]);
  });
  it("a right-account charge before fromDate is not counted as planned", () => {
    const before = row({ acct: REWARDS, date: "2026-12-09" });
    expect(of(buildCardPlanReport(facts({ rules: [mk("2026-12-10")], rows: [before] })).followed, "wrong_account")).toHaveLength(0);
    const on = row({ acct: REWARDS, date: "2026-12-10" });
    expect(of(buildCardPlanReport(facts({ rules: [mk("2026-12-10")], rows: [before, on] })).followed, "wrong_account")[0]!.txnIds).toEqual([on.id]);
  });
  it("null fromDate is unchanged", () => {
    const old = row({ acct: EVERYDAY, date: "2026-12-09" });
    expect(of(buildCardPlanReport(facts({ rules: [mk(null)], rows: [old] })).broken, "wrong_account")).toHaveLength(1);
  });
  it("left_account: a charge before the rule's fromDate is not its hit and falls to the new-charges line", () => {
    const rl = rule({ ref: "zib-late", kind: "merchant_account", label: "Corner Grocer", accountKey: "rewards", terms: ["corner grocer"], fromDate: "2026-12-12" });
    const early = row({ acct: OLD, date: "2026-12-10" });
    const rep = buildCardPlanReport(facts({ rules: [rl], rows: [early] }));
    expect(of(rep.broken, "left_account")).toHaveLength(0);
    expect(of(rep.broken, "retiring")).toHaveLength(1);
    const late = row({ acct: OLD, date: "2026-12-13" });
    expect(of(buildCardPlanReport(facts({ rules: [rl], rows: [late] })).broken, "left_account")).toHaveLength(1);
  });
});

describe("review fixes", () => {
  const monthly = (text: string, amt: number, over: Partial<PlanRow> = {}) => ["2026-10-12", "2026-11-12", "2026-12-12"].map((date) => row({ text, spend: amt, date, ...over }));
  const planRule = rule({ ref: "plan-music", kind: "plan_recurring", label: "Music Hub", terms: ["music hub"] });

  it("3. a quiet retiring account says what was checked: the last 14 days", () => {
    const r = buildCardPlanReport(facts({ rows: [] }));
    expect(of(r.followed, "retiring")[0]!.text).toBe("Pine Old Card ··9012: nothing new in the last 14 days.");
  });

  it("4. a credit rule with no merchant or category raises no line at all, and a posted credit no longer counts as its use", () => {
    const bare = rule({ ref: "bare", kind: "credit", label: "Bare credit", accountKey: "rewards", amount: 10, period: "monthly" });
    const bareGhost = rule({ ref: "bare-ghost", kind: "credit", label: "Bare ghost", accountKey: "ghost", amount: 10, period: "monthly", terms: [] });
    const r = buildCardPlanReport(facts({ today: "2026-12-28", rules: [bare, bareGhost], rows: [row({ acct: REWARDS, amount: 10, date: "2026-12-03", text: "statement credit" })] }));
    expect([...r.followed, ...r.broken, ...r.comingUp, ...r.cannotSee].filter((l) => l.check === "credit" || l.check === "not_linked")).toHaveLength(0);
  });

  it("5. a posting whose look-back starts before the loaded rows raises no line; inside them it is judged as before", () => {
    const payoff = rule({ ref: "payoff", kind: "expected_posting", label: "Payoff", accountKey: "oldcard", amount: 500, dueDate: "2026-12-22", fromDate: "2026-12-01" });
    expect(buildCardPlanReport(facts({ today: "2026-12-23", rowsFrom: "2026-12-02", rules: [payoff] })).broken).toHaveLength(0);
    expect(buildCardPlanReport(facts({ today: "2026-12-23", rowsFrom: "2026-12-01", rules: [payoff] })).broken).toHaveLength(1);
    const noFrom = rule({ ref: "p2", kind: "expected_posting", label: "P2", accountKey: "oldcard", amount: 500, dueDate: "2026-12-22" }); // dueDate - 30 = 11-22
    expect(buildCardPlanReport(facts({ today: "2026-12-23", rowsFrom: "2026-12-01", rules: [noFrom] })).broken).toHaveLength(0);
  });

  it("6a. a charge the household already plans (by name, by matched row or by its category's item) is not 'not on the plan'", () => {
    const rows = monthly("Garden Box", 14);
    const base = facts({ rules: [planRule], rows });
    expect(of(buildCardPlanReport(base).broken, "recurring")).toHaveLength(1);
    const withPlanned = (planned: NonNullable<CardPlanFacts["planned"]>) => of(buildCardPlanReport({ ...base, planned }).broken, "recurring");
    expect(withPlanned({ signatures: [rows[0]!.signature], txnIds: [], items: [] })).toHaveLength(0);
    expect(withPlanned({ signatures: [], txnIds: [rows[1]!.id], items: [] })).toHaveLength(0);
    const cat = monthly("Garden Box", 14, { categoryId: "cat-garden" });
    expect(of(buildCardPlanReport({ ...base, rows: cat, planned: { signatures: [], txnIds: [], items: [{ categoryId: "cat-garden", amount: 15 }] } }).broken, "recurring")).toHaveLength(0);
    expect(withPlanned({ signatures: ["something else"], txnIds: [], items: [] })).toHaveLength(1);
  });

  it("6b. the line does not say 'new', and the repeat_unplanned dedupe still works", () => {
    const f = facts({ rules: [planRule], rows: monthly("Garden Box", 14) });
    const line = of(buildCardPlanReport(f).broken, "recurring")[0]!;
    expect(line.text).toBe("A recurring charge, $14 on Dec 12, is not on the plan.");
    expect(line.text).not.toMatch(/\bnew\b/i);
    const mine = findingsOf(buildCardPlanReport(f));
    const hash = mine[0]!.dedupeKey.slice("card_plan:recurring:".length);
    const repeat = { kind: "repeat_unplanned" as const, dedupeKey: `repeat_unplanned:${hash}`, severity: "watch" as const, confidence: "estimate" as const, payload: {} };
    expect(dropSharedRecurring([repeat, ...mine])).toEqual([repeat]);
  });

  it("8. one interest charge raises one finding: a fees_interest finding for the same day and amount drops the card-plan one; another amount or day does not", () => {
    const i = row({ acct: REWARDS, spend: 18.4, text: "Purchase Interest Charge", date: "2026-12-18" });
    const mine = findingsOf(buildCardPlanReport(facts({ rows: [i] })));
    expect(mine).toHaveLength(1);
    const fee = (date: string, interest: number) => ({ kind: "fees_interest" as const, dedupeKey: `fees_interest:d:${date}:interest`, severity: "info" as const, confidence: "confirmed" as const, payload: { summary: "x", facts: { date, interest } } });
    expect(dropSharedInterest([fee("2026-12-18", 18.4), ...mine]).map((f) => f.kind)).toEqual(["fees_interest"]);
    expect(dropSharedInterest([fee("2026-12-17", 18.4), ...mine])).toHaveLength(2);
    expect(dropSharedInterest([fee("2026-12-18", 9), ...mine])).toHaveLength(2);
    expect(dropSharedInterest(mine)).toEqual(mine);
    // the report line itself stays
    expect(of(buildCardPlanReport(facts({ rows: [i] })).broken, "interest")).toHaveLength(1);
  });

  it("9. with no rules, open card-plan findings make the check run and find nothing (so they close); with none open it stays skipped", () => {
    const f = facts({ rules: [] });
    const openMine = { hasBaselines: true, historyMonths: 6, firstDate: "2026-01-01", merchants: {}, categories: {}, lines: {}, yearly: [], openKeys: ["card_plan:wrong:groceries"], debtPostings: [], debtFeedExists: false };
    expect(detectCardPlan(calmFacts({ cardPlan: f, learned: openMine }))).toEqual([]);
    expect(detectCardPlan(calmFacts({ cardPlan: f, learned: { ...openMine, openKeys: ["repeat_unplanned:abc"] } }))).toEqual({ skipped: "the household has no card-plan rules" });
    expect(detectCardPlan(calmFacts({ cardPlan: f }))).toEqual({ skipped: "the household has no card-plan rules" });
    expect(detectCardPlan(calmFacts({ cardPlan: null, learned: openMine }))).toEqual({ skipped: "the household has no card-plan rules" });
  });
});
