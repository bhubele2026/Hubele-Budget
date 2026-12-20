-- 0266_plaid_accounts_before_own_transfers.sql — which bank accounts own-account transfer pairing may count.
--
-- Idempotent and additive. Must agree with lib/db/src/schema/index.ts (plaid_accounts).
--
--   plaid_accounts.before_own_transfers   true by default, so EVERY account that exists when this column is
--                                         added (and every account any background path adds later) is marked.
--                                         Only the owner's own act of linking (a new bank through Link, or
--                                         "add another account from this bank") creates an account with
--                                         false. The own-account transfer pairing switches on only when such
--                                         an account exists, and looks only at rows from its first-listed
--                                         day: deploying changes no stored row, and nothing but the owner's
--                                         linking can turn pairing on.

ALTER TABLE plaid_accounts ADD COLUMN IF NOT EXISTS before_own_transfers boolean NOT NULL DEFAULT true;
