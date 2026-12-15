-- Kit read mode, before migration. No DO, writes, account IDs, names or notes.
-- Every check row must read pass. A returned fail does not raise in read mode;
-- the lead must stop. Later sections are aggregate context, not pass criteria.
SELECT check_name, expected, actual,
       CASE WHEN actual IS NOT DISTINCT FROM expected THEN 'pass' ELSE 'fail' END AS result
FROM (
 SELECT 'history count' AS check_name, '458'::text AS expected,
        (SELECT count(*)::text FROM supabase_migrations.schema_migrations) AS actual
 UNION ALL SELECT 'history newest', '20261117000200',
        (SELECT max(version) FROM supabase_migrations.schema_migrations)
 UNION ALL SELECT 'planned version absent', '0',
        (SELECT count(*)::text FROM supabase_migrations.schema_migrations WHERE version='20261212022752')
 UNION ALL SELECT '458 predecessor rows present', '3',
        (SELECT count(*)::text FROM supabase_migrations.schema_migrations
          WHERE version IN ('20261117000000','20261117000100','20261117000200'))
 UNION ALL SELECT 'new columns absent', '0',
        (SELECT count(*)::text FROM information_schema.columns
          WHERE table_schema='public' AND table_name='billing_invoice_records'
            AND column_name IN ('over_ceiling_note','over_ceiling_input','over_ceiling_history'))
 UNION ALL SELECT 'new functions absent, all overloads', '0',
        (SELECT count(*)::text FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace ns ON ns.oid=p.pronamespace
          WHERE ns.nspname='public' AND p.proname IN ('guard_reimbursement_request_terms','guard_financial_closeout_retention'))
 UNION ALL SELECT 'new triggers absent', '0',
        (SELECT count(*)::text FROM pg_catalog.pg_trigger
          WHERE tgrelid IN ('public.billing_invoice_records'::regclass,'public.funding_awards'::regclass)
            AND tgname IN ('reimbursement_request_terms_custody','funding_award_retention_custody'))
 UNION ALL SELECT 'new consumed-input constraint absent', '0',
        (SELECT count(*)::text FROM pg_catalog.pg_constraint
          WHERE conrelid='public.billing_invoice_records'::regclass AND conname='reimbursement_explanation_consumed')
 UNION ALL SELECT 'required functions exist', '8',
        (SELECT count(*)::text FROM (VALUES
          (to_regprocedure('public.reimbursement_request_net(numeric,numeric,numeric)')),
          (to_regprocedure('public.funding_award_closeout_command(uuid,uuid,text,text,date,text)')),
          (to_regprocedure('public.managed_award_closeout(uuid,uuid,uuid,text,text)')),
          (to_regprocedure('public.managed_award_closeout(uuid,uuid,uuid,text,text,text)')),
          (to_regprocedure('public.guard_funding_award_closure()')),
          (to_regprocedure('public.guard_reimbursement_request_status()')),
          (to_regprocedure('public.guard_handoff_invoice()')),
          (to_regprocedure('public.handoff_statement_lock()'))
        ) f(oid) WHERE oid IS NOT NULL)
 UNION ALL SELECT 'managed closeout service-only calls, wrapper and implementation', '2',
        (SELECT count(*)::text FROM (VALUES
           (to_regprocedure('public.managed_award_closeout(uuid,uuid,uuid,text,text)')),
           (to_regprocedure('public.managed_award_closeout(uuid,uuid,uuid,text,text,text)'))
        ) f(oid) WHERE oid IS NOT NULL
           AND has_function_privilege('service_role', f.oid, 'EXECUTE')
           AND NOT has_function_privilege('anon', f.oid, 'EXECUTE')
           AND NOT has_function_privilege('authenticated', f.oid, 'EXECUTE'))
 UNION ALL SELECT 'required enabled statement and row guards', '6',
        (SELECT count(*)::text FROM pg_catalog.pg_trigger t JOIN (VALUES
          ('public.billing_invoice_records'::regclass,'aaa_handoff_statement',30,'public.handoff_statement_lock()'),
          ('public.funding_awards'::regclass,'aaa_handoff_statement',30,'public.handoff_statement_lock()'),
          ('public.billing_invoice_records'::regclass,'handoff_invoice_guard',31,'public.guard_handoff_invoice()'),
          ('public.billing_invoice_records'::regclass,'reimbursement_request_status_custody',23,'public.guard_reimbursement_request_status()'),
          ('public.funding_awards'::regclass,'funding_award_closure_custody',23,'public.guard_funding_award_closure()'),
          ('public.funding_awards'::regclass,'handoff_award_guard',31,'public.guard_handoff_award()')
        ) v(rel,name,kind,fn) ON t.tgrelid=v.rel AND t.tgname=v.name
          WHERE NOT t.tgisinternal AND t.tgenabled='O' AND t.tgtype=v.kind AND t.tgfoid=to_regprocedure(v.fn))
 UNION ALL SELECT 'statement mutex takes 713,1', 'true',
        coalesce((SELECT (p.prosrc ~ 'pg_advisory_xact_lock\(713,[[:space:]]*1\)')::text
          FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('public.handoff_statement_lock()')),'false')
 UNION ALL SELECT 'invoice guard orders award locks', 'true',
        coalesce((SELECT (p.prosrc LIKE '%ORDER BY x LOOP%' AND p.prosrc LIKE '%FOR UPDATE%')::text
          FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('public.guard_handoff_invoice()')),'false')
 UNION ALL SELECT 'session replication origin', 'origin', current_setting('session_replication_role')
 UNION ALL SELECT 'two affected tables retain RLS', '2',
        (SELECT count(*)::text FROM pg_catalog.pg_class
          WHERE oid IN ('public.billing_invoice_records'::regclass,'public.funding_awards'::regclass) AND relrowsecurity)
) checks ORDER BY check_name;

-- Context only. Existing rows are not retroactively explained, closed or paid.
SELECT
 (SELECT count(*) FROM public.billing_invoice_records WHERE status='paid') AS historical_paid_requests,
 (SELECT count(*) FROM public.funding_awards WHERE spending_status='fully_spent'
   AND closure_basis IN ('earned_coverage','reconciled_with_balance')) AS existing_financial_closures,
 (SELECT count(*) FROM public.funding_awards WHERE spending_status='fully_spent'
   AND closure_basis IN ('recorded_on_import','unrecorded_legacy')) AS existing_historical_closures,
 (SELECT count(*) FROM public.funding_awards WHERE latest_handoff_revision_id IS NOT NULL) AS managed_awards,
 (SELECT count(*) FROM public.funding_awards a WHERE a.latest_handoff_revision_id IS NULL AND a.awarded_amount>0
    AND (SELECT coalesce(sum(i.amount),0) FROM public.billing_invoice_records i
         WHERE i.funding_award_id=a.id AND i.status IN ('internal_review','submitted','approved_for_payment','paid'))>a.awarded_amount)
    AS ordinary_awards_already_above_ceiling;

-- History format hints only. One element alone cannot establish whole-file.
-- The lead compares these source hashes with committed predecessor bytes;
-- select historyStatements only after that comparison. No statement text leaves SQL.
SELECT h.version, h.name, coalesce(array_length(h.statements,1),0) AS statement_count,
 CASE WHEN coalesce(array_length(h.statements,1),0)=0 THEN 'empty'
      WHEN array_length(h.statements,1)=1 THEN 'verify-whole-file-or-single-statement'
      ELSE 'statements' END AS format_hint,
 CASE WHEN array_length(h.statements,1)=1 THEN md5(h.statements[1]) END AS single_element_md5
FROM supabase_migrations.schema_migrations h
WHERE h.version IN ('20261117000000','20261117000100','20261117000200') ORDER BY h.version;
