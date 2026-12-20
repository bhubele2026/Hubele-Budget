import {
  getAmexNeedsYouRows,
  getBankingFlowRows,
  getBankingPlannedRows,
  getBudgetLayerLines,
  getBudgetMonthRows,
  getBudgetPictureDayRows,
  getGetAmexNeedsYouRowsQueryKey,
  getGetBankingFlowRowsQueryKey,
  getGetBankingPlannedRowsQueryKey,
  getGetBudgetLayerLinesQueryKey,
  getGetBudgetMonthRowsQueryKey,
  getGetBudgetPictureDayRowsQueryKey,
  type GetBudgetLayerLinesLayer,
} from "@workspace/api-client-react/features";
import type { DetailsAnswer, DetailsPiece, RowsSource } from "./types";

/**
 * ⭐ (click-in 2) ROWS SOURCES FOR THE BUDGET, BANKING AND CARDS PAGES. Each is data (`types.ts`): a title, a noun, and a query
 * whose answer is `{ total, count, capped, rows }` (or, for a plan or balance figure, labelled `pieces`). The numbers come from
 * the owning function on the server (see lib/*Rows.ts there); nothing here adds a figure up except `piecesSource`, which lists
 * parts the page already holds and states their sum.
 */
const MIN = 60_000;
const CACHE = { staleTime: MIN, gcTime: 10 * MIN } as const;

export const money2 = (cents: number): string => (cents / 100).toFixed(2);
const toCents = (v: string | number | null | undefined): number => Math.round((Number(v) || 0) * 100);
export const noun = (one: string, many?: string) => ({ one, many: many ?? `${one}s` });

// ── Budget: the rows filed on a figure's lines this month ──

export interface BudgetRowsInput {
  /** YYYY-MM-01 */
  monthStart: string;
  /** One line, or a group's lines; or `scope` for every expense / income line. */
  categoryIds?: readonly string[];
  scope?: "expenses" | "income";
  title: string;
  noun?: { one: string; many: string };
  empty?: string;
  /** -1 for money spent, 1 for money in. */
  rowSign?: 1 | -1;
  expectedCount?: number;
  back?: RowsSource;
  /** (card paid) The payments to a linked card the Budget left out of its line, not the charges it counted. */
  cardPaid?: boolean;
}

/** "Paid $120": the words the app already uses for a paid debt (Bills' "Paid $X" chip), whole dollars. */
export const paidWords = (v: string | number | null | undefined): string => `Paid $${Math.round(toCents(v) / 100).toLocaleString("en-US")}`;

export function budgetRowsSource(input: BudgetRowsInput): RowsSource {
  const params = {
    ...(input.scope ? { scope: input.scope } : { categoryIds: (input.categoryIds ?? []).join(",") }),
    ...(input.cardPaid ? { cardPaid: "1" as const } : {}),
  };
  return {
    id: `budget-rows:${input.monthStart}:${JSON.stringify(params)}`,
    title: input.title,
    noun: input.noun ?? noun("charge"),
    empty: input.empty ?? "Nothing filed here this month.",
    rowSign: input.rowSign ?? -1,
    ...(input.expectedCount != null ? { expectedCount: input.expectedCount } : {}),
    ...(input.back ? { back: input.back } : {}),
    query: {
      queryKey: getGetBudgetMonthRowsQueryKey(input.monthStart, params),
      queryFn: () => getBudgetMonthRows(input.monthStart, params),
      ...CACHE,
    },
  };
}

// ── Budget picture: a calendar day, a funnel layer ──

export function dayRowsSource(input: { month: string; date: string; title: string; expectedCount?: number; back?: RowsSource }): RowsSource {
  const params = { month: input.month, date: input.date };
  return {
    id: `budget-day-rows:${JSON.stringify(params)}`,
    title: input.title,
    noun: noun("row"),
    empty: "Nothing in the weekly lines on this day.",
    rowSign: -1,
    ...(input.expectedCount != null ? { expectedCount: input.expectedCount } : {}),
    ...(input.back ? { back: input.back } : {}),
    query: {
      queryKey: getGetBudgetPictureDayRowsQueryKey(params),
      queryFn: () => getBudgetPictureDayRows(params),
      ...CACHE,
    },
  };
}

/**
 * A funnel layer (or River band) as its lines: each with its plan and what was paid. The figure is the layer's plan; a line
 * opens the charges filed on it. `month` is YYYY-MM.
 */
export function layerSource(input: { month: string; layer: GetBudgetLayerLinesLayer; title: string; /** "paid": a layer with no plan shows what was paid, so that is the figure. */ by?: "plan" | "paid"; expectedCount?: number; back?: RowsSource }): RowsSource {
  const params = { month: input.month, layer: input.layer };
  const monthStart = `${input.month}-01`;
  const byPaid = input.by === "paid";
  const source: RowsSource = {
    id: `budget-layer:${JSON.stringify(params)}${byPaid ? ":paid" : ""}`,
    title: input.title,
    noun: noun("line"),
    empty: "No lines in this part of the plan.",
    rowSign: -1,
    pieces: true,
    labelHead: "Item",
    amountHead: byPaid ? "Paid so far" : "Plan",
    sideHead: byPaid ? "Plan" : "Paid so far",
    ...(input.expectedCount != null ? { expectedCount: input.expectedCount } : {}),
    ...(input.back ? { back: input.back } : {}),
    query: {
      queryKey: getGetBudgetLayerLinesQueryKey(params),
      queryFn: async (): Promise<DetailsAnswer> => {
        const r = await getBudgetLayerLines(params);
        return {
          total: byPaid ? r.paid : r.plan,
          count: r.count,
          capped: false,
          rows: [],
          pieces: r.pieces.map((p) => ({
            key: p.categoryId,
            label: p.name,
            ...(toCents(p.over) > 0 ? { note: `Over by $${Math.round(toCents(p.over) / 100).toLocaleString("en-US")}` } : p.noBudget ? { note: "No plan" } : toCents(p.cardPaid) > 0 ? { note: paidWords(p.cardPaid) } : {}),
            value: byPaid ? p.paid : p.plan,
            side: byPaid ? p.plan : p.paid,
            // A line whose only money is a payment to a linked card opens that payment's rows (the counted rows would be none).
            drill: budgetRowsSource({
              monthStart,
              categoryIds: [p.categoryId],
              title: `${p.name} this month`,
              back: source,
              ...(toCents(p.cardPaid) > 0 && toCents(p.paid) === 0 ? { cardPaid: true, noun: noun("payment") } : {}),
            }),
          })),
        };
      },
      ...CACHE,
    },
  };
  return source;
}

// ── Pieces the page already holds (a plan or balance figure, a week's days) ──

export interface PiecesInput {
  id: string;
  title: string;
  noun: { one: string; many: string };
  empty?: string;
  pieces: ReadonlyArray<DetailsPiece>;
  columns: { amount: string; side?: string };
  /** Dollars. Omit it and the pieces' sum is stated (the figure the clicked mark shows must equal it). */
  total?: string;
  figure?: "money" | "count";
  back?: RowsSource;
}

/**
 * ⭐ A figure that is a balance or a plan number opens the PIECES that add up to it, each labelled in a few words. The pieces
 * are what the page already holds, so the answer is in hand at once (`initialData`): the frame never shows a skeleton first.
 */
export function piecesSource(input: PiecesInput): RowsSource {
  const sum = input.pieces.reduce((t, p) => t + toCents(p.value), 0);
  const answer: DetailsAnswer = { total: input.total ?? money2(sum), count: input.pieces.length, capped: false, rows: [], pieces: input.pieces };
  return {
    id: input.id,
    title: input.title,
    noun: input.noun,
    empty: input.empty ?? "Nothing here.",
    rowSign: -1,
    pieces: true,
    labelHead: "Item",
    amountHead: input.columns.amount,
    ...(input.columns.side ? { sideHead: input.columns.side } : {}),
    ...(input.figure ? { figure: input.figure } : {}),
    expectedCount: input.pieces.length,
    ...(input.back ? { back: input.back } : {}),
    query: {
      // The answer is part of the key, so a changed figure is a new answer and the old one is never shown.
      queryKey: ["click-in-pieces", input.id, answer.total, input.pieces.map((p) => `${p.key}:${p.value}:${p.side ?? ""}`).join("|")],
      queryFn: async () => answer,
      initialData: answer,
      staleTime: Infinity,
      gcTime: 5 * MIN,
    },
  };
}

// ── Banking: In and Out, and the Planned card's chips ──

export function flowRowsSource(input: { account?: string; from: string; to: string; dir: "in" | "out"; title: string; expectedCount?: number }): RowsSource {
  const params = { ...(input.account ? { account: input.account } : {}), from: input.from, to: input.to, dir: input.dir };
  return {
    id: `banking-flow:${JSON.stringify(params)}`,
    title: input.title,
    noun: noun(input.dir === "in" ? "deposit" : "payment"),
    empty: input.dir === "in" ? "No money came in over these days." : "No money went out over these days.",
    rowSign: input.dir === "in" ? 1 : -1,
    ...(input.expectedCount != null ? { expectedCount: input.expectedCount } : {}),
    query: {
      queryKey: getGetBankingFlowRowsQueryKey(params),
      queryFn: () => getBankingFlowRows(params),
      ...CACHE,
    },
  };
}

const FATE_WORDS: Record<string, string> = {
  matched: "Done",
  paid_on_evidence: "Done",
  skipped: "Skipped",
  missed: "Not in",
  on_curve: "Late",
  suggested: "Late, a charge may fit",
  partial: "Late, part paid",
  overdue_outside: "Late",
  income_not_arrived: "Late, not arrived",
  carried: "Coming",
};
const DUE = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const dueWord = (iso: string): string => DUE.format(new Date(`${iso}T00:00:00Z`));

export function plannedSource(input: { account?: string; to: string; bucket: "done" | "skipped" | "notIn" | "late"; title: string; expectedCount?: number }): RowsSource {
  const params = { ...(input.account ? { account: input.account } : {}), to: input.to, bucket: input.bucket };
  return {
    id: `banking-planned:${JSON.stringify(params)}`,
    title: input.title,
    noun: noun("item"),
    empty: "Nothing here.",
    rowSign: -1,
    pieces: true,
    figure: "count",
    labelHead: "Item",
    amountHead: "Planned",
    ...(input.expectedCount != null ? { expectedCount: input.expectedCount } : {}),
    query: {
      queryKey: getGetBankingPlannedRowsQueryKey(params),
      queryFn: async (): Promise<DetailsAnswer> => {
        const r = await getBankingPlannedRows(params);
        return {
          total: r.total,
          count: r.count,
          capped: false,
          rows: [],
          pieces: r.pieces.map((p) => ({
            key: p.id,
            label: p.label,
            note: `Due ${dueWord(p.dueDate)} · ${FATE_WORDS[p.state] ?? "Planned"}`,
            value: p.planned,
          })),
        };
      },
      ...CACHE,
    },
  };
}

// ── Cards: the charges that need you ──

export function needsYouRowsSource(input: { expectedCount?: number }): RowsSource {
  return {
    id: "cards-needs-you",
    title: "Charges that need you",
    noun: noun("charge"),
    empty: "Nothing needs you on the cards.",
    rowSign: 1,
    figure: "count",
    ...(input.expectedCount != null ? { expectedCount: input.expectedCount } : {}),
    query: {
      queryKey: getGetAmexNeedsYouRowsQueryKey(),
      queryFn: () => getAmexNeedsYouRows(),
      ...CACHE,
    },
  };
}

/**
 * Pieces that must add up to a figure the page shows. When the parts the page holds do not reach it to the cent, one plainly
 * named piece carries the difference, so the list always foots (and the gap is visible, never hidden).
 */
export function withRemainder(pieces: DetailsPiece[], figure: string | number, label: string, id = "rest"): DetailsPiece[] {
  const sum = pieces.reduce((t, p) => t + toCents(p.value), 0);
  const gap = toCents(figure) - sum;
  return gap === 0 ? pieces : [...pieces, { key: id, label, value: money2(gap) }];
}
