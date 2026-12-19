// ⭐ THE ONE SPENDING RULE (PR7). Pure, dependency-free, shared by the server
// (`artifacts/api-server/src/lib/spendingFilter.ts` re-exports it) and the web
// app (the Spending page's Recategorize popover). One copy, so the banner and
// the rows it offers to fix cannot disagree about what a card payment is.
//
// "Real spending" = money leaving the household to a MERCHANT for goods or
// services. It explicitly does NOT include:
//   - transfers between the household's own accounts
//   - debt payments (a row tagged to a debt, or a category linked to one)
//   - payments to a credit card (the purchases were counted on the card)
//   - reimbursement / ignore / transfer categories, and income categories
//   - bank-noise ACH/transfer/payment description patterns
//
// Sign convention (matches the rest of the app): a bank/Chase outflow is a
// NEGATIVE amount; a manual-workbook Amex charge (`source: "amex"`) is
// POSITIVE. `spendAmount()` normalizes both into a positive spend magnitude
// (0 when the row is not an outflow).
//
// Card payments are recognized AUTOMATICALLY, in spending totals only (owner's
// decision). Nothing here writes, and no per-row flag switches recognition
// off: a hand-picked category, a cleared Transfer chip or any other edit leaves
// a card payment a card payment.

// Every field the rules read is REQUIRED on purpose: a caller that forgets to
// select a column fails to compile instead of silently classifying with a
// default (a missing `debtId` would count a debt payment as spending).
export interface SpendTxn {
  amount: string | number;
  source: string;
  isTransfer: boolean;
  categoryId: string | null;
  description: string;
  /** Tagged debt payment (rule 2). */
  debtId: string | null;
  /** The user's explicit "this is a card payment" flag (rule 3). */
  isExternalCardPayment: boolean;
  /** Plaid `personal_finance_category.detailed` (rule 8). */
  pfcDetailed: string | null;
  /** Plaid `personal_finance_category.primary`; read only by the bank-noise exception (rule 9b). */
  pfcPrimary?: string | null;
  /**
   * The category ids of the row's splits, when the splits add up to the row
   * (`expandSplits`). Read only by the bank-noise exception: a row whose own
   * category is not a spending line still counts when a part is on one.
   */
  splitCategoryIds?: readonly string[] | null;
}

export interface SpendContext {
  categoriesById: Map<
    string,
    {
      name: string;
      debtId: string | null;
      kind: string;
      /** The category has no Budget line (the system Uncategorized, Transfer, Ignore). Optional: see `hasSpendingLine`. */
      excludeFromBudget?: boolean;
    }
  >;
  debtCategoryIds: Set<string>;
}

// Category NAMES that are never real spend (case-insensitive). The system
// "Uncategorized" category is deliberately NOT here: a row parked there is
// still money spent.
const EXCLUDED_CATEGORY_NAMES: ReadonlySet<string> = new Set(
  [
    "Reimbursement",
    "Ignore",
    "Transfer",
    "Transfers in",
    "Transfers out",
    "Uncategorized — transfer",
  ].map((s) => s.toLowerCase()),
);

// Bank-noise description patterns that signal a transfer or a debt/card
// payment rather than a merchant purchase. Tested against the RAW (lowercased)
// description: several of these tokens ("web id:", "ach pmt") only exist in
// the raw bank string and are stripped by merchant-name extraction.
//
// ⚠️ Unchanged from before PR7, substring match included. "epay" therefore
// also drops a purchase whose name contains those letters ("REPAY *PEST
// CONTROL", "EPAYMENTS PLUMBING LLC"). Tightening it would count rows the app
// has always excluded, so it is left for a change that can measure that.
const TRANSFER_PAYMENT_PATTERNS: ReadonlyArray<string> = [
  "online transfer",
  "ach pmt",
  "ach payment",
  "web id:",
  "credit card pmt",
  "autopay",
  "payment thank you",
  "card pmt",
  "epay",
  "chase credit",
  "bk of amer",
  "wells fargo card",
];

/**
 * Raw-description phrases that identify a payment TO a credit card from
 * another account (rule 9). Written in normalized form: lowercase, letters and
 * digits only, single spaces.
 *
 * A description matches when the phrase appears as WHOLE WORDS after the same
 * normalization, so punctuation and padding in bank strings do not matter
 * ("SYNCHRONY BANK/PAYPAL", "PAYPAL *PAYMTHLY", "CAPITAL ONE   CRCARDPMT") and a
 * phrase cannot fire inside a longer word.
 *
 * Only issuer payment phrases belong here, never a merchant or brand name on
 * its own: "Capital One Café", "Apple Store", "Discover Books", "American
 * Express Travel", "PayPal *Netflix", "Best Buy", "Target" and "Mattress Firm"
 * are purchases. `spendingFilter.test.ts` pins both lists.
 */
export const CARD_PAYMENT_PATTERNS: readonly string[] = [
  "crcardpmt",
  "capital one mobile pymt",
  "capital one online pymt",
  "applecard gsbank",
  "goldman sachs apple",
  "discover e payment",
  "discover dc pymnts",
  "citi card online",
  "credit one bank",
  "synchrony paypal",
  "synchrony bank paypal",
  "synchrony bank payment",
  "synchrony ashley",
  "paypal paymthly",
  "barclaycard us creditcard",
  "target card srvc",
  "menards big card",
  "amex epayment",
  "amex ach pmt",
  "american express ach",
  // (PR7b second review)
  "goldman sachs apple card payment",
];

/**
 * (PR7b) Issuer phrases added after PR7. Unlike `CARD_PAYMENT_PATTERNS` — PR7's
 * phrases, matched anywhere as strong evidence, exactly as on `main` — these
 * share words with purchases ("TARGET CARD SERVICES GIFT CARD", "US BANK CREDIT
 * CARD PAYMENT PROCESSING CENTER"), so they follow the payment-position rule
 * in `matchesCardPaymentPattern`.
 */
export const POSITIONED_ISSUER_PHRASES: readonly string[] = [
  "payment to chase card ending in",
  "us bank credit card payment",
  "wf credit card auto pay",
  "target card services",
];

/**
 * (PR7b) Issuer codes a bank glues to a reference number
 * ("CRCARDPMT5KX9ABC"), which whole-word matching misses. A word matches when
 * it STARTS with a code and the rest of the word is empty or carries a digit
 * (a reference, not a name: "CRCARDPMTSHOP" is not a payment). A code never
 * matches in the middle of a word ("XCRCARDPMTX").
 */
export const CARD_PAYMENT_WORD_PREFIXES: readonly string[] = ["crcardpmt"];

/**
 * (PR7b) Payment phrases with no issuer in them ("CREDIT CARD PYMT"). They
 * follow the same position rule as every other phrase (see
 * `matchesCardPaymentPattern`); they are listed apart because on their own
 * they say nothing about WHICH card.
 */
export const GENERIC_CARD_PAYMENT_PHRASES: readonly string[] = [
  "credit card pymt",
  "credit card payment",
  "credit card auto pay",
];

/** ACH boilerplate that may follow a payment phrase without a label. */
const REFERENCE_WORDS: ReadonlySet<string> = new Set([
  "ach",
  "ppd",
  "ccd",
  "web",
  "tel",
  "sec",
  "tc",
  "id",
  "ref",
  "conf",
  "trn",
  "pmt",
  "pymt",
  "payment",
  "auto",
  "pay",
  "autopay",
  "thank",
  "you",
]);

/** Without a colon, a word after one of these is still an identifier ("ID 12", "REF 88"). */
const ID_LABELS: ReadonlySet<string> = new Set(["id", "ref", "conf", "trn"]);

/** Without a colon, these are labels only in front of "id" ("CO ID 9999"). */
const ID_QUALIFIERS: ReadonlySet<string> = new Set(["co", "orig", "ind"]);

/** The most words read as an account holder's name after "INDN:" / "IND NAME:". */
const MAX_NAME_WORDS = 8;

/**
 * (PR7b second review) The ACH fields banks print around a payment, as the
 * words before a colon:
 *   - Chase's long layout: "ORIG CO NAME: … ORIG ID: … DESC DATE: … CO ENTRY
 *     DESCR: … SEC: … TRACE#: … EED: … IND ID: … IND NAME: … TRN: … TC";
 *   - BofA's: "DES: … ID: … INDN: … CO ID: … PPD".
 * A field's value — up to `maxValue` words, and never past the next label — is
 * the bank's text, not a merchant's. A label counts only WITH its colon, so
 * "CAFE DES …" and "… INDN BOB'S BAIT SHOP" are names, not fields. Longest
 * label first.
 */
const FIELD_LABELS: ReadonlyArray<{ words: readonly string[]; maxValue: number }> = [
  { words: ["orig", "co", "name"], maxValue: 6 },
  { words: ["co", "entry", "descr"], maxValue: 3 },
  { words: ["desc", "date"], maxValue: 1 },
  { words: ["orig", "id"], maxValue: 1 },
  { words: ["ind", "id"], maxValue: 1 },
  { words: ["ind", "name"], maxValue: MAX_NAME_WORDS },
  { words: ["co", "id"], maxValue: 1 },
  { words: ["indn"], maxValue: MAX_NAME_WORDS },
  { words: ["descr"], maxValue: 3 },
  { words: ["des"], maxValue: 3 },
  { words: ["sec"], maxValue: 1 },
  { words: ["trace"], maxValue: 1 },
  { words: ["eed"], maxValue: 1 },
  { words: ["trn"], maxValue: 1 },
  { words: ["id"], maxValue: 1 },
  { words: ["ref"], maxValue: 1 },
  { words: ["conf"], maxValue: 1 },
];

/**
 * ACH entry-description labels: Chase's "CO ENTRY DESCR:", BofA's "DES:". A
 * phrase right after one (colon included) is what the payer called the payment.
 */
const ENTRY_DESCRIPTION_LABELS: ReadonlySet<string> = new Set(["descr", "des"]);

/** After "to": the network or issuer being paid ("CREDIT CARD PYMT TO VISA"). */
const PAYEE_WORDS: ReadonlySet<string> = new Set([
  "visa",
  "mastercard",
  "mc",
  "amex",
  "american",
  "express",
  "discover",
  "citi",
  "citibank",
  "chase",
  "barclays",
  "barclaycard",
  "synchrony",
  "capital",
  "one",
  "us",
  "usbank",
  "bank",
  "wells",
  "fargo",
  "wf",
  "bofa",
  "boa",
  "of",
  "america",
  "elan",
  "fnbo",
  "apple",
  "goldman",
  "sachs",
  "card",
]);

/**
 * Card processors that put a merchant's name after them: "SQ *", "PAYPAL *",
 * "TST*", "SP ". A phrase after one is that merchant's name, so a description
 * that STARTS with one is a purchase unless the phrase itself starts there
 * ("PAYPAL *PAYMTHLY" is PayPal Credit's own payment).
 */
const PROCESSOR_PREFIXES: ReadonlySet<string> = new Set([
  "sq",
  "square",
  "paypal",
  "pp",
  "tst",
  "toast",
  "sp",
  "stripe",
  "clover",
  "clv",
  "pos",
]);

/** A word of a description, and whether a label colon follows it ("DES:", "TRACE#:"). */
type Word = { w: string; labelled: boolean };

/**
 * The words `normalizeDescription` yields, in order, each marked when a colon
 * follows it (skipping "#" and spaces, for "TRACE#:" and "ID :").
 */
function wordsOf(description: string | null | undefined): Word[] {
  const s = (description ?? "").toLowerCase();
  const words: Word[] = [];
  const re = /[a-z0-9]+/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    let j = m.index + m[0].length;
    while (s[j] === "#" || s[j] === " ") j += 1;
    words.push({ w: m[0], labelled: s[j] === ":" });
  }
  return words;
}

/** The ACH field label starting at words[k], if any (its last word carries the colon). */
function fieldLabelAt(
  words: readonly Word[],
  k: number,
): { len: number; maxValue: number } | null {
  for (const label of FIELD_LABELS) {
    const n = label.words.length;
    if (k + n > words.length) continue;
    if (!label.words.every((w, i) => words[k + i]!.w === w)) continue;
    if (!words[k + n - 1]!.labelled) continue;
    return { len: n, maxValue: label.maxValue };
  }
  return null;
}

/**
 * The words after a phrase read like a payment's: only ACH fields and their
 * values, references (a digit, ACH boilerplate, an unlabelled ID value), or
 * "to <issuer>".
 */
function followsLikeAPayment(rest: readonly Word[]): boolean {
  let k = 0;
  if (rest[0]?.w === "to") {
    k = 1;
    if (!PAYEE_WORDS.has(rest[k]?.w ?? "")) return false;
    while (k < rest.length && PAYEE_WORDS.has(rest[k]!.w)) k += 1;
  }
  while (k < rest.length) {
    const label = fieldLabelAt(rest, k);
    if (label) {
      k += label.len;
      for (let n = 0; n < label.maxValue && k < rest.length && !fieldLabelAt(rest, k); n += 1) {
        k += 1;
      }
      continue;
    }
    const w = rest[k]!.w;
    if (/\d/.test(w) || REFERENCE_WORDS.has(w)) {
      k += 1;
    } else if (k > 0 && ID_LABELS.has(rest[k - 1]!.w)) {
      k += 1;
    } else if (ID_QUALIFIERS.has(w) && rest[k + 1]?.w === "id") {
      k += 1;
    } else {
      return false;
    }
  }
  return true;
}

/** Does a phrase found at words[start, end) read as a payment where it sits? */
function hitIsPayment(words: readonly Word[], start: number, end: number): boolean {
  if (start > 0 && PROCESSOR_PREFIXES.has(words[0]!.w)) return false;
  const before = words[start - 1];
  if (before && before.labelled && ENTRY_DESCRIPTION_LABELS.has(before.w)) return true;
  return followsLikeAPayment(words.slice(end));
}

function phraseIsPayment(words: readonly Word[], phrase: readonly string[]): boolean {
  for (let i = 0; i + phrase.length <= words.length; i += 1) {
    if (!phrase.every((w, j) => words[i + j]!.w === w)) continue;
    if (hitIsPayment(words, i, i + phrase.length)) return true;
  }
  return false;
}

/** Plaid's detailed category for a payment to a credit card (rule 8). */
export const PFC_CARD_PAYMENT = "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT";

/** Lowercase, punctuation to spaces, single spaces, padded for word matching. */
export function normalizeDescription(description: string | null | undefined): string {
  return (description ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function spendAmount(tx: Pick<SpendTxn, "amount" | "source">): number {
  const a = typeof tx.amount === "number" ? tx.amount : parseFloat(tx.amount);
  if (!Number.isFinite(a)) return 0;
  if (tx.source === "amex") return a > 0 ? a : 0; // Amex charge is positive
  return a < 0 ? -a : 0; // bank outflow is negative
}

export function matchesTransferPattern(description: string): boolean {
  const d = (description ?? "").toLowerCase();
  return TRANSFER_PAYMENT_PATTERNS.some((p) => d.includes(p));
}

/** (F6 round 6) `TRANSFER_PAYMENT_PATTERNS` as words (`normalizeDescription`'s form). */
const TRANSFER_PAYMENT_PHRASES: readonly string[] = TRANSFER_PAYMENT_PATTERNS.map((p) => normalizeDescription(p));

/**
 * (F6 round 6) The bank's one-word payment codes that may carry a suffix: a
 * word starting with one counts when the rest is nothing, "ment" ("EPAYMENT"),
 * or carries a digit (a reference glued on: "EPAY7731") — never a longer word
 * ("EPAYMENTS PLUMBING LLC", a merchant).
 */
const TRANSFER_PAYMENT_WORD_STEMS: readonly string[] = ["epay", "autopay"];

/**
 * ⭐ (F6 round 6, review finding 5) `matchesTransferPattern` BY WHOLE WORDS — the
 * expired-hold rule's test (`isPaymentOrTransferCredit`), never the spending
 * rule's. The substring test found "epay" inside "MURPHY USA PREPAY 7134" (and
 * "PAYPAL *REPAY", and "chase credit" inside "PURCHASE CREDIT"), so a real
 * reversal read as a payment, never cancelled its hold, and counted alone (bank
 * 60 high). Here a phrase matches only as whole words after
 * `normalizeDescription`, and the one-word codes (`TRANSFER_PAYMENT_WORD_STEMS`)
 * only as a word of their own: "EPAY", "EPAYMENT", "EPAY7731", "AUTOPAY" still
 * match ("E-PAYMENT" and "AUTOPAY PAYMENT" are payment words anyway). The
 * spending rule keeps the substring test (see `TRANSFER_PAYMENT_PATTERNS`).
 */
export function matchesTransferPhrase(description: string | null | undefined): boolean {
  const d = normalizeDescription(description);
  if (!d) return false;
  const padded = ` ${d} `;
  if (TRANSFER_PAYMENT_PHRASES.some((p) => padded.includes(` ${p} `))) return true;
  return d.split(" ").some((w) =>
    TRANSFER_PAYMENT_WORD_STEMS.some((s) => {
      if (!w.startsWith(s)) return false;
      const rest = w.slice(s.length);
      return rest === "" || rest === "ment" || /\d/.test(rest);
    }),
  );
}

/**
 * Rule 9: the description names a payment to a credit card.
 *
 * 1. STRONG: one of PR7's issuer phrases (`CARD_PAYMENT_PATTERNS`) as whole
 *    words, anywhere — exactly PR7's rule on `main`. "APPLECARD GSBANK PAYMENT
 *    260901 3920178 JANE DOE" is a payment whatever follows (PR7b second
 *    review: requiring a clean tail lost real payments).
 * 2. POSITIONED: a later issuer phrase (`POSITIONED_ISSUER_PHRASES`), a generic
 *    phrase (`GENERIC_CARD_PAYMENT_PHRASES`) or a word starting with an issuer
 *    code (`CARD_PAYMENT_WORD_PREFIXES`). These words also name purchases
 *    ("TARGET CARD SERVICES GIFT CARD", "SQ *CREDIT CARD PAYMENT"), so they
 *    count only in a payment's position (PR7b review N1, L1):
 *    - never after a leading card processor ("SQ *", "PAYPAL *", "TST*", …);
 *    - right after an entry-description label WITH its colon ("… DESCR:",
 *      "… DES:"), whatever follows; or
 *    - followed by nothing but ACH fields (`FIELD_LABELS`: Chase's long layout,
 *      BofA's "DES: … ID: … INDN: … CO ID:"), references (a digit, ACH
 *      boilerplate, an unlabelled ID value) or "to <issuer>" ("TO VISA").
 *
 * ⚠️ TIER 2 ERRS TOWARD MISSING, ON PURPOSE. A payment it misses still counts as
 * spending, but the user can flag it (`isExternalCardPayment`, rule 3). A
 * purchase it wrongly caught could not be put back: there is no "this was a
 * purchase" override yet. So "US BANK CREDIT CARD PAYMENT JANE DOE" (a name
 * with no label) reads as a purchase.
 */
export function matchesCardPaymentPattern(description: string): boolean {
  const words = wordsOf(description);
  if (words.length === 0) return false;
  const joined = ` ${words.map((x) => x.w).join(" ")} `;
  if (CARD_PAYMENT_PATTERNS.some((p) => joined.includes(` ${p} `))) return true;
  for (const p of [...POSITIONED_ISSUER_PHRASES, ...GENERIC_CARD_PAYMENT_PHRASES]) {
    if (phraseIsPayment(words, p.split(" "))) return true;
  }
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i]!.w;
    for (const code of CARD_PAYMENT_WORD_PREFIXES) {
      if (!w.startsWith(code)) continue;
      const tail = w.slice(code.length);
      if (tail !== "" && !/\d/.test(tail)) continue;
      if (hitIsPayment(words, i, i + 1)) return true;
    }
  }
  return false;
}

export function isExcludedCategoryName(name: string | null | undefined): boolean {
  return EXCLUDED_CATEGORY_NAMES.has((name ?? "").trim().toLowerCase());
}

export function isDebtCategory(
  tx: Pick<SpendTxn, "categoryId">,
  ctx: SpendContext,
): boolean {
  if (!tx.categoryId) return false;
  if (ctx.debtCategoryIds.has(tx.categoryId)) return true;
  const cat = ctx.categoriesById.get(tx.categoryId);
  return !!cat?.debtId;
}

/** Exact name of the household's system parking category (budgetSeed). */
const SYSTEM_UNCATEGORIZED_NAME = "Uncategorized";

/** Person-to-person payment rails, as whole words of a description (normalized). */
const P2P_RAILS: readonly (readonly string[])[] = [["zelle"], ["venmo"], ["cashapp"], ["cash", "app"], ["square", "cash"]];

/** Does the description name a person-to-person rail (Zelle, Venmo, Cash App) as whole words? */
export function namesPersonToPersonRail(description: string | null | undefined): boolean {
  const words = (description ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ");
  for (let i = 0; i < words.length; i += 1) {
    for (const rail of P2P_RAILS) {
      if (rail.every((w, j) => words[i + j] === w)) return true;
    }
  }
  return false;
}

/**
 * Is this category a spending line on the Budget? The Budget's own test (not
 * income, not excluded from the Budget) with rule 4 and 5's semantics: never a
 * debt-linked category, never an excluded-name one (Ignore, Transfer,
 * Reimbursement...). Where a builder does not carry `excludeFromBudget`, the
 * system Uncategorized category is known by its name.
 */
function hasSpendingLine(id: string | null | undefined, ctx: SpendContext): boolean {
  const cat = id ? ctx.categoriesById.get(id) : undefined;
  if (!cat) return false;
  if (cat.kind === "income") return false;
  if (cat.excludeFromBudget === true) return false;
  if (cat.debtId || ctx.debtCategoryIds.has(id!)) return false;
  if (isExcludedCategoryName(cat.name)) return false;
  return cat.name !== SYSTEM_UNCATEGORIZED_NAME;
}

/** Plaid categories that say the money moved without buying anything. */
const NOT_A_PURCHASE_PFC = /^(LOAN_PAYMENTS|TRANSFER_OUT|TRANSFER_IN|BANK_FEES|INCOME)/;

/**
 * Does the bank's own category say purchase? A Plaid category must be present
 * (primary or detailed) and neither may be a loan payment, a transfer, a bank
 * fee or income. No Plaid category: no.
 */
function bankSaysPurchase(tx: Pick<SpendTxn, "pfcPrimary" | "pfcDetailed">): boolean {
  const p = (tx.pfcPrimary ?? "").trim().toUpperCase();
  const d = (tx.pfcDetailed ?? "").trim().toUpperCase();
  if (!p && !d) return false;
  return !NOT_A_PURCHASE_PFC.test(p) && !NOT_A_PURCHASE_PFC.test(d);
}

/**
 * Is the row filed on a spending line? With split parts (the splits add up to
 * the row): EVERY part must sit on one and the parent's own category is
 * ignored. Without: the row's own category.
 */
function filedOnSpendingLine(tx: Pick<SpendTxn, "categoryId" | "splitCategoryIds">, ctx: SpendContext): boolean {
  const parts = tx.splitCategoryIds ?? [];
  if (parts.length > 0) return parts.every((id) => hasSpendingLine(id, ctx));
  return hasSpendingLine(tx.categoryId, ctx);
}

/** The noise patterns a description matches. */
const noisePatternsIn = (description: string): string[] => {
  const d = (description ?? "").toLowerCase();
  return TRANSFER_PAYMENT_PATTERNS.filter((p) => d.includes(p));
};

/** Whole words that make a row a transfer or a loan, whatever else it says. */
const NOT_A_PURCHASE_WORDS: ReadonlySet<string> = new Set(["transfer", "loan", "ln"]);

/**
 * ⭐ A row that matches a bank-noise pattern (rule 9b) is a purchase only when
 * ALL hold: the ONLY pattern it matches is `web id:` (a purchase paid through a
 * wallet or a payment network carries one; every other pattern stays noise
 * whatever the row says), (a) it is filed on a spending line, (b) the bank's
 * own category says purchase, (c) the description does not read as a payment,
 * name a person-to-person rail or contain the whole word TRANSFER, LOAN or LN.
 * Otherwise it is bank noise, as it always was. `categoryProvisional` is
 * deliberately not read: the Budget counts a provisional filing on its line.
 */
function noisePatternRowIsPurchase(tx: SpendTxn, ctx: SpendContext): boolean {
  const hits = noisePatternsIn(tx.description);
  if (hits.length === 0 || hits.some((p) => p !== "web id:")) return false;
  if (!filedOnSpendingLine(tx, ctx) || !bankSaysPurchase(tx)) return false;
  if (readsAsPayment(tx.description) || namesPersonToPersonRail(tx.description)) return false;
  return !normalizeDescription(tx.description).split(" ").some((w) => NOT_A_PURCHASE_WORDS.has(w));
}

export type OutflowKind =
  | "not_outflow"
  | "transfer"
  | "debt_payment"
  | "card_payment"
  | "excluded_category"
  | "income"
  | "bank_noise"
  | "spend";

/** Which rule decided, for tests and the transparency panel. */
export type OutflowRule =
  | "inflow"
  | "1-transfer"
  | "2-debt-id"
  | "3-external-card-payment"
  | "4-debt-category"
  | "5-excluded-category"
  | "6-income-category"
  | "8-pfc-card-payment"
  | "9-card-payment-pattern"
  | "9b-bank-noise"
  | "10-spend";

export interface OutflowClassification {
  kind: OutflowKind;
  rule: OutflowRule;
  /**
   * Only meaningful for `spend`: true when the row sits in a category that
   * still exists. No category, or a category that was deleted, is
   * uncategorized spend — still spending, shown in its own bucket.
   */
  categorized: boolean;
}


const out = (
  kind: OutflowKind,
  rule: OutflowRule,
  categorized = false,
): OutflowClassification => ({ kind, rule, categorized });

/**
 * ⭐ THE spending rule. First match wins:
 *
 *   1. `isTransfer`                                   → transfer
 *   2. tagged to a debt (`debtId`)                     → debt payment
 *   3. `isExternalCardPayment`                         → card payment
 *   4. category linked to a debt                       → debt payment
 *   5. excluded category name (Transfer, Ignore, …)    → excluded category
 *   6. income category                                 → income
 *   8. Plaid PFC LOAN_PAYMENTS_CREDIT_CARD_PAYMENT     → card payment
 *   9. `CARD_PAYMENT_PATTERNS`                         → card payment
 *   9b. bank-noise patterns (ACH PMT, WEB ID:, …), unless the
 *       only pattern is `web id:` AND the row is filed on a
 *       spending line AND Plaid says purchase AND it does not
 *       read as a payment, a P2P rail, a transfer or a loan → bank noise
 *   10. otherwise                                      → spend
 *
 * A category id that no longer resolves (the category was deleted) is treated
 * as no category: rules 4–6 cannot apply, and the row is uncategorized spend.
 *
 * Rules 8–9 apply whatever category the row carries and whoever set it. There
 * is deliberately no user override yet: a "this was a purchase" marker needs its
 * own column (a follow-up PR). `isTransferUserOverridden` is NOT that marker —
 * it is set by every hand-picked category — and is not read here.
 */
export function classifyOutflow(
  tx: SpendTxn,
  ctx: SpendContext,
): OutflowClassification {
  if (spendAmount(tx) <= 0) return out("not_outflow", "inflow");

  if (tx.isTransfer === true) return out("transfer", "1-transfer");
  if (tx.debtId) return out("debt_payment", "2-debt-id");
  if (tx.isExternalCardPayment === true) {
    return out("card_payment", "3-external-card-payment");
  }

  const cat = tx.categoryId ? ctx.categoriesById.get(tx.categoryId) : undefined;
  if (cat) {
    if (isDebtCategory(tx, ctx)) return out("debt_payment", "4-debt-category");
    if (isExcludedCategoryName(cat.name)) {
      return out("excluded_category", "5-excluded-category");
    }
    if (cat.kind === "income") return out("income", "6-income-category");
  }

  if ((tx.pfcDetailed ?? "").toUpperCase() === PFC_CARD_PAYMENT) {
    return out("card_payment", "8-pfc-card-payment");
  }
  if (matchesCardPaymentPattern(tx.description)) {
    return out("card_payment", "9-card-payment-pattern");
  }

  // 9b: a noise-pattern row is spend only under `noisePatternRowIsPurchase`
  // (web id: alone, filed on a spending line, Plaid says purchase, not a payment).
  if (matchesTransferPattern(tx.description) && !noisePatternRowIsPurchase(tx, ctx)) {
    return out("bank_noise", "9b-bank-noise");
  }

  return out("spend", "10-spend", !!cat);
}

// A categorized merchant purchase. Uncategorized rows return false here — the
// backlog is its own surface (see buildSpendingFacts.uncategorized).
export function isRealSpend(
  tx: SpendTxn,
  ctx: SpendContext,
): boolean {
  const c = classifyOutflow(tx, ctx);
  return c.kind === "spend" && c.categorized;
}

// Would-be real spend that is only excluded because it has no category yet
// (or its category was deleted).
export function isUncategorizedSpend(tx: SpendTxn, ctx: SpendContext): boolean {
  const c = classifyOutflow(tx, ctx);
  return c.kind === "spend" && !c.categorized;
}

// The inflow mirror of `spendAmount()`. A bank deposit is a POSITIVE amount;
// an Amex row is never income — a credit there is a refund or the monthly
// payment arriving, both of which are the household moving its own money.
export function incomeAmount(tx: Pick<SpendTxn, "amount" | "source">): number {
  const a = typeof tx.amount === "number" ? tx.amount : parseFloat(tx.amount);
  if (!Number.isFinite(a)) return 0;
  if (tx.source === "amex") return 0;
  return a > 0 ? a : 0;
}

// "Real income" = money arriving from OUTSIDE the household — the mirror of
// `isRealSpend`, and the denominator behind "how much of what we earned did we
// spend". It is deliberately category-led: an inflow counts only when it sits
// in a category the household itself classes as income, which is what keeps
// transfers in, refunds, reimbursements and debt draws out of the figure.
//
// ⚠️ Unlike the spend side this does NOT screen on description patterns. A real
// direct deposit routinely carries the same raw ACH tokens ("web id:") the
// spend filter uses to catch bank noise, so pattern-matching here would drop
// paychecks — the one row that must never go missing. An explicit `isTransfer`
// flag still excludes, because that is a human/importer decision about THIS
// row rather than a guess from its wording.
export function isRealIncome(
  tx: Pick<SpendTxn, "amount" | "source" | "isTransfer" | "categoryId">,
  ctx: SpendContext,
): boolean {
  if (incomeAmount(tx) <= 0) return false; // not an inflow
  if (tx.isTransfer === true) return false;
  if (!tx.categoryId) return false; // uncategorized -> not yet claimed as income
  const cat = ctx.categoriesById.get(tx.categoryId);
  if (!cat) return false;
  if (cat.kind !== "income") return false;
  if (isExcludedCategoryName(cat.name)) return false;
  if (cat.debtId || ctx.debtCategoryIds.has(tx.categoryId)) return false;
  return true;
}

// ── (B6) REFUNDS ────────────────────────────────────────────────────────────
//
// A refund is money coming BACK on an account the household buys on — the
// owner's rule: "a credit on a spending account that is not a transfer, not
// income, not a card payment". It reduces the spend of its own window and
// account (and its category, when it has one), never below zero; the callers
// do the netting (`allowanceTotals` in householdMoney.ts, `buildSpendingFacts`,
// `computeWeeklyPayoff`). This module only says WHICH credits are refunds.
//
// ⚠️ "The forecast may read low, never high." Netting a refund raises the room
// left, so a credit counts as a refund only on evidence:
//   - on a CARD's own ledger every credit that nothing below rules out is
//     money back on the card — what the card owes drops by exactly that much.
//     (S6) A card is `isCardLedgerRow`'s card: a card ledger source
//     (`CARD_LEDGER_SOURCES`, the Amex rows) OR a Plaid credit account of any
//     issuer (`RefundOptions.isCardAccount`, which the caller reads from
//     `plaid_accounts.type`). Before S6 only the Amex sources counted, so a
//     return on a Chase card with no REFUND word never offset its purchase;
//   - on any OTHER account (checking, a manual row) the description must say so:
//     a whole word REFUND / REFUNDS / REFUNDED / RFND, and no tax word (TAX,
//     IRS, TREAS — a tax refund is not money back from a purchase). An
//     unfiled paycheck, an ACH return or a transfer in is never netted.
// Ruled out everywhere: a transfer (`isTransfer`), a debt row (`debtId`, a debt
// category), the user's card-payment flag, an excluded category (Transfer,
// Ignore, Reimbursement, …), an income category, Plaid's card-payment /
// transfer / loan-payment / income categories, a card-payment or bank-noise
// description (`matchesCardPaymentPattern`, `matchesTransferPattern`), a
// description that reads as a payment ("ONLINE PAYMENT - THANK YOU", "AUTOPAY",
// "PYMT").

/**
 * Ledger-source values that are an Amex card's own rows, never cash. Defined
 * here (B6: the refund rule reads it) and re-exported by householdMoney.ts,
 * where it has always been documented; `moneyContext.test.ts` pins it equal to
 * `AMEX_TXN_SOURCES` (`artifacts/api-server/src/lib/amexAnchor.ts`).
 */
export const CARD_LEDGER_SOURCES = ["amex", "plaid:amex"] as const;
const CARD_SOURCES: ReadonlySet<string> = new Set(CARD_LEDGER_SOURCES);

/** Plaid detailed categories that are never a refund: card payments, transfers, loans, income (tax refunds included). */
const NOT_A_REFUND_PFC = /^(TRANSFER_IN|TRANSFER_OUT|LOAN_PAYMENTS|INCOME)/;

/** Words that make a credit a payment, not a refund. */
const PAYMENT_WORDS: ReadonlySet<string> = new Set(["payment", "payments", "pymt", "pmt", "autopay"]);

/** Off a card ledger, a credit is a refund only when its description carries one of these words. */
export const REFUND_MARKER_WORDS: readonly string[] = ["refund", "refunds", "refunded", "rfnd"];
const REFUND_MARKERS: ReadonlySet<string> = new Set(REFUND_MARKER_WORDS);
/** …and none of these: a tax refund is not money back from a purchase. */
const TAX_WORDS: ReadonlySet<string> = new Set(["tax", "taxes", "irs", "treas"]);

/**
 * The mirror of `spendAmount()`: positive dollars for money coming back to the
 * account, 0 otherwise. A manual-workbook Amex credit is NEGATIVE; a bank or
 * Plaid credit is POSITIVE.
 */
export function creditAmount(tx: Pick<SpendTxn, "amount" | "source">): number {
  const a = typeof tx.amount === "number" ? tx.amount : parseFloat(tx.amount);
  if (!Number.isFinite(a)) return 0;
  if (tx.source === "amex") return a < 0 ? -a : 0;
  return a > 0 ? a : 0;
}

/** Does a description read as a payment ("ONLINE PAYMENT - THANK YOU", "AUTOPAY PYMT")? */
function readsAsPayment(description: string | null | undefined): boolean {
  const words = normalizeDescription(description).split(" ");
  for (let i = 0; i < words.length; i += 1) {
    if (PAYMENT_WORDS.has(words[i]!)) return true;
    if (words[i] === "thank" && words[i + 1] === "you") return true;
  }
  return false;
}

/** Does a description say it is a refund (and not a tax refund)? */
export function hasRefundMarker(description: string | null | undefined): boolean {
  const words = normalizeDescription(description).split(" ");
  return words.some((w) => REFUND_MARKERS.has(w)) && !words.some((w) => TAX_WORDS.has(w));
}

/**
 * (B6) The exclusions alone: a credit (`creditAmount` > 0) that is not a
 * transfer, a debt row, a card payment, an excluded or income category, a
 * Plaid transfer/loan/income category, bank noise or a payment. Says nothing about the account; `classifyRefund` adds
 * the evidence rule. The categorizer's refund linking reads this directly: a
 * matched earlier purchase is its evidence.
 */
export function isRefundCandidate(
  tx: SpendTxn,
  ctx: SpendContext,
): boolean {
  if (creditAmount(tx) <= 0) return false;
  if (tx.isTransfer === true) return false;
  if (tx.debtId) return false;
  if (tx.isExternalCardPayment === true) return false;
  const cat = tx.categoryId ? ctx.categoriesById.get(tx.categoryId) : undefined;
  if (cat) {
    if (isDebtCategory(tx, ctx)) return false;
    if (isExcludedCategoryName(cat.name)) return false;
    if (cat.kind === "income") return false;
  }
  if (NOT_A_REFUND_PFC.test((tx.pfcDetailed ?? "").toUpperCase())) return false;
  if (matchesCardPaymentPattern(tx.description)) return false;
  // The mirror of rule 9b's exception (`noisePatternRowIsPurchase`): a credit
  // that carries only `web id:`, filed on a spending line, whose Plaid
  // category says purchase, is money back from a purchase, not bank noise.
  if (matchesTransferPattern(tx.description) && !noisePatternRowIsPurchase(tx, ctx)) return false;
  if (readsAsPayment(tx.description)) return false;
  return true;
}

export interface RefundClassification {
  /** Why it counts: a credit on a card's own ledger, or a refund word on another account. */
  rule: "card-credit" | "refund-marker";
  /** The row sits in a category that still exists (it nets that category too). */
  categorized: boolean;
}

/** (S6) `classifyRefund`'s options: whose ledger the row is on. */
export interface RefundOptions {
  /**
   * The row's Plaid account is a credit account (`plaid_accounts.type ===
   * "credit"`, any issuer) — `isCardLedgerRow`'s account test, read by the
   * caller (`onCardAccount` over the household's credit account ids). A card
   * ledger source (`CARD_LEDGER_SOURCES`) is a card whatever this says.
   * Omitted: only the source decides.
   */
  isCardAccount?: boolean;
}

/**
 * ⭐ (B6) Is this credit a refund — money back that nets spending? Null when it
 * is not. See the section header for every rule.
 *
 * (S6) "On a card" is `isCardLedgerRow`'s test — a card ledger source, or
 * `opts.isCardAccount` — so a return on any issuer's card nets its purchase.
 * A payment to the card never does (`isRefundCandidate`: the payment flag, a
 * Plaid LOAN_PAYMENTS category, an issuer phrase, payment words).
 */
export function classifyRefund(
  tx: SpendTxn,
  ctx: SpendContext,
  opts: RefundOptions = {},
): RefundClassification | null {
  if (!isRefundCandidate(tx, ctx)) return null;
  const categorized = !!(tx.categoryId && ctx.categoriesById.get(tx.categoryId));
  if (isCardLedgerRow(tx.source, opts.isCardAccount === true ? "credit" : null)) return { rule: "card-credit", categorized };
  if (hasRefundMarker(tx.description)) return { rule: "refund-marker", categorized };
  return null;
}

/**
 * (S6) Is the row on one of the household's Plaid credit accounts?
 * `cardAccountIds` are those accounts' external ids (`plaid_accounts.account_id`
 * where `type = 'credit'`; the server's `loadCardAccountIds`). A row with no
 * Plaid account (manual, the Amex workbook) is never one — its source decides.
 */
export function onCardAccount(
  row: { plaidAccountId: string | null },
  cardAccountIds: ReadonlySet<string>,
): boolean {
  return row.plaidAccountId != null && cardAccountIds.has(row.plaidAccountId);
}

// ── (S5) A CARD ROW, BY WHAT IT DID TO THE CARD ─────────────────────────────
//
// The owner, on the Amex page: "review a card and immediately see what wasn't
// in the plan" — purchases, and the payments and credits SEPARATELY. Every row
// on a card's own ledger is one of:
//
//   purchase      an outflow the one spending rule calls spend
//                 (`classifyOutflow(…).kind === "spend"`, filed or not)
//   other_charge  an outflow it does not (a transfer, a debt row, an excluded
//                 category such as Ignore, bank noise, a card-payment pattern)
//   refund        a credit `classifyRefund` calls money back
//   payment       a credit that is a payment to the card (below)
//   other_credit  any other credit (a transfer in, an excluded or income
//                 category, a Plaid transfer/income category)
//   null          a $0.00 row
//
// ⭐ BUILT ONLY FROM THE EXISTING RULES. `purchase` and `refund` are exactly the
// payoff's own tests (`computeWeeklyPayoff`, which calls this), so a card's
// purchases − refunds in its billing window IS its `weekCharges` (before the
// zero floor). `payment` is the part of `isRefundCandidate`'s exclusions that
// names a payment: the user's card-payment flag, a debt tag or debt category,
// a Plaid LOAN_PAYMENTS category, an issuer payment phrase
// (`matchesCardPaymentPattern`) or payment words (`readsAsPayment`: "PAYMENT",
// "PYMT", "AUTOPAY", "THANK YOU"). A refund is never a payment: every one of
// those rules a credit out as a refund first.
//
// (S6) The card-ledger refund rule is `isCardLedgerRow`'s: an Amex source, or
// `opts.isCardAccount` for a row on any other issuer's Plaid credit account.
// Every caller today reads Amex rows only (the payoff, the Amex summary), whose
// source already says "card", so their answers are unchanged; a caller reading
// another bank's card passes `isCardAccount` and its credits read `refund`
// exactly where household spending nets them.

export type CardRowKind = "purchase" | "other_charge" | "refund" | "payment" | "other_credit";

/** Is this credit a payment to the card? (The payment half of `isRefundCandidate`'s exclusions.) */
function isCardPaymentCredit(tx: SpendTxn, ctx: SpendContext): boolean {
  if (isDebtCategory(tx, ctx)) return true;
  return isCardPaymentByRow(tx);
}

/**
 * What a row says about itself that can make a credit a payment or a transfer
 * (F6 round 5). Every field but the description is optional: a caller that
 * does not read a column passes nothing, and the row reads as not flagged.
 */
export interface CreditKindSignals {
  description: string | null;
  isTransfer?: boolean | null;
  debtId?: string | null;
  isExternalCardPayment?: boolean | null;
  pfcPrimary?: string | null;
  pfcDetailed?: string | null;
}

/** `isCardPaymentCredit` without the category test: what the row alone says. */
function isCardPaymentByRow(tx: CreditKindSignals): boolean {
  if (tx.isExternalCardPayment === true) return true;
  if (tx.debtId) return true;
  if (/^LOAN_PAYMENTS/.test((tx.pfcDetailed ?? "").toUpperCase())) return true;
  if (matchesCardPaymentPattern(tx.description ?? "")) return true;
  return readsAsPayment(tx.description);
}

/** Plaid categories that make a credit a payment or a transfer, never money back from a purchase. */
const PAYMENT_OR_TRANSFER_PFC = /^(TRANSFER_IN|TRANSFER_OUT|LOAN_PAYMENTS)/;

/**
 * ⭐ (F6 round 5, review findings 2 and 6) IS THIS CREDIT A PAYMENT OR A
 * TRANSFER, BY THE ROW ALONE? The expired-hold rule asks it before a pending
 * credit may reverse an expired charge (`expiredHolds`): a card payment or a
 * transfer of the same cents is never a hold's reversal, on a card or on
 * checking. Built only from the existing rules:
 *   - the payment half of `classifyCardCredit` (`isCardPaymentCredit`): the
 *     user's card-payment flag, a debt tag, Plaid LOAN_PAYMENTS, an issuer
 *     payment phrase (`matchesCardPaymentPattern`), payment words
 *     ("PAYMENT", "PYMT", "PMT", "AUTOPAY", "THANK YOU");
 *   - the transfer half of `isRefundCandidate`: the transfer flag, Plaid
 *     TRANSFER_IN / TRANSFER_OUT (primary or detailed), the bank-noise
 *     transfer phrases — (F6 round 6, finding 5) as whole words
 *     (`matchesTransferPhrase`): "MURPHY USA PREPAY 7134" is a reversal.
 * ⚠️ Without the category test (a credit filed in a debt category): every
 * place that pairs holds reads rows, not the household's categories, and they
 * must all give one answer. Pure.
 */
export function isPaymentOrTransferCredit(tx: CreditKindSignals): boolean {
  if (isCardPaymentByRow(tx)) return true;
  if (tx.isTransfer === true) return true;
  if (PAYMENT_OR_TRANSFER_PFC.test((tx.pfcPrimary ?? "").toUpperCase())) return true;
  if (PAYMENT_OR_TRANSFER_PFC.test((tx.pfcDetailed ?? "").toUpperCase())) return true;
  return matchesTransferPhrase(tx.description);
}

/**
 * ⭐ (S5) What one row on a card's own ledger did to the card — see the section
 * header. `opts` is `classifyRefund`'s. Pure.
 */
export function classifyCardCredit(
  tx: SpendTxn,
  ctx: SpendContext,
  opts: RefundOptions = {},
): CardRowKind | null {
  if (spendAmount(tx) > 0) return classifyOutflow(tx, ctx).kind === "spend" ? "purchase" : "other_charge";
  if (creditAmount(tx) <= 0) return null;
  if (classifyRefund(tx, ctx, opts)) return "refund";
  return isCardPaymentCredit(tx, ctx) ? "payment" : "other_credit";
}

// ── (WP5c) DIRECTION ─────────────────────────────────────────────────────────
//
// A category has a direction. An EXPENSE category is where money going OUT is
// filed; an INCOME category is where money coming IN is. A row filed against
// that direction drops out of BOTH sides of the household's numbers: the
// spending rule reads only outflows (and rule 6 drops an outflow sitting in an
// income category), while `isRealIncome` reads only inflows in an income
// category. A payroll deposit in Dining & Coffee, or a cafeteria charge in the
// paycheck category, therefore counts nowhere (root cause 6 of the
// financial-consistency plan, 2026-10-09).
//
// `categoryDirectionConflict` is the ONE predicate for that. The categorizer
// turns a rule, memory or recurring pick that conflicts into a question
// (`decide.ts`), rejects a model answer that would (`modelStage.judgeAnswer`),
// and the web flags rows already filed that way (`lib/categoryDirection.ts`).
//
// Never a conflict (first match wins):
//   - no category, the household's system "Uncategorized" category (parking a
//     row there files it nowhere), or a category that no longer exists;
//   - a transfer (`isTransfer`), a debt row (`debtId`), the user's card-payment
//     flag (`isExternalCardPayment`);
//   - a debt category, an excluded category (Transfer, Ignore, Reimbursement…);
//   - money IN on a card (`isCardAccount`): every credit on a card is a refund
//     or a payment, and belongs with the purchases it nets — whichever bank
//     issued the card;
//   - money IN that is a refund by `classifyRefund` (a REFUND word on checking).
// A conflict:
//   - "inflow_into_expense": money in, filed under an expense category;
//   - "outflow_into_income": money out, filed under an income category.
// It judges a category for a row; it never writes, and it decides nothing about
// spending or income totals.

export type DirectionConflict = "inflow_into_expense" | "outflow_into_income";

export interface DirectionOptions {
  /**
   * The row is on a card's own ledger (`isCardLedgerRow`: its Plaid account is
   * a credit account). A card ledger source (`CARD_LEDGER_SOURCES`) counts as a
   * card whatever this says.
   */
  isCardAccount: boolean;
  /** The household's system "Uncategorized" category ids. */
  uncategorizedIds: ReadonlySet<string>;
}

/**
 * (WP5c) Is the row on a card's own ledger? Its Plaid account is a credit
 * account (`plaid_accounts.type === "credit"`, any issuer), or its source is a
 * card ledger source (`CARD_LEDGER_SOURCES`: the Amex workbook and Plaid Amex
 * rows). The account type comes from the caller: the server reads
 * `plaid_accounts`, the web its loaded Plaid items.
 */
export function isCardLedgerRow(
  source: string | null | undefined,
  accountType: string | null | undefined,
): boolean {
  return accountType === "credit" || CARD_SOURCES.has((source ?? "").toLowerCase());
}

/**
 * ⭐ (WP5c) Would filing `tx` under `categoryId` put money in an expense
 * category, or money out in an income category? Null when not. The category
 * is the one being judged, not necessarily the row's current one. See the
 * section header for every rule. Pure.
 */
export function categoryDirectionConflict(
  tx: SpendTxn,
  categoryId: string | null | undefined,
  ctx: SpendContext,
  opts: DirectionOptions,
): DirectionConflict | null {
  if (!categoryId || opts.uncategorizedIds.has(categoryId)) return null;
  const cat = ctx.categoriesById.get(categoryId);
  if (!cat) return null;
  const filed: SpendTxn = { ...tx, categoryId };
  if (filed.isTransfer === true) return null;
  if (filed.debtId) return null;
  if (filed.isExternalCardPayment === true) return null;
  if (isDebtCategory(filed, ctx)) return null;
  if (isExcludedCategoryName(cat.name)) return null;
  if (cat.kind === "income") {
    return spendAmount(filed) > 0 ? "outflow_into_income" : null;
  }
  if (cat.kind === "expense") {
    if (creditAmount(filed) <= 0) return null;
    if (opts.isCardAccount || isCardLedgerRow(filed.source, null)) return null;
    if (classifyRefund(filed, ctx) !== null) return null;
    return "inflow_into_expense";
  }
  return null;
}
