import { untrusted } from "../../ai/redact";

// (W5) What a read tool hands back, and the ledger of every figure in it.
//
// A tool builds its answer through one `Builder`. Every money amount goes
// through `b.m(cents)`, every date through `b.d(iso)`, every count through
// `b.n(k)`, every percentage through `b.p(x)`, every outside string (a store
// name, a category the household typed) through `b.name(raw)`. The builder
// remembers each one: the figure guard (guard.ts) accepts an answer figure only
// when it is in that list, so a number the model writes can only be a number
// code produced in this turn.

export interface Money {
  /** Integer cents, signed as the tool states it (see the field's name for the meaning). */
  cents: number;
  /** Whole dollars, already formatted: "$1,235", "-$40". The text a model copies. */
  display: string;
}

/** Whole-dollar text for an amount in cents (half away from zero). */
export function dollars(cents: number): string {
  const abs = Math.round(Math.abs(cents) / 100);
  return `${cents < 0 && abs > 0 ? "-" : ""}$${abs.toLocaleString("en-US")}`;
}

export interface ToolOut {
  tool: string;
  /** What the model reads (names are wrapped for the model by `modelJson`). */
  data: Record<string, unknown>;
  figures: Money[];
  /** YYYY-MM-DD dates the data contains (today is always one). */
  dates: string[];
  /** YYYY-MM months the data contains. */
  months: string[];
  /** Counts the data contains (list sizes, numbers of days, charges). */
  counts: number[];
  /** Percentages the data contains. */
  percents: number[];
  /** Outside strings the data contains (store names, category names). */
  names: string[];
}

export class Builder {
  private readonly figs = new Map<string, Money>();
  private readonly dateSet = new Set<string>();
  private readonly monthSet = new Set<string>();
  private readonly countSet = new Set<number>();
  private readonly pctSet = new Set<number>();
  private readonly nameSet = new Set<string>();

  constructor(
    readonly tool: string,
    today: string,
  ) {
    this.dateSet.add(today);
  }

  m(cents: number): Money {
    const c = Math.round(cents);
    const money: Money = { cents: c, display: dollars(c) };
    this.figs.set(String(c), money);
    return money;
  }
  d<T extends string | null>(iso: T): T {
    if (iso) this.dateSet.add(iso.slice(0, 10));
    return iso;
  }
  mo<T extends string | null>(ym: T): T {
    if (ym) this.monthSet.add(ym.slice(0, 7));
    return ym;
  }
  n(count: number): number {
    this.countSet.add(count);
    return count;
  }
  p(pct: number): number {
    this.pctSet.add(pct);
    return pct;
  }
  name(raw: string): string {
    const s = raw.trim();
    if (s) this.nameSet.add(s);
    return s;
  }

  finish(data: Record<string, unknown>): ToolOut {
    return {
      tool: this.tool,
      data,
      figures: [...this.figs.values()],
      dates: [...this.dateSet],
      months: [...this.monthSet],
      counts: [...this.countSet],
      percents: [...this.pctSet],
      names: [...this.nameSet],
    };
  }
}

/** A name as the model sees it: runs of 3 or more digits are hidden, so a number inside a store name can never be mistaken for, or copied as, a figure. */
export const maskName = (s: string): string => s.replace(/\d{3,}/g, "###");

/** The JSON text a model reads: the data, the `figures` list, and every outside string wrapped as untrusted data. */
export function modelJson(out: ToolOut): string {
  const names = new Set(out.names);
  const body = {
    tool: out.tool,
    ...out.data,
    figures: out.figures.map((f) => ({ cents: f.cents, display: f.display })),
  };
  return JSON.stringify(body, (_k, v) => (typeof v === "string" && names.has(v) ? untrusted("name", maskName(v)) : v));
}

export const toolError = (tool: string, error: string): string => JSON.stringify({ tool, error });
