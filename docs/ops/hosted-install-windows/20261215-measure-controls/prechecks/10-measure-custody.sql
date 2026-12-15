-- Run in kit read mode. Require all 14 labeled checks exactly once and passing.
-- The last row contains aggregate history only. Retain it for reconciliation.
WITH policy_text AS (
  -- PG17 deparses IN as IN (SELECT ...), not the older = ANY spelling.
  -- Respect the caller's effective search_path. Read mode hides public;
  -- installation restores its entry path before executing postchecks.
  SELECT '(workspace_id IN ( SELECT wm.workspace_id FROM ' ||
      CASE WHEN pg_catalog.pg_table_is_visible('public.workspace_members'::regclass)
        THEN 'workspace_members' ELSE 'public.workspace_members' END ||
      ' wm WHERE (wm.user_id = ' ||
      CASE WHEN pg_catalog.pg_function_is_visible('auth.uid()'::regprocedure)
        THEN 'uid' ELSE 'auth.uid' END || '())))' AS read_expr,
    CASE WHEN pg_catalog.pg_function_is_visible('public.workspace_member_can_write(uuid)'::regprocedure)
      THEN 'workspace_member_can_write(workspace_id)'
      ELSE 'public.workspace_member_can_write(workspace_id)' END AS write_expr
), expected_policies AS (
  SELECT e.rel::regclass AS rel, e.name, e.cmd, true AS permissive,
    ARRAY[0::oid] AS roles, e.using_expr, e.check_expr
  FROM policy_text t CROSS JOIN LATERAL (VALUES
    ('public.measure_claims','measure_claims_read','r',t.read_expr,NULL::text),
    ('public.measure_claims','measure_claims_insert','a',NULL,t.write_expr),
    ('public.measure_claims','measure_claims_update','w',t.write_expr,t.write_expr),
    ('public.measure_claims','measure_claims_delete','d',
      '(' || t.write_expr || ' AND (status = ''draft''::text))',NULL),
    ('public.measure_claim_documents','measure_claim_documents_read','r',t.read_expr,NULL),
    ('public.measure_claim_documents','measure_claim_documents_insert','a',NULL,t.write_expr),
    ('public.measure_claim_documents','measure_claim_documents_delete','d',t.write_expr,NULL)
  ) e(rel,name,cmd,using_expr,check_expr)
), actual_policies AS (
  SELECT p.polrelid AS rel, p.polname::text AS name, p.polcmd::text AS cmd,
    p.polpermissive AS permissive, p.polroles AS roles,
    -- Collapse indentation only. No token, cast, qualifier, parenthesis or
    -- predicate is dropped. Expected literals contain no whitespace.
    regexp_replace(pg_catalog.pg_get_expr(p.polqual,p.polrelid,false), '[[:space:]]+', ' ', 'g') AS using_expr,
    regexp_replace(pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid,false), '[[:space:]]+', ' ', 'g') AS check_expr
  FROM pg_catalog.pg_policy p
  WHERE p.polrelid IN ('public.measure_claims'::regclass,'public.measure_claim_documents'::regclass)
), policy_differences AS (
  -- FULL JOIN rejects missing and extra policies, including permissive ORs.
  SELECT e.name AS expected_name, a.name AS actual_name
  FROM expected_policies e FULL JOIN actual_policies a ON (a.rel,a.name)=(e.rel,e.name)
  WHERE ROW(a.rel,a.name,a.cmd,a.permissive,a.roles,a.using_expr,a.check_expr)
    IS DISTINCT FROM ROW(e.rel,e.name,e.cmd,e.permissive,e.roles,e.using_expr,e.check_expr)
)
SELECT check_name, expected, actual, CASE WHEN actual IS NOT DISTINCT FROM expected THEN 'pass' ELSE 'fail' END AS result
FROM (
  SELECT 'history count' AS check_name, '459'::text AS expected,
    (SELECT count(*)::text FROM supabase_migrations.schema_migrations) AS actual
  UNION ALL SELECT 'history newest', '20261212022752',
    (SELECT max(version) FROM supabase_migrations.schema_migrations)
  UNION ALL SELECT 'all predecessor names and versions', '36aa3c24fb6e12be125e8e79763f2008',
    (SELECT md5(string_agg(version || '_' || coalesce(name,''), E'\n' ORDER BY version))
       FROM supabase_migrations.schema_migrations)
  UNION ALL SELECT 'planned versions absent', '0',
    (SELECT count(*)::text FROM supabase_migrations.schema_migrations WHERE version IN ('20261215000100','20261215000200'))
  UNION ALL SELECT 'origin triggers enabled', 'origin', current_setting('session_replication_role')
  UNION ALL SELECT 'allocation procedure body signature settings and callers', '1',
    (SELECT count(*) FROM pg_catalog.pg_proc p
      WHERE p.oid = to_regprocedure('public.replace_measure_period_allocation(uuid,uuid,jsonb,jsonb,jsonb)')
        AND p.proargnames = ARRAY['p_measure_fund_id','p_period_id','p_allocations','p_off_the_top','p_reserves']::text[]
        AND p.pronargdefaults = 1 AND pg_get_expr(p.proargdefaults,0) = $default$'[]'::jsonb$default$
        AND NOT p.prosecdef AND NOT p.proisstrict AND p.provolatile = 'v' AND p.prorettype = 'jsonb'::regtype
        AND p.prolang = (SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql')
        AND p.proconfig = ARRAY['search_path=public, pg_catalog']::text[]
        AND md5(replace(p.prosrc,E'\r\n',E'\n')) = 'cf96a73b0bb5e2b55319ec619482586f'
        AND has_function_privilege('authenticated',p.oid,'EXECUTE')
        AND has_function_privilege('service_role',p.oid,'EXECUTE')
        AND NOT has_function_privilege('anon',p.oid,'EXECUTE'))::text
  UNION ALL SELECT 'one allocation procedure', '1',
    (SELECT count(*)::text FROM pg_catalog.pg_proc WHERE pronamespace='public'::regnamespace
        AND proname='replace_measure_period_allocation')
  UNION ALL SELECT 'guard functions absent', '0',
    (SELECT count(*)::text FROM pg_catalog.pg_proc WHERE pronamespace='public'::regnamespace AND proname IN (
      'guard_measure_claim_decision_custody','guard_measure_claim_document_custody','measure_allocation_cap_write_lock',
      'measure_allocation_cap_parent_guard','measure_allocation_cap_take_guard'))
  UNION ALL SELECT 'guard triggers absent', '0',
    (SELECT count(*)::text FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
      WHERE c.relnamespace='public'::regnamespace AND t.tgname IN (
        'measure_claim_decision_custody','measure_claim_document_custody','aaa_measure_cap_take_lock',
        'aaa_measure_cap_period_lock','aaa_measure_cap_rule_lock','measure_cap_period_identity',
        'measure_cap_rule_identity','measure_cap_take_custody'))
  UNION ALL SELECT 'new keys absent', '0',
    (SELECT count(*)::text FROM pg_catalog.pg_constraint WHERE connamespace='public'::regnamespace AND conname IN (
      'measure_recipient_fund_workspace_uniq','measure_period_claim_year_uniq',
      'measure_claims_period_fund_fk','measure_claims_recipient_fund_fk'))
  UNION ALL SELECT 'existing period keys', '4',
    (SELECT count(*)::text FROM pg_catalog.pg_constraint c JOIN (VALUES
       ('public.measure_fund_periods'::regclass,'measure_period_fund_workspace_uniq','u'),
       ('public.measure_allocations'::regclass,'measure_allocations_period_fund_fk','f'),
       ('public.measure_period_reserve'::regclass,'measure_period_reserve_period_fund_fk','f'),
       ('public.measure_period_off_the_top'::regclass,'measure_period_off_the_top_period_fund_fk','f')
     ) prior(rel,keyname,kind) ON c.conrelid=prior.rel AND c.conname=prior.keyname AND c.contype::text=prior.kind)
  UNION ALL SELECT 'row security on financial tables', '8',
    (SELECT count(*) FROM pg_catalog.pg_class
      WHERE oid IN ('public.measure_recipients'::regclass, 'public.measure_fund_periods'::regclass,
          'public.measure_claims'::regclass, 'public.measure_claim_documents'::regclass,
          'public.measure_allocation_rules'::regclass, 'public.measure_period_off_the_top'::regclass,
          'public.measure_allocations'::regclass, 'public.measure_period_reserve'::regclass)
        AND relrowsecurity AND NOT relforcerowsecurity)::text
  UNION ALL SELECT 'claim and document grant discrepancies', '0',
    (SELECT count(*) FROM (VALUES ('public.measure_claims'), ('public.measure_claim_documents')) t(rel)
      CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'),
        ('TRUNCATE'), ('REFERENCES'), ('TRIGGER'), ('MAINTAIN')) a(priv)
      WHERE has_table_privilege('anon',t.rel,a.priv)
         OR has_table_privilege('authenticated',t.rel,a.priv) IS DISTINCT FROM
            (a.priv IN ('SELECT','INSERT','DELETE') OR (t.rel = 'public.measure_claims' AND a.priv = 'UPDATE'))
         OR (a.priv IN ('SELECT','INSERT','UPDATE','DELETE') AND NOT has_table_privilege('service_role',t.rel,a.priv))
         OR (CASE WHEN a.priv IN ('SELECT','INSERT','UPDATE','REFERENCES')
              THEN has_any_column_privilege('anon',t.rel,a.priv) ELSE false END)
         OR (a.priv='REFERENCES' AND has_any_column_privilege('authenticated',t.rel,'REFERENCES'))
         OR EXISTS (SELECT FROM pg_catalog.pg_roles r WHERE r.rolname IN ('anon','authenticated')
              AND (r.rolsuper OR r.rolbypassrls))
         OR NOT EXISTS (SELECT FROM pg_catalog.pg_roles r WHERE r.rolname='service_role' AND r.rolbypassrls)
         OR (t.rel = 'public.measure_claim_documents' AND a.priv = 'UPDATE'
             AND has_any_column_privilege('authenticated',t.rel,'UPDATE')))::text
  UNION ALL SELECT 'exact claim and supporting record policies', '0',
    (SELECT count(*)::text FROM policy_differences)
) checks ORDER BY check_name;

SELECT 'prior counts' AS scope,
  (SELECT count(*) FROM public.measure_claims) AS claims,
  (SELECT count(*) FROM public.measure_claims c WHERE NOT EXISTS (
      SELECT FROM public.measure_fund_periods p
      WHERE (p.id,p.measure_fund_id,p.workspace_id,p.fiscal_year_label) =
            (c.period_id,c.measure_fund_id,c.workspace_id,c.fiscal_year_label))) AS period_mismatches,
  (SELECT count(*) FROM public.measure_claims c WHERE NOT EXISTS (
      SELECT FROM public.measure_recipients r
      WHERE (r.id,r.measure_fund_id,r.workspace_id) = (c.recipient_id,c.measure_fund_id,c.workspace_id))) AS recipient_mismatches,
  (SELECT count(*) FROM public.measure_claim_documents l WHERE NOT EXISTS (
    SELECT FROM public.kb_documents d WHERE d.id=l.kb_document_id AND d.workspace_id=l.workspace_id)) AS unrelated_documents,
  (SELECT count(*) FROM public.measure_period_off_the_top) AS deductions;
