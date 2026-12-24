import { getGetGetItBackRowsQueryKey, getGetItBackRows } from "@workspace/api-client-react/features";
import type { GetItBack, GetItBackCard, GetItBackRows } from "@workspace/api-client-react/features";
import { amexKnownWord } from "@workspace/avalanche-core";
import { fromCents, piece, piecesSource, toCents } from "@/components/details/piecesSource";
import type { DetailsAnswer, DetailsPiece, RowsSource } from "@/components/details/types";
import { shortDate } from "@/lib/dates";
import { householdToday } from "@/lib/householdDay";
import { cents } from "@/ui";

/** (Get it back) Words, accents and the rows sources behind every figure. Nothing here works out money: it only formats it. */
const MIN = 60_000;
export const PAGE_CACHE = { staleTime: MIN, gcTime: 30 * MIN } as const;

// ── Card accents: the `--card-*` tokens, by the word in the card's name. Blue and silver read as one colour in dark, so
// this tab gives Platinum the green token: four cards stay four colours in both themes. ───────────────────────────
const WORD_ACCENT: Record<string, string> = { "Blue Cash": "blue", Platinum: "green", Gold: "gold", Delta: "delta", Green: "extra" };
const SPARE = ["blue", "green", "gold", "delta", "extra", "silver"];

export interface CardId {
  key: string;
  label: string;
  /** A CSS colour from a `--card-*` token. */
  color: string;
}

/** Each card's label and accent. A name with no known word takes the next accent no other card holds. */
export function cardIds(cards: ReadonlyArray<Pick<GetItBackCard, "key" | "label">>): Map<string, CardId> {
  const known = cards.map((c) => WORD_ACCENT[amexKnownWord(c.label) ?? ""] ?? null);
  const taken = new Set(known.filter((k): k is string => k != null));
  const spare = SPARE.filter((k) => !taken.has(k));
  let next = 0;
  return new Map(
    cards.map((c, i) => {
      const accent = known[i] ?? spare[next++ % Math.max(spare.length, 1)] ?? "extra";
      return [c.key, { key: c.key, label: c.label, color: `hsl(var(--card-${accent}))` }];
    }),
  );
}
export const cardOf = (ids: Map<string, CardId>, key: string): CardId => ids.get(key) ?? { key, label: key, color: "hsl(var(--card-extra))" };

export const DASH = "—";

/** "6%" for cash (dollars back per dollar), "4x" for points (points per dollar). */
export function rateWords(rate: number | null, kind: string | null): string {
  if (rate == null) return DASH;
  return kind === "points" ? `${+rate.toFixed(2)}x` : `${+(rate * 100).toFixed(2)}%`;
}

/** Today in the household's calendar, read from the answer's own `asOf` (a date or an instant). */
export function asOfDay(asOf: string): string {
  return asOf.length > 10 ? householdToday(new Date(asOf)) : asOf;
}

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Mar", "Q2", "H1", "2026". */
export function periodWords(period: string, monthStart: number, year: number): string {
  if (period === "monthly") return MONTH[monthStart - 1] ?? String(monthStart);
  if (period === "quarterly") return `Q${Math.floor((monthStart - 1) / 3) + 1}`;
  if (period === "halfyear") return monthStart <= 6 ? "H1" : "H2";
  return String(year);
}

export const STATE_WORD = { used: "Used", partial: "Part used", missed: "Missed", open: "Open", coming: "Coming", not_linked: "Not linked" } as const;

/**
 * A pieces list that adds up to the figure clicked: when the parts the page holds fall short of the figure (or pass it),
 * one labelled line carries the difference, so the pop-up's total is the figure.
 */
export function balanced(pieces: DetailsPiece[], figure: number): DetailsPiece[] {
  const gap = toCents(figure) - pieces.reduce((s, p) => s + toCents(p.value ?? 0), 0);
  return gap === 0 ? pieces : [...pieces, { key: "other", label: "Other", value: fromCents(gap) }];
}

export function listSource(input: { id: string; title: string; one: string; many: string; empty: string; pieces: DetailsPiece[]; subHead?: string; figure?: "money" | "count" }): RowsSource {
  return piecesSource({
    id: `gib-${input.id}`,
    title: input.title,
    noun: { one: input.one, many: input.many },
    empty: input.empty,
    pieces: input.pieces,
    subHead: input.subHead,
    figure: input.figure,
  });
}

export type RemoveMark = (id: string) => Promise<unknown>;

/** Said wherever the server read was cut at its cap. */
export const ROWS_CUT = "Showing the most recent rows";

/** A hand mark as a pop-up line with its remove button. */
export const markPiece = (m: { id: string; usedOn: string }, remove: RemoveMark | undefined, label: string, note?: string): DetailsPiece => ({
  key: m.id,
  label,
  ...(note ? { note } : {}),
  value: null,
  ...(remove && !m.id.startsWith("temp-") ? { action: { label: `Remove the mark on ${shortDate(m.usedOn)}`, run: () => remove(m.id) } } : {}),
});

/** The answer of `/cards/get-it-back/rows` as the pop-up's parts: these rows are read-only (a reward row is not the charge). */
export function rowsAnswer(
  d: GetItBackRows,
  cardLabel: (key: string) => string,
  onRemoveMark?: RemoveMark,
  marks: ReadonlyArray<{ id: string; usedOn: string }> = [],
): DetailsAnswer {
  // A mark the figure does not count (the charges already cover it) is still listed, so it can be taken back.
  const extra = onRemoveMark ? marks.filter((m) => !d.rows.some((r) => r.id === m.id)) : [];
  const out: DetailsAnswer = {
    total: d.total.toFixed(2),
    count: d.count,
    capped: false,
    rows: [],
    pieces: d.rows.map((r, i) => ({
      key: `${r.id}:${i}`,
      label: r.name,
      note: [
        r.date ? shortDate(r.date) : null,
        r.accountName ?? (r.cardKey ? cardLabel(r.cardKey) : null),
        r.spend != null && toCents(r.spend) !== toCents(r.amount) ? `${cents(r.spend)} spent` : null,
        r.kind === "refund" ? "Refund" : r.kind === "mark" ? "Marked by hand" : r.kind === "scheduled" ? "Scheduled" : r.kind === "stated" ? "Issuer's figure" : null,
      ]
        .filter(Boolean)
        .join(" · "),
      value: r.amount.toFixed(2),
      ...(r.kind === "mark" && onRemoveMark ? { action: { label: `Remove the mark on ${shortDate(r.date)}`, run: () => onRemoveMark(r.id) } } : {}),
    })),
    note: [d.truncated ? `Newest ${d.rows.length} of ${d.count}` : null, d.rowsCut ? ROWS_CUT : null].filter(Boolean).join(" · ") || null,
  };
  return extra.length === 0 ? out : { ...out, pieces: [...(out.pieces ?? []), ...extra.map((m) => markPiece(m, onRemoveMark, shortDate(m.usedOn), "Marked by hand"))] };
}

/** The rows behind one figure (`key` is the server's own: `summary:credits`, `earn:<ref>`, …). */
export function rowsSource(input: {
  rowKey: string;
  year: number;
  title: string;
  cardLabel: (key: string) => string;
  amountHead?: string;
  /** A hand mark in the list can be taken back from the pop-up. */
  onRemoveMark?: RemoveMark;
  /** The marks of the period clicked. */
  marks?: ReadonlyArray<{ id: string; usedOn: string }>;
}): RowsSource {
  const params = { key: input.rowKey, year: input.year };
  return {
    id: `gib-rows:${input.year}:${input.rowKey}`,
    title: input.title,
    noun: { one: "row", many: "rows" },
    empty: "No rows.",
    rowSign: 1,
    pieces: true,
    amountHead: input.amountHead,
    labelHead: "Name",
    query: {
      queryKey: getGetGetItBackRowsQueryKey(params),
      queryFn: async () => rowsAnswer(await getGetItBackRows(params), input.cardLabel, input.onRemoveMark, input.marks),
      staleTime: MIN,
      gcTime: 10 * MIN,
    },
  };
}

export { piece };

export const isEmptyPlan = (d: GetItBack): boolean =>
  d.cards.length === 0 && d.schedule.length === 0 && d.doNow.length === 0 && d.perks.length === 0 && d.whichCard.length === 0;
