import { maskName, type Money, type ToolOut } from "./figures";

// (W5) THE FIGURE GUARD. After a model writes an answer, code reads every money
// figure, date, count and percentage in it and requires each to be one this
// turn's tool results contained. Nothing derived is allowed: a difference or a
// sum the model works out itself is not a figure a tool gave it, so it fails
// (the tools return the differences people ask for: left, over, cushion).
//
// Money: "$1,235" matches a figure that rounds to 1,235 dollars (round, never
// floor); "$1,234.56" must be that exact amount in cents. "$1.2k", "$1.5
// million" and number words before "dollars" can never be verified and fail.
// Dates, counts and percentages are looked up the same way. Text a tool marked
// as a name (a store, a category) is cut out before the bare-number check, so
// "7-Eleven" is not a count; it is never cut out of the money check. Only names a
// tool PRODUCED are names: nothing the model typed into a tool input is one, and a
// name is cut out in the form the model was shown (runs of 3+ digits hidden).
//
// How the guard is hardened against writing a figure around it:
//   - the answer is NFKC-normalised; any decimal digit that is still not 0-9 (Arabic-Indic,
//     Devanagari ...) and any invisible format character is refused;
//   - a digit touching a letter ("1200k", "1234USD", "USD1234", "450dollars", "1.2k") is refused,
//     except an ordinal ("15th"), which must be a day-of-month of a date a tool returned;
//   - number words from two upward, tens, hundred/thousand/million, dozen and the ratio words
//     (half, double, twice, triple, quarter) are refused: the model is told to write digits.
//     "one" passes only in plain idioms ("the one thing");
//   - "12 percent" and "12%" must be a percentage a tool returned, never a count.
//
//   - a digit touching "_" is refused like one touching a letter (markdown italics around a number);
//   - a money figure followed by "." and a digit run that is not 2 digits ("$71.000") is refused;
//   - any character of category Nl or No (Roman-numeral glyphs, CJK numerals, circled and superscript digits),
//     any letter outside the Latin script, the number emoji, and an upper-case Roman numeral token ("MCDL")
//     are refused: they write a number with no ASCII digit.
//
// WHAT THIS CANNOT CATCH, stated plainly. The guard proves a figure was in this turn's tool
// results; it cannot prove the figure is about what the sentence says. So:
//   - a figure that IS in the tool results but belongs to something else passes
//     ("Dining is $1,200 over" with $1,200 taken from rent);
//   - a sign flip or a left/over swap passes ("$40 left" when it is $40 over), except for the one
//     cheap check below: where a figure appears under exactly one meaning in the results
//     (spent; in hand = left, remaining, under, to spare, ahead, available, saved; over budget =
//     over, short, behind; a debt = owed, past due, overdrawn), a word of another meaning within 3 words of
//     it, either side, is refused when no word beside it agrees ("over $71" for a spent figure);
//   - a true figure in a false claim passes ("you are debt free" next to a real date);
//   - names, ordering and plain-language claims ("the biggest", "improving") are not checked.
// Code computes figures; this check only keeps the model from inventing them.

export interface Known {
  /** Whole-dollar readings (rounded) of every money figure, by absolute value. */
  wholes: Set<number>;
  /** Exact cents (absolute) of every money figure. */
  cents: Map<number, Money>;
  dates: Set<string>;
  months: Set<string>;
  counts: Set<number>;
  percents: Set<number>;
  names: Set<string>;
  years: Set<number>;
  /** Whole dollars -> the labels (spent / left / over / owed / other) that figure carries across the results. */
  labels: Map<number, Set<string>>;
}

// Four meanings a figure can carry, and the words that say each. Over a budget line and owed on a debt are different
// facts, so they are different meanings: "$40 past due" must not stand in for "$40 over". A figure the results show under exactly one meaning
// may not sit beside a word of another (up to 3 words away, any punctuation between, either side).
type Label = "spent" | "hand" | "red" | "debt" | "other";
const LABEL_GROUP: Record<string, Exclude<Label, "other">> = {
  spent: "spent",
  left: "hand", remaining: "hand", under: "hand", spare: "hand", ahead: "hand", available: "hand", saved: "hand",
  over: "red", short: "red", behind: "red",
  owed: "debt", pastdue: "debt", overdrawn: "debt",
};

function labelOf(tool: string, key: string): Label {
  if (key === "spent") return "spent";
  if (key === "left") return "hand";
  if (key === "over" || key === "overTotal") return "red";
  if (tool === "debts" && (key === "total" || key === "balance")) return "debt"; // owed
  return "other";
}

/** The label words of a stretch of text, nearest first from `fromEnd` (true = the stretch sits before the figure). */
function labelWords(segment: string, fromEnd: boolean): string[] {
  const words = (segment.toLowerCase().replace(/\bto spare\b/g, "spare").replace(/\bpast due\b/g, "pastdue").match(/[a-z]+/g) ?? []);
  const near = fromEnd ? words.slice(-3).reverse() : words.slice(0, 3);
  return near.filter((w) => LABEL_GROUP[w] !== undefined);
}

function collectLabels(tool: string, node: unknown, key: string, into: Map<number, Set<string>>): void {
  if (Array.isArray(node)) {
    for (const x of node) collectLabels(tool, x, key, into);
    return;
  }
  if (node && typeof node === "object") {
    const o = node as Record<string, unknown>;
    if (typeof o.cents === "number" && typeof o.display === "string") {
      const w = Math.round(Math.abs(o.cents) / 100);
      const set = into.get(w) ?? new Set<string>();
      set.add(labelOf(tool, key));
      into.set(w, set);
      return;
    }
    for (const [k, v] of Object.entries(o)) collectLabels(tool, v, k, into);
  }
}

export function knownOf(outs: readonly ToolOut[], extraNames: readonly string[] = []): Known {
  const k: Known = {
    wholes: new Set(),
    cents: new Map(),
    dates: new Set(),
    months: new Set(),
    counts: new Set(),
    percents: new Set(),
    names: new Set(),
    years: new Set(),
    labels: new Map(),
  };
  for (const o of outs) {
    collectLabels(o.tool, o.data, "", k.labels);
    for (const f of o.figures) {
      const c = Math.abs(f.cents);
      k.cents.set(c, f);
      k.wholes.add(Math.round(c / 100));
    }
    for (const d of o.dates) {
      k.dates.add(d);
      k.years.add(Number(d.slice(0, 4)));
    }
    for (const m of o.months) {
      k.months.add(m);
      k.years.add(Number(m.slice(0, 4)));
    }
    for (const c of o.counts) k.counts.add(c);
    for (const p of o.percents) k.percents.add(p);
    for (const n of o.names) k.names.add(maskName(n));
  }
  // Words the member typed that code (never the model) echoes back: the fixed answerer passes them here.
  for (const n of extraNames) k.names.add(maskName(n));
  return k;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_ABBR = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
// Number words are never allowed from "two" up: the prompt says to write every number in digits.
const NUMBER_WORDS = new Set([
  "zero", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
  "seventeen", "eighteen", "nineteen", "twenty", "thirty", "forty", "fourty", "fifty", "sixty", "seventy", "eighty", "ninety",
  "hundred", "hundreds", "thousand", "thousands", "million", "millions", "billion", "billions", "trillion", "dozen", "dozens", "grand",
  "half", "halves", "double", "doubled", "twice", "triple", "tripled", "thrice", "couple", "pair",
]);
// "one" is a count too. It passes only where it is plainly a pronoun or idiom: "the one thing", "no one", "one of".
const ONE_OK_BEFORE = /\b(?:the|this|that|no|any|every|each|which)\s+$/;
const ONE_OK_AFTER = /^\s*(?:thing|way|that|which|who|place|reason|step|to|of|or)\b/;
const FRACTION_WORDS = /\b(?:(?:a|one|three|per|the)\s+quarters?(?:\s+of)?|quarters?\s+of|(?:a|one)\s+(?:third|fifth|sixth|seventh|eighth|tenth)s?)\b/i;

const monthIndex = (w: string): number => {
  const l = w.toLowerCase().replace(/\.$/, "");
  const i = MONTHS.indexOf(l);
  return i >= 0 ? i : MONTH_ABBR.indexOf(l.slice(0, 3));
};

// Money: $1,234 · $1234.5 · $ 12 · -$40 · "1,234 dollars" · "1234 bucks"
const MONEY_SIGN = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?!\d|,\d|\.\d)(\s?(?:k|m|mm|thousand|million|grand|bn|billion)\b)?/gi;
const MONEY_WORD = /(?<![\d.,$])\b(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s+(?:dollars|bucks)\b/gi;
const NUMBER_WORD_MONEY = /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|grand)\b[\w\s-]{0,30}?\b(?:dollars|bucks)\b/gi;

const MON = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?";
const DATE_ISO = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
const DATE_MD = new RegExp(`\\b(${MON})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, "g");
const DATE_DM = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MON})(?:,?\\s+(\\d{4}))?\\b`, "g");
const DATE_MY = new RegExp(`\\b(${MON})\\s+(\\d{4})\\b`, "g");
const DATE_SLASH = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g;
const MONTH_ONLY = new RegExp(`\\b(${MON})(?![a-z])`, "g");
const WEEKDAY = /\b(Mon|Tues?|Wed(?:nes)?|Thu(?:rs?)?|Fri|Sat(?:ur)?|Sun)(?:day)?\b/g;
const PERCENT = /(\d+(?:\.\d+)?)\s?(?:%|(?:percent|per cent|pct)(?![a-z]))/gi;
const BARE = /(?<![\w$])-?\d+(?:\.\d+)?(?![\w])/g;
const ORDINAL = /(?<![\w.])(\d{1,2})(?:st|nd|rd|th)(?![a-z0-9])/gi;

export interface GuardResult {
  ok: boolean;
  /** What failed, as written in the answer. */
  missing: string[];
  /** The tool figures the answer used. */
  used: Money[];
}

const blank = (s: string, re: RegExp, on?: (m: RegExpMatchArray) => void): string =>
  s.replace(re, (...args) => {
    const m = args.slice(0, -2) as unknown as RegExpMatchArray;
    on?.(m);
    return " ".repeat(String(args[0]).length);
  });

const fullDay = (y: number, mo: number, d: number): string => `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const weekdayOf = (iso: string): number => new Date(`${iso}T00:00:00Z`).getUTCDay();

export function checkAnswer(answer: string, k: Known): GuardResult {
  const missing: string[] = [];
  const used = new Map<number, Money>();
  // Fractions written as one glyph ("½") cannot be checked; refuse them before normalising turns them into "1⁄2".
  if (/[\u00bc-\u00be\u2150-\u215f\u2189]/.test(answer)) missing.push("a fraction glyph");
  // A number written with no ASCII digit: Roman-numeral glyphs, CJK numerals, circled / superscript / vulgar forms (Nl, No), number emoji.
  const glyph = answer.match(/[\p{Nl}\p{No}\u{1F51F}\u{1F4AF}]/u);
  if (glyph) missing.push(glyph[0]);
  let s = answer.normalize("NFKC");
  // After NFKC only ASCII digits may remain: any other decimal digit (Arabic-Indic ...) hides a number from every check below.
  const oddDigit = s.match(/(?![0-9])\p{Nd}/u);
  if (oddDigit) missing.push(oddDigit[0]);
  // Invisible format characters (zero-width space, joiners, soft hyphen) can split a number so no pattern sees it whole.
  const hidden = s.match(/\p{Cf}/u);
  if (hidden) missing.push("a hidden character");
  s = s.replace(/\bH2\b/g, "  ");
  const text0 = s;

  // ── money ────────────────────────────────────────────────────────────────
  const money = (m: RegExpMatchArray, written: string): void => {
    const [, whole, frac, suffix] = m as unknown as [string, string, string | undefined, string | undefined];
    if (suffix) return void missing.push(written);
    const dollarsN = Number(whole.replace(/,/g, ""));
    if (frac !== undefined) {
      const c = dollarsN * 100 + Number(frac.padEnd(2, "0"));
      const hit = k.cents.get(c);
      if (hit) used.set(Math.abs(hit.cents), hit);
      else missing.push(written);
      return;
    }
    if (k.wholes.has(dollarsN)) {
      for (const [c, f] of k.cents) if (Math.round(c / 100) === dollarsN) used.set(c, f);
    } else missing.push(written);
  };
  s = blank(s, NUMBER_WORD_MONEY, (m) => missing.push(String(m[0]).trim()));
  const moneyAt: Array<{ start: number; end: number; whole: number }> = [];
  const moneySpans: Array<[number, number]> = [];
  s = s.replace(MONEY_SIGN, (...args) => {
    const m = args.slice(0, -2) as unknown as RegExpMatchArray;
    const at = args[args.length - 2] as number;
    money(m, String(args[0]));
    moneySpans.push([at, at + String(args[0]).length]);
    if (!m[3]) moneyAt.push({ start: at, end: at + String(args[0]).length, whole: Math.round((Number(String(m[1]).replace(/,/g, "")) * 100 + Number(String(m[2] ?? "0").padEnd(2, "0"))) / 100) });
    return " ".repeat(String(args[0]).length);
  });
  s = blank(s, MONEY_WORD, (m) => money(m, m[0]));
  // A "$" figure the patterns above could not read whole ("$71.000", "$1,2345") is not a figure a tool gave.
  s = blank(s, /\$\s?[.,]*\d[\d.,]*/g, (m) => missing.push(m[0]!.trim()));

  // The label check: a figure the results show under exactly one meaning (spent / in hand / over budget / a debt) is refused when
  // the nearest meaning-word on a side of it belongs to another meaning and no word beside it agrees with it.
  // A word between two figures stops at the next figure and at a sentence end, so "Spent $71, left $79" is judged per figure.
  moneyAt.sort((a, b) => a.start - b.start);
  for (let i = 0; i < moneyAt.length; i++) {
    const f = moneyAt[i]!;
    const set = k.labels.get(f.whole);
    if (!set || set.size !== 1) continue;
    const only = [...set][0] as Label;
    if (only === "other") continue;
    const prevEnd = i > 0 ? moneyAt[i - 1]!.end : 0;
    const nextStart = i + 1 < moneyAt.length ? moneyAt[i + 1]!.start : text0.length;
    const cutBefore = text0.slice(prevEnd, f.start).split(/[.!?;\n]/).pop() ?? "";
    const cutAfter = text0.slice(f.end, nextStart).split(/[.!?;\n]/)[0] ?? "";
    const sides = [labelWords(cutBefore, true)[0], labelWords(cutAfter, false)[0]].filter((w): w is string => w !== undefined);
    if (sides.length > 0 && !sides.some((w) => LABEL_GROUP[w] === only)) missing.push(`${sides[0]} ${text0.slice(f.start, f.end).trim()}`);
  }

  // ── dates ────────────────────────────────────────────────────────────────
  const hasDay = (mo: number, d: number, y?: number): boolean => {
    for (const iso of k.dates) {
      if (Number(iso.slice(5, 7)) === mo && Number(iso.slice(8, 10)) === d && (y === undefined || Number(iso.slice(0, 4)) === y)) return true;
    }
    return false;
  };
  const hasMonth = (mo: number, y?: number): boolean => {
    for (const ym of [...k.months, ...k.dates]) {
      if (Number(ym.slice(5, 7)) === mo && (y === undefined || Number(ym.slice(0, 4)) === y)) return true;
    }
    return false;
  };
  s = blank(s, DATE_ISO, (m) => {
    if (!k.dates.has(fullDay(+m[1]!, +m[2]!, +m[3]!)) ) missing.push(m[0]!);
  });
  s = blank(s, DATE_MD, (m) => {
    const mo = monthIndex(m[1]!) + 1;
    if (!hasDay(mo, +m[2]!, m[3] ? +m[3] : undefined)) missing.push(m[0]!);
  });
  s = blank(s, DATE_DM, (m) => {
    const mo = monthIndex(m[2]!) + 1;
    if (!hasDay(mo, +m[1]!, m[3] ? +m[3] : undefined)) missing.push(m[0]!);
  });
  s = blank(s, DATE_MY, (m) => {
    if (!hasMonth(monthIndex(m[1]!) + 1, +m[2]!)) missing.push(m[0]!);
  });
  s = blank(s, DATE_SLASH, (m) => {
    const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : undefined;
    if (!hasDay(+m[1]!, +m[2]!, y)) missing.push(m[0]!);
  });
  s = blank(s, MONTH_ONLY, (m) => {
    // A bare "May" is also a verb: only the capitalised, non-sentence-start reading counts, and only when it is a month.
    if (m[1]!.toLowerCase() === "may") return;
    if (!hasMonth(monthIndex(m[1]!) + 1)) missing.push(m[0]!);
  });
  s = blank(s, WEEKDAY, (m) => {
    const w = m[1]!.toLowerCase();
    const idx = WEEKDAYS.findIndex((d) => d.startsWith(w.slice(0, 3)));
    if (idx < 0) return;
    if (![...k.dates].some((iso) => weekdayOf(iso) === idx)) missing.push(m[0]!);
  });

  // ── percentages ──────────────────────────────────────────────────────────
  s = blank(s, PERCENT, (m) => {
    const v = Number(m[1]);
    const ok = [...k.percents].some((p) => p === v || Math.round(p) === v || Math.round(p * 10) / 10 === v);
    if (!ok) missing.push(m[0]!);
  });

  // ── counts: every bare number left, with the tools' names cut out first ──
  // (a name is cut out in the form the model was shown, digit runs hidden; a name with no letter is never cut out)
  for (const n of [...k.names].sort((a, c) => c.length - a.length)) {
    if (n.length >= 2 && /[a-z]/i.test(n)) s = s.split(n).join(" ".repeat(n.length));
  }
  // Any letter outside the Latin script (CJK numerals, Greek, Cyrillic ...) can write a number the checks cannot read.
  const foreign = s.match(/(?!\p{Script=Latin})\p{L}/u);
  if (foreign) missing.push(foreign[0]);
  // An upper-case Roman numeral ("MCDL"), unless a tool produced it as a name (names are already cut out above).
  for (const m of s.matchAll(/(?<![A-Za-z])[IVXLCDM]{2,}(?![A-Za-z])/g)) {
    if (/^M{0,4}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(m[0])) missing.push(m[0]);
  }
  // An ordinal is a day-of-month: it must be one of a date a tool returned.
  s = blank(s, ORDINAL, (m) => {
    const day = Number(m[1]);
    if (![...k.dates].some((iso) => Number(iso.slice(8, 10)) === day)) missing.push(m[0]!);
  });
  // A digit run touching a letter ("1200k", "1234USD", "USD1234", "450dollars", "1.2k") is a figure written around the money check.
  for (const m of s.matchAll(/[a-z_]+[\d]+[\w.]*|_+\d[\w.]*|\d[\d,.]*[a-z_]+\w*/gi)) missing.push(m[0]);
  s = s.replace(/[a-z_]+[\d]+[\w.]*|_+\d[\w.]*|\d[\d,.]*[a-z_]+\w*/gi, (t) => " ".repeat(t.length));
  s = s.replace(BARE, (tok) => {
    const v = Number(tok);
    const isYear = Number.isInteger(v) && v >= 1900 && v <= 2100 && k.years.has(v);
    if (!isYear && !k.counts.has(v)) missing.push(tok);
    return " ".repeat(tok.length);
  });
  const low = s.toLowerCase();
  for (const m of low.matchAll(/\b[a-z]+\b/g)) {
    const w = m[0];
    if (NUMBER_WORDS.has(w)) missing.push(w);
    else if (w === "one") {
      const before = low.slice(0, m.index);
      const after = low.slice(m.index! + 3);
      if (!ONE_OK_BEFORE.test(before) && !ONE_OK_AFTER.test(after)) missing.push(w);
    }
  }
  const frac = FRACTION_WORDS.exec(low);
  if (frac) missing.push(frac[0]);

  return { ok: missing.length === 0, missing: [...new Set(missing)], used: [...used.values()] };
}
