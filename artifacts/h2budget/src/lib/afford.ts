/**
 * Typed dollars → the canonical string the API takes ("1234.50"), or null when
 * it is not a dollar amount of at most two decimals. A leading "$" and commas
 * are allowed. (The rest of this file went with the Afford sheet and the wish
 * list, Stage 12; the weekly-plan words still read this one.)
 */
export function parseDollars(raw: string): string | null {
  const t = raw.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(t)) return null;
  const [d, c = ""] = t.split(".");
  return `${d}.${c.padEnd(2, "0")}`;
}
