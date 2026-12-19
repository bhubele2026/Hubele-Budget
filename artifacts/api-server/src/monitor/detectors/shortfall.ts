import { r2, type Detector } from "../types";

// shortfall_before_income: nothing is available until payday
// (`availableUntilPayday` is exactly 0) and the lowest expected balance before
// payday sits under the cash buffer. High; an estimate when the position
// itself is estimated or the bank data is degraded.

export const detectShortfall: Detector = ({ position, paydayLow }) => {
  if (position.availableUntilPayday === null || position.lowestUntilPayday === null) return [];
  // The plan's own extra payment dated on payday is paid after the paycheck: the low is judged without it
  // (`paydayLow`). With no such read the position's own figures stand, exactly as before.
  const lowestRaw = paydayLow ? paydayLow.lowest : position.lowestUntilPayday;
  const lowestDate = paydayLow ? paydayLow.date : position.lowestUntilPaydayDate;
  if (!paydayLow && Number(position.availableUntilPayday) !== 0) return [];
  const lowest = Number(lowestRaw);
  const buffer = Number(position.cashBuffer);
  if (!(lowest < buffer)) return [];
  return [
    {
      kind: "shortfall_before_income",
      dedupeKey: `shortfall_before_income:household:${position.horizon.endDate}`,
      severity: "high",
      confidence: position.confidence === "estimated" || position.degraded ? "estimate" : "confirmed",
      payload: {
        horizonKind: position.horizon.kind,
        endDate: position.horizon.endDate,
        lowestDate,
        lowestUntilPayday: r2(lowest),
        cashBuffer: r2(buffer),
        shortBy: r2(buffer - lowest),
        estimateCount: position.estimates.length,
        degraded: position.degraded,
      },
    },
  ];
};
