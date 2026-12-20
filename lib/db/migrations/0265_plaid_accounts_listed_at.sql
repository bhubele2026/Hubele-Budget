-- 0265_plaid_accounts_listed_at.sql — when Plaid's own account list last named each account.
--
-- Idempotent and additive. Must agree with lib/db/src/schema/index.ts (plaid_accounts).
--
--   plaid_accounts.listed_at   set each time an item's account list from the bank names the account. Two rows
--                              of one item that were both named in its latest list are two accounts, however
--                              alike (same last four, same name): the duplicate merge never joins them. Null
--                              until the account is next listed; a null row keeps the merge's earlier behaviour.

ALTER TABLE plaid_accounts ADD COLUMN IF NOT EXISTS listed_at timestamptz;
