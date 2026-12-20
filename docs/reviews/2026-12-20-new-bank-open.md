# New bank and cards: what stays open (2026-12-20)

No household figures here. Each line says what is left and where the code is.

## Second bank is off the screen

- One constant, `SECOND_BANK_ENABLED = false` (`artifacts/api-server/src/lib/secondBank.ts:5`; the API test run sets `H2_SECOND_BANK=on`, `vitest.config.ts`).
- Off means: no "pick main bank" state (`lib/mainBank.ts:88-98`), main-bank switch refused with 409 (`routes/forecast.ts:691-703`), no second bank account stored (`lib/upsertPlaidAccount.ts`, depository skip before the floor is computed).
- Turn it on only after the Forecast can read more than one bank (next item).

## Forecast reads one bank

- `artifacts/api-server/src/routes/forecast.ts` 359-372, 505-507
- `artifacts/api-server/src/lib/forecastLedger.ts` 938-1053, 1476
- `artifacts/api-server/src/lib/bankLedger.ts` 367-399

## Left as is (review items R6, R8 and two older de-dupe items)

- R6, bill matching across all banks: same code as above (`forecastLedger.ts` 938-1053, `bankLedger.ts` 367-399). Not safe to change on its own.
- R8, re-link with a changed card name counts twice: name tiers in `lib/upsertPlaidAccount.ts` 270-310 (`normalizeName` at 104). Not fixed.
- De-dupe of never-listed rows (merge keeps the legacy behaviour; existing tests assert it): `lib/dedupePlaidAccounts.ts` 403-411.
- Replay under new transaction ids: cannot be caught by transaction id. The unique index already stops a same-id replay.

## Migration number

- 0271 is shared with another branch. It appears in `lib/db/migrations/0271_plaid_accounts_import_floor.sql` (file name and comment), the table row in `lib/db/migrations/README.md`, and the comment in `lib/db/src/schema/index.ts` above `importFloorDate`/`monthlyByDefault`. Renumber all three together if the other branch lands first.
