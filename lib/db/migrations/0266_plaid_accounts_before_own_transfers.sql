-- 0266_plaid_accounts_before_own_transfers.sql — which bank accounts were already linked when own-account
-- transfers shipped.
--
-- Idempotent and additive. Must agree with lib/db/src/schema/index.ts (plaid_accounts).
--
--   plaid_accounts.before_own_transfers   true for every account that existed when this column was added.
--                                         The own-account transfer pairing never switches itself on for a
--                                         household that only has such accounts: deploying changes no stored
--                                         row. It starts the day a bank account is linked AFTER this release
--                                         (false, the default), and looks only at rows from that day on.
--
-- The backfill runs once, in the same step that adds the column; a second run finds the column and does nothing.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = to_regclass('plaid_accounts')
       AND attname = 'before_own_transfers'
       AND NOT attisdropped
  ) THEN
    ALTER TABLE plaid_accounts ADD COLUMN before_own_transfers boolean NOT NULL DEFAULT false;
    UPDATE plaid_accounts SET before_own_transfers = true;
  END IF;
END $$;
