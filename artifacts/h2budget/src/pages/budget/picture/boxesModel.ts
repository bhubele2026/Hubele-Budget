import type { Picture } from "./words";
import { countWord, toCents, usd } from "./words";

export interface BoxItem {
  id: string;
  name: string;
  /** Spent so far, cents. */
  spentC: number;
  planC: number;
  overC: number;
  noBudget: boolean;
}
export interface BoxRect extends BoxItem {
  x: number;
  y: number;
  w: number;
  h: number;
  text: BoxText;
}
export interface BoxText {
  /** The name as shown, or null when it cannot fit (hover and the table carry it). */
  name: string | null;
  size: number;
  /** "$742 of $866", "$250", or null. */
  amount: string | null;
  /** "Over by $81", "+$81", or null. */
  over: string | null;
  nameY: number;
  amountY: number;
  overY: number;
  x: number;
}

/** The month's spending lines, sized by what they cost so far (a refund or an empty line has no box). */
export function boxItems(p: Picture): BoxItem[] {
  return p.lines
    .filter((l) => toCents(l.actual) > 0)
    .map((l) => ({ id: l.categoryId, name: l.name, spentC: toCents(l.actual), planC: toCents(l.plan), overC: toCents(l.over), noBudget: l.noBudget }))
    .sort((a, b) => b.spentC - a.spentC || a.name.localeCompare(b.name));
}

/** Squarified treemap (Bruls, Huizing, van Wijk): rows laid along the shorter side while the worst aspect ratio improves. */
export function squarify(items: BoxItem[], W: number, H: number): Array<BoxItem & { x: number; y: number; w: number; h: number }> {
  const total = items.reduce((t, c) => t + c.spentC, 0);
  if (total <= 0 || W <= 0 || H <= 0) return [];
  const scale = (W * H) / total;
  let rect = { x: 0, y: 0, w: W, h: H };
  let rest = items.map((c) => ({ c, a: c.spentC * scale }));
  const out: Array<BoxItem & { x: number; y: number; w: number; h: number }> = [];
  const worst = (row: typeof rest, side: number) => {
    const sa = row.reduce((s, i) => s + i.a, 0);
    const mx = Math.max(...row.map((i) => i.a));
    const mn = Math.min(...row.map((i) => i.a));
    return Math.max((side * side * mx) / (sa * sa), (sa * sa) / (side * side * mn));
  };
  while (rest.length) {
    const side = Math.min(rect.w, rect.h);
    const row = [rest[0]!];
    let i = 1;
    while (i < rest.length && worst([...row, rest[i]!], side) <= worst(row, side)) row.push(rest[i++]!);
    const sa = row.reduce((s, r) => s + r.a, 0);
    const thick = sa / side;
    let off = 0;
    for (const r of row) {
      const len = r.a / thick;
      out.push(rect.w >= rect.h ? { ...r.c, x: rect.x, y: rect.y + off, w: thick, h: len } : { ...r.c, x: rect.x + off, y: rect.y, w: len, h: thick });
      off += len;
    }
    rect = rect.w >= rect.h ? { x: rect.x + thick, y: rect.y, w: rect.w - thick, h: rect.h } : { x: rect.x, y: rect.y + thick, w: rect.w, h: rect.h - thick };
    rest = rest.slice(row.length);
  }
  return out;
}

const CH = 7.4; // an average character of 13 px Inter, tabular
const CH_SMALL = 6.4; // at 12 px

/** What a box may print, by the rules of the approved design: shorten the name to its first word, then drop to 12 px, then say nothing. */
export function boxText(it: BoxItem, w: number, h: number): BoxText {
  const big = w > 300 && h > 200;
  const fits = w - 24 >= it.name.length * CH;
  let name: string | null = fits ? it.name : (it.name.split(" ")[0] ?? it.name);
  const small = !big && w - 24 < name.length * CH;
  if (small && w - 22 < name.length * CH_SMALL) name = null;
  if (name !== null && h < 26) name = null;
  const size = big ? 16 : small ? 12 : 13;
  const x = small ? 11 : 13;
  const over = it.overC > 0;
  const planned = it.planC > 0;
  const full = planned ? `${usd(it.spentC / 100)} of ${usd(it.planC / 100)}` : usd(it.spentC / 100);
  const amount = name === null || h < 50 ? null : w >= 118 ? full : usd(it.spentC / 100);
  const plus = `+${usd(it.overC / 100)}`;
  let overText: string | null = null;
  let overY = 60;
  if (over && name !== null && h >= 68) overText = w >= 104 ? `Over by ${usd(it.overC / 100)}` : plus;
  // An over box whose name cannot fit still says it is over in words (never colour alone): the figure if it fits, else "Over".
  else if (over && name === null && h >= 22 && w >= 34) {
    overText = w - 16 >= plus.length * CH_SMALL ? plus : "Over";
    overY = 22;
  }
  return { name, size, amount, over: overText, x, nameY: big ? 30 : 24, amountY: big ? 52 : 42, overY };
}

export function boxLayout(p: Picture, W: number, H: number): BoxRect[] {
  return squarify(boxItems(p), W, H).map((r) => ({ ...r, text: boxText(r, r.w - 2, r.h - 2) }));
}

/**
 * ⭐ THE ONE COUNT OF OVER LINES: how many lines are over plan and by how much in all (cents). The Boxes headline and the Funnel
 * headline both read this, so they can never give two different answers.
 */
export function overSummary(p: Picture): { count: number; cents: number } {
  const over = boxItems(p).filter((i) => i.overC > 0);
  return { count: over.length, cents: over.reduce((t, i) => t + i.overC, 0) };
}

/** "Three lines are over plan by $255 so far" (Boxes) or "Three lines are over it by $255 so far" (Funnel); null with nothing over. */
export function overSentence(count: number, cents: number, what: "plan" | "it"): string | null {
  if (count === 0) return null;
  return `${countWord(count)} ${count === 1 ? "line is" : "lines are"} over ${what} by ${usd(cents / 100)} so far`;
}

export function boxesHeadline(p: Picture): { headline: string; description: string; overCount: number; overC: number; totalC: number } {
  const items = boxItems(p);
  const { count: overCount0, cents: overC } = overSummary(p);
  const over = { length: overCount0 };
  const totalC = items.reduce((t, i) => t + i.spentC, 0);
  const headline =
    items.length === 0
      ? "Nothing has been spent this month yet"
      : over.length === 0
        ? "Every line is on plan so far"
        : overSentence(over.length, overC, "plan")!;
  return {
    headline,
    description: items.length === 0 ? "Each box will be sized by what a line costs." : `Each box is sized by what it cost. ${usd(totalC / 100)} spent this month; orange is over its plan.`,
    overCount: over.length,
    overC,
    totalC,
  };
}
