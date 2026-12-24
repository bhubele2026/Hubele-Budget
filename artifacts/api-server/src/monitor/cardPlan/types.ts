import type { GibMark, GibMoney, GibPeriod } from "@workspace/avalanche-core";

// (Watch: card plan) What the card-plan checks read. Every figure is a stored row's; every rule is a household row
// (`card_plan_rules`, `card_plan_accounts`). Nothing here names a merchant, a card or a figure.

export type RuleKind = "merchant_account" | "credit" | "cap" | "plan_recurring" | "expected_posting" | "earn" | "perk" | "stated_reward";

export interface PlanAccountFacts {
  key: string;
  label: string;
  retiringAfter: string | null;
  /** True when at least one linked account in the app matches the rule's last digits (and name part). */
  linked: boolean;
  /** `plaid_accounts.account_id` of each linked account that matched. */
  plaidAccountIds: string[];
  /** (Get it back) The yearly fee and how the card pays back. Absent = none stored. */
  isCard?: boolean;
  annualFee?: number | null;
  feeMonth?: number | null;
  feeDay?: number | null;
  rewardKind?: "cash" | "points" | null;
  pointValue?: number | null;
  feeFrom?: string | null;
  /** Lower-cased words on the card's own fee charge rows. */
  feeTerms?: string[];
}

export interface PlanRuleFacts {
  ref: string;
  kind: RuleKind;
  label: string;
  accountKey: string | null;
  /** Lower-cased words a row's description must contain (any one). A word starting with "=" matches only when the whole description equals the rest. */
  terms: string[];
  /** Lower-cased category name a row must be filed under (alternative to `terms`). */
  categoryName: string | null;
  /** Dollars. */
  amount: number | null;
  period: GibPeriod | null;
  dueDate: string | null;
  /** A row dated before this is not judged by merchant_account / left_account checks; expected_posting starts looking here. Null = no start. */
  fromDate: string | null;
  /** (Get it back) Words on the money-back row; enrolment, how to use it, the reward rate and the uses per period. */
  creditTerms?: string[];
  needsEnroll?: boolean;
  how?: string | null;
  rate?: number | null;
  count?: number | null;
  savedOn?: string | null;
}

/** One posted row of a linked account, as the checks read it. `amount` is signed dollars: a charge is negative. */
export interface PlanRow {
  id: string;
  date: string;
  amount: number;
  plaidAccountId: string | null;
  /** The plan account this row is on, when one of the plan's accounts matched it. */
  accountKey: string | null;
  /** The account's name as the app shows it, for a line that names where a row landed. */
  accountLabel: string;
  /** Lower-cased description. */
  text: string;
  /** `merchantSignature(description)`. */
  signature: string;
  /** Lower-cased category name, when filed. */
  category: string | null;
  /** The category's id, when filed. */
  categoryId: string | null;
  isTransfer: boolean;
  /** True when the row's own bank category says interest charged. */
  interestHint: boolean;
  /** (Get it back) What the row did on a card, its card-signed cents (a charge positive), and whether a reward skips it. Absent: read from `amount`. */
  money?: GibMoney;
  cardCents?: number;
  noReward?: boolean;
  refundLinked?: boolean;
}

export interface CardPlanFacts {
  /** The household's day. */
  today: string;
  accounts: PlanAccountFacts[];
  rules: PlanRuleFacts[];
  rows: PlanRow[];
  /** Uses of a credit or perk marked by hand. */
  marks?: GibMark[];
  /** True when the rows or the marks were cut at their cap. */
  rowsCut?: boolean;
  /** Linked credit-card accounts (`account_id`), for the interest check. */
  cardAccountIds: string[];
  /** The first day the loaded rows reach back to. A look-back that starts earlier cannot be judged. Absent = no limit known. */
  rowsFrom?: string;
  /** What the household's plan already covers (the same facts `repeat_unplanned` reads), so a planned charge is never "not on the plan". */
  planned?: { signatures: string[]; txnIds: string[]; items: Array<{ categoryId: string; amount: number }> };
  /** True when today's card-plan look is already made (the Watch runs it once per household day). */
  doneToday?: boolean;
}

export type LineCheck =
  | "wrong_account"
  | "retiring"
  | "left_account"
  | "credit"
  | "cap"
  | "recurring"
  | "interest"
  | "posting"
  | "not_linked"
  | "fee"
  | "perk";

export interface PlanLine {
  check: LineCheck;
  /** Stable per thing: the finding's dedupe key is `card_plan:<key>`. */
  key: string;
  text: string;
  ruleRef: string | null;
  /** The rows behind the line (up to the cap), so it can open them. */
  txnIds: string[];
  /** A flag raises a finding (a broken line always does; a coming-up line only when it is a flag). */
  flag: boolean;
  severity: "info" | "watch" | "high";
  /** The figures a flag carries (cents-free dollars). */
  figures?: Record<string, number | string>;
  /** A not-linked line: the plan account it is about (its key and label) and the rule's own label (null for a retiring account). */
  accountKey?: string | null;
  accountLabel?: string | null;
  ruleLabel?: string | null;
}

export interface CardPlanReport {
  date: string;
  followed: PlanLine[];
  broken: PlanLine[];
  comingUp: PlanLine[];
  cannotSee: PlanLine[];
}
