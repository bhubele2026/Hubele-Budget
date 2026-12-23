-- Two banks: the Plaid account ids of checking accounts that were unlinked. Their stored debits still prove a bill
-- or a card payment was paid; they never count as cash. Additive and nullable.
ALTER TABLE forecast_settings ADD COLUMN IF NOT EXISTS retired_checking_ids jsonb;
