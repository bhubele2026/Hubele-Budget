// (Watch W6) The Brain's vocabulary. A fact is a short plain sentence COMPOSED BY CODE from figures that a page's own
// function produced; nothing here calls a model, a bank or the clock. Money is integer cents everywhere in `data`.

export const TOPICS = ["people", "income", "bills", "spending", "stores", "habits", "debts", "savings", "goals", "rules", "other"] as const;
export type Topic = (typeof TOPICS)[number];
export type Origin = "learned" | "taught" | "decision";

export const MAX_STATEMENT = 240;
export const MAX_TAUGHT_FACTS = 200;
/** A learned fact whose key figure moves by this fraction or more is closed and rewritten. */
export const MATERIAL_CHANGE = 0.1;

/** What a derivation returns. `keyFigure` (cents) drives the 10% rule; `shape` changes only when the sentence changes in kind. */
export interface Fact {
  key: string;
  topic: Topic;
  statement: string;
  keyFigure: number | null;
  shape: string;
  data: Record<string, unknown>;
}

export interface WeekSpend {
  start: string;
  end: string;
  /** The week had spending in it at all (a week before the household tracked anything is not a week of history). */
  present: boolean;
  totalCents: number;
  charges: number;
  byCategory: Record<string, number>;
  /** Sunday..Saturday, cents. */
  dow: number[];
}

export interface IncomeItemData {
  id: string;
  name: string;
  frequency: string;
  plannedCents: number;
  /** Matched deposits, newest first: { date, cents }. */
  deposits: Array<{ date: string; cents: number }>;
}

export interface BillData {
  id: string;
  name: string;
  kind: string;
  monthlyCents: number;
  dayOfMonth: number | null;
}

export interface DebtData {
  id: string;
  name: string;
  /** The balance the Debt page shows (netted for pending payments, the bank's figure for a linked card), cents. */
  balanceCents: number;
  /** APR as a fraction. */
  apr: number;
  active: boolean;
}

/** Everything the learner reads, loaded once. A piece that could not be read is null: its facts are then absent. */
export interface BrainData {
  householdId: string;
  todayISO: string;
  /** Pieces that could not be read this time: while any failed, the learner closes no fact (absence is not evidence). */
  failed: string[];
  members: { count: number; firstNames: string[] | null };
  income: { monthlyCents: number | null; items: IncomeItemData[] } | null;
  bills: { monthlyCents: number; rows: BillData[] } | null;
  weekly: { amountCents: number | null; valid: boolean; lines: Array<{ categoryId: string; name: string; cents: number }> } | null;
  /** The last full weeks (up to 8), oldest first. */
  weeks: WeekSpend[];
  stores: { daysCovered: number; rows: Array<{ name: string; signature: string; cents: number; visits: number }> } | null;
  repeats: { merchants: Array<{ hash: string; cents: number }> } | null;
  debts: {
    rows: DebtData[];
    totalCents: number;
    payoffPct: number | null;
    target: { id: string; name: string } | null;
    plan: { monthlyExtraCents: number; debtFreeMonth: string | null; interestLeftCents: number | null; planMonthlyCents: number | null; paidMtdCents: number | null } | null;
  } | null;
  cash: { cushionCents: number | null; lows: Array<{ month: string; lowCents: number; dayOfMonth: number; days: number }> } | null;
  savings: { name: string; heldCents: number; perPaycheckCents: number } | null;
  cards: { days: number; rows: Array<{ debtId: string; name: string; cents: number }> } | null;
  /** Last full months, oldest first, only months wholly inside the tracked window. */
  months: Array<{ month: string; totalCents: number }>;
}

/** A fact as the API and the exports hand it out. */
export interface FactView {
  id: string;
  /** A learned fact's stable key; null for what a member told H2. */
  key: string | null;
  origin: Origin;
  topic: Topic;
  statement: string;
  data: Record<string, unknown>;
  pinned: boolean;
  authorUserId: string | null;
  since: string;
  updatedAt: string;
  previous: { statement: string; until: string } | null;
}
