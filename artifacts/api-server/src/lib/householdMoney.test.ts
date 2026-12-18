// Pure unit tests for `classifyMovement` (`@workspace/avalanche-core`),
// colocated here the same way `cashRows.test.ts` exercises `classifyCashRows`.
// No DB. A charge has a category and nothing else: the only places a purchase
// can land are a confirmed bill ("bill_matched") or "spending".

import { describe, expect, it } from "vitest";
import {
  classifyMovement,
  classifyOutflow,
  classifyRefund,
  isBankRow,
  isRealIncome,
  MOVEMENT_COVERAGES,
  PFC_CARD_PAYMENT,
  spendNetCents,
  spendRowOf,
  type MovementClassification,
  type MovementContext,
  type MovementCoverage,
  type MovementRow,
  type MovementTiming,
  type OutflowKind,
} from "@workspace/avalanche-core";


const CHECKING = "chase-ext";
/** (S6) Another issuer's credit card (a Plaid credit account, not an Amex source). */
const CHASE_CARD = "chase-card-ext";

function ctx(overrides: Partial<MovementContext> = {}): MovementContext {
  return {
    categoriesById: new Map(),
    debtCategoryIds: new Set(),
    checkingAccountExternalId: CHECKING,
    matchedTxnIds: new Set(),
    cardAccountIds: new Set(),
    ...overrides,
  };
}

function row(overrides: Partial<MovementRow> = {}): MovementRow {
  return {
    id: "t1",
    occurredOn: "2026-09-01",
    amount: "-42.00",
    source: "plaid:chase",
    isTransfer: false,
    categoryId: null,
    description: "CORNER BISTRO",
    debtId: null,
    isExternalCardPayment: false,
    pfcDetailed: null,
    plaidAccountId: CHECKING,
    ...overrides,
  };
}

describe("classifyMovement — precedence", () => {
  it("core rule: isTransfer wins over everything, including a confirmed match", () => {
    const r = row({ isTransfer: true });
    const c = classifyMovement(r, ctx({ matchedTxnIds: new Set(["t1"]) }));
    expect(c.coverage).toBe("transfer");
  });

  it("core rule: a tagged debt payment is a debt payment", () => {
    expect(classifyMovement(row({ debtId: "debt-1" }), ctx()).coverage).toBe("debt_payment");
  });

  it("core rule: isExternalCardPayment wins over a confirmed match", () => {
    const r = row({ isExternalCardPayment: true });
    const c = classifyMovement(r, ctx({ matchedTxnIds: new Set(["t1"]) }));
    expect(c.coverage).toBe("card_payment");
  });

  it("core rule: bank-noise pattern folds into transfer, exactly as the Spending report buckets it", () => {
    const r = row({ description: "ONLINE TRANSFER TO CHK 1234" });
    expect(classifyMovement(r, ctx()).coverage).toBe("transfer");
  });

  it("core rule: an excluded category is excluded", () => {
    const catCtx = ctx({
      categoriesById: new Map([["c1", { name: "Ignore", debtId: null, kind: "expense" }]]),
    });
    expect(classifyMovement(row({ categoryId: "c1" }), catCtx).coverage).toBe("excluded");
  });

  it("core rule: an outflow filed to an income category is 'income', not spend", () => {
    const catCtx = ctx({
      categoriesById: new Map([["c1", { name: "Paycheck", debtId: null, kind: "income" }]]),
    });
    expect(classifyMovement(row({ categoryId: "c1" }), catCtx).coverage).toBe("income");
  });

  it("a confirmed bill match reads bill_matched", () => {
    const c = classifyMovement(row(), ctx({ matchedTxnIds: new Set(["t1"]) }));
    expect(c.coverage).toBe("bill_matched");
  });

  it("nothing matched: spending", () => {
    expect(classifyMovement(row(), ctx()).coverage).toBe("spending");
  });

  it("a real deposit in an income category is income", () => {
    const catCtx = ctx({
      categoriesById: new Map([["c1", { name: "Paycheck", debtId: null, kind: "income" }]]),
    });
    const r = row({ amount: "2000.00", categoryId: "c1" });
    expect(classifyMovement(r, catCtx).coverage).toBe("income");
  });

  it("a transfer-in deposit is excluded, not income", () => {
    const r = row({ amount: "500.00", isTransfer: true });
    expect(classifyMovement(r, ctx()).coverage).toBe("excluded");
  });

  it("an uncategorized deposit is excluded, not income (isRealIncome requires a category)", () => {
    const r = row({ amount: "500.00" });
    expect(classifyMovement(r, ctx()).coverage).toBe("excluded");
  });
});

describe("classifyMovement — tier-2 pairs (injected)", () => {
  const tier2 = (ids: string[]) => ctx({ tier2PairedTxnIds: new Set(ids) });

  it("a tier-2 pair reads bill_matched", () => {
    expect(classifyMovement(row(), tier2(["t1"])).coverage).toBe("bill_matched");
  });

  it("a tier-2 pair cannot pre-empt the core rule", () => {
    expect(classifyMovement(row({ isTransfer: true }), tier2(["t1"])).coverage).toBe("transfer");
    expect(classifyMovement(row({ debtId: "debt-1" }), tier2(["t1"])).coverage).toBe("debt_payment");
  });

  it("omitted, empty, or naming another row: no effect", () => {
    expect(classifyMovement(row(), ctx()).coverage).toBe("spending");
    expect(classifyMovement(row(), tier2([])).coverage).toBe("spending");
    expect(classifyMovement(row(), tier2(["t2"])).coverage).toBe("spending");
  });
});

describe("classifyMovement — timing", () => {
  it("a row on the tracked checking account is 'checking'", () => {
    const c = classifyMovement(row(), ctx());
    expect(c.timing).toEqual({ kind: "checking", date: "2026-09-01" });
  });

  it("an Amex ledger row is 'card', keyed by its account id", () => {
    const r = row({ source: "plaid:amex", plaidAccountId: "amex-acct", amount: "42.00" });
    const c = classifyMovement(r, ctx());
    expect(c.timing).toEqual({ kind: "card", accountId: "amex-acct", date: "2026-09-01" });
  });

  it("a manual (workbook) Amex row with no linked account falls back to its source as the key", () => {
    const r = row({ source: "amex", plaidAccountId: null, amount: "42.00" });
    const c = classifyMovement(r, ctx());
    expect(c.timing).toEqual({ kind: "card", accountId: "amex", date: "2026-09-01" });
  });

  it("a row on neither the tracked account nor a card ledger is 'none'", () => {
    const r = row({ source: "plaid:othercard", plaidAccountId: "other-ext" });
    const c = classifyMovement(r, ctx());
    expect(c.timing).toEqual({ kind: "none" });
  });

  it("timing tracks isBankRow exactly: same inputs, same verdict", () => {
    const r = row({ source: "plaid:chase", plaidAccountId: "some-other-acct" });
    const c = classifyMovement(r, ctx());
    expect(isBankRow(r.source, r.plaidAccountId, CHECKING)).toBe(false);
    expect(c.timing.kind).not.toBe("checking");
  });

  // (review N2) With no resolved checking account the cash rule still counts a
  // manual row as the account's own, so the money model must too.
  it("no resolved checking account: a manual row is still 'checking', a Plaid row never is", () => {
    const noAccount = ctx({ checkingAccountExternalId: null });
    const manual = row({ source: "manual", plaidAccountId: null });
    expect(classifyMovement(manual, noAccount).timing).toEqual({ kind: "checking", date: "2026-09-01" });
    expect(isBankRow("manual", null, null)).toBe(true);
    const plaid = row({ source: "plaid:chase", plaidAccountId: CHECKING });
    expect(classifyMovement(plaid, noAccount).timing).toEqual({ kind: "none" });
  });
});

// ── Property test: every row gets exactly one coverage and one timing, and the
// answer is the one the spec states — checked against an independent model over
// seeded rows built so that every path is reached. Deterministic (mulberry32).
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The classification written out as its own model — not a copy of the implementation's control flow. */
function specClassification(r: MovementRow, c: MovementContext): MovementClassification {
  const onCardLedger = ["amex", "plaid:amex"].includes(r.source.toLowerCase());
  const timing: MovementTiming = isBankRow(r.source, r.plaidAccountId, c.checkingAccountExternalId)
    ? { kind: "checking", date: r.occurredOn }
    : onCardLedger
      ? { kind: "card", accountId: r.plaidAccountId ?? r.source, date: r.occurredOn }
      : { kind: "none" };

  const core = classifyOutflow(r, c);
  if (core.kind === "not_outflow") {
    if (isRealIncome(r, c)) return { coverage: "income", timing };
    const onCreditAccount = r.plaidAccountId != null && c.cardAccountIds.has(r.plaidAccountId);
    if (classifyRefund(r, c, { isCardAccount: onCreditAccount })) {
      return { coverage: "refund", timing, nets: specPlace(r, c) as MovementClassification["nets"] };
    }
    return { coverage: "excluded", timing };
  }
  const step1: Partial<Record<OutflowKind, MovementCoverage>> = {
    transfer: "transfer",
    bank_noise: "transfer",
    debt_payment: "debt_payment",
    card_payment: "card_payment",
    excluded_category: "excluded",
    income: "income",
  };
  const decided = step1[core.kind];
  if (decided) return { coverage: decided, timing };
  return { coverage: specPlace(r, c), timing };
}

/** Where a purchase (or the refund of one) lands. */
function specPlace(r: MovementRow, c: MovementContext): MovementCoverage {
  if (c.matchedTxnIds.has(r.id)) return "bill_matched";
  if ((c.tier2PairedTxnIds ?? new Set()).has(r.id)) return "bill_matched";
  return "spending";
}

describe("classifyMovement — property: exactly one coverage, the spec's precedence, every path hit", () => {
  const N = 6000;
  const MIN_HITS = 25;
  const categoriesById = new Map<string, { name: string; debtId: string | null; kind: string }>([
    ["cat-plain", { name: "Groceries", debtId: null, kind: "expense" }],
    ["cat-uncat", { name: "Uncategorized", debtId: null, kind: "expense" }],
    ["cat-debt", { name: "Card Payoff", debtId: "debt-1", kind: "expense" }],
    ["cat-ignore", { name: "Ignore", debtId: null, kind: "expense" }],
    ["cat-transfer", { name: "Transfer", debtId: null, kind: "expense" }],
    ["cat-income", { name: "Paycheck", debtId: null, kind: "income" }],
  ]);
  const debtCategoryIds = new Set(["cat-debt"]);
  const MERCHANTS = ["CORNER BISTRO", "GREEN GROCER", "HARDWARE DEPOT", "CITY PHARMACY"];
  const ACCOUNTS: { source: string; plaidAccountId: string | null }[] = [
    { source: "plaid:chase", plaidAccountId: CHECKING },
    { source: "plaid:chase", plaidAccountId: "savings-ext" },
    { source: "plaid:amex", plaidAccountId: "amex-ext" },
    { source: "amex", plaidAccountId: null },
    { source: "manual", plaidAccountId: null },
  ];
  // One trigger for the core rule (step 1) on 40% of rows; the rest reach step 2.
  type Trigger = (r: MovementRow) => void;
  const TRIGGERS: Trigger[] = [
    (r) => (r.isTransfer = true),
    (r) => (r.debtId = "debt-2"),
    (r) => (r.isExternalCardPayment = true),
    (r) => (r.categoryId = "cat-debt"),
    (r) => (r.categoryId = "cat-ignore"),
    (r) => (r.categoryId = "cat-transfer"),
    (r) => (r.categoryId = "cat-income"),
    (r) => (r.pfcDetailed = PFC_CARD_PAYMENT),
    (r) => (r.description = "CRCARDPMT REF 991"),
    (r) => (r.description = "ONLINE TRANSFER TO CHK"),
    (r) => (r.amount = -Number(r.amount)), // an inflow
    (r) => {
      r.amount = -Number(r.amount); // an inflow in an income category: real income
      r.categoryId = "cat-income";
    },
    (r) => (r.amount = 0),
    // (B6) Money back on the card: a refund, whatever flags and matches it carries.
    (r) => {
      r.source = "plaid:amex";
      r.plaidAccountId = "amex-ext";
      r.amount = Math.abs(Number(r.amount));
    },
    // (S6) Money back on another issuer's card: a refund when the context lists
    // that account as a credit account, otherwise an unexplained credit.
    (r) => {
      r.source = "plaid:chase";
      r.plaidAccountId = CHASE_CARD;
      r.amount = Math.abs(Number(r.amount));
    },
  ];


  it(`${N} seeded rows: each equals the spec model, and every path is reached at least ${MIN_HITS} times`, () => {
    const rnd = mulberry32(20260915);
    const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rnd() * arr.length)]!;
    const bool = (p: number) => rnd() < p;
    const hits = new Map<string, number>();
    const hit = (k: string) => hits.set(k, (hits.get(k) ?? 0) + 1);

    for (let i = 0; i < N; i += 1) {
      const account = pick(ACCOUNTS);
      const magnitude = Math.round(1 + rnd() * 29999) / 100;
      const r: MovementRow = {
        id: `row-${i}`,
        occurredOn: "2026-09-01",
        amount: account.source === "amex" ? magnitude : -magnitude,
        source: account.source,
        isTransfer: false,
        categoryId: pick([null, "cat-plain", "cat-uncat", "cat-deleted"]),
        description: pick(MERCHANTS),
        debtId: null,
        isExternalCardPayment: false,
        pfcDetailed: null,
        plaidAccountId: account.plaidAccountId,
      };
      if (bool(0.4)) pick(TRIGGERS)(r);
      const matched = bool(0.25);
      const tier2 = bool(0.3);
      const c = ctx({
        categoriesById,
        debtCategoryIds,
        checkingAccountExternalId: bool(0.8) ? CHECKING : null,
        matchedTxnIds: matched ? new Set([r.id]) : new Set(),
        tier2PairedTxnIds: tier2 ? new Set([r.id]) : bool(0.5) ? new Set(["someone-else"]) : undefined,
        cardAccountIds: bool(0.8) ? new Set([CHASE_CARD]) : new Set(),
      });

      const got = classifyMovement(r, c);
      expect(MOVEMENT_COVERAGES).toContain(got.coverage);
      expect(got, `row ${i}`).toEqual(specClassification(r, c));

      const core = classifyOutflow(r, c);
      hit(`timing:${got.timing.kind}`);
      if (got.timing.kind === "checking" && c.checkingAccountExternalId === null) hit("timing:checking-with-no-account");
      if (core.kind === "not_outflow") {
        hit(`step1:inflow->${got.coverage}`);
        if (got.coverage === "refund") hit(`refund-nets:${got.nets}`);
        if (r.plaidAccountId === CHASE_CARD) hit(`chase-card-credit->${got.coverage}${c.cardAccountIds.has(CHASE_CARD) ? "" : ":unlisted"}`);
      } else if (core.kind !== "spend") {
        hit(`step1:${core.kind}`);
      } else if (matched) {
        hit("confirmed");
      } else if (tier2) {
        hit("tier2");
      } else {
        hit("spending");
      }
    }

    const required = [
      "timing:checking",
      "timing:card",
      "timing:none",
      "timing:checking-with-no-account",
      "step1:transfer",
      "step1:bank_noise",
      "step1:debt_payment",
      "step1:card_payment",
      "step1:excluded_category",
      "step1:income",
      "step1:inflow->income",
      "step1:inflow->excluded",
      "step1:inflow->refund",
      "chase-card-credit->refund",
      "confirmed",
      "tier2",
      "spending",
    ];
    for (const key of required) {
      expect(hits.get(key) ?? 0, key).toBeGreaterThanOrEqual(MIN_HITS);
    }
    for (const nets of ["bill_matched", "spending"]) {
      expect(hits.get(`refund-nets:${nets}`) ?? 0, `refund nets ${nets}`).toBeGreaterThanOrEqual(10);
    }
    expect(hits.get("chase-card-credit->excluded:unlisted") ?? 0).toBeGreaterThanOrEqual(10);
    expect(hits.get("chase-card-credit->refund:unlisted") ?? 0).toBe(0);
  });
});

describe("spendNetCents", () => {
  it("counts only spending, nets refunds per account, and floors each account at zero", () => {
    const rows = [
      { coverage: "spending", spend: 40, account: "a" },
      { coverage: "spending", spend: -10, account: "a" },
      { coverage: "spending", spend: -25, account: "b" },
      { coverage: "bill_matched", spend: 99, account: "a" },
    ];
    expect(spendNetCents(rows)).toBe(3000);
  });

  it("spendRowOf turns a refund into a negative on the coverage it nets", () => {
    const r = row({ source: "plaid:amex", plaidAccountId: "amex-ext", amount: "15.00" });
    const m = classifyMovement(r, ctx());
    expect(m.coverage).toBe("refund");
    expect(spendRowOf(r, m)).toMatchObject({ coverage: "spending", spend: -15 });
  });
});
