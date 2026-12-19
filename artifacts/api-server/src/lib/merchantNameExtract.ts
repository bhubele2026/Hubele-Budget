// (#850 — Spending overhaul, Phase 1) Pure merchant-name normalizer.
//
// Bank/Plaid transaction descriptions are full of ACH noise (ORIG CO NAME,
// WEB ID, transaction numbers, trailing dates) and processor prefixes
// (PAYPAL *, SQ *, TST*). cleanMerchant() strips that down to a human
// merchant label so the Spending tab can group by real merchant instead of
// by raw bank string. Pure + regex-driven; no I/O.

import { creditAmount } from "@workspace/avalanche-core";

function titleCaseSmart(s: string): string {
  const t = s.trim();
  if (!t) return t;
  // Only re-case strings that are SHOUTING (no lowercase at all); leave
  // already-mixed-case merchant names ("Netflix", "Replit Inc.") untouched.
  if (/[a-z]/.test(t)) return t;
  return t
    .toLowerCase()
    .replace(/\b([a-z])/g, (c) => c.toUpperCase())
    .trim();
}

function stripNoise(s: string): string {
  return s
    .replace(/transaction\s*#:?\s*\d+/gi, "") // "transaction#: 28602049437"
    .replace(/\b(?:ppd|ccd|web|orig)\s*id:.*$/gi, "") // trailing ACH id fields
    .replace(/\bco\s+entry\s+descr:.*$/gi, "")
    .replace(/\b\d{6,}\b/g, "") // long id/account number runs
    .replace(/\s+\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s*$/g, "") // trailing " 03/30"
    .replace(/\s{2,}/g, " ")
    .replace(/[\s*#:.\-]+$/g, "")
    .trim();
}

/**
 * (2026-12-19) A purchase paid THROUGH a wallet or a payment network reads
 * "WALLET PURCHASE <MERCHANT> WEB ID: X" (or "PAYPAL INST XFER <MERCHANT> ...").
 * The store is the merchant after that prefix, never the wallet: two different
 * merchants must not be judged as one store, and the same merchant reached
 * through the wallet and directly is one store. Generic prefixes only.
 */
const WALLET_PREFIX_RE = /^\s*(?:(?:wallet|mobile) purchase|paypal inst xfer)\s+(?=\S)/i;
export function stripWalletPrefix(rawDescription: string): string {
  return (rawDescription ?? "").replace(WALLET_PREFIX_RE, "");
}

/**
 * ⭐ The store a row belongs to, for Watch: `merchantSignature` of the merchant
 * AFTER a wallet prefix (`stripWalletPrefix`). Identical to `merchantSignature`
 * for every description without such a prefix. Merchant memory keeps using
 * `merchantSignature`: its keys do not change.
 */
export function storeSignature(rawDescription: string): string {
  return merchantSignature(stripWalletPrefix(rawDescription));
}

export function cleanMerchant(rawDescription: string): string {
  if (!rawDescription) return "";
  const s = stripWalletPrefix(rawDescription.trim()).trim();

  // Internal account transfers (to/from your own accounts).
  if (/online\s+transfer/i.test(s)) return "Internal transfer";

  // Named card-issuer ACH payment.
  if (/american\s+express\s+ach\s+pmt/i.test(s)) return "American Express payment";

  // Zelle.
  let m = s.match(/zelle[^a-z0-9]*(?:to|payment\s+to)\s+(.+)/i);
  if (m) return `Zelle: ${titleCaseSmart(stripNoise(m[1]))}`;
  m = s.match(/zelle[^a-z0-9]*from\s+(.+)/i);
  if (m) return `Zelle from ${titleCaseSmart(stripNoise(m[1]))}`;

  // Payment-processor prefixes -> "<Merchant> (via X)".
  m = s.match(/paypal\s*\*\s*(.+)/i);
  if (m) return `${titleCaseSmart(stripNoise(m[1]))} (via PayPal)`;
  m = s.match(/\bsq\s*\*\s*(.+)/i);
  if (m) return `${titleCaseSmart(stripNoise(m[1]))} (Square)`;
  m = s.match(/\btst\s*\*\s*(.+)/i);
  if (m) return `${titleCaseSmart(stripNoise(m[1]))} (Toast)`;

  // ACH "ORIG CO NAME:<merchant> ORIG ID:..." -> keep just the co name.
  m = s.match(
    /orig\s+co\s+name:\s*(.+?)(?:\s+(?:orig\s+id|co\s+entry|web\s+id|ppd\s+id|ccd\s+id|sec:|desc\s+date|id:)\b.*)?$/i,
  );
  let out = m ? m[1] : s;

  // Strip any remaining trailing ACH id field.
  out = out.replace(/\bweb\s+id:.*$/i, "");

  return titleCaseSmart(stripNoise(out));
}

// (#888 — Merchant rename & learn, Phase 1) Stable merchant "signature".
//
// A signature is a normalized key derived from the raw description that stays
// STABLE across months even as trailing IDs change. Two payroll rows for the
// same employer that differ only by ORIG ID / trace number must produce the
// SAME signature, so one user rename ("KFI Staffing LLC") sticks for every
// current AND future paycheck. Pure + regex-driven; no I/O.
//
// Strategy:
//   * For ACH "ORIG CO NAME:<merchant> ..." rows, the company name is the
//     stable identity (only the trailing ORIG ID / trace / SEC code change),
//     so we key on just that value.
//   * For everything else we lowercase, drop volatile trailing tokens (ORIG/
//     IND/WEB/PPD/CCD IDs, transaction/trace numbers, dates, SEC codes, long
//     digit runs) and keep the cleaned merchant core.
export function merchantSignature(rawDescription: string): string {
  if (!rawDescription) return "";
  let s = rawDescription.trim();
  if (!s) return "";

  // Keep just the ORIG CO NAME value when present (reuse the cleanMerchant
  // regex shape) — that's the cross-month-stable identity for ACH rows.
  const m = s.match(
    /orig\s+co\s+name:\s*(.+?)(?:\s+(?:orig\s+id|co\s+entry|web\s+id|ppd\s+id|ccd\s+id|ind\s+id|sec:|desc\s+date|id:)\b.*)?$/i,
  );
  if (m) s = m[1];

  const out = s
    .toLowerCase()
    // Volatile ACH id fields + their values.
    .replace(/\b(?:orig|ind|web|ppd|ccd)\s*id:?\s*\S+/g, " ")
    .replace(/\bsec:\s*\S+/g, " ")
    .replace(/\bco\s+entry\s+descr:.*$/g, " ")
    // Transaction / trace / check numbers ("transaction#: 28602049437", "#455").
    .replace(/transaction\s*#:?\s*\d+/g, " ")
    .replace(/#:?\s*\d+/g, " ")
    // Dates ("03/30", "03/30/2026").
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, " ")
    // Long id / account-number runs.
    .replace(/\b\d{4,}\b/g, " ")
    // Drop punctuation (keep & and ' so "trader joe's" stays intact).
    .replace(/[^a-z0-9&'\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return out;
}

// ── (F2) Merchant memory is SIGN-AWARE ───────────────────────────────────────
//
// The owner's payroll deposit and the small cafeteria charges at the same
// employer share one merchant signature. One memory for both meant a paycheck
// accepted as "Paycheck" re-pointed the cafeteria's memory, and a cafeteria
// charge filed "Dining" re-pointed the paycheck's — the payroll CREDIT ended
// up filed under an expense category. From F2 on, money IN learns and reads
// under its own key, `in:<signature>`; money OUT keeps the plain signature, so
// every memory learned before F2 from a purchase keeps working unchanged. The
// key can never collide with a signature: `merchantSignature` drops ":".
//
// A memory row's DIRECTION (`memoryRowDirection`): an `in:` key is money in. A
// plain key is money out — except a row learned before F2 into an INCOME
// category, which can only have been learned from money in (filing money out
// as income is a direction conflict the engine never writes); that legacy row
// stays money in's. No stored row is rewritten.

/** Which way a row's money moves, as merchant memory keys it. */
export type MemoryDirection = "in" | "out";

/** The prefix money-in memory is keyed under. */
export const MEMORY_IN_PREFIX = "in:";

/**
 * Money in or out: a credit (`creditAmount` > 0 — a bank row above zero, a
 * workbook Amex row below zero) is in; everything else is out.
 */
export function memoryDirectionOf(row: { amount: string | number; source: string }): MemoryDirection {
  return creditAmount(row) > 0 ? "in" : "out";
}

/** ⭐ The key merchant memory learns and reads a row under: `in:<signature>` for money in, the plain signature for money out ("" with none). */
export function memoryKeyOf(row: { description: string; amount: string | number; source: string }): string {
  const sig = merchantSignature(row.description);
  if (!sig) return "";
  return memoryDirectionOf(row) === "in" ? `${MEMORY_IN_PREFIX}${sig}` : sig;
}

/** A stored memory key: its plain signature, and whether it is an `in:` key. */
export function parseMemoryKey(key: string): { signature: string; inKey: boolean } {
  return key.startsWith(MEMORY_IN_PREFIX)
    ? { signature: key.slice(MEMORY_IN_PREFIX.length), inKey: true }
    : { signature: key, inKey: false };
}

/** A memory row's direction: its key, or (a plain key) its category's kind. See the section header. */
export function memoryRowDirection(key: string, categoryKind: string | null | undefined): MemoryDirection {
  if (parseMemoryKey(key).inKey) return "in";
  return categoryKind === "income" ? "in" : "out";
}

/**
 * (B6) Words that only say "money came back". Refund linking drops them, so a
 * credit signs as the merchant it came from.
 */
export const REFUND_SIGNATURE_MARKERS: readonly string[] = [
  "refund",
  "refunds",
  "refunded",
  "rfnd",
  "credit",
  "credits",
  "credited",
  "return",
  "returns",
  "returned",
];
const REFUND_SIGNATURE_MARKER_SET: ReadonlySet<string> = new Set(REFUND_SIGNATURE_MARKERS);

/**
 * ⭐ (B6) The signature refund linking keys on: `merchantSignature` with the
 * refund / credit / return markers removed as whole words, so "KROGER #442
 * REFUND" signs as `kroger` — the purchase "KROGER #442" does too. Both sides
 * of the link use it (the credit, and the earlier purchases it may point back
 * to: `groupOutflows` in categorizer/context.ts). A description that is
 * nothing but markers signs as "" and links to nothing.
 *
 * Merchant memory keeps `merchantSignature` as it is: memory rows are stored
 * under it, and dropping "credit" there would orphan every memory of "CREDIT
 * ONE BANK" or "CREDIT KARMA" and let a learned purchase category auto-file a
 * refund. A recognised refund is a question for a person (categorizer
 * `refundStage`).
 */
export function refundSignature(rawDescription: string): string {
  return merchantSignature(rawDescription)
    .split(" ")
    .filter((w) => w !== "" && !REFUND_SIGNATURE_MARKER_SET.has(w))
    .join(" ");
}

// Inline documentation of the patterns this normalizer is expected to handle.
// (Per personal-app policy we keep these as in-file fixtures rather than a
// separate jest spec.) Each `out` is the expected cleanMerchant(input).
export const TEST_CASES: ReadonlyArray<{ in: string; out: string }> = [
  { in: "Online Transfer to SAV ...9128 transaction#: 28602049437 03/30", out: "Internal transfer" },
  { in: "Online Transfer from CHK ...4471", out: "Internal transfer" },
  { in: "AMERICAN EXPRESS ACH PMT W1234567", out: "American Express payment" },
  { in: "ZELLE TO JANE DOE 05/08", out: "Zelle: Jane Doe" },
  { in: "Zelle payment to Plumber Joe", out: "Zelle: Plumber Joe" },
  { in: "ZELLE FROM JOHN SMITH", out: "Zelle from John Smith" },
  { in: "PAYPAL *STEAMGAMES", out: "Steamgames (via PayPal)" },
  { in: "SQ *BLUE BOTTLE COFFEE", out: "Blue Bottle Coffee (Square)" },
  { in: "TST* THE LOCAL DINER", out: "The Local Diner (Toast)" },
  { in: "ORIG CO NAME:NETFLIX ORIG ID:1234567890 WEB ID: 99887766", out: "Netflix" },
  { in: "ORIG CO NAME:COSTCO WHSE CO ENTRY DESCR:PURCHASE", out: "Costco Whse" },
  { in: "TRADER JOE'S #455 03/30", out: "Trader Joe's #455" },
  { in: "Replit Inc.", out: "Replit Inc." },
  { in: "STARBUCKS 0123456789", out: "Starbucks" },
];

// (#888) Signature stability fixtures. The KEY property: two real-world rows
// for the same payee that differ only by volatile trailing IDs / trace numbers
// / dates MUST collapse to the SAME signature, so one rename sticks forever.
export const SIGNATURE_TEST_CASES: ReadonlyArray<{ in: string; sig: string }> = [
  // Two months of the same employer's payroll — different ORIG ID, same sig.
  {
    in: "ORIG CO NAME:KFI STAFFING, LL CO ENTRY DESCR:PAYROLL SEC:PPD ORIG ID:874304726",
    sig: "kfi staffing ll",
  },
  {
    in: "ORIG CO NAME:KFI STAFFING, LL CO ENTRY DESCR:PAYROLL SEC:PPD ORIG ID:999888777",
    sig: "kfi staffing ll",
  },
  // Card rows: store number / trailing digits / dates stripped so all of a
  // chain's locations + months collapse together.
  { in: "STARBUCKS 0123456789", sig: "starbucks" },
  { in: "TRADER JOE'S #455 03/30", sig: "trader joe's" },
  { in: "ORIG CO NAME:NETFLIX ORIG ID:1234567890 WEB ID: 99887766", sig: "netflix" },
  { in: "", sig: "" },
];
