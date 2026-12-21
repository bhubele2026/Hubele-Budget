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

/**
 * ⭐ A name that fits its room: WHOLE, or cut at a word boundary and ended with "…" (never mid-word, and never ending on a
 * comma or other mark: "Gas, Electric" cuts to "Gas…", not "Gas,"). When not even the first word and "…" fit it is null: a box
 * too small for its name prints nothing (hover has it). `ch` is the px of one character. Pure.
 */
export function fitName(name: string, room: number, ch: number): string | null {
  const whole = name.trim();
  if (whole === "") return null;
  if (whole.length * ch <= room) return whole;
  const words = whole.split(/\s+/);
  for (let k = words.length - 1; k >= 1; k -= 1) {
    const head = words.slice(0, k).join(" ").replace(/[\s,;:.\-–—&/+(\[]+$/u, "");
    if (head === "") continue;
    const cut = `${head}…`;
    if (cut.length * ch <= room) return cut;
  }
  return null;
}

/**
 * What a box may print: the whole name at 13 px, else whole at 12 px, else cut at a word (13 px, then 12 px), else nothing. The
 * figures follow the name: a box that prints no name prints no figure either (no lone "+$100"); hover and the label carry both.
 */
export function boxText(it: BoxItem, w: number, h: number): BoxText {
  const big = w > 300 && h > 200;
  const whole = fitName(it.name, w - 24, CH);
  const whole12 = whole === null && fitName(it.name, w - 22, CH_SMALL) === it.name.trim() ? it.name.trim() : null;
  const cut13 = whole === null && whole12 === null ? fitName(it.name, w - 24, CH) : null;
  const cut12 = whole === null && whole12 === null && cut13 === null ? fitName(it.name, w - 22, CH_SMALL) : null;
  let name: string | null = whole ?? whole12 ?? cut13 ?? cut12;
  const small = name !== null && name === (whole12 ?? cut12);
  if (name !== null && h < 26) name = null;
  const size = big ? 16 : small ? 12 : 13;
  const x = small ? 11 : 13;
  const over = it.overC > 0;
  const planned = it.planC > 0;
  const full = planned ? `${usd(it.spentC / 100)} of ${usd(it.planC / 100)}` : usd(it.spentC / 100);
  const amount = name === null || h < 50 ? null : w >= 118 ? full : usd(it.spentC / 100);
  const plus = `+${usd(it.overC / 100)}`;
  let overText: string | null = null;
  if (over && name !== null && h >= 68) overText = w >= 104 ? `Over by ${usd(it.overC / 100)}` : plus;
  return { name, size, amount, over: overText, x, nameY: big ? 30 : 24, amountY: big ? 52 : 42, overY: 60 };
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

/** "Three lines are over plan by $255 so far" (Boxes and Funnel); "over it" is the older wording; null with nothing over. A month that has ended drops "so far". */
export function overSentence(count: number, cents: number, what: "plan" | "it", soFar = true): string | null {
  if (count === 0) return null;
  return `${countWord(count)} ${count === 1 ? "line is" : "lines are"} over ${what} by ${usd(cents / 100)}${soFar ? " so far" : ""}`;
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
