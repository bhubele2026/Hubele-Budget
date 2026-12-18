/**
 * A charge's name for a ranked list: the row's merchant name with any bank reference code taken off the end.
 * The server already cleans a bank string (aliases first); a few still end in a reference such as "Ca0a5bcfaa6c447"
 * (a long run of letters and digits, at least one of each, or a long run of digits), which says nothing to a person.
 * Pure; the name is never emptied: if nothing is left, the input is returned as it came.
 */
const isReference = (tok: string): boolean => {
  const t = tok.replace(/^[#*:]+|[#*:.,]+$/g, "");
  if (t.length < 8) return false;
  if (/^\d+$/.test(t)) return true;
  return /^[a-z0-9]+$/i.test(t) && /\d/.test(t) && /[a-z]/i.test(t);
};

export function cleanChargeName(raw: string): string {
  const spaced = raw.replace(/\s+/g, " ").trim();
  const words = spaced.split(" ");
  while (words.length > 1 && isReference(words[words.length - 1]!)) words.pop();
  const out = words.join(" ").replace(/[\s*#:.\-]+$/g, "").trim();
  return out || spaced;
}
