// A single circle's words, fitted to the radius it is actually drawn at (not today's): the name from 15 px down to 9 px, at most two lines, a cut ends
// with "…" at a word break and never on punctuation; when no name fits, the balance alone; when not even that fits, nothing. Pure given `textWidth`.
import { textWidth } from "./chartKit";

/** Line height as a multiple of the font size. */
export const LINE_H = 1.16;
const BIG = 15;
const SMALL = 9;
const TRAIL = /[\s,;:.\-\u2013\u2014(/&'"]+$/;

export type Fit = { mode: "name" | "amount" | "none"; fs: number; lines: string[]; /** the radius at which the name still fits */ needName: number; /** and the balance */ needAmt: number; cut: boolean };

const wrapWords = (words: string[], mw: number, fs: number): string[] | null => {
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (textWidth(w, fs, 500) > mw) return null;
    if (!cur) cur = w;
    else if (textWidth(`${cur} ${w}`, fs, 500) <= mw) cur = `${cur} ${w}`;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
};

/** `words` set in at most `n` lines of width `mw`; what does not fit is dropped whole words at a time and the last line ends in "…". Null when not even one word fits. */
export function cutName(name: string, mw: number, fs: number, n = 2): string[] | null {
  const words = name.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let i = 0;
  for (let l = 0; l < n && i < words.length; l++) {
    let cur = "";
    while (i < words.length) {
      const t = cur ? `${cur} ${words[i]}` : words[i]!;
      if (textWidth(t, fs, 500) > mw) break;
      cur = t;
      i++;
    }
    if (!cur) break;
    lines.push(cur);
  }
  if (!lines.length) return null;
  if (i >= words.length) return lines;
  // something is left: end the last line with "…", dropping whole words (never a comma or other mark before it)
  let ws = lines[lines.length - 1]!.split(" ");
  while (ws.length) {
    const t = `${ws.join(" ").replace(TRAIL, "")}\u2026`;
    if (ws.join(" ").replace(TRAIL, "") && textWidth(t, fs, 500) <= mw) {
      lines[lines.length - 1] = t;
      return lines;
    }
    ws = ws.slice(0, -1);
  }
  // the whole last line went: end the one above instead
  lines.pop();
  if (!lines.length) return null;
  const prev = lines[lines.length - 1]!.split(" ");
  for (let m = prev.length; m > 0; m--) {
    const base = prev.slice(0, m).join(" ").replace(TRAIL, "");
    if (base && textWidth(`${base}\u2026`, fs, 500) <= mw) {
      lines[lines.length - 1] = `${base}\u2026`;
      return lines;
    }
  }
  return null;
}

export function fitSingle(name: string, amt: string, r: number): Fit {
  const words = name.split(/\s+/).filter(Boolean);
  const amtNeed = (fs: number) => Math.hypot(textWidth(amt, fs * 0.95, 400) / 2, fs * 0.58) + 3;
  const chord = (rad: number, blockH: number) => 2 * Math.sqrt(Math.max(0, (rad - 3) ** 2 - (blockH / 2) ** 2));
  const none: Fit = { mode: "none", fs: SMALL, lines: [], needName: Infinity, needAmt: Infinity, cut: false };
  if (r <= 0) return none;
  for (let fs = BIG; fs >= SMALL; fs--) {
    for (const nl of [1, 2]) {
      const blockH = (nl + 1) * fs * LINE_H;
      if (blockH / 2 + 3 >= r) continue;
      const lines = wrapWords(words, chord(r, blockH), fs);
      if (!lines || lines.length > nl) continue;
      const lw = lines.reduce((w, l) => Math.max(w, textWidth(l, fs, 500)), 0);
      const needName = Math.hypot(lw / 2, blockH / 2) + 3;
      if (needName <= r && amtNeed(fs) <= r) return { mode: "name", fs, lines, needName, needAmt: amtNeed(fs), cut: false };
    }
  }
  // no fs shows the whole name: the cut one at the smallest size, over two lines
  const blockH = 3 * SMALL * LINE_H;
  if (blockH / 2 + 3 < r) {
    const lines = cutName(name, chord(r, blockH), SMALL, 2);
    if (lines) {
      const lw = lines.reduce((w, l) => Math.max(w, textWidth(l, SMALL, 500)), 0);
      const needName = Math.hypot(lw / 2, ((lines.length + 1) * SMALL * LINE_H) / 2) + 3;
      if (needName <= r && amtNeed(SMALL) <= r) return { mode: "name", fs: SMALL, lines, needName, needAmt: amtNeed(SMALL), cut: true };
    }
  }
  // the balance alone, as large as the circle allows
  for (let fs = 12; fs >= SMALL; fs--) if (amtNeed(fs) <= r) return { mode: "amount", fs, lines: [], needName: Infinity, needAmt: amtNeed(fs), cut: false };
  return none;
}
