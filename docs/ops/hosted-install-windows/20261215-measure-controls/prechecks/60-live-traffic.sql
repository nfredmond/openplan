-- Run in read mode on the restored copy and before each production operation.
-- Require zero rows. Wait for active users. Never terminate another session.
SELECT count(DISTINCT l.pid) AS other_sessions
FROM pg_catalog.pg_locks l
WHERE l.pid IS DISTINCT FROM pg_backend_pid()
  AND l.database = (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database())
  AND ((l.locktype = 'relation' AND l.relation IN (
          'public.measure_recipients'::regclass, 'public.measure_fund_periods'::regclass,
          'public.measure_claims'::regclass, 'public.measure_claim_documents'::regclass,
          'public.measure_allocation_rules'::regclass, 'public.measure_period_off_the_top'::regclass,
          'public.measure_allocations'::regclass, 'public.measure_period_reserve'::regclass))
       OR (l.locktype = 'advisory' AND l.classid = 74621 AND l.objid = 150002 AND l.objsubid = 2))
HAVING count(*) > 0;
