# A wallet purchase filed on a spending line counts (rule 9b narrowed twice)

Owner decision, 2026-12-19, narrowed after two reviews. Rule 9b of the one spending rule (`classifyOutflow`, `lib/avalanche-core/src/spendingRule.ts`) dropped any outflow whose raw bank string matched a noise pattern. That also dropped real purchases paid through a wallet, whose bank string ends in `WEB ID: ...`. The Budget page counted them on their line; household spending, the weekly figure and Watch did not.

## The rule (as coded: `noisePatternRowIsPurchase`, spendingRule.ts:580, called at :685 and, for the mirror, :851)

A row that matches a noise pattern is `spend` only when ALL hold. Otherwise it is bank noise, exactly as before.

- (w) The ONLY noise pattern its description matches is `web id:`. A description that also matches, or only matches, `online transfer`, `epay`, `chase credit`, `bk of amer`, `wells fargo card`, `card pmt`, `credit card pmt`, `ach pmt`, `ach payment`, `autopay` or `payment thank you` stays bank noise, whatever its filing or bank category. (`noisePatternsIn`, :562.)
- (a) It is filed on a spending line (`filedOnSpendingLine`, :555; `hasSpendingLine`, :525). A line is a category that is not income, not excluded from the Budget, not the system Uncategorized, not an excluded name (Ignore, Transfer, Reimbursement...), and not debt-linked (a `debtId`, or in the debt-category set). A row with split parts counts only when EVERY part is on such a line; the parent's own category is then ignored. A row with no parts uses its own category.
- (b) The bank's category says purchase (`bankSaysPurchase`, :543): `pfcPrimary` or `pfcDetailed` is present and neither is LOAN_PAYMENTS, TRANSFER_OUT, TRANSFER_IN, BANK_FEES or INCOME. No Plaid category: bank noise.
- (c) The description is not a payment and not a transfer or a loan: it does not read as a payment (`readsAsPayment`), does not name a person-to-person rail (`namesPersonToPersonRail`, now shared from `spendingRule.ts`; the evidence rule imports the same list), and has no whole word TRANSFER, LOAN or LN (:568).

Rules 1 to 9 are unchanged and keep their order. The mirror for money coming in: `isRefundCandidate` no longer rejects a `web id:` credit that passes the same test, so a refund of a wallet purchase nets it.

`categoryProvisional` is not read by the Budget month or the rule: a provisional filing counts on its line, so it counts here too.

## Moves / does not move

Moves (a row that passes (w), (a), (b), (c)):

- Household spend to date, spine `spentMonth` and `spentWeek`, Watch week lines and findings, the Budget picture's calendar week, spending-facts by category and merchant.
- Money position week (`spentWeekDiscretionary`, `knownWeek`) and so "afford" and safe-to-spend.
- The monthly everyday hook's reserve (stored amount less its category's purchases): it drops by the counted purchases in the hook's category.
- Cards: a counted `web id:` purchase is a purchase on the Cards page, in the week's charges per card (`weekCharges`) and in the drill-down rows (the web uses the same rule).
- Bills page "one-off" spend (display only).
- A refund of such a purchase nets it.
- The month reconciliation `bankNoise` term shrinks by exactly what household spend gains. `unexplained` stays 0.

Does not move:

- Budget actuals, the debt plan, the bank balance and its explanation, the forecast ledger outside the monthly hook reserve, the weekly hook.
- A fuel "PREPAY" card row: it matches `epay`, so it is an other charge exactly as before. Card figures do not move for it. The Amex summary snapshot (`amexSummaryUnchanged.json`) is byte-identical.
- Rows kept out: any other noise pattern (alone or beside `web id:`), a savings transfer (TRANSFER_OUT), a loan payment (LOAN_PAYMENTS), no Plaid category, a payment, a P2P rail, a TRANSFER/LOAN/LN word, a row with no category, a split with any part on Ignore, Uncategorized, income or a debt-linked category. These stay bank noise. The Budget still counts those on a line; household spend does not. That difference is on purpose and is the reconciliation's `bankNoise` term.

Banking review and review proposals:

- A row that newly counts keeps its bucket: the bucket comes from the plan, the forecast and the evidence rule, not the rule's kind. Only the "by kind" split inside Unmatched moves.
- A new Unclear item appears only for a row that passes (w), (a), (b), (c) AND that the forecast suggests as a payment of a bill (tier 3). The count on deploy is not knowable without the live ledger.
- No new "file as transfer" proposals: (b) keeps TRANSFER_OUT rows bank noise.

## Splits

Parts are read everywhere the rule is called (`splitCategoryIds`): spending facts, the reconciliation (`rt`, including its income and refund checks), money position and hooks (`loadMovementRows`), banking review, the baselines, the Watch tools, the Amex anchor and the Amex summary (`withSplitCategoryIds`). Household spend counts a split row whole; the parts feed category totals. A wallet purchase split Groceries 60 + Ignore 40 stays bank noise: weekly figure 0 for it, the Budget shows 60, and the reconciliation's `bankNoise` carries the 60 and still closes. Groceries 60 + Household 40 counts 100 and equals the Budget lines. A part on a debt-linked category stays noise.

The system Uncategorized row is a normal editable row; the rule keys on `excludeFromBudget` wherever the caller carries it (the categorizer's three context reads, the reconciliation, money context, the Amex readers now do) and falls back to the name. The web `amexRowKind` passes `excludeFromBudget`; it has no `pfcPrimary` because the generated `Transaction` schema does not carry it (the detailed category starts with its primary, so the result is the same).

## Watch store names

Not changed. An earlier version stripped wallet prefixes from store names; that is reverted completely. `git diff origin/main..HEAD` shows no change to any signature, hash or key function.

## Before and after (seeded household, made-up figures)

All rows dated today. Counted now: Groceries 64.25 and Rent 80.00 (`web id:` wallet purchases, purchase PFC); 70.00 on Uncategorized with parts 45 Groceries + 25 Dining; 100.00 on Uncategorized with parts 60 Groceries + 40 Household. Kept out (bank noise, 427.00): 120.00 savings transfer (TRANSFER_OUT), 90.00 loan payment, 22.00 no Plaid category, 55.00 "AUTOPAY", 30.00 "ONLINE TRANSFER HOMESTORE" with a purchase PFC, 100.00 split Groceries 60 + Ignore 40, 50.00 split Groceries 30 + a debt-linked part 20. Also present: a 500.00 row with no category, a 150.00 debt payment, a 200.00 card payment, a flagged transfer.

| Figure | Before | After |
|---|---:|---:|
| Household spend to date, spine `spentMonth`, spine `spentWeek` | 51.50 | 365.75 |
| Money position `spentWeekDiscretionary`, `knownWeek` | 51.50 | 365.75 |
| Reconciliation `bankNoise` term | 741.25 | 427.00 |
| Reconciliation difference (Budget actual less household spend) | 1091.25 | 777.00 |
| Reconciliation `unexplained` | 0.00 | 0.00 |
| Groceries weekly line (facts, Watch) | 33.10 | 202.35 (Budget line is that plus the 60.00 and 30.00 parts of the kept-out splits) |
| Dining weekly line | 18.40 | 43.40 |
| Week total of the weekly lines (facts, picture calendar, Watch) | 51.50 | 245.75 |
| Watch `weekly_total` | none (51.50 of 100.00) | high: 245.75 of 100.00 |
| Monthly hook reserve (stored 500.00; 100.00 counted purchase in its category) | 500.00 | 400.00 |
| Card: wallet fuel purchase 60.00 / week charges | 0.00 / 0.00 | 60.00 / 60.00 |
| Card: fuel PREPAY 60.00 (purchases / other charges) | 0.00 / 60.00 | 0.00 / 60.00 (no move) |

Unchanged, compared field by field before and after on the same household (ids and timestamps aside): Budget actual (1142.75) and every Budget line, the forecast (`/forecast/cash-signal`), the debt plan (`/debt-plan`), the bank balance and its explanation.

Tests: `filedRowsCount.integration.test.ts`, `filedRowsHooksCards.integration.test.ts`, the 9b block in `spendingFilter.test.ts`, `refunds.test.ts`, `spendingReconcile.test.ts`, `spendingReconcileParity.integration.test.ts`, `amexSummaryView.test.ts`. `spendingCardPayments.integration.test.ts` is on its original fixture and passes.
