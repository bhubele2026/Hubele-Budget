-- 0263_card_issuer_bank_source.sql — a bank account at a card issuer is not on the card ledger.
--
-- Idempotent. No schema change: a data backfill only.
--
-- `plaid:amex` is the CARD ledger (the card-owed sums, the Cards page, the card spending rules key on it).
-- Until now every row an issuer's item synced carried it, whatever the account was. A checking or savings
-- account at the issuer now writes `plaid:amex-bank` (artifacts/api-server/src/lib/plaid.ts `plaidSourceFor`),
-- decided by the ACCOUNT's type, never by the institution alone.
--
-- This moves any row already stored the same way: a `plaid:amex` row (or `plaid:apple-card`) whose Plaid
-- account is a depository account takes the `-bank` source. A household with only cards linked at the issuer
-- has no such row, so the update touches nothing for it. A second run finds no row left to move.

UPDATE transactions t
   SET source = t.source || '-bank'
  FROM plaid_accounts a
 WHERE a.account_id = t.plaid_account_id
   AND a.household_id IS NOT DISTINCT FROM t.household_id
   AND lower(coalesce(a.type, '')) = 'depository'
   AND t.source IN ('plaid:amex', 'plaid:apple-card');
