import { describe, it, expect } from "vitest";
import {
  CARD_PAYMENT_WORD_PREFIXES,
  GENERIC_CARD_PAYMENT_PHRASES,
  POSITIONED_ISSUER_PHRASES,
  classifyOutflow,
  isRealSpend,
  isUncategorizedSpend,
  matchesCardPaymentPattern,
  matchesTransferPattern,
  normalizeDescription,
  PFC_CARD_PAYMENT,
  type OutflowKind,
  type OutflowRule,
  type SpendContext,
  type SpendTxn,
} from "./spendingFilter";
import { CARD_PAYMENT_PATTERNS, SEED_MAPPING_RULES } from "./mappingSeed";

// (PR7) The one spending rule, as a table. First match wins; each row below is
// built so that it trips exactly the rule it names and nothing earlier.

const ctx: SpendContext = {
  categoriesById: new Map([
    ["groceries", { name: "Groceries", debtId: null, kind: "expense" }],
    ["misc", { name: "Misc / Buffer", debtId: null, kind: "expense" }],
    ["sky", { name: "Amex Delta SkyMiles Gold (28.49%)", debtId: "debt-sky", kind: "expense" }],
    ["transfer", { name: "Transfer", debtId: null, kind: "expense" }],
    ["ignore", { name: "Ignore", debtId: null, kind: "expense" }],
    ["paycheck", { name: "Paycheck", debtId: null, kind: "income" }],
    ["uncat", { name: "Uncategorized", debtId: null, kind: "expense" }],
  ]),
  debtCategoryIds: new Set(["sky"]),
};

/** A $50 grocery charge on Chase: plain categorized spend. */
const base: SpendTxn = {
  amount: "-50.00",
  source: "plaid:chase",
  isTransfer: false,
  categoryId: "groceries",
  description: "HEB GROCERY 0412",
  debtId: null,
  isExternalCardPayment: false,
  pfcDetailed: null,
};

type Row = [
  label: string,
  patch: Partial<SpendTxn>,
  kind: OutflowKind,
  rule: OutflowRule,
  categorized: boolean,
];

const TABLE: Row[] = [
  ["1 · a transfer flag", { isTransfer: true, categoryId: "transfer" }, "transfer", "1-transfer", false],
  ["2 · a payment tagged to a debt", { debtId: "debt-sky", categoryId: "misc" }, "debt_payment", "2-debt-id", false],
  ["3 · the user's external-card-payment flag", { isExternalCardPayment: true }, "card_payment", "3-external-card-payment", false],
  ["4 · a category linked to a debt", { categoryId: "sky", description: "AMEX EPAYMENT ACH PMT" }, "debt_payment", "4-debt-category", false],
  ["5 · an excluded category name", { categoryId: "ignore" }, "excluded_category", "5-excluded-category", false],
  ["6 · an income category", { categoryId: "paycheck", description: "PAYROLL REVERSAL" }, "income", "6-income-category", false],
  ["8 · Plaid calls it a credit-card payment", { categoryId: "misc", description: "PAYMENT 88231", pfcDetailed: PFC_CARD_PAYMENT }, "card_payment", "8-pfc-card-payment", false],
  ["9 · the description names a card payment", { categoryId: "misc", description: "CAPITAL ONE   CRCARDPMT 5KX9" }, "card_payment", "9-card-payment-pattern", false],
  ["9b · bank noise on a row NOT filed on a spending line (parked in Uncategorized)", { categoryId: "uncat", description: "ORIG CO NAME:ACME ACH PMT WEB ID: 1234" }, "bank_noise", "9b-bank-noise", false],
  ["10 · a categorized purchase", {}, "spend", "10-spend", true],
  ["10 · an uncategorized purchase", { categoryId: null }, "spend", "10-spend", false],
];

// ⭐ (2026-12-19) Rule 9b: a noise-pattern row is spend only when the ONLY pattern it matches is `web id:` and
// (a) it is filed on a spending line (every split part, when it has parts), (b) the bank's own category says
// purchase, (c) the description does not read as a payment, a person-to-person rail, a transfer or a loan.
// Otherwise it is bank noise, exactly as before.
describe("classifyOutflow — rule 9b, the purchase exception", () => {
  const noise = "WALLET PURCHASE BIGSTORE WEB ID: X1";
  const PURCHASE = { pfcPrimary: "GENERAL_MERCHANDISE", pfcDetailed: "GENERAL_MERCHANDISE_SUPERSTORES" };
  const at = (patch: Partial<SpendTxn>, c: SpendContext = ctx) => classifyOutflow({ ...base, description: noise, ...PURCHASE, ...patch }, c);
  const SPEND = { kind: "spend", rule: "10-spend", categorized: true };
  const NOISE = { kind: "bank_noise", rule: "9b-bank-noise", categorized: false };
  const withCats = (extra: Array<[string, SpendContext["categoriesById"] extends Map<string, infer V> ? V : never]>): SpendContext => ({
    ...ctx,
    categoriesById: new Map([...ctx.categoriesById, ...extra]),
  });

  it("`web id:` alone, on an expense line, with a purchase PFC, is spend (categorized)", () => {
    expect(at({ categoryId: "groceries" })).toEqual(SPEND);
    expect(at({ categoryId: "misc" })).toEqual(SPEND);
    expect(at({ categoryId: "groceries", pfcPrimary: null, pfcDetailed: "FOOD_AND_DRINK_GROCERIES" })).toEqual(SPEND); // detailed alone is enough
    expect(at({ categoryId: "groceries", pfcPrimary: "TRANSPORTATION", pfcDetailed: null })).toEqual(SPEND); // so is primary alone
  });
  it("every OTHER pattern stays bank noise even with a purchase PFC on a spending line, alone or beside web id:", () => {
    const others = ["online transfer", "ach pmt", "ach payment", "credit card pmt", "autopay", "payment thank you", "card pmt", "epay", "chase credit", "bk of amer", "wells fargo card"];
    for (const p of others) {
      for (const description of [`BIGSTORE ${p}`, `WALLET PURCHASE BIGSTORE ${p} WEB ID: X1`]) {
        const r = at({ description });
        // A card-payment pattern (rule 9) still outranks it.
        expect(["bank_noise", "card_payment"], description).toContain(r.kind);
        expect(r.kind === "spend", description).toBe(false);
      }
    }
    expect(at({ description: "MURPHY FUELCO PREPAY 7134" }).kind).toBe("bank_noise"); // "epay" inside "prepay"
    expect(at({ description: "WALLET PURCHASE BIGSTORE WEB ID: X1" }).kind).toBe("spend"); // and the one that counts
  });
  it("(a) alone: not filed on a spending line stays bank noise", () => {
    expect(at({ categoryId: "uncat" })).toEqual(NOISE);
    expect(at({ categoryId: null })).toEqual(NOISE);
    expect(at({ categoryId: "deleted-category" })).toEqual(NOISE);
    const noLine = withCats([["parked", { name: "Parking", debtId: null, kind: "expense", excludeFromBudget: true }]]);
    expect(at({ categoryId: "parked" }, noLine).kind).toBe("bank_noise"); // no Budget line, whatever it is called
  });
  it("(a) splits: EVERY part must be on a spending line, and the parent's own category is ignored", () => {
    // Parent on Uncategorized, both parts on lines: spend.
    expect(at({ categoryId: "uncat", splitCategoryIds: ["groceries", "misc"] })).toEqual(SPEND);
    // Parent on a line, one part on Ignore (excluded name): noise.
    expect(at({ categoryId: "groceries", splitCategoryIds: ["groceries", "ignore"] }).kind).toBe("bank_noise");
    // A part on Uncategorized, on income, on a deleted category: noise.
    expect(at({ categoryId: "groceries", splitCategoryIds: ["groceries", "uncat"] }).kind).toBe("bank_noise");
    expect(at({ categoryId: "groceries", splitCategoryIds: ["groceries", "paycheck"] }).kind).toBe("bank_noise");
    expect(at({ categoryId: "groceries", splitCategoryIds: ["groceries", "gone"] }).kind).toBe("bank_noise");
    // A part on a debt-linked category is never a spending line.
    expect(at({ categoryId: "groceries", splitCategoryIds: ["groceries", "sky"] }).kind).toBe("bank_noise");
    // No parts: the row's own category.
    expect(at({ categoryId: "groceries", splitCategoryIds: [] })).toEqual(SPEND);
  });
  it("a debt-linked category is not a spending line (rule 4's meaning), whether the name carries a debt id or the set does", () => {
    const viaSet: SpendContext = { ...ctx, debtCategoryIds: new Set([...ctx.debtCategoryIds, "misc"]) };
    expect(at({ categoryId: "uncat", splitCategoryIds: ["groceries"] }, viaSet)).toEqual(SPEND);
    expect(at({ categoryId: "uncat", splitCategoryIds: ["groceries", "misc"] }, viaSet).kind).toBe("bank_noise");
  });
  it("(b) alone: the bank's category must say purchase", () => {
    expect(at({ pfcPrimary: null, pfcDetailed: null })).toEqual(NOISE); // no PFC
    for (const [primary, detailed] of [
      ["TRANSFER_OUT", "TRANSFER_OUT_ACCOUNT_TRANSFER"],
      ["TRANSFER_IN", "TRANSFER_IN_ACCOUNT_TRANSFER"],
      ["LOAN_PAYMENTS", "LOAN_PAYMENTS_PERSONAL_LOAN_PAYMENT"],
      ["BANK_FEES", "BANK_FEES_ATM_FEES"],
      ["INCOME", "INCOME_WAGES"],
    ] as const) {
      expect(at({ pfcPrimary: primary, pfcDetailed: detailed }), primary).toEqual(NOISE);
      expect(at({ pfcPrimary: null, pfcDetailed: detailed }).kind, detailed).toBe("bank_noise");
      expect(at({ pfcPrimary: primary, pfcDetailed: null }).kind, primary).toBe("bank_noise");
    }
  });
  it("(c) alone: a payment, a person-to-person rail, or the whole word TRANSFER, LOAN or LN stays bank noise", () => {
    for (const d of [
      "CITY WATER PMT WEB ID: 4417", "LOAN PYMT WEB ID: 9", "SOMEBANK PAYMENT WEB ID: 1", "SOMEBANK AUTOPAY WEB ID: 1",
      "ZELLE TO JANE DOE WEB ID: 5", "VENMO CASHOUT WEB ID: 5", "CASH APP JANE WEB ID: 5",
      "BIGSTORE TRANSFER WEB ID: 5", "CREDIT UNION LOAN WEB ID: 5", "CREDIT UNION LN WEB ID: 5",
    ]) {
      expect(at({ categoryId: "misc", description: d }).kind, d).toBe("bank_noise");
    }
    // Whole words only: a merchant that merely contains the letters is a purchase.
    for (const d of ["LOANSTAR HARDWARE WEB ID: 5", "TRANSFERWISE SHOP WEB ID: 5", "ZELLENBERG HARDWARE WEB ID: 5"]) {
      expect(at({ categoryId: "misc", description: d }).kind, d).toBe("spend");
    }
  });
  it("a category's provisional state is not read: the Budget counts a provisional filing on its line", () => {
    expect(at({ categoryId: "groceries", categoryProvisional: true } as Partial<SpendTxn>).kind).toBe("spend");
  });
  it("rules 1 to 9 still win over a filing", () => {
    expect(at({ isTransfer: true }).kind).toBe("transfer");
    expect(at({ debtId: "debt-sky" }).kind).toBe("debt_payment");
    expect(at({ isExternalCardPayment: true }).kind).toBe("card_payment");
    expect(at({ categoryId: "sky" }).kind).toBe("debt_payment");
    expect(at({ categoryId: "ignore" }).kind).toBe("excluded_category");
    expect(at({ categoryId: "paycheck" }).kind).toBe("income");
    expect(at({ pfcDetailed: PFC_CARD_PAYMENT })).toMatchObject({ kind: "card_payment", rule: "8-pfc-card-payment" });
    expect(at({ description: "CAPITAL ONE   CRCARDPMT 5KX9 WEB ID: 1" })).toMatchObject({ kind: "card_payment", rule: "9-card-payment-pattern" });
  });
});

describe("classifyOutflow — the 11-row table", () => {
  it.each(TABLE)("%s", (_label, patch, kind, rule, categorized) => {
    const tx = { ...base, ...patch };
    expect(classifyOutflow(tx, ctx)).toEqual({ kind, rule, categorized });
    // The wrappers are the rule, not a second copy of it.
    expect(isRealSpend(tx, ctx)).toBe(kind === "spend" && categorized);
    expect(isUncategorizedSpend(tx, ctx)).toBe(kind === "spend" && !categorized);
  });

  it("covers every rule exactly once, in order", () => {
    expect(TABLE.map((r) => r[3])).toEqual([
      "1-transfer",
      "2-debt-id",
      "3-external-card-payment",
      "4-debt-category",
      "5-excluded-category",
      "6-income-category",
      "8-pfc-card-payment",
      "9-card-payment-pattern",
      "9b-bank-noise",
      "10-spend",
      "10-spend",
    ]);
  });
});

describe("classifyOutflow — the edges", () => {
  it("an inflow is not an outflow, whatever else it carries", () => {
    expect(classifyOutflow({ ...base, amount: "2000.00", categoryId: "paycheck" }, ctx).kind).toBe(
      "not_outflow",
    );
    // A card payment arriving on the card itself (positive on a Plaid card) is an inflow too.
    expect(
      classifyOutflow({ ...base, amount: "100.00", description: "AMEX EPAYMENT", source: "plaid:amex" }, ctx)
        .kind,
    ).toBe("not_outflow");
    // Manual Amex rows store a charge as POSITIVE.
    expect(classifyOutflow({ ...base, amount: "50.00", source: "amex" }, ctx)).toEqual({
      kind: "spend",
      rule: "10-spend",
      categorized: true,
    });
  });

  it("first match wins: a transfer tagged to a debt is a transfer", () => {
    expect(classifyOutflow({ ...base, isTransfer: true, debtId: "debt-sky" }, ctx).rule).toBe("1-transfer");
  });

  it("a deleted category counts as uncategorized spend, not as nothing", () => {
    const tx = { ...base, categoryId: "a-category-that-was-deleted" };
    expect(classifyOutflow(tx, ctx)).toEqual({ kind: "spend", rule: "10-spend", categorized: false });
    expect(isUncategorizedSpend(tx, ctx)).toBe(true);
  });

  it("the system Uncategorized category is not excluded", () => {
    expect(classifyOutflow({ ...base, categoryId: "uncat" }, ctx).kind).toBe("spend");
  });

  it("a card payment is never real spend", () => {
    const cardPayment = { ...base, description: "DISCOVER E-PAYMENT 7788" };
    expect(isRealSpend(cardPayment, ctx)).toBe(false);
  });
});

describe("recognition is automatic (review H1)", () => {
  const payment = { ...base, description: "CAPITAL ONE CRCARDPMT 5KX9" };

  it.each([
    ["uncategorized", null],
    ["filed under Misc / Buffer", "misc"],
    ["filed under Groceries", "groceries"],
    ["in the system Uncategorized category", "uncat"],
    ["in a category since deleted", "gone"],
  ])("a card payment %s is still a card payment", (_label, categoryId) => {
    expect(classifyOutflow({ ...payment, categoryId }, ctx).rule).toBe("9-card-payment-pattern");
  });

  it("ignores the transfer-override flag a hand-picked category sets", () => {
    // Not part of SpendTxn any more; a row read with `select()` still carries it.
    const handFiled = { ...payment, categoryId: "misc", isTransferUserOverridden: true } as SpendTxn;
    expect(classifyOutflow(handFiled, ctx).kind).toBe("card_payment");
    const plaidFiled = { ...base, pfcDetailed: PFC_CARD_PAYMENT, isTransferUserOverridden: true } as SpendTxn;
    expect(classifyOutflow(plaidFiled, ctx).kind).toBe("card_payment");
  });
});

describe("CARD_PAYMENT_PATTERNS", () => {
  it.each([
    "CAPITAL ONE CRCARDPMT 5KX9",
    "CAPITAL ONE MOBILE PYMT",
    "CAPITAL ONE ONLINE PYMT",
    "APPLECARD GSBANK PAYMENT 12345",
    "DISCOVER E-PAYMENT 7788",
    "DISCOVER DC PYMNTS 200112",
    "CITI CARD ONLINE PAYMENT",
    "SYNCHRONY BANK/PAYPAL",
    "SYNCHRONY BANK PAYMENT",
    "PAYPAL *PAYMTHLY",
    "BARCLAYCARD US CREDITCARD",
    "BEST BUY CREDIT CARD PYMT",
    "TARGET CARD SRVC PAYMENT",
    "AMEX EPAYMENT ACH PMT",
    "AMERICAN EXPRESS ACH PMT M1234 WEB ID: 0005000008",
    "ORIG CO NAME:CAPITAL ONE CRCARDPMT ORIG ID:9279744380",
  ])("recognizes %s", (d) => {
    expect(classifyOutflow({ ...base, categoryId: null, description: d }, ctx).rule).toBe(
      "9-card-payment-pattern",
    );
  });

  // Purchases at merchants whose names share words with card issuers, plus the
  // everyday merchants a household ledger is made of. None is a card payment.
  it.each([
    "APPLE STORE R123",
    "APPLE.COM/BILL",
    "APPLECARE PROTECTION",
    "CAPITAL ONE CAFE",
    "Capital One Café #12",
    "CAPITAL ONE ARENA TICKETS",
    "DISCOVER BOOKS",
    "DISCOVERY PLACE MUSEUM",
    "AMERICAN EXPRESS TRAVEL",
    "PAYPAL *NETFLIX",
    "PAYPAL *EBAY INC",
    "ZELLE TO JANE DOE",
    "VENMO *JOHN SMITH",
    "TARGET 00012345",
    "TARGET.COM *ORDER",
    "BEST BUY 00001234",
    "BESTBUY.COM 8053",
    "MATTRESS FIRM #1123",
    "MENARDS 3011",
    "AFFIRM *CASPER",
    "CITI TRENDS 4421",
    "CITIBIKE NYC",
    "CREDIT ONE STADIUM",
    "BARCLAYS CENTER",
    "SYNCHRONY THEATRE",
    "WHOLE FOODS MARKET",
    "HY-VEE 1502",
    "KWIK TRIP 812",
    "DOORDASH*CHIPOTLE",
    "UBER *TRIP",
    "SHELL OIL 57442",
    "COSTCO WHSE #1035",
  ])("does not catch %s", (d) => {
    expect(matchesCardPaymentPattern(d)).toBe(false);
    expect(classifyOutflow({ ...base, categoryId: null, description: d }, ctx).kind).toBe("spend");
  });

  it("matches whole words after punctuation and padding are normalized", () => {
    expect(normalizeDescription("  SYNCHRONY BANK/PAYPAL*  ")).toBe("synchrony bank paypal");
    expect(matchesCardPaymentPattern("capital one    crcardpmt")).toBe(true);
    // A phrase never fires inside a longer word.
    expect(matchesCardPaymentPattern("XCRCARDPMTX")).toBe(false);
  });

  it("recognizes the card payments the seed rules name", () => {
    const merchants = new Set(["MATTRESS FIRM", "AFFIRM"]); // a store charge, not a payment
    const seeded = SEED_MAPPING_RULES.filter(
      (r) =>
        r.categoryName === "Misc / Buffer" &&
        !merchants.has(r.pattern) &&
        !["NELNET", "DEPT OF ED"].includes(r.pattern), // student loans, not cards
    );
    expect(seeded.length).toBeGreaterThan(10);
    for (const r of seeded) {
      expect(matchesCardPaymentPattern(`${r.pattern} 000123`), r.pattern).toBe(true);
    }
  });

  it("are written normalized and unique", () => {
    for (const list of [
      CARD_PAYMENT_PATTERNS,
      POSITIONED_ISSUER_PHRASES,
      CARD_PAYMENT_WORD_PREFIXES,
      GENERIC_CARD_PAYMENT_PHRASES,
    ]) {
      for (const p of list) {
        expect(p).toBe(normalizeDescription(p));
      }
      expect(new Set(list).size).toBe(list.length);
    }
    // A prefix is one word; a generic phrase is never also an issuer phrase.
    for (const p of CARD_PAYMENT_WORD_PREFIXES) expect(p).not.toContain(" ");
    for (const p of GENERIC_CARD_PAYMENT_PHRASES) expect(CARD_PAYMENT_PATTERNS).not.toContain(p);
    // (second review) A positioned issuer phrase is never also a strong one.
    for (const p of POSITIONED_ISSUER_PHRASES) expect(CARD_PAYMENT_PATTERNS).not.toContain(p);
  });

  // ── (PR7b) The reviewer's missed strings, and the purchases they must not drag in.
  it.each([
    "Payment to Chase card ending in 1234 09/01",
    "US BANK CREDIT CARD PAYMENT",
    "WF CREDIT CARD AUTO PAY",
    "TARGET CARD SERVICES PAYMENT",
    "CRCARDPMT5KX9ABC",
    "CAPITAL ONE CRCARDPMT5KX9ABC",
    // The same issuers in the forms a bank adds around them.
    "U.S. BANK CREDIT CARD PAYMENT PPD ID: 9000000001",
    "WF Credit Card AUTO PAY 260901 PPD ID: WFCCAUTOPY",
    // (review L1) BofA's layout, and a payee after "to".
    "FIRST NATIONAL DES:CREDIT CARD PYMT ID:1234 INDN:JANE DOE CO ID:9999 PPD",
    // (second review MEDIUM) PR7 issuers in Chase's long layout and BofA's.
    "ORIG CO NAME:APPLECARD GSBANK ORIG ID:9999999999 DESC DATE:260901 CO ENTRY DESCR:PAYMENT SEC:WEB TRACE#:021000029876543 EED:260902 IND ID:3920178 IND NAME:JANE DOE TRN: 2449876543 TC",
    "ORIG CO NAME:CITI CARD ONLINE ORIG ID:CITICARDAP DESC DATE:260901 CO ENTRY DESCR:PAYMENT SEC:WEB TRACE#:021000021234567 EED:260902 IND ID:123456789012345 IND NAME:JANE DOE TRN: 2449912345 TC",
    "ORIG CO NAME:CREDIT ONE BANK ORIG ID:9876543210 DESC DATE:260901 CO ENTRY DESCR:PAYMENT SEC:PPD TRACE#:021000027654321 EED:260902 IND ID:1234 IND NAME:JANE DOE TRN: 2449912346 TC",
    "APPLECARD GSBANK DES:PAYMENT ID:3920178 INDN:JANE DOE CO ID:9999999999 WEB",
    "CITI CARD ONLINE DES:PAYMENT ID:123456 INDN:JANE DOE CO ID:CITICARDAP WEB",
    "CREDIT ONE BANK DES:PAYMENT ID:1234 INDN:JANE DOE CO ID:1234 WEB",
    // The same two layouts after a POSITIONED phrase, which reads the tail field by field.
    "ORIG CO NAME:TARGET CARD SERVICES ORIG ID:1041000124 DESC DATE:260901 CO ENTRY DESCR:PAYMENT SEC:PPD TRACE#:021000021111111 EED:260902 IND ID:5555 IND NAME:JANE DOE TRN: 2440011111TC",
    "TARGET CARD SERVICES DES:PAYMENT ID:3920178 INDN:JANE DOE CO ID:1041000124 WEB",
    "US BANK CREDIT CARD PAYMENT DES:ONLINE PMT ID:1234 INDN:MARIA DE LA CRUZ GONZALEZ CO ID:9999 PPD",
    // (second review LOW) PR7 issuers followed by a name or free text: strong evidence.
    "CAPITAL ONE MOBILE PYMT JANE DOE",
    "GOLDMAN SACHS APPLE CARD PAYMENT 1234",
    "APPLECARD GSBANK PAYMENT 260901 3920178 JANE DOE",
    "CAPITAL ONE DES:CRCARDPMT ID:5KX9ABC INDN:JANE DOE CO ID:9279744380 PPD",
    "US BANK CREDIT CARD PAYMENT ID:1234 INDN:JANE DOE CO ID:9999 PPD",
    "CREDIT CARD PYMT TO VISA",
    "CREDIT CARD PAYMENT TO CAPITAL ONE 1234",
    // A generic phrase where only a payment puts it.
    "CREDIT CARD PAYMENT",
    "CREDIT CARD PYMT 0412",
    "ELAN CREDIT CARD PYMT PPD ID: ELANCARDAP",
    "FIRST BANKCARD CREDIT CARD AUTO PAY 88231",
    "ORIG CO NAME:FIRST NATIONAL ORIG ID:1234 DESC DATE:0901 CO ENTRY DESCR:CREDIT CARD PAYMENT SEC:PPD TRACE#:0210 EED:260901 IND ID:1234 IND NAME:JANE DOE TRN: 2440 TC",
  ])("(PR7b) recognizes %s", (d) => {
    expect(matchesCardPaymentPattern(d)).toBe(true);
    expect(classifyOutflow({ ...base, categoryId: null, description: d }, ctx).rule).toBe(
      "9-card-payment-pattern",
    );
  });

  it.each([
    // The NIT: a generic phrase inside a business name.
    "CREDIT CARD PYMT SUPPLIES INC",
    "ACME CREDIT CARD PAYMENT SOLUTIONS",
    "SQ *CREDIT CARD PAYMENT SYSTEMS",
    "CREDIT CARD PAYMENT PROCESSING FEE",
    "CREDIT CARD AUTO PAY CENTER LLC",
    // Issuer words in venues and stores.
    "US BANK STADIUM",
    "U.S. BANK STADIUM CONCESSIONS",
    "CHASE CENTER TICKETS",
    "WF CAFE 12",
    "TARGET 00012345 CARD",
    "SERVICES CARD TARGET",
    // (review N1) Purchases the first PR7b revision caught as card payments.
    "TARGET CARD SERVICES GIFT CARD",
    "WF CREDIT CARD AUTO PAY CAFE",
    "US BANK CREDIT CARD PAYMENT PROCESSING CENTER",
    "CRCARDPMTSHOP LLC",
    "SQ *CREDIT CARD PAYMENT",
    "PAYPAL *CREDIT CARD PAYMENT",
    "CREDIT CARD PAYMENT ONLINE",
    // And their neighbours.
    "CRCARDPMTSHOP",
    "TST* CREDIT CARD PYMT 0412",
    "CREDIT CARD PYMT TO VISA SUPPLIES",
    "CREDIT CARD PAYMENT TO",
    "CREDIT CARD PAYMENT INDN JANE DOE BAKERY SUPPLY CO",
    // (second review NIT) A label needs its colon.
    "CAFE DES CREDIT CARD PAYMENT CO",
    "CREDIT CARD PAYMENT INDN BOB'S BAIT SHOP",
  ])("(PR7b) does not catch %s", (d) => {
    expect(matchesCardPaymentPattern(d)).toBe(false);
    expect(classifyOutflow({ ...base, categoryId: null, description: d }, ctx).kind).toBe("spend");
  });

  it("(review N1) a leading processor makes it a purchase, unless the phrase itself starts there", () => {
    expect(matchesCardPaymentPattern("SQ *CREDIT CARD PAYMENT")).toBe(false);
    expect(matchesCardPaymentPattern("PAYPAL *PAYMTHLY")).toBe(true);
  });

  it("⚠️ (review N1, disclosed) an unlabelled name after a phrase reads as a purchase", () => {
    // Indistinguishable from "… PROCESSING CENTER" without a name list. A missed
    // payment can be flagged (rule 3); a caught purchase cannot be put back.
    expect(matchesCardPaymentPattern("US BANK CREDIT CARD PAYMENT JANE DOE")).toBe(false);
    // With BofA's INDN label the same name is fine.
    expect(matchesCardPaymentPattern("US BANK CREDIT CARD PAYMENT INDN:JANE DOE")).toBe(true);
  });

  it("⚠️ (second review, disclosed) what the positioned rule still gets wrong (the first two exactly as on main)", () => {
    // Caught, though it reads like a purchase: an unlabelled "REF" vouches for the
    // next word. `main` caught it too ("credit card pymt" anywhere).
    expect(matchesCardPaymentPattern("CREDIT CARD PYMT REF SUPPLIES")).toBe(true);
    // Missed: a glued code with no digit after it. `main` missed it too.
    expect(matchesCardPaymentPattern("CRCARDPMTABCDEFG")).toBe(false);
    // Missed: a name longer than eight words after "INDN:".
    expect(
      matchesCardPaymentPattern("US BANK CREDIT CARD PAYMENT ID:1 INDN:A B C D E F G H I CO ID:9 PPD"),
    ).toBe(false);
    expect(
      matchesCardPaymentPattern("US BANK CREDIT CARD PAYMENT ID:1 INDN:A B C D E F G H CO ID:9 PPD"),
    ).toBe(true);
  });

  it("(PR7b) an issuer code matches at the start of a word only", () => {
    expect(matchesCardPaymentPattern("CRCARDPMT5KX9ABC")).toBe(true);
    expect(matchesCardPaymentPattern("capital one crcardpmt")).toBe(true);
    expect(matchesCardPaymentPattern("XCRCARDPMTX")).toBe(false);
    expect(matchesCardPaymentPattern("ABCRCARDPMT5KX9")).toBe(false);
  });

  it("(PR7b review NIT) 'credit card pymt' is a payment only where a payment puts it", () => {
    expect(matchesCardPaymentPattern("BEST BUY CREDIT CARD PYMT")).toBe(true);
    expect(matchesCardPaymentPattern("BEST BUY CREDIT CARD PYMT 0412 WEB ID: 1234")).toBe(true);
    expect(matchesCardPaymentPattern("CO ENTRY DESCR:CREDIT CARD PYMT SEC:PPD IND NAME:JANE DOE")).toBe(true);
    expect(matchesCardPaymentPattern("CREDIT CARD PYMT SUPPLIES INC")).toBe(false);
    // An ID label vouches for the one word after it, not for everything after.
    expect(matchesCardPaymentPattern("CREDIT CARD PYMT ID 12 SUPPLIES INC")).toBe(false);
    expect(matchesCardPaymentPattern("")).toBe(false);
  });

  it("⚠️ the pre-PR7 bank-noise list is unchanged, including its loose 'epay' (disclosed)", () => {
    expect(matchesTransferPattern("REPAY *PEST CONTROL")).toBe(true);
    expect(matchesTransferPattern("EPAYMENTS PLUMBING LLC")).toBe(true);
  });
});

// ⭐ (F6 round 6, review finding 5) The expired-hold rule's payment/transfer
// test reads the same phrases BY WHOLE WORDS; the spending rule keeps the
// substring test above (unchanged, disclosed).
describe("matchesTransferPhrase — the bank-noise phrases as whole words (F6 round 6)", () => {
  it("never finds 'epay' inside a merchant's word, nor 'chase credit' inside 'purchase credit'", async () => {
    const { matchesTransferPhrase } = await import("@workspace/avalanche-core");
    for (const d of ["MURPHY USA PREPAY 7134", "WAWA PREPAY", "PAYPAL *REPAY", "REPAY *PEST CONTROL", "PURCHASE CREDIT 4471", "EPAYMENTS PLUMBING LLC"]) {
      expect(matchesTransferPhrase(d), d).toBe(false);
    }
    // The spending rule still excludes them, exactly as before.
    expect(matchesTransferPattern("MURPHY USA PREPAY 7134")).toBe(true);
  });

  it("still finds every phrase as words, and the one-word codes with a suffix or a reference", async () => {
    const { matchesTransferPhrase } = await import("@workspace/avalanche-core");
    for (const d of [
      "ONLINE TRANSFER FROM SAV 1234",
      "CITY ACH PMT 7731",
      "ACH PAYMENT",
      "UTIL WEB ID: 99881",
      "CREDIT CARD PMT",
      "CHASE AUTOPAY",
      "PAYMENT THANK YOU",
      "CARD PMT",
      "CHASE EPAY",
      "CITI EPAYMENT",
      "BANK EPAY7731",
      "AUTOPAYMENT 22",
      "CHASE CREDIT CRD",
      "BK OF AMER",
      "WELLS FARGO CARD",
    ]) {
      expect(matchesTransferPhrase(d), d).toBe(true);
    }
    expect(matchesTransferPhrase(null)).toBe(false);
    expect(matchesTransferPhrase("")).toBe(false);
  });
});
