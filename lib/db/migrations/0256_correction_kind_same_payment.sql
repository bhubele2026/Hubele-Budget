-- 0256_correction_kind_same_payment.sql — (F1 item 3) a new kind of applied fix.
--
-- "Same payment" (a hand-recorded payment and the bank's row for it, linked) is
-- applied and undone through `correction_applications` like the other fixes, so
-- its kind joins the CHECK. The constraint is replaced (dropped if present, then
-- added with the widened list): idempotent, and no row can violate it (the new
-- list is a superset).
--
-- Must agree with `correction_applications_kind_check` in lib/db/src/schema/categorization.ts.
ALTER TABLE correction_applications DROP CONSTRAINT IF EXISTS correction_applications_kind_check;
ALTER TABLE correction_applications
  ADD CONSTRAINT correction_applications_kind_check
  CHECK (proposal_kind in ('loan_payment', 'transfer', 'bill_match', 'income_category', 'same_payment'));
