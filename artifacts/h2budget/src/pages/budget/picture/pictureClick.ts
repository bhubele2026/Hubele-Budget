import type { KeyboardEvent, MouseEvent } from "react";
import type { RowsSource } from "@/components/details/types";
import { budgetRowsSource, dayRowsSource, layerSource, money2, noun, paidWords, piecesSource, withRemainder } from "@/components/details/clickInSources";
import { paidSource } from "../clickIn";
import type { FunnelStage } from "./funnelModel";
import type { CalDay, CalWeek } from "./calendarModel";
import type { RiverNode } from "./riverModel";
import { DOW, toCents, weekWords, type Picture, type PictureLine } from "./words";

/**
 * ⭐ (click-in 2) THE PICTURE CARD'S POP-UPS. A mark (funnel layer, river node or band, box, calendar day or week) opens the lines
 * or rows behind its figure. The opener is the Picture card's own `useDetails()`; a view that is given none draws as before.
 */
export interface PictureOpen {
  open: (source: RowsSource, trigger?: HTMLElement | null) => void;
  warm: (source: RowsSource) => void;
}

/** What to spread on a mark that is already focusable: a click or Enter/Space opens, hover/focus warms; the mark keeps its tooltip and look. */
export function pop(d: PictureOpen | undefined, make: (() => RowsSource) | null) {
  if (!d || !make) return {};
  return {
    role: "button" as const,
    "data-click-in": "",
    onClick: (e: MouseEvent<Element>) => {
      e.stopPropagation();
      d.open(make(), e.currentTarget as HTMLElement);
    },
    onKeyDown: (e: KeyboardEvent<Element>) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        d.open(make(), e.currentTarget as HTMLElement);
      }
    },
    onPointerEnter: () => d.warm(make()),
  };
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dayWords = (iso: string, dow: number): string => `${DOW[dow]}, ${MON[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8))}`;

const d2 = (c: number): string => money2(c);

/** One line's charges this month (a box, a river end). */
export const lineRows = (monthStart: string, id: string, name: string, back?: RowsSource): RowsSource =>
  budgetRowsSource({ monthStart, categoryIds: [id], title: `${name} this month`, ...(back ? { back } : {}) });

/** A funnel layer: its lines with plan and paid; the figure is the plan (the paid when the layer has no plan). */
export const funnelSource = (picture: Picture, st: FunnelStage): RowsSource =>
  layerSource({ month: picture.monthStart.slice(0, 7), layer: st.key, title: st.name, by: st.noPlan ? "paid" : "plan", expectedCount: undefined });

/** A calendar day: the rows spent in the weekly lines on that day. */
export const daySource = (picture: Picture, d: CalDay, expectedCount?: number): RowsSource =>
  dayRowsSource({ month: picture.monthStart.slice(0, 7), date: d.date, title: `Spent ${dayWords(d.date, d.dow)}`, expectedCount });

/** A calendar week: its days with what each spent; a day opens its rows. The figure is the week's total. */
export function weekSource(picture: Picture, wk: CalWeek): RowsSource {
  const pieces = wk.days
    .filter((d) => d.spendC !== null)
    .map((d) => ({ key: d.date, label: dayWords(d.date, d.dow), value: d2(d.spendC ?? 0), drill: daySource(picture, d) }));
  return piecesSource({
    id: `budget-week:${picture.monthStart}:${wk.start}:${wk.totalC}`,
    title: `Spent ${weekWords(wk.start, wk.end)}`,
    noun: noun("day"),
    empty: "Nothing spent in these days.",
    pieces: withRemainder(pieces, d2(wk.totalC ?? 0), "Other days"),
    columns: { amount: "Spent" },
    total: d2(wk.totalC ?? 0),
  });
}

// ── River ──

const GROUP_OF: Record<string, (l: PictureLine) => boolean> = {
  "g-bills": (l) => !l.extraToDebt && l.group === "bills",
  "g-everyday": (l) => !l.extraToDebt && l.group === "everyday",
  "g-min": (l) => !l.extraToDebt && l.group === "cards",
  "g-extra": (l) => l.extraToDebt,
};

/**
 * A river node as the lines it is made of: each with its plan (what the node's figure is) and what was paid. They are the
 * picture's own lines, and the node's figure is stated as the pieces' sum (any gap is named, never hidden).
 */
export function riverSource(picture: Picture, node: RiverNode): RowsSource | null {
  const ms = picture.monthStart;
  const inPlan = picture.lines.filter((l) => l.inPlan && toCents(l.plan) > 0);
  const linePieces = (ls: readonly PictureLine[]) =>
    [...ls]
      .sort((a, b) => toCents(b.plan) - toCents(a.plan) || a.name.localeCompare(b.name))
      .map((l) => ({
        key: l.categoryId,
        label: l.name,
        // (card paid) A payment to a linked card is on no figure here; the line says it was paid and opens that payment.
        ...(toCents(l.cardPaid) > 0 ? { note: paidWords(l.cardPaid) } : {}),
        value: l.plan,
        side: l.actual,
        drill: toCents(l.cardPaid) > 0 && toCents(l.actual) === 0 ? paidSource(ms, l.categoryId, l.name) : lineRows(ms, l.categoryId, l.name),
      }));
  const make = (id: string, ls: PictureLine[], title: string) =>
    piecesSource({
      id: `river:${ms}:${id}:${node.cents}`,
      title,
      noun: noun("line"),
      empty: "No lines here.",
      pieces: withRemainder(linePieces(ls), d2(node.cents), "Other"),
      columns: { amount: "Plan", side: "Paid so far" },
      total: d2(node.cents),
    });
  const take = (id: string, title: string, paychecks: Picture["takeHome"]["paychecks"], short: string) =>
    piecesSource({
      id: `river:${ms}:${id}:${node.cents}`,
      title,
      noun: noun("paycheck"),
      pieces: withRemainder(paychecks.map((p) => ({ key: p.categoryId, label: p.name, value: p.amount })), d2(node.cents), short),
      columns: { amount: "Planned" },
      total: d2(node.cents),
    });
  if (node.id.startsWith("src-")) {
    const i = Number(node.id.slice(4));
    const pc = picture.takeHome.paychecks[i];
    return pc ? take(node.id, node.name, [pc], "Other") : take(node.id, node.name, [], "Past take-home");
  }
  if (node.id === "pool") return take("pool", "Take-home", picture.takeHome.paychecks, "Past take-home");
  if (node.id === "g-left" || node.id === "e-left") {
    return piecesSource({
      id: `river:${ms}:left:${node.cents}`,
      title: "Not planned",
      noun: noun("part"),
      pieces: withRemainder([{ key: "take", label: "Take-home", value: picture.takeHome.amount }, { key: "plan", label: "Planned", value: d2(-inPlan.reduce((t, l) => t + toCents(l.plan), 0)) }], d2(node.cents), "Other"),
      columns: { amount: "Amount" },
      total: d2(node.cents),
    });
  }
  if (node.id === "e-cards") return make(node.id, inPlan.filter((l) => GROUP_OF["g-min"]!(l) || GROUP_OF["g-extra"]!(l)), node.name);
  if (node.id.startsWith("g-") && GROUP_OF[node.id]) return make(node.id, inPlan.filter(GROUP_OF[node.id]!), node.name);
  if (node.id.startsWith("e-other-")) {
    const gid = node.id.slice("e-other-".length);
    const names = new Set(node.folded ?? []);
    return make(node.id, inPlan.filter((l) => GROUP_OF[gid]?.(l) && names.has(l.name)), node.name);
  }
  if (node.id.startsWith("e-")) {
    const l = inPlan.find((x) => `e-${x.categoryId}` === node.id);
    return l ? make(node.id, [l], node.name) : null;
  }
  return null;
}
