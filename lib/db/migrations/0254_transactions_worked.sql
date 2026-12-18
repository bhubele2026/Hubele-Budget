-- 0254_transactions_worked.sql — (Stage 9, category only) a row a person worked.
--
-- Bank sync never deletes a row a person has worked: it kept any row that
-- carried a Weekly / Monthly / Unplanned / Reimbursable tag, or was reviewed
-- (plaidSync: the pending sweep, the removed-row delete, the orphan prune).
-- Stage 9 retires the tags, so the guard moves to one flag of its own:
--
--   transactions.worked   true once a person has worked the row: it was
--                         reviewed, or it carried any of the legacy tags.
--
-- From here on the same writes that set `reviewed = true` set `worked = true`,
-- and the guard reads `reviewed OR worked`, never a tag. `worked` is never
-- cleared (un-reviewing a row does not unprotect it).
--
-- BACKFILL: every row the old guard protected is `worked` after this file —
-- reviewed, or any of weekly_allowance / monthly_allowance / unplanned_allowance
-- / reimbursable true. The tag columns themselves are not touched.
--
-- Additive and idempotent: a re-run adds nothing and sets the same rows.
-- Must agree with lib/db/src/schema/index.ts (transactions.worked).
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS worked boolean NOT NULL DEFAULT false;

UPDATE transactions
   SET worked = true
 WHERE worked = false
   AND (reviewed OR weekly_allowance OR monthly_allowance OR unplanned_allowance OR reimbursable);
