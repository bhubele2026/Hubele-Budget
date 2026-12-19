import type { Picture, PictureLine } from "./words";
import { toCents, usd } from "./words";

/** Smallest vertical slot a label may take: labels never sit closer than this (centre to centre). */
export const LABEL_SLOT = 16;
const NODE_GAP = 2;

export type RiverTone = 0 | 1 | 2 | 3 | 4 | 5;
export interface RiverNode {
  id: string;
  name: string;
  cents: number;
  tone: RiverTone;
  /** Lines folded into an "Other in <group>" node. */
  folded?: string[];
  y: number;
  h: number;
}
export interface RiverLink {
  from: string;
  to: string;
  cents: number;
  tone: RiverTone;
  /** y of the link at its source and target, and its thickness. */
  y0: number;
  y1: number;
  h: number;
}
export interface RiverGroupRow {
  name: string;
  cents: number;
  tone: RiverTone;
  lines: Array<{ name: string; cents: number }>;
}
export interface RiverModel {
  takeHomeCents: number;
  planCents: number;
  leftCents: number;
  /** What a short month is short by (plan past take-home), else 0. */
  shortCents: number;
  sources: RiverNode[];
  pool: RiverNode;
  groups: RiverNode[];
  ends: RiverNode[];
  links: RiverLink[];
  /** The same figures as groups of rows, for the phone's list and the table. */
  rows: RiverGroupRow[];
  headline: string;
  description: string;
  height: number;
  foots: boolean;
}

const TONE: Record<string, RiverTone> = { bills: 0, weekly: 1, cards: 2, everyday: 5 };
const GROUP_NAME: Record<string, string> = { bills: "Bills", weekly: "Weekly spending", everyday: "Everyday spending" };
const ORDER = ["bills", "weekly", "everyday"] as const;

/**
 * The month's PLAN as a flow: paychecks → one take-home pool → groups → the lines. Groups are the picker's own (the server's `group` on each line, the rule `classifyCategory` states);
 * a line smaller than a label slot folds into "Other in <group>". Minimums and the extra payment are two groups that end in ONE
 * "Cards and loans" node. In = out: every link is a figure from the picture, and the pool's two sides add to the same total.
 */
export function riverModel(p: Picture, height = 440): RiverModel {
  const inPlan = p.lines.filter((l) => l.inPlan && toCents(l.plan) > 0);
  const takeC = toCents(p.takeHome.amount);
  const planC = inPlan.reduce((t, l) => t + toCents(l.plan), 0);
  const leftC = Math.max(0, takeC - planC);
  const shortC = Math.max(0, planC - takeC);

  // groups
  const byGroup = new Map<string, PictureLine[]>();
  let minimums: PictureLine[] = [];
  let extra: PictureLine[] = [];
  for (const l of inPlan) {
    // The group is the server's (the picker's rule), the same one the Funnel's layers use.
    const key: string = l.group;
    if (l.extraToDebt) extra = [...extra, l];
    else if (key === "cards") minimums = [...minimums, l];
    else byGroup.set(key, [...(byGroup.get(key) ?? []), l]);
  }

  const sources: RiverNode[] = p.takeHome.paychecks.map((pc, i) => ({ id: `src-${i}`, name: pc.name, cents: toCents(pc.amount), tone: 4, y: 0, h: 0 }));
  if (shortC > 0) sources.push({ id: "src-short", name: "Past take-home", cents: shortC, tone: 4, y: 0, h: 0 });

  type GroupDef = { id: string; name: string; tone: RiverTone; lines: PictureLine[]; end: "lines" | "cards" };
  const defs: GroupDef[] = [];
  for (const k of ORDER) {
    const ls = byGroup.get(k);
    if (ls?.length) defs.push({ id: `g-${k}`, name: GROUP_NAME[k]!, tone: TONE[k]!, lines: ls, end: "lines" });
  }
  if (minimums.length) defs.push({ id: "g-min", name: "Card and loan minimums", tone: 2, lines: minimums, end: "cards" });
  if (extra.length) defs.push({ id: "g-extra", name: "Extra debt payment", tone: 3, lines: extra, end: "cards" });

  const sumC = (ls: PictureLine[]) => ls.reduce((t, l) => t + toCents(l.plan), 0);

  // The vertical scale: shrink until the tallest column (slots included) fits.
  const inner = height - 24;
  let K = inner / Math.max(1, takeC, planC);
  const build = (k: number) => {
    const endNodes: RiverNode[] = [];
    for (const d of defs) {
      if (d.end !== "lines") continue;
      const sorted = [...d.lines].sort((a, b) => toCents(b.plan) - toCents(a.plan) || a.name.localeCompare(b.name));
      let keep = sorted;
      let folded: PictureLine[] = [];
      if (sorted.length > 1) {
        folded = sorted.filter((l) => toCents(l.plan) * k < LABEL_SLOT - NODE_GAP);
        if (folded.length === 1) folded = [sorted[sorted.length - 1]!, sorted[sorted.length - 2]!].filter((l, i, a) => a.indexOf(l) === i);
        if (folded.length >= sorted.length) folded = sorted.slice(1);
        keep = sorted.filter((l) => !folded.includes(l));
      }
      for (const l of keep) endNodes.push({ id: `e-${l.categoryId}`, name: l.name, cents: toCents(l.plan), tone: d.tone, y: 0, h: 0 });
      if (folded.length) endNodes.push({ id: `e-other-${d.id}`, name: `Other in ${d.name.toLowerCase()}`, cents: sumC(folded), tone: d.tone, folded: folded.map((l) => l.name), y: 0, h: 0 });
    }
    const cardsC = sumC(minimums) + sumC(extra);
    if (cardsC > 0) endNodes.push({ id: "e-cards", name: "Cards and loans", cents: cardsC, tone: 2, y: 0, h: 0 });
    if (leftC > 0) endNodes.push({ id: "e-left", name: "Left over", cents: leftC, tone: 4, y: 0, h: 0 });
    return endNodes;
  };
  const colHeight = (ns: RiverNode[], k: number, slot: boolean) => ns.reduce((t, n) => t + (slot ? Math.max(LABEL_SLOT, n.cents * k) : n.cents * k) + NODE_GAP, -NODE_GAP);
  let ends = build(K);
  for (let i = 0; i < 40 && colHeight(ends, K, true) > inner; i += 1) {
    K *= 0.95;
    ends = build(K);
  }
  const groupNodes: RiverNode[] = defs.map((d) => ({ id: d.id, name: d.name, cents: sumC(d.lines), tone: d.tone, y: 0, h: 0 }));
  if (leftC > 0) groupNodes.push({ id: "g-left", name: "Left over", cents: leftC, tone: 4, y: 0, h: 0 });

  // vertical placement: each column is centred on the middle; a node sits in a slot at least a label tall
  const mid = height / 2;
  const place = (ns: RiverNode[], slot: boolean, gap: number) => {
    const total = ns.reduce((t, n) => t + (slot ? Math.max(LABEL_SLOT, n.cents * K) : Math.max(n.cents * K, 2)) + gap, -gap);
    let y = mid - total / 2;
    for (const n of ns) {
      const s = slot ? Math.max(LABEL_SLOT, n.cents * K) : Math.max(n.cents * K, 2);
      n.h = Math.max(n.cents * K, 2);
      n.y = y + (s - n.h) / 2;
      y += s + gap;
    }
  };
  const poolC = Math.max(takeC, planC);
  const pool: RiverNode = { id: "pool", name: "Take-home", cents: poolC, tone: 4, y: 0, h: 0 };
  place(sources, true, 14);
  place([pool], false, 0);
  place(groupNodes, true, 14);
  place(ends, true, NODE_GAP);

  // links: each node keeps a running cursor on its two sides
  const cursorOut = new Map<string, number>();
  const cursorIn = new Map<string, number>();
  const nodeById = new Map<string, RiverNode>([...sources, pool, ...groupNodes, ...ends].map((n) => [n.id, n]));
  const links: RiverLink[] = [];
  const link = (from: string, to: string, cents: number, tone: RiverTone) => {
    const a = nodeById.get(from)!;
    const b = nodeById.get(to)!;
    const h = Math.max(cents * K, 0.5);
    const y0 = a.y + (cursorOut.get(from) ?? 0);
    const y1 = b.y + (cursorIn.get(to) ?? 0);
    cursorOut.set(from, (cursorOut.get(from) ?? 0) + h);
    cursorIn.set(to, (cursorIn.get(to) ?? 0) + h);
    links.push({ from, to, cents, tone, y0, y1, h });
  };
  for (const s of sources) link(s.id, "pool", s.cents, s.tone);
  for (const g of groupNodes) link("pool", g.id, g.cents, g.tone);
  for (const d of defs) {
    if (d.end === "cards") {
      link(d.id, "e-cards", sumC(d.lines), d.tone);
      continue;
    }
    const kept = ends.filter((n) => n.id.startsWith("e-") && !n.id.startsWith("e-cards") && !n.id.startsWith("e-left") && n.tone === d.tone && (d.lines.some((l) => `e-${l.categoryId}` === n.id) || n.id === `e-other-${d.id}`));
    for (const n of kept) link(d.id, n.id, n.cents, d.tone);
  }
  if (leftC > 0) link("g-left", "e-left", leftC, 4);

  const rows: RiverGroupRow[] = defs.map((d) => ({
    name: d.name,
    cents: sumC(d.lines),
    tone: d.tone,
    lines: [...d.lines].sort((a, b) => toCents(b.plan) - toCents(a.plan) || a.name.localeCompare(b.name)).map((l) => ({ name: l.name, cents: toCents(l.plan) })),
  }));
  if (leftC > 0) rows.push({ name: "Left over", cents: leftC, tone: 4, lines: [] });

  const cardsC = sumC(minimums) + sumC(extra);
  const outC = groupNodes.reduce((t, g) => t + g.cents, 0);
  const inC = sources.reduce((t, s) => t + s.cents, 0);
  return {
    takeHomeCents: takeC,
    planCents: planC,
    leftCents: leftC,
    shortCents: shortC,
    sources,
    pool,
    groups: groupNodes,
    ends,
    links,
    rows,
    headline:
      takeC <= 0
        ? "No take-home is planned this month"
        : cardsC > 0
          ? `${usd(cardsC / 100)} of every ${usd(takeC / 100)} flows to cards and loans`
          : `${usd(takeC / 100)} of take-home is planned, none of it to cards and loans`,
    description:
      sources.length > 1
        ? `${sources.length === 2 ? "Two" : String(sources.length)} paychecks in on the left, every planned dollar followed to where it ends up on the right.`
        : "Take-home in on the left, every planned dollar followed to where it ends up on the right.",
    height,
    foots: inC === poolC && outC === poolC && ends.reduce((t, n) => t + n.cents, 0) === poolC,
  } as RiverModel;
}

/** What one character of a 12 px label takes, a little generous so a name is never cut (Inter, weight 500). */
export const LABEL_CHAR_PX = 7;
/** The gap between a left label's end and its bar, and the margin inside the card's edge. */
const LABEL_GAP = 10;
const LABEL_EDGE = 4;
/** Past this a left name wraps onto two lines instead of widening the gutter. */
export const GUTTER_MAX = 200;
export const GUTTER_MIN = 96;
export const labelPx = (text: string): number => Math.ceil(text.length * LABEL_CHAR_PX);

/** A name on one line, or on two split at the space nearest its middle. */
export function wrapName(name: string): string[] {
  const spaces = [...name].map((c, i) => (c === " " ? i : -1)).filter((i) => i >= 0);
  if (spaces.length === 0) return [name];
  const mid = name.length / 2;
  const at = spaces.reduce((best, i) => (Math.abs(i - mid) < Math.abs(best - mid) ? i : best), spaces[0]!);
  return [name.slice(0, at), name.slice(at + 1)];
}

/**
 * The left gutter, sized from the longest left label (the paychecks' names and their dollars): wide enough that no name is cut, and no
 * name is ever shortened with "…". When the longest would pass GUTTER_MAX it wraps onto two lines (a lone word wider than that still
 * gets the room it needs). Returns each source's lines.
 */
export function riverGutter(sources: Array<{ id: string; name: string; cents: number }>): { gutter: number; lines: Map<string, string[]> } {
  const lines = new Map<string, string[]>();
  let widest = labelPx("$0,000");
  for (const n of sources) {
    const one = [n.name];
    const useLines = labelPx(n.name) + LABEL_GAP + LABEL_EDGE > GUTTER_MAX ? wrapName(n.name) : one;
    lines.set(n.id, useLines);
    for (const l of useLines) widest = Math.max(widest, labelPx(l));
    widest = Math.max(widest, labelPx(`$${Math.round(n.cents / 100).toLocaleString("en-US")}`));
  }
  return { gutter: Math.max(GUTTER_MIN, widest + LABEL_GAP + LABEL_EDGE), lines };
}

/** The legend: one entry per group that has a ribbon, in the order drawn, then the paychecks and left-over colour. */
export function riverLegend(m: RiverModel): Array<{ name: string; tone: RiverTone }> {
  return [...m.groups.filter((g) => g.id !== "g-left").map((g) => ({ name: g.name, tone: g.tone })), { name: "Paychecks and left over", tone: 4 as RiverTone }];
}
