-- 0270_response_cache_revisions.sql — package PERF-2 (the page answers' result cache).
--
-- The API now keeps each page endpoint's finished answer while the household's data revision (0251) has not moved
-- (artifacts/api-server/src/lib/responseCache.ts). 0251's triggers cover every table the forecast ledger reads; these two
-- tables are read by page answers too (the debt plan's milestones, the bank freshness's latest sync attempts), so a write
-- to either must move the revision as well. Same trigger, same modes, as 0251 and 0253. Additive and idempotent; a table
-- or the bump function that does not exist yet is skipped. No schema change: both tables exist.
DO $$
DECLARE
  t text;
  mode text;
BEGIN
  IF to_regproc('h2_data_rev_bump') IS NULL THEN RETURN; END IF;
  FOREACH t IN ARRAY ARRAY['debt_milestones', 'plaid_sync_attempts'] LOOP
    IF to_regclass(quote_ident(t)) IS NULL THEN CONTINUE; END IF;
    -- household_id + user_id: both households are bumped (a row whose household_id is still null is caught by the user).
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = t AND column_name = 'user_id') THEN
      mode := 'both';
    ELSE
      mode := 'hh';
    END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS h2_data_rev_row ON %I', t);
    EXECUTE format('CREATE CONSTRAINT TRIGGER h2_data_rev_row AFTER INSERT OR UPDATE OR DELETE ON %I DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION h2_data_rev_bump(%L)', t, mode);
    EXECUTE format('DROP TRIGGER IF EXISTS h2_data_rev_trunc ON %I', t);
    EXECUTE format('CREATE TRIGGER h2_data_rev_trunc AFTER TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION h2_data_rev_truncate()', t);
  END LOOP;
END;
$$;
