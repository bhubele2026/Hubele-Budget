// The Picture's numbers. NOTHING is simulated here: every figure is a reading of the plan's own run
// (`SimResult` from the shared avalanche-core engine, the one that produces the page's debt-free month).
//   - month 0 is today (each debt's startBalance in the first month);
//   - month i (1..N) is the END of the plan's i-th month (that month's endBalance);
//   - N is the plan's own length, so the last month is the debt-free month the page prints.
// The sum of the layers in any month is the plan's `totalBalanceEnd` for that month (pinned in the tests).
import { effectiveDebtBalance, inPayoffPopulation, isPaidOffDebt, payoffBasisOf, pendingPaymentTotalOf, type PendingAwareDebt } from "@workspace/avalanche-core/pendingDebt";
import { finishOrder } from "@workspace/avalanche-core";
import type { SimResult } from "@/lib/avalanche";

const EPS = 0.005;

/** What the debts list says has been paid: the sum, over exactly the debts the Overview's "% paid" uses, of what each started from
 * (`payoffBasisOf`) less what it owes now. Those are the active debts with a basis, and the finished ones (`isPaidOffDebt`: their whole anchor
 * is paid). `pct` is that share, the same number `payoffPct` gives. No new rule here. */
export function paidSoFar(debts: ReadonlyArray<PendingAwareDebt & { originalBalance?: number | string | null; status?: string | null }>): { paid: number; basis: number; pct: number | null } {
  let basis = 0;
  let owed = 0;
  for (const d of debts) {
    if (isPaidOffDebt(d)) {
      basis += Number(d.originalBalance);
      continue;
    }
    if (!inPayoffPopulation(d)) continue;
    const b = payoffBasisOf(d);
    if (b <= 0) continue;
    basis += b;
    owed += effectiveDebtBalance(d);
  }
  return { paid: Math.max(0, basis - owed), basis, pct: basis > 0 ? Math.max(0, Math.min(1, (basis - owed) / basis)) * 100 : null };
}

/** The picture with its finished debts attached: newest first (by `lastBalanceUpdate`), at most PAID_CAP, each a zero-balance debt carrying its anchor as `basis`. */
type FinishedInput = PendingAwareDebt & { id: string; name: string; originalBalance?: number | string | null; status?: string | null; lastBalanceUpdate?: string | null; paidOffOn?: string | null };

/**
 * A debt is FINISHED for the picture when it is archived at $0 (`isPaidOffDebt`), or when it is still active but what is paid and not yet posted covers it
 * (its netted figure, `effectiveDebtBalance`, is $0 or a credit) and it has a starting balance. The plan already reads such a debt as $0 and gives it no payment
 * (it nets before it plans), so the picture agrees with the plan: it is drawn as paid, not left out. No figure reads this: "% paid" and "$ left" already count
 * it as fully paid through its netted balance (`paidSoFar`), and `isPaidOffDebt` itself is unchanged.
 */
export function isFinishedForPicture(d: PendingAwareDebt & { originalBalance?: number | string | null; status?: string | null }): boolean {
  if (isPaidOffDebt(d)) return true;
  return (d.status ?? "active") === "active" && effectiveDebtBalance(d) <= EPS && pendingPaymentTotalOf(d) > 0 && (Number(d.originalBalance ?? 0) || 0) > 0;
}

export function withPaidDebts(
  p: PictureData,
  debts: ReadonlyArray<FinishedInput>,
  nameOf: (d: { id: string; name: string }) => string = (d) => d.name,
): PictureData {
  const day = (d: FinishedInput) => String(d.paidOffOn ?? d.lastBalanceUpdate ?? "");
  const done = debts
    .filter(isFinishedForPicture)
    .slice()
    .sort((a, b) => day(b).localeCompare(day(a)))
    .slice(0, PAID_CAP);
  const paidDebts: PictureDebt[] = done.map((d) => ({
    id: d.id,
    name: nameOf(d),
    apr: 0,
    balance: 0,
    basis: Number(d.originalBalance),
    series: p.xs.map(() => 0),
    payoffIndex: 0,
    payoffX: 0,
    payoffDate: p.debtFreeDate,
    firstExtraX: null,
    firstExtraDate: null,
    paid: true,
  }));
  return { ...p, paidDebts };
}

export type PictureDebt = {
  id: string;
  name: string;
  /** APR as the plan holds it (a fraction: 0.2499). */
  apr: number;
  /** Balance today. */
  balance: number;
  /** Marked pay first by the household: numbered ahead of a same-day tie (`finishOrder`). Missing = false. */
  payFirst?: boolean;
  /** What the debt started from (its original balance, or the balance today if that is higher or unknown): the pieces are cut from this, so they hold still as payments land. */
  basis: number;
  /** What the debt held before any growth: its original balance or the balance today, whichever is higher. `basis` also holds the plan's peak, so a debt that GROWS
   * (no minimum, interest adds up) has a `basis` above this. The faint ring a paid-down circle leaves is cut from this, never from the peak: a ring means paid. Absent = `basis`. */
  ringBasis?: number;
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
  /** A finished debt drawn as an outline-only cluster (see `PictureData.paidDebts`). */
  paid?: boolean;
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
  /** True where the point is one the plan itself holds (today, a payment day, a plan month); false for a point inserted only to
   * give a payoff or the debt-free day its own place. Figures are read at the last real point (see `figureAt`). */
  real: boolean[];
  /** Debts that are finished (archived at $0 with an anchor: `isPaidOffDebt`), newest first, at most PAID_CAP: drawn as outline-only clusters in Bubbles,
   * never in the plan, the table, the Race or the Mountain, and never numbered. */
  paidDebts: PictureDebt[];
};

/** The most paid clusters the card draws. */
export const PAID_CAP = 6;


/** The monthly plan's run as a picture; null when there is nothing to draw (no debts, or the plan never finishes). */
export function buildPicture(
  sim: SimResult,
  info: ReadonlyMap<string, { name: string; apr: number; basis?: number; payFirst?: boolean }>,
): PictureData | null {
  if (sim.ranOutOfTime || !sim.debtFreeDate || sim.months.length === 0) return null;
  const N = sim.months.length;
  const first = sim.months[0]!;
  const monthDates = sim.months.map((m) => m.date);
  const debts: PictureDebt[] = [];
  for (const snap of first.perDebt) {
    if (snap.startBalance <= EPS) continue;
    const series = [snap.startBalance];
    let payoffMonth = N;
    let firstExtra: number | null = null;
    let gone = false;
    for (let i = 0; i < N; i++) {
      const p = sim.months[i]!.perDebt.find((x) => x.id === snap.id);
      const end = p ? p.endBalance : 0;
      series.push(gone ? 0 : end);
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
      payFirst: meta?.payFirst === true,
      balance: snap.startBalance,
      basis: Math.max(meta?.basis ?? 0, snap.startBalance, ...series),
      ringBasis: Math.max(meta?.basis ?? 0, snap.startBalance),
      series,
      payoffIndex: payoffMonth,
      payoffX: payoffMonth,
      payoffDate: monthDates[payoffMonth - 1]!,
      firstExtraX: firstExtra === null ? null : firstExtra - 1,
      firstExtraDate: firstExtra === null ? null : monthDates[firstExtra - 1]!,
    });
  }
  if (debts.length === 0) return null;
  sortByPayoff(debts);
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
    paidDebts: [],
    totals: xs.map((_, m) => sum(debts, m)),
    real: xs.map(() => true),
  };
}

/** The order the plan finishes the debts, which is the victim number: `finishOrder`, the one rule every page reads (the day it is gone; a tie goes to a pay-first debt, then the higher rate, then name). */
const sortByPayoff = (debts: PictureDebt[]): void => void debts.splice(0, debts.length, ...finishOrder(debts, (d) => d.payoffX));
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
  info: ReadonlyMap<string, { name: string; apr?: number; basis?: number; payFirst?: boolean }>,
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
        payFirst: meta?.payFirst === true,
        balance: d.balance,
        basis: Math.max(meta?.basis ?? 0, d.balance, ...series),
        ringBasis: Math.max(meta?.basis ?? 0, d.balance),
        series,
        payoffIndex: xs.indexOf(payoffX),
        payoffX,
        payoffDate: localDate(d.payoffDate!),
        firstExtraX: firstX,
        firstExtraDate: d.firstExtraWeek === null ? null : localDate(w.weeks[d.firstExtraWeek]!),
      };
    });
  if (debts.length === 0) return null;
  sortByPayoff(debts);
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
    paidDebts: [],
    totals: xs.map((_, i) => sum(debts, i)),
    // Today and the payment days are the plan's own readings; a payoff day between two of them is a point added for the picture.
    real: xs.map((x) => weekXs.includes(x)),
  };
}

// ── Readers: a point on the clock read off the plan. Nothing here computes a figure the plan does not hold. ──

/** Index of the last plan point at or before `x` (0 before the first). The clock's x between points reads as the point behind it. */
export function pointAt(p: Pick<PictureData, "xs">, x: number): number {
  const xs = p.xs;
  let lo = 0;
  let hi = xs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (xs[mid]! <= x + 1e-9) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** A series' figure at the last plan point at or before `x`. */
export function readAt(series: readonly number[], p: Pick<PictureData, "xs">, x: number): number {
  return series[pointAt(p, x)]!;
}

/** Index of the last real point (one the plan holds) at or before point `i`. */
export function lastReal(p: Pick<PictureData, "real">, i: number): number {
  let j = Math.min(i, p.real.length - 1);
  while (j > 0 && !p.real[j]) j--;
  return Math.max(0, j);
}

/** What a debt still owes at plan point `i`, as the PLAN holds it: its figure at the last real point at or before `i`, and $0 from its payoff on.
 * (A point added between two payment days is never read for a figure: the other debts there were not worked out by the plan.) */
export function figureAt(d: PictureDebt, p: Pick<PictureData, "real">, i: number): number {
  return i >= d.payoffIndex ? 0 : d.series[lastReal(p, i)]!;
}

/** The total left at plan point `i`: the sum of the figures the card prints. */
export function totalAt(p: PictureData, i: number): number {
  return p.debts.reduce((s, d) => s + figureAt(d, p, i), 0);
}

/** The calendar date at `x`: day unit = the debt-free day minus the days still to go (a day not yet reached stays on the day before, so a date is
 * never ahead of the point its figures are read from); month unit = the month of the last point at or before x (today reads as the plan's first month). */
export function dateAt(p: Pick<PictureData, "xs" | "xMax" | "unit" | "debtFreeDate">, x: number): Date {
  const f = p.debtFreeDate;
  if (p.unit === "day") return new Date(f.getFullYear(), f.getMonth(), f.getDate() - Math.ceil(p.xMax - Math.min(p.xMax, Math.max(0, x)) - 1e-9));
  const i = Math.max(1, pointAt(p, x));
  return new Date(f.getFullYear(), f.getMonth() - (p.xMax - i), 1);
}

/** The readout's date: "Dec 19, 2026" (day unit), "March 2027" (month unit), and "Today" at the first point of a monthly plan. */
export function dateWords(p: Pick<PictureData, "xs" | "xMax" | "unit" | "debtFreeDate">, x: number): string {
  if (p.unit === "month" && pointAt(p, x) === 0) return "Today";
  const d = dateAt(p, x);
  return p.unit === "day" ? d.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric" }) : longMonth(d);
}

/** Month marks for a timeline: every k-th candidate, with the smallest k that leaves `minGap` px between neighbours, so the marks are evenly spaced. */
export function evenTicks(ticks: PictureData["ticks"], px: (x: number) => number, minGap = 52, rightLimit = Infinity): PictureData["ticks"] {
  for (let k = 1; k <= ticks.length; k++) {
    const pick = ticks.filter((t, i) => i % k === 0 && px(t.x) <= rightLimit);
    let ok = true;
    for (let i = 1; i < pick.length; i++) {
      // "Today" is drawn starting at its tick, so the next mark keeps clear of its width.
      const need = minGap + (pick[i - 1]!.x === 0 ? 16 : 0);
      if (px(pick[i]!.x) - px(pick[i - 1]!.x) < need) ok = false;
    }
    if (ok) return pick;
  }
  return ticks.slice(0, 1);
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

/** A date as the Next mark says it: "Jan 3" on a day-unit plan, "Jan '27" on a monthly one. */
export const shortDate = (p: Pick<PictureData, "unit">, d: Date): string => (p.unit === "day" ? d.toLocaleString("en-US", { month: "short", day: "numeric" }) : shortMonth(d));
