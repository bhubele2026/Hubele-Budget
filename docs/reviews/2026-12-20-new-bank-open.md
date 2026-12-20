# New bank and cards: what stays open (2026-12-20)

No household figures here. Each line says what is left and where the code is.

## Second bank is off the screen

- One constant, `SECOND_BANK_ENABLED = false` (`artifacts/api-server/src/lib/secondBank.ts:5`; the API test run sets `H2_SECOND_BANK=on`, `vitest.config.ts`).
- Off means: no "pick main bank" state (`lib/mainBank.ts:88-98`), main-bank switch refused with 409 (`routes/forecast.ts:691-703`), no second bank account stored (`lib/upsertPlaidAccount.ts`, depository skip before the floor is computed).
- Link picker: with the flag off, the add-accounts link token carries `account_filters` for credit cards (`routes/plaid.ts`, next to `update.account_selection_enabled`). The SDK types accept it on the request; whether Plaid applies it in update mode is Plaid's call, so the guarantee is on the sync side.
- Turn it on only after the Forecast can read more than one bank (next item).

## Forecast reads one bank

- `artifacts/api-server/src/routes/forecast.ts` 359-372, 505-507
- `artifacts/api-server/src/lib/forecastLedger.ts` 938-1053, 1476
- `artifacts/api-server/src/lib/bankLedger.ts` 367-399

## Nothing holds a cursor

- A sync's cursor always advances. There is no hold for rows of an account with no account row.
- Rows of a bank account the flag-off rule skipped (not the household's first bank) are dropped with one log line, and not counted (`lib/plaidSync.ts` after `refreshPlaidAccountsForItem`; the skipped ids come from `RefreshAccountsResult.skippedAccountIds`).
- Rows of any other account with no account row are stored as on main.
- The import floor is enforced when the account row is created (`lib/upsertPlaidAccount.ts`, insert transaction): already-stored rows of that Plaid account dated before the floor are deleted the way a Plaid `removed` row is (a row a person worked stays); rows on or after the floor stay.
- A card row recreated for an account the ledger already holds rows for, stored before this month, is an existing account: no floor, before_own_transfers true, not monthly by default. Rows stored this month do not count, so a first sync whose list failed still gets its floor.
- Card payments: an unnamed bank debit pairs only as the sole candidate AND when its text names the card's issuer (institution name and slug words), `lib/ownTransfers.ts` `issuerTokens`/`pairCardPayments`.

## Left as is (review items R6, R8 and two older de-dupe items)

- R6, bill matching across all banks: same code as above (`forecastLedger.ts` 938-1053, `bankLedger.ts` 367-399). Not safe to change on its own.
- R8, re-link with a changed card name counts twice: name tiers in `lib/upsertPlaidAccount.ts` 270-310 (`normalizeName` at 104). Not fixed.
- De-dupe of never-listed rows (merge keeps the legacy behaviour; existing tests assert it): `lib/dedupePlaidAccounts.ts` 403-411.
- Replay under new transaction ids: cannot be caught by transaction id. The unique index already stops a same-id replay.

## Found by the last review (failure paths; not fixed)

These need Plaid's account list to fail twice in a row while the transaction sync succeeds, or an unusual id change. A household with one bank and two cards cannot hit them.

- F1. The owner ticks the issuer's checking account, then both the accounts-added list call and the sync's re-read fail: the skip list is empty, so that account's full history is stored with no account row and no floor, on the card ledger. Nothing removes it later. `plaidSync.ts` ~1435-1460, `upsertPlaidAccount.ts` ~373.
- F2. The floor's delete at row creation keeps the guards of a Plaid `removed` delete, including "no category". Rows are categorised when stored, so pre-floor history from a failed first sync that got a category survives the floor. `upsertPlaidAccount.ts` ~427-440, `plaidSync.ts` ~1559-1572.
- L1. The main bank's Plaid account id changes and the account has no last four (or its type and both names changed): it is treated as a second bank and its new rows are dropped while the second bank is off. Main made a duplicate account instead.
- L2. "Created before this month" (the test for a recreated row being an existing account) is read in the database session's zone, while the floor is the household's date. Rows created in the last hours of a month, household time, can count as this month.
- L3. A card added by this feature in an earlier month whose row is deleted and recreated becomes "existing": its payments stop pairing and count as spending again.
- The issuer words that let an unnamed bank debit pair match on the start of a word, so a short issuer word can match a longer unrelated one. Each pair still needs the card-payment category, the exact amount and a sole candidate.
- Whether Plaid applies `account_filters` in update mode with account selection is unverified; the server-side skip is the guarantee.

## Migration number

- 0271 is shared with another branch. It appears in `lib/db/migrations/0271_plaid_accounts_import_floor.sql` (file name and comment), the table row in `lib/db/migrations/README.md`, and the comment in `lib/db/src/schema/index.ts` above `importFloorDate`/`monthlyByDefault`. Renumber all three together if the other branch lands first.
