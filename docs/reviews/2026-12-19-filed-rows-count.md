# A row filed on a spending line counts (rule 9b narrowed)

Owner decision, 2026-12-19. Rule 9b of the one spending rule (`classifyOutflow`, `lib/avalanche-core/src/spendingRule.ts`) dropped any outflow whose raw bank string matched a noise pattern (`web id:`, `online transfer`, `ach pmt`, `epay`, ...) even when the row was filed on a spending line. The Budget page counted that row on its line; household spending, the weekly figure and Watch did not.

## The rule

9b now applies only to a row that is NOT filed on a spending line. A row whose category is an existing expense category (not the system Uncategorized one) that reaches 9b is `spend`. Rules 1 to 9 are unchanged and keep their order, so a transfer, a debt tag or debt category, an external card payment, an excluded-name category, an income category, the card-payment PFC and a card-payment pattern all still win over a filing. A row with no category, a deleted category or the Uncategorized category keeps the old 9b behaviour.

Provisional filings: neither the Budget month (`aggregateBudgetMonth`, `effectiveFiling`) nor the spending rule reads `categoryProvisional`. The Budget counts a provisional filing on its line, so the rule counts it too: one basis.

## Before and after (seeded household, made-up figures, one week and one month)

Rows, all dated today: Groceries 33.10, Dining 18.40, Groceries "WALLET PURCHASE BIGSTORE WEB ID: X1" 64.25 (filed noise, weekly line), Rent "ONLINE TRANSFER HOMESTORE" 80.00 (filed noise, monthly line), 500.00 "ONLINE TRANSFER TO SAV 9" with no category, 150.00 loan payment, 200.00 card payment, a flagged transfer.

| Figure | Before | After |
|---|---:|---:|
| Household spend to date (month reconciliation `householdSpendToDate`) | 51.50 | 195.75 |
| Spine `spentMonth` | 51.50 | 195.75 |
| Spine `spentWeek` | 51.50 | 195.75 |
| Reconciliation `bankNoise` term | 144.25 | 0.00 |
| Reconciliation `unexplained` | 0.00 | 0.00 |
| Groceries weekly line spend (facts by category, Budget line, Watch line) | 33.10 | 97.35 |
| Week total, weekly lines (facts, Budget picture calendar week, Watch week lines) | 51.50 | 115.75 |
| Picture calendar, today's day spend | 51.50 | 115.75 |
| Watch `weekly_total` finding | none (51.50 of 100.00) | high: 115.75 of 100.00, 15.75 over |
| Watch `weekly_line` Groceries | none (33.10 of 60.00) | 97.35 of 60.00, 37.35 over |

Not moved (compared field by field, before against after, on the same seeded household, ids and timestamps aside): the Budget actual (`budgetActual` and `summary.expenses.actual`, 195.75 + 150.00 + 200.00 = 545.75 either way), every Budget line actual, the forecast (`/forecast/cash-signal`), the debt plan (`/debt-plan`), the bank balance and its explanation (`/forecast/bank-balance-explain`), card payments (200.00) and debt payments (150.00) terms. Days still foot to the week total to the cent.

Tests: `filedRowsCount.integration.test.ts` (new), `spendingFilter.test.ts` (new 9b block), `spendingReconcile.test.ts`, `spendingReconcileParity.integration.test.ts`, `spendingCardPayments.integration.test.ts`. Spine parity is untouched and passes.
