-- 0273_transactions_not_from_checking.sql — a card payment that was not made from the main checking account.
--
-- Idempotent and additive. Must agree with lib/db/src/schema/index.ts (transactions).
--
--   transactions.not_from_checking   false for every row that exists when this column is added (nothing about any
--                                    figure changes). Set by hand, on a card's payment row, when the money came from
--                                    somewhere other than the main checking account: the payment is then never held
--                                    as "on its way" against checking (lib/onItsWay.ts). Unset by hand for a mis-click.

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS not_from_checking boolean NOT NULL DEFAULT false;
