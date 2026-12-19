// (Watch W1) ONE way to write a date in a sentence. A summary never shows an ISO date ("2026-12-17"); it says
// "Dec 17". The ISO date stays in the finding's `facts`. Pure; no dependency.

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;

/** "2026-12-17" -> "Dec 17". Anything that is not an ISO day comes back unchanged. */
export function plainDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const month = SHORT[Number(m[2]) - 1];
  return month ? `${month} ${Number(m[3])}` : iso;
}

/** "2026-11" or "2026-11-03" -> "November". */
export function plainMonth(isoMonth: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(isoMonth);
  const name = m ? LONG[Number(m[2]) - 1] : undefined;
  return name ?? isoMonth;
}

/** ["2026-10", "2026-11"] -> "October and November"; three or more: "October, November and December". */
export function plainMonths(isoMonths: readonly string[]): string {
  const names = isoMonths.map(plainMonth);
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
