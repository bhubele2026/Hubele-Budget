import type { Money, ToolOut } from "./figures";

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
// "7-Eleven" is not a count; it is never cut out of the money check.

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
}

export function knownOf(outs: readonly ToolOut[]): Known {
  const k: Known = {
    wholes: new Set(),
    cents: new Map(),
    dates: new Set(),
    months: new Set(),
    counts: new Set(),
    percents: new Set(),
    names: new Set(),
    years: new Set(),
  };
  for (const o of outs) {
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
    for (const n of o.names) k.names.add(n);
  }
  return k;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_ABBR = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const WORD_NUMBERS: Record<string, number> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
};

const monthIndex = (w: string): number => {
  const l = w.toLowerCase().replace(/\.$/, "");
  const i = MONTHS.indexOf(l);
  return i >= 0 ? i : MONTH_ABBR.indexOf(l.slice(0, 3));
};

// Money: $1,234 · $1234.5 · $ 12 · -$40 · "1,234 dollars" · "1234 bucks"
const MONEY_SIGN = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?!\d|,\d)(\s?(?:k|m|mm|thousand|million|grand|bn|billion)\b)?/gi;
const MONEY_WORD = /\b(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s+(?:dollars|bucks)\b/gi;
const NUMBER_WORD_MONEY = /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|grand)\b[\w\s-]{0,30}?\b(?:dollars|bucks)\b/gi;

const MON = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?";
const DATE_ISO = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
const DATE_MD = new RegExp(`\\b(${MON})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, "g");
const DATE_DM = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MON})(?:,?\\s+(\\d{4}))?\\b`, "g");
const DATE_MY = new RegExp(`\\b(${MON})\\s+(\\d{4})\\b`, "g");
const DATE_SLASH = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g;
const MONTH_ONLY = new RegExp(`\\b(${MON})(?![a-z])`, "g");
const WEEKDAY = /\b(Mon|Tues?|Wed(?:nes)?|Thu(?:rs?)?|Fri|Sat(?:ur)?|Sun)(?:day)?\b/g;
const PERCENT = /(\d+(?:\.\d+)?)\s?%/g;
const BARE = /(?<![\w.$])-?\d+(?:\.\d+)?(?![\w])/g;
const ORDINAL = /\b\d+(?:st|nd|rd|th)\b/g;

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
  let s = answer;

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
  s = blank(s, MONEY_SIGN, (m) => money(m, m[0]));
  s = blank(s, MONEY_WORD, (m) => money(m, m[0]));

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
  for (const n of [...k.names].sort((a, c) => c.length - a.length)) {
    if (n.length >= 2) s = s.split(n).join(" ".repeat(n.length));
  }
  s = blank(s, ORDINAL);
  s = s.replace(BARE, (tok) => {
    const v = Number(tok);
    const isYear = Number.isInteger(v) && v >= 1900 && v <= 2100 && k.years.has(v);
    if (!isYear && !k.counts.has(v)) missing.push(tok);
    return " ".repeat(tok.length);
  });
  for (const w of s.toLowerCase().match(/\b[a-z]+\b/g) ?? []) {
    const v = WORD_NUMBERS[w];
    if (v !== undefined && !k.counts.has(v)) missing.push(w);
  }

  return { ok: missing.length === 0, missing: [...new Set(missing)], used: [...used.values()] };
}
