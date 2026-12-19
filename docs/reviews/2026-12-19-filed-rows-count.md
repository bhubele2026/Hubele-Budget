# A purchase filed on a spending line counts (rule 9b narrowed)

Owner decision, 2026-12-19, narrowed after review. Rule 9b of the one spending rule (`classifyOutflow`, `lib/avalanche-core/src/spendingRule.ts`) dropped any outflow whose raw bank string matched a noise pattern (`web id:`, `online transfer`, `ach pmt`, `epay`, ...). That also dropped real purchases paid through a wallet. The Budget page counted them on their line; household spending, the weekly figure and Watch did not.

## The rule

A row that matches a noise pattern is `spend` only when ALL hold. Otherwise it is bank noise, exactly as before.

- (a) It is filed on a spending line: its category has a Budget line (not income, not excluded from the Budget, not the system Uncategorized), or one of its split parts is on such a line.
- (b) The bank's own category says purchase: `pfcPrimary` or `pfcDetailed` is present and neither is LOAN_PAYMENTS, TRANSFER_OUT, TRANSFER_IN, BANK_FEES or INCOME. No Plaid category: bank noise.
- (c) The description does not read as a payment (`readsAsPayment`: payment, pymt, pmt, autopay, "thank you" as whole words).

Rules 1 to 9 are unchanged and keep their order: a transfer flag, a debt tag or debt category, an external card payment, an excluded-name category, an income category, the card-payment PFC and a card-payment pattern all still win over a filing. The mirror for money coming in: `isRefundCandidate` no longer rejects a noise-wording credit that is filed on a spending line with a purchase PFC (and does not read as a payment), so a refund of a wallet purchase nets it.

`categoryProvisional` is not read by the Budget month or the rule: a provisional filing counts on its line, so it counts here too.

## Moves / does not move

Moves (a row that passes (a), (b), (c) now counts as a purchase):

- Household spend to date, spine `spentMonth` and `spentWeek`, Watch week lines and findings, the Budget picture's calendar week, spending-facts by category and merchant.
- Money position week (`spentWeekDiscretionary`, `knownWeek`) and so "afford" and safe-to-spend, which read it.
- The monthly everyday hook's reserve (stored amount less its category's purchases; the forecast carries it): it drops by the filed noise purchases in the hook's category.
- Cards: the Cards page purchases and "other charges", the week's charges per card (`weekCharges`, so the weekly payoff and the in-full card obligation), and the drill-down rows (the web uses the same rule).
- Bills page "one-off" spend (display only).
- A refund of such a purchase now nets it (household spend and the card's figures).
- The month reconciliation `bankNoise` term shrinks by exactly what household spend gains. `unexplained` stays 0.

Does not move:

- Budget actuals (the Budget already counted every row on its line), the debt plan (it reads the debt ledger, not this rule), the bank balance and its explanation, the forecast ledger outside the monthly hook reserve, the weekly hook (its reserve reads no spending).
- Rows kept out by (a), (b) or (c): a savings transfer filed on a spending line (Plaid TRANSFER_OUT), a loan payment (LOAN_PAYMENTS), a row with no Plaid category, anything reading as a payment, a row with no category. These stay bank noise. The Budget still counts them on a line; household spend does not. That one remaining difference is on purpose and is the reconciliation's `bankNoise` term.

Banking review and review proposals:

- A row that newly counts as a purchase keeps its bucket. The bucket (as planned, amount, timing, unmatched, unclear) comes from the plan, the forecast and the evidence rule, not from the rule's kind. Only the "by kind" split inside Unmatched moves (transfer to spending).
- A new Unclear / needs-you item appears only for a row that passes (a), (b), (c) AND that the forecast ledger suggests as a payment of a bill (a tier-3 suggestion): the evidence rule then reads it as an unfiled outflow with a bill suggestion. It cannot be raised by Plaid evidence: (b) already excludes every Plaid category that reads as contrary. The number on deploy is the count of such rows in the review window (the bank review's range, and the proposals' window), which is not knowable without the live ledger.
- No new "file as transfer" proposals: that proposal needs Plaid TRANSFER_OUT_SAVINGS or TRANSFER_OUT_ACCOUNT_TRANSFER and a spending coverage. (b) keeps those rows bank noise, so none turn into spending. A transfer-PFC row that never matched a noise pattern was already spending and already proposed.

## Splits

A parent left on Uncategorized (or any category without a line) whose parts sit on spending lines: the rule now sees the parts' categories (`splitCategoryIds`, from `expandSplits`) and counts the row when (b) and (c) pass. Household spend counts the row whole, as it always has for a split row; the parts feed the category figures. A transfer-PFC split stays bank noise (the reconciliation's `bankNoise` term). The system Uncategorized category is known by the Budget's own test (`excludeFromBudget`) where the caller carries it, and by its name where it does not.

## Watch store names

Watch detectors compare stores by `merchantSignature`. A wallet purchase read "wallet purchase streamco": different merchants were already different stores, but the same merchant reached through the wallet and directly were two. Now `storeSignature` (Watch and the store memory) and `cleanMerchant` (the spending page) drop a generic wallet prefix ("WALLET PURCHASE", "MOBILE PURCHASE", "PAYPAL INST XFER") first. Merchant memory keeps `merchantSignature`: its keys do not change.

## Before and after (seeded household, made-up figures)

All rows dated today. Counted now: Groceries 64.25 and Rent 80.00 (noise wording, purchase PFC), a 70.00 wallet purchase left on Uncategorized with parts 45.00 Groceries and 25.00 Dining. Kept out: a 120.00 savings transfer (TRANSFER_OUT), a 90.00 loan payment (LOAN_PAYMENTS), 22.00 with no Plaid category, 55.00 "AUTOPAY", 500.00 with no category.

| Figure | Before | After |
|---|---:|---:|
| Household spend to date, spine `spentMonth`, spine `spentWeek` | 51.50 | 265.75 |
| Money position `spentWeekDiscretionary`, `knownWeek` | 51.50 | 265.75 |
| Reconciliation `bankNoise` term | 501.25 | 287.00 |
| Reconciliation `unexplained` | 0.00 | 0.00 |
| Groceries weekly line (facts, Budget line, Watch line) | 33.10 | 142.35 |
| Dining weekly line (facts, Watch line) | 18.40 | 43.40 |
| Week total of the weekly lines (facts, picture calendar, Watch) | 51.50 | 185.75 |
| Watch `weekly_total` | none (51.50 of 100.00) | high: 185.75 of 100.00 |
| Monthly hook reserve (stored 500.00; 100.00 wallet purchase in its category) | 500.00 | 400.00 |
| Card purchases / week charges (60.00 fuel PREPAY, fuel category) | 0.00 / 0.00 | 60.00 / 60.00 |

Unchanged on the same household, compared field by field before and after (ids and timestamps aside): Budget actual (902.75), every Budget line, the forecast (`/forecast/cash-signal`), the debt plan (`/debt-plan`), the bank balance and its explanation.

Tests: `filedRowsCount.integration.test.ts`, `filedRowsHooksCards.integration.test.ts` (new), the 9b block in `spendingFilter.test.ts`, `refunds.test.ts`, `merchantNameWallet.test.ts` (new), `spendingReconcile.test.ts`, `spendingReconcileParity.integration.test.ts`. `spendingCardPayments.integration.test.ts` is back to its original fixture (a savings transfer filed on an ordinary expense line is not spending) and passes. Spine parity is untouched and passes.
