// (Watch W6) What the Brain section decides about its own rows. Nothing here reads a figure: the server's sentences are
// shown as they are, and what a member typed is only ever handed to React as text.

export const COLLAPSED_ROWS = 8;
export const MAX_STATEMENT = 240;

export const TOPIC_TITLES: Record<string, string> = {
  people: "People",
  income: "Income",
  bills: "Bills",
  spending: "Spending",
  stores: "Stores",
  habits: "Habits",
  debts: "Debts",
  savings: "Savings and cash",
  goals: "Goals",
  rules: "Rules and decisions",
  other: "Other",
};

/** The rows a topic shows: all of them, or the first eight with a "Show all" for the rest. */
export function visibleRows<T>(rows: readonly T[], expanded: boolean): { shown: T[]; hidden: number } {
  if (expanded || rows.length <= COLLAPSED_ROWS) return { shown: [...rows], hidden: 0 };
  return { shown: rows.slice(0, COLLAPSED_ROWS), hidden: rows.length - COLLAPSED_ROWS };
}

export type AboutKind = "none" | "store" | "category" | "bill" | "debt";

export const ABOUT_OPTIONS: Array<{ value: AboutKind; label: string }> = [
  { value: "none", label: "Nothing in particular" },
  { value: "store", label: "A store" },
  { value: "category", label: "A category" },
  { value: "bill", label: "A bill" },
  { value: "debt", label: "A debt" },
];

/** "Never flag this" can only be set for a store or a category. */
export const canNeverFlag = (about: AboutKind): boolean => about === "store" || about === "category";

/** The words after "Added by": the first name when the server could read it. */
export const whoWords = (authorName: string | null): string => (authorName && authorName.trim() !== "" ? authorName : "a member");

/** The server's own message for a refused write, when it sent one. */
export function errorWords(err: unknown): string {
  const e = err as { data?: { error?: unknown }; message?: unknown } | null;
  const m = e?.data?.error;
  return typeof m === "string" && m !== "" ? m : "That did not go through. Try again.";
}

/** The order the folded topics read in; a topic not named here follows them, in the order the server sent. */
export const TOPIC_ORDER = ["people", "income", "bills", "spending", "stores", "habits", "debts", "savings", "goals", "other"] as const;
export const topicRank = (topic: string): number => {
  const i = (TOPIC_ORDER as readonly string[]).indexOf(topic);
  return i === -1 ? TOPIC_ORDER.length : i;
};
