// The ONE whole-percent rule for text on screen ("51%"). Round to the nearest whole number, never drop the
// fraction: a little over half a point past 50 (50.93) reads 51. Two edges are kept honest: a value below 100 never
// reads 100 (99.6 reads 99, it is not there yet) and a value above 0 never reads 0 (0.3 reads 1, something
// is there). A negative value rounds plainly (-0.3 reads 0, -0.6 reads -1) and the clamps apply only between 0 and 100. Not a number (NaN, Infinity) comes back
// NaN: each call site keeps the guard it always had. Thresholds compare the UNROUNDED value, never this.
// A CHANGE figure (up 3%, down 12%) is not a share: it uses `wholePercentChange` below, with no clamps.
// Not for APR text with decimals or chart axis ticks.

export function wholePercent(percent: number): number {
  if (!Number.isFinite(percent)) return NaN;
  // Below 0 (a refund beyond the spending, say): plain rounding, no clamps, never a negative zero.
  if (percent < 0) return Math.round(percent) || 0;
  let whole = Math.round(percent);
  if (percent < 100) {
    if (whole >= 100) whole = 99;
    if (percent > 0 && whole < 1) whole = 1;
  }
  return whole;
}

/**
 * A signed CHANGE as a whole percent ("up 3%", "down 12%", "flat"): plain rounding to the nearest whole number
 * (`Math.round`), the sign kept, NO clamps: +0.3 reads 0 (flat), 99.6 reads 100. Never a negative zero.
 * Not a number comes back NaN, so each call site keeps its own guard. Shares of a whole use `wholePercent`.
 */
export function wholePercentChange(change: number): number {
  if (!Number.isFinite(change)) return NaN;
  const r = Math.round(change);
  return r === 0 ? 0 : r;
}
