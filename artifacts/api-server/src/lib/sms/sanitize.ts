// (Watch) ONE sanitizer for everything that is composed into a text. Names that come from outside (a merchant, a
// store, a debt, a category) and words a person typed (a greeting, a sender name) are never put into a text raw:
// a text is a message to a phone, so a link, an email address or a phone number in it is a way to make the bot
// send something it did not mean to say.

/** What an empty name becomes. */
export const EMPTY_NAME = "a store";
export const NAME_MAX = 30;

const FOLD: Record<string, string> = { "ß": "ss", "æ": "ae", "Æ": "AE", "œ": "oe", "Œ": "OE", "ø": "o", "Ø": "O", "đ": "d", "Đ": "D", "ł": "l", "Ł": "L", "ð": "d", "Ð": "D", "þ": "th", "Þ": "Th", "ı": "i" };

// A phone-like run: 7 or more digits, with the usual separators between them.
const PHONE_RUN = /\+?\(?\d(?:[\s().-]*\d){6,}\)?/g;
const DIGIT_RUN = /\d{7,}/;
// Anything that reads as a link or an address: a scheme, www, an @, or a dotted domain (name.tld).
const LINK_TOKEN = /(?:https?:|ftp:|www\.|@|[a-z0-9-]+\.(?:[a-z]{2,})(?![a-z0-9]))/i;
// A domain written to slip past a filter: "name .com", "name dot com", "name[.]com", "name (dot) com". Only the
// unmistakable endings, so a sentence that happens to end in a full stop is never taken for one.
const OBFUSCATED_DOMAIN =
  /[a-z0-9-]+\s*(?:\.|\[\s*\.\s*\]|\(\s*\.\s*\)|\[\s*dot\s*\]|\(\s*dot\s*\)|\sdot\s)\s*(?:com|net|org|info|biz|xyz|io|ly)(?![a-z0-9])/gi;

/** True when the text holds a link, an email address or a phone-like number. */
export function looksLikeContact(s: string): boolean {
  // Full-width and other compatibility forms are checked as the plain characters they stand for, and an invisible
  // character cannot split a link.
  const t = dropInvisible(s.normalize("NFKC"), false);
  return (
    LINK_TOKEN.test(t) ||
    DIGIT_RUN.test(t) ||
    new RegExp(PHONE_RUN.source).test(t) ||
    new RegExp(OBFUSCATED_DOMAIN.source, "i").test(t)
  );
}

function foldAscii(s: string): string {
  const mapped = s.replace(/[ßæÆœŒøØđĐłŁðÐþÞı]/g, (c) => FOLD[c] ?? "");
  return mapped.normalize("NFKD").replace(/\p{M}+/gu, "");
}

/** Control and format characters (bidi marks, zero-width, soft hyphen, tag characters) are never kept. */
function dropInvisible(s: string, keepJoiner: boolean): string {
  let out = "";
  for (const ch of s) {
    if (keepJoiner && ch === "\u200D") {
      out += ch;
      continue;
    }
    if (/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(ch)) {
      out += /[\r\n\t\u2028\u2029\u0085]/.test(ch) ? " " : "";
      continue;
    }
    out += ch;
  }
  return out;
}

function dropContactTokens(s: string): string {
  // Whole tokens that hold a plain link, an address or a long digit run go first, so nothing of them is left behind
  // (a path, a scheme). Only then the disguised spellings, which span several tokens or use brackets.
  return s
    .replace(PHONE_RUN, " ")
    .split(/\s+/)
    .filter((t) => t !== "" && !LINK_TOKEN.test(t) && !DIGIT_RUN.test(t))
    .join(" ")
    .replace(OBFUSCATED_DOMAIN, " ");
}

/** A merchant, store, debt, goal or category name as it may appear in a text: ASCII, no contact details, 30 characters. */
export function smsName(raw: unknown): string {
  if (typeof raw !== "string") return EMPTY_NAME;
  const folded = dropInvisible(foldAscii(raw), false).replace(/[^\x20-\x7E]/g, "");
  const clean = dropContactTokens(folded).replace(/\s+/g, " ").trim();
  const cut = clean.length > NAME_MAX ? clean.slice(0, NAME_MAX).trim() : clean;
  return cut === "" ? EMPTY_NAME : cut;
}

/**
 * A greeting or sender name: letters and emoji stay (the owner wants them), control characters and bidi or zero-width
 * format characters go (the emoji joiner stays), and a link, an email or a phone-like token is stripped.
 * Saving refuses such text with `looksLikeContact` first; this is the second line, at send.
 */
export function smsFreeText(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return dropContactTokens(dropInvisible(raw, true)).replace(/\s+/g, " ").trim();
}

/** A finding's own summary line used as a fallback: ASCII, no contact details, one line, 160 characters. */
export function smsSummary(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const clean = dropContactTokens(dropInvisible(foldAscii(raw), false).replace(/[^\x20-\x7E]/g, "")).replace(/\s+/g, " ").trim();
  return clean.length > 160 ? clean.slice(0, 160).trim() : clean;
}
