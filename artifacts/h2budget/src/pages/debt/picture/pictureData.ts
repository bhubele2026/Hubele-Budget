// The Picture's numbers. NOTHING is simulated here: every figure is a reading of the plan's own run
// (`SimResult` from the shared avalanche-core engine, the one that produces the page's debt-free month).
//   - month 0 is today (each debt's startBalance in the first month);
//   - month i (1..N) is the END of the plan's i-th month (that month's endBalance);
//   - N is the plan's own length, so the last month is the debt-free month the page prints.
// The sum of the layers in any month is the plan's `totalBalanceEnd` for that month (pinned in the tests).
import type { SimResult } from "@/lib/avalanche";

export type PictureDebt = {
  id: string;
  name: string;
  /** APR as the plan holds it (a fraction: 0.2499). */
  apr: number;
  /** Balance today. */
  balance: number;
  /** Balance at each of the picture's points (point 0 = today); 0 from the payoff point on. */
  series: number[];
  /** Index of the point where the debt reaches $0. */
  payoffIndex: number;
  /** x (months or days from today, see `PictureData.unit`) where the debt reaches $0. */
  payoffX: number;
  /** The calendar day/month the debt is gone. */
  payoffDate: Date;
  /** x where the plan's extra payment first lands on this debt; null when it never does. */
  firstExtraX: number | null;
  firstExtraDate: Date | null;
  /** (click-in 2b) Monthly plan only: what the plan pays this debt in each month, minimum and extra (index m = month m; 0 = today). */
  paid?: number[];
  /** (click-in 2b) Monthly plan only: all the minimums and all the extra the plan pays this debt, to its payoff month. */
  minPaidTotal?: number;
  extraPaidTotal?: number;
};

export type PictureData = {
  /** Monthly households: the plan's own months. Weekly: the weekly plan's payment days, x in days. */
  unit: "month" | "day";
  /** x of the last point = the debt-free moment. */
  xMax: number;
  /** x of every point (0 = today); series are aligned to it. */
  xs: number[];
  /** Candidate axis ticks, thinned to fit by the chart. */
  ticks: Array<{ x: number; label: string }>;
  /** The debt-free date as the page prints it. */
  debtFreeDate: Date;
  /** The plan's length in whole months (the headline's "N months in all"). */
  months: number;
  total: number;
  /** Every debt the plan carries, in payoff order (first gone first); ties by lower APR first. */
  debts: PictureDebt[];
  /** The sum of all layers at each point. */
  totals: number[];
  /** (click-in 2b) A plain-word name for each point, aligned to `xs`: "Today", "March 2028", "Fri, Mar 3". */
  labels?: string[];
};

const EPS = 0.005;

/** The monthly plan's run as a picture; null when there is nothing to draw (no debts, or the plan never finishes). */
export function buildPicture(
  sim: SimResult,
  info: ReadonlyMap<string, { name: string; apr: number }>,
): PictureData | null {
  if (sim.ranOutOfTime || !sim.debtFreeDate || sim.months.length === 0) return null;
  const N = sim.months.length;
  const first = sim.months[0]!;
  const monthDates = sim.months.map((m) => m.date);
  const debts: PictureDebt[] = [];
  for (const snap of first.perDebt) {
    if (snap.startBalance <= EPS) continue;
    const series = [snap.startBalance];
    const paid = [0];
    let minPaidTotal = 0;
    let extraPaidTotal = 0;
    let payoffMonth = N;
    let firstExtra: number | null = null;
    let gone = false;
    for (let i = 0; i < N; i++) {
      const p = sim.months[i]!.perDebt.find((x) => x.id === snap.id);
      const end = p ? p.endBalance : 0;
      series.push(gone ? 0 : end);
      paid.push(gone || !p ? 0 : Math.round((p.minPaid + p.extraPaid) * 100) / 100);
      if (!gone && p) {
        minPaidTotal += p.minPaid;
        extraPaidTotal += p.extraPaid;
      }
      if (p && p.extraPaid > EPS && firstExtra === null) firstExtra = i + 1;
      if (!gone && end <= EPS) {
        gone = true;
        payoffMonth = i + 1;
        series[i + 1] = 0;
      }
    }
    const meta = info.get(snap.id);
    debts.push({
      id: snap.id,
      name: meta?.name ?? snap.name,
      apr: meta?.apr ?? 0,
      balance: snap.startBalance,
      series,
      payoffIndex: payoffMonth,
      payoffX: payoffMonth,
      payoffDate: monthDates[payoffMonth - 1]!,
      firstExtraX: firstExtra === null ? null : firstExtra - 1,
      firstExtraDate: firstExtra === null ? null : monthDates[firstExtra - 1]!,
      paid,
      minPaidTotal: Math.round(minPaidTotal * 100) / 100,
      extraPaidTotal: Math.round(extraPaidTotal * 100) / 100,
    });
  }
  if (debts.length === 0) return null;
  debts.sort(byPayoff);
  const xs = Array.from({ length: N + 1 }, (_, i) => i);
  return {
    unit: "month",
    xMax: N,
    xs,
    ticks: xs.map((x) => ({ x, label: x === 0 ? "Today" : shortMonth(monthDates[x - 1]!) })),
    debtFreeDate: sim.debtFreeDate,
    months: N,
    total: sum(debts, 0),
    debts,
    totals: xs.map((_, m) => sum(debts, m)),
    labels: xs.map((x) => (x === 0 ? "Today" : longMonth(monthDates[x - 1]!))),
  };
}

const byPayoff = (a: PictureDebt, b: PictureDebt) =>
  a.payoffX - b.payoffX || a.apr - b.apr || a.name.localeCompare(b.name);
const sum = (debts: PictureDebt[], i: number) => debts.reduce((s, d) => s + d.series[i]!, 0);

/** The shape of `GET /avalanche/weekly/picture` this file reads (the generated type carries the same fields). */
export type WeeklyPictureInput = {
  today: string;
  weeks: string[];
  debts: Array<{
    debtId: string;
    name: string;
    apr: number;
    balance: number;
    owed: number[];
    firstExtraWeek: number | null;
    payoffDate: string | null;
  }>;
  debtFreeDate: string | null;
  ranOutOfTime: boolean;
};

const localDate = (iso: string) => new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
const dayNo = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000;

/**
 * The weekly plan as a picture. The balances are the planner's own, read at each payment day; a debt a minimum
 * finishes between two payment days gets its own point on its payoff day (the other debts are interpolated there,
 * nothing else is invented), and the line ends on the plan's debt-free day.
 */
export function buildWeeklyPicture(
  w: WeeklyPictureInput,
  info: ReadonlyMap<string, { name: string; apr?: number }>,
): PictureData | null {
  if (w.ranOutOfTime || !w.debtFreeDate || w.debts.length === 0) return null;
  const t0 = dayNo(w.today);
  const dayX = (iso: string) => dayNo(iso) - t0;
  // Points: today, every payment day, every payoff day not already one, and the debt-free day.
  const days = new Set<number>([0]);
  w.weeks.forEach((d) => days.add(dayX(d)));
  for (const d of w.debts) if (d.payoffDate) days.add(dayX(d.payoffDate));
  days.add(dayX(w.debtFreeDate));
  const xs = [...days].filter((x) => x >= 0).sort((a, b) => a - b);
  const weekXs = [0, ...w.weeks.map(dayX)];
  const at = (d: WeeklyPictureInput["debts"][number], x: number): number => {
    const off = d.payoffDate ? dayX(d.payoffDate) : Infinity;
    if (x >= off) return 0;
    const vals = [d.balance, ...d.owed];
    const k = weekXs.findIndex((wx) => wx >= x);
    if (k < 0) return 0;
    if (weekXs[k] === x || k === 0) return vals[k] ?? 0;
    const x0 = weekXs[k - 1]!;
    const x1 = weekXs[k]!;
    return vals[k - 1]! + ((vals[k]! - vals[k - 1]!) * (x - x0)) / (x1 - x0);
  };
  const free = localDate(w.debtFreeDate);
  const start0 = localDate(w.today);
  const debts: PictureDebt[] = w.debts
    .filter((d) => d.balance > EPS && d.payoffDate)
    .map((d) => {
      const meta = info.get(d.debtId);
      const payoffX = dayX(d.payoffDate!);
      const series = xs.map((x) => at(d, x));
      // The very first payment day is the plan's first move: extra is on this debt from today, not after a stretch of minimums.
      const firstX = d.firstExtraWeek === null ? null : d.firstExtraWeek === 0 ? 0 : dayX(w.weeks[d.firstExtraWeek]!);
      return {
        id: d.debtId,
        name: meta?.name ?? d.name,
        apr: meta?.apr ?? d.apr,
        balance: d.balance,
        series,
        payoffIndex: xs.indexOf(payoffX),
        payoffX,
        payoffDate: localDate(d.payoffDate!),
        firstExtraX: firstX,
        firstExtraDate: d.firstExtraWeek === null ? null : localDate(w.weeks[d.firstExtraWeek]!),
      };
    });
  if (debts.length === 0) return null;
  debts.sort(byPayoff);
  const xMax = dayX(w.debtFreeDate);
  // Axis: today, then the 1st of every month up to the debt-free day.
  const ticks: PictureData["ticks"] = [{ x: 0, label: "Today" }];
  const start = localDate(w.today);
  for (let d = new Date(start.getFullYear(), start.getMonth() + 1, 1); d <= free; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
    ticks.push({ x: dayX(iso), label: shortMonth(d) });
  }
  return {
    unit: "day",
    xMax,
    xs,
    ticks,
    debtFreeDate: free,
    months: Math.max(1, Math.round(xMax / 30.4375)),
    total: sum(debts, 0),
    debts,
    totals: xs.map((_, i) => sum(debts, i)),
    labels: xs.map((x) => {
      if (x === 0) return "Today";
      const d = new Date(start0.getFullYear(), start0.getMonth(), start0.getDate() + x);
      return d.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric" });
    }),
  };
}

export const longMonth = (d: Date): string => d.toLocaleString("en-US", { month: "long", year: "numeric" });
/** "Mar ’27". */
export const shortMonth = (d: Date): string =>
  `${d.toLocaleString("en-US", { month: "short" })} ’${String(d.getFullYear()).slice(2)}`;

/** "24.99%", "7%", or "No interest". */
export function aprWords(apr: number): string {
  if (!(apr > 0)) return "No interest";
  const pct = Math.round(apr * 10000) / 100;
  return `${pct}%`;
}

/** A round axis step and top for `max`, about 5 gridlines. */
export function niceScale(max: number): { top: number; step: number } {
  const raw = Math.max(max, 1) / 5;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  const mult = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  const step = mult * pow;
  return { step, top: Math.ceil(max / step - 1e-9) * step };
}

/** "$0", "$500", "$10k", "$12.5k". */
export function axisMoney(v: number): string {
  if (v === 0) return "$0";
  if (v < 1000) return `$${Math.round(v)}`;
  const k = Math.round((v / 1000) * 10) / 10;
  return `$${k}k`;
}

/** The candidate ticks, kept left to right only while each is at least `minGap` px from the one before (and from the right edge). */
export function thinTicks(ticks: PictureData["ticks"], px: (x: number) => number, minGap = 62, rightLimit = Infinity): PictureData["ticks"] {
  const out: PictureData["ticks"] = [];
  let last = -Infinity;
  for (const t of ticks) {
    const p = px(t.x);
    if (p - last >= minGap && p <= rightLimit) {
      out.push(t);
      // "Today" is drawn starting at its tick, so the next label keeps clear of its width.
      last = p + (t.x === 0 ? 16 : 0);
    }
  }
  return out;
}

/** The blue ramp step for layer k of n, as a CSS colour: the design's six steps, blended when there are more or fewer. */
export function rampColor(k: number, n: number): string {
  if (n <= 1) return "var(--dp-s1)";
  const pos = (k / (n - 1)) * 5;
  const lo = Math.floor(pos);
  const hi = Math.min(5, Math.ceil(pos));
  const f = pos - lo;
  if (f < 1e-6 || lo === hi) return `var(--dp-s${lo + 1})`;
  return `color-mix(in srgb, var(--dp-s${lo + 1}) ${Math.round((1 - f) * 100)}%, var(--dp-s${hi + 1}))`;
}
