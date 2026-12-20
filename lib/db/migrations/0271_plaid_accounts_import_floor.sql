-- 0271_plaid_accounts_import_floor.sql — the first day an added account may import from.
--
-- Idempotent and additive. Must agree with lib/db/src/schema/index.ts (plaid_accounts).
--
--   plaid_accounts.import_floor_date   null for every account that exists when this column is added (nothing
--                                      about them changes). Set once, when an account is first stored on a
--                                      household that already has accounts (a card or a second bank): the
--                                      first day of that month. Every sync of that account, added or modified
--                                      rows, pending or posted, stores nothing dated before it.

ALTER TABLE plaid_accounts ADD COLUMN IF NOT EXISTS import_floor_date date;

--   plaid_accounts.monthly_by_default  false for every account that exists when this column is added (and for every
--                                      card any path but "Add another account" stores): a card's billing cadence is
--                                      unchanged. True only for a card the owner added with "Add another account":
--                                      it reads monthly until the owner sets a cadence.

ALTER TABLE plaid_accounts ADD COLUMN IF NOT EXISTS monthly_by_default boolean NOT NULL DEFAULT false;
