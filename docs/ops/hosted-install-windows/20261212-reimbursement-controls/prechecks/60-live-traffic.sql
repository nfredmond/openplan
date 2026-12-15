-- Kit read mode, immediately before dry run and again before install.
-- No SQL text, identity fields, notes or business row IDs are returned.
-- Any row in the first result is a stop/wait condition for the lead.
-- Do not terminate a backend. Kit lock_timeout remains 1s for installation.
SELECT a.pid, a.backend_type, a.state, a.wait_event_type,
       date_trunc('second',now()-a.xact_start) AS transaction_age,
       string_agg(DISTINCT c.relname || ' ' || l.mode, ', ' ORDER BY c.relname || ' ' || l.mode) AS locks_held
FROM pg_catalog.pg_stat_activity a
JOIN pg_catalog.pg_locks l ON l.pid=a.pid AND l.granted
JOIN pg_catalog.pg_class c ON c.oid=l.relation
WHERE a.pid<>pg_backend_pid() AND a.xact_start<now()-interval '1 second'
  AND c.relnamespace='public'::regnamespace
  AND c.relname IN ('funding_awards','billing_invoice_records')
GROUP BY a.pid,a.backend_type,a.state,a.wait_event_type,a.xact_start ORDER BY transaction_age DESC;

-- New invoice columns change to_jsonb-based handoff preview fingerprints.
-- Existing stored revisions remain retained. Open previews need a fresh review.
SELECT count(*) AS awards_with_linked_requests,
       count(*) FILTER (WHERE a.latest_handoff_revision_id IS NOT NULL) AS managed_subset
FROM public.funding_awards a WHERE EXISTS
 (SELECT FROM public.billing_invoice_records i WHERE i.funding_award_id=a.id);
