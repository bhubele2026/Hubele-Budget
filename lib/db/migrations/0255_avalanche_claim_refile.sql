-- 0255_avalanche_claim_refile.sql — (F1 item 7) a past "We paid it" lands in the
-- Avalanche payment envelope.
--
-- Until now "We paid it" wrote its claim ("Payment — <debt>") with no category,
-- and the budget sync filed it under the paid debt's own line. The Budget page's
-- Avalanche payment line then read "$0 of $T" while Overview showed the payment
-- as paid. New payments are filed in the Avalanche payment category by the code
-- (applyDebtPayment takes a categoryId; payAvalancheWeek passes it). This file
-- moves the PAST ones too (owner decision, 2026-12-18), with the old filing
-- saved first so it can be put back:
--
--   1. avalanche_claim_refiles — one row per moved claim transaction: its
--      household, the category it was filed under before (NULL: none) and when
--      it moved. Unique on the transaction, so a re-run saves nothing twice.
--   2. Save the old filing of every claim a live (not undone) avalanche_week_payments
--      row names (debts[].claimTxnId) whose household has an Avalanche payment
--      category ("Avalanche payment", else the legacy "Avalanche extra") and that
--      is not already filed there.
--   3. Move those claims to that category.
--
-- A claim the person re-filed BY HAND (`category_locked_by_user`) is never moved
-- (nothing saved either). With two categories of the same name the lowest id is
-- the target, the same pick `findAvalanchePaymentCategoryId` makes.
--
-- Households without that category are skipped (nothing saved, nothing moved).
-- Additive and idempotent: the table and index are IF NOT EXISTS; after the first
-- run every claim is filed in the target, so steps 2 and 3 select nothing.
-- Must agree with `avalanche_claim_refiles` in lib/db/src/schema/avalancheWeekPayments.ts.
--
-- REVERSE (put every moved claim back; run by hand, not by the runner):
--   UPDATE transactions t
--      SET category_id = b.old_category_id
--     FROM avalanche_claim_refiles b
--    WHERE t.id = b.transaction_id
--      AND t.category_id = (SELECT c.id FROM budget_categories c
--                            WHERE c.household_id = t.household_id AND c.kind = 'expense'
--                              AND c.name IN ('Avalanche payment', 'Avalanche extra')
--                            ORDER BY (c.name = 'Avalanche payment') DESC, c.id LIMIT 1);
--   (only claims still filed in the Avalanche payment category are put back; one a person has moved since stays)
--   DELETE FROM avalanche_claim_refiles;   -- only after the UPDATE, to allow a re-run of this file
CREATE TABLE IF NOT EXISTS avalanche_claim_refiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL,
  transaction_id uuid NOT NULL,
  old_category_id uuid,
  moved_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT avalanche_claim_refiles_household_id_households_id_fk
    FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS avalanche_claim_refiles_txn_uq
  ON avalanche_claim_refiles (transaction_id);

INSERT INTO avalanche_claim_refiles (household_id, transaction_id, old_category_id)
SELECT DISTINCT t.household_id, t.id, t.category_id
  FROM avalanche_week_payments w
 CROSS JOIN LATERAL jsonb_array_elements(w.debts) AS d(elem)
  JOIN transactions t
    ON t.id::text = d.elem ->> 'claimTxnId'
   AND t.household_id = w.household_id
  JOIN (
        SELECT DISTINCT ON (household_id) household_id, id
          FROM budget_categories
         WHERE kind = 'expense'
           AND name IN ('Avalanche payment', 'Avalanche extra')
         ORDER BY household_id, (name = 'Avalanche payment') DESC, id
       ) target
    ON target.household_id = w.household_id
 WHERE w.undone_at IS NULL
   AND jsonb_typeof(w.debts) = 'array'
   AND t.category_id IS DISTINCT FROM target.id
   AND NOT t.category_locked_by_user
ON CONFLICT (transaction_id) DO NOTHING;

UPDATE transactions t
   SET category_id = target.id
  FROM avalanche_week_payments w
 CROSS JOIN LATERAL jsonb_array_elements(w.debts) AS d(elem)
  JOIN (
        SELECT DISTINCT ON (household_id) household_id, id
          FROM budget_categories
         WHERE kind = 'expense'
           AND name IN ('Avalanche payment', 'Avalanche extra')
         ORDER BY household_id, (name = 'Avalanche payment') DESC, id
       ) target
    ON target.household_id = w.household_id
 WHERE w.undone_at IS NULL
   AND jsonb_typeof(w.debts) = 'array'
   AND t.id::text = d.elem ->> 'claimTxnId'
   AND t.household_id = w.household_id
   AND t.category_id IS DISTINCT FROM target.id
   AND NOT t.category_locked_by_user;
