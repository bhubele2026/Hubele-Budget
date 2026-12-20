-- 0264_own_account_transfers.sql — which rows the own-account transfer rule paired.
--
-- Idempotent and additive. Must agree with lib/db/src/schema/index.ts (transactions).
--
--   transactions.own_transfer_pair_id   the row on the household's other bank account this row pairs with
--                                       (same amount, opposite sign, within 3 days). Null on every row until
--                                       the rule pairs it. The rule sets `is_transfer` with it, and clears
--                                       both when the pair no longer holds; a row a person flagged by hand
--                                       (`is_transfer_user_overridden`) is never touched.

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS own_transfer_pair_id uuid;
