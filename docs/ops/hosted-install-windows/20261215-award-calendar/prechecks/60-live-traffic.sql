-- Kit read mode. Require zero rows before every copy/host operation.
-- Only aggregate counts leave the database. Wait, never terminate sessions.
-- This is a point-in-time screen, not a lock reservation or concurrency proof.
SELECT count(DISTINCT l.pid) AS other_sessions,
       count(*) FILTER (WHERE NOT l.granted) AS waiting_locks
FROM pg_catalog.pg_locks l
WHERE l.pid IS DISTINCT FROM pg_backend_pid()
  AND l.database = (SELECT oid FROM pg_catalog.pg_database WHERE datname=current_database())
  AND ((l.locktype='relation' AND l.relation IN (
      'public.workspaces'::regclass,'public.workspace_members'::regclass,
      'public.billing_invoice_records'::regclass,'public.funding_awards'::regclass,
      'public.projects'::regclass,'public.project_milestones'::regclass,
      'public.funding_award_closure_receipts'::regclass))
    OR (l.locktype='advisory' AND l.classid=713 AND l.objid=1 AND l.objsubid=2)
    OR (l.locktype='object' AND l.classid='pg_catalog.pg_proc'::regclass AND l.objid IN (
      SELECT p.oid FROM pg_catalog.pg_proc p WHERE p.pronamespace='public'::regnamespace
        AND p.proname IN ('reimbursement_workspace_zone','check_award_payment_dates',
          'guard_reimbursement_request_status','funding_award_closeout_command','managed_award_closeout'))))
HAVING count(*)>0;
