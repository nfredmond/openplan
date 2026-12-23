-- Same transaction as this one migration. A mismatch aborts installation.
DO $check$
DECLARE failures text; checked integer;
BEGIN
WITH fallback(zones) AS (
  SELECT substring(p.prosrc FROM $pattern$country_zones constant jsonb := '([^']+)';$pattern$)::jsonb FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('public.reimbursement_workspace_zone(uuid)')
), expected_functions(signature,lang,definer,volatility,result_type,argnames,default_count,default_expr,body_md5,service_execute,authenticated_execute) AS (VALUES
    ('public.check_award_payment_dates(uuid,date)','plpgsql',false,'v','void',ARRAY['p_award','p_day']::text[],0,NULL::text,'fe3536ca9bc83f630370790574bf92a0',true,false),
    ('public.funding_award_closeout_command(uuid,uuid,text,text,date,text)','plpgsql',false,'v','jsonb',ARRAY['p_actor','p_award','p_event','p_note','p_calendar_date','p_reopen_spending_status']::text[],1,'NULL::text','29ce09d0614103be3a81eac026e02186',true,false),
    ('public.guard_financial_closeout_retention()','plpgsql',true,'v','trigger',NULL::text[],0,NULL::text,'e158df443471282b9ca18ca88fa71d9b',false,false),
    ('public.guard_funding_award_closure()','plpgsql',true,'v','trigger',NULL::text[],0,NULL::text,'49b1e276e4e4f98ec86befe23b364051',false,false),
    ('public.guard_handoff_award()','plpgsql',true,'v','trigger',NULL::text[],0,NULL::text,'faa4de561feffc7a3b7431c8b88fe386',true,false),
    ('public.guard_handoff_invoice()','plpgsql',true,'v','trigger',NULL::text[],0,NULL::text,'27db84e977c8cb7300b144c73b5e2078',true,false),
    ('public.guard_reimbursement_request_status()','plpgsql',true,'v','trigger',NULL::text[],0,NULL::text,'4460ae4f67b7ef290541c73ab4924265',false,false),
    ('public.guard_reimbursement_request_terms()','plpgsql',true,'v','trigger',NULL::text[],0,NULL::text,'021000159ac33f58a1e43771d0a06500',false,false),
    ('public.handoff_statement_lock()','plpgsql',false,'v','trigger',NULL::text[],0,NULL::text,'eedbffc4f609bd8e7ff3ec5d52819009',true,false),
    ('public.managed_award_closeout(uuid,uuid,uuid,text,text)','sql',false,'v','jsonb',ARRAY['p_actor','p_award','p_expected','p_event','p_note']::text[],0,NULL::text,'6fea13c21c702cf1691e0c203ee58608',true,false),
    ('public.managed_award_closeout(uuid,uuid,uuid,text,text,text)','plpgsql',false,'v','jsonb',ARRAY['p_actor','p_award','p_expected','p_event','p_note','p_reopen_spending_status']::text[],0,NULL::text,'a78d754bd5839fc159b69df5194ea5c8',true,false),
    ('public.reimbursement_request_net(numeric,numeric,numeric)','sql',false,'i','numeric',ARRAY['p_amount','p_retention_amount','p_retention_percent']::text[],0,NULL::text,'0c174f15043c5ab026a6772b18235fff',true,false),
    ('public.reimbursement_workspace_zone(uuid)','plpgsql',false,'v','text',ARRAY['p_workspace']::text[],0,NULL::text,'7119668d3f837ccb7d0f0b7d04013f96',true,false),
    ('public.set_workspace_time_zone(uuid,text)','plpgsql',true,'v','text',ARRAY['p_workspace_id','p_time_zone']::text[],0,NULL::text,'32564761e29eaf67c274f8dbbd96b353',true,true),
    ('public.workspaces_require_iana_time_zone()','plpgsql',false,'v','trigger',NULL::text[],0,NULL::text,'6ab49f38dd93514aeec54e3875063d31',true,false)
), actual_functions AS (
  SELECT e.*, p.oid, p.proname, p.proowner, p.proacl,
    ROW(p.prolang, p.prosecdef, p.provolatile::text, p.prorettype, p.proargnames,
        p.pronargdefaults::integer, pg_catalog.pg_get_expr(p.proargdefaults,0),
        md5(replace(p.prosrc,E'\r\n',E'\n')),p.proconfig,p.prokind::text,p.proretset,
        p.proisstrict,p.proleakproof,p.proparallel::text,p.proargmodes,p.proallargtypes)
    IS DISTINCT FROM
    ROW((SELECT oid FROM pg_catalog.pg_language WHERE lanname=e.lang),e.definer,e.volatility,
        to_regtype(e.result_type),e.argnames,e.default_count,e.default_expr,e.body_md5,
        ARRAY['search_path=""']::text[],'f'::text,false,false,false,'u'::text,NULL::"char"[],NULL::oid[])
    OR p.proowner IS DISTINCT FROM 'postgres'::regrole AS metadata_differs
  FROM expected_functions e LEFT JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(e.signature)
), function_acl_differences AS (
  SELECT f.signature FROM actual_functions f
  WHERE f.oid IS NULL
    OR (SELECT count(*) FROM pg_catalog.aclexplode(coalesce(f.proacl,pg_catalog.acldefault('f',f.proowner))))
         <> 1 + f.service_execute::integer + f.authenticated_execute::integer
    OR EXISTS (SELECT FROM pg_catalog.aclexplode(coalesce(f.proacl,pg_catalog.acldefault('f',f.proowner))) a
      WHERE a.grantor <> 'postgres'::regrole OR a.is_grantable OR a.privilege_type<>'EXECUTE'
        OR NOT (a.grantee='postgres'::regrole
           OR (f.service_execute AND a.grantee='service_role'::regrole)
           OR (f.authenticated_execute AND a.grantee='authenticated'::regrole)))
    OR has_function_privilege('anon',f.oid,'EXECUTE')
    OR has_function_privilege('authenticated',f.oid,'EXECUTE') IS DISTINCT FROM f.authenticated_execute
    OR has_function_privilege('service_role',f.oid,'EXECUTE') IS DISTINCT FROM f.service_execute
), expected_triggers(rel,name,kind,fn,cols) AS (VALUES
  ('public.billing_invoice_records','aaa_handoff_statement',30,'public.handoff_statement_lock()',''),
  ('public.funding_awards','aaa_handoff_statement',30,'public.handoff_statement_lock()',''),
  ('public.billing_invoice_records','handoff_invoice_guard',31,'public.guard_handoff_invoice()',''),
  ('public.billing_invoice_records','reimbursement_request_status_custody',23,'public.guard_reimbursement_request_status()',''),
  ('public.billing_invoice_records','reimbursement_request_terms_custody',31,'public.guard_reimbursement_request_terms()',''),
  ('public.funding_awards','funding_award_closure_custody',23,'public.guard_funding_award_closure()',''),
  ('public.funding_awards','funding_award_retention_custody',23,'public.guard_financial_closeout_retention()',''),
  ('public.funding_awards','handoff_award_guard',31,'public.guard_handoff_award()',''),
  ('public.workspaces','workspaces_time_zone_is_iana',23,'public.workspaces_require_iana_time_zone()','time_zone')
), trigger_differences AS (
  SELECT e.name FROM expected_triggers e LEFT JOIN pg_catalog.pg_trigger t
    ON t.tgrelid=e.rel::regclass AND t.tgname=e.name
  WHERE t.oid IS NULL OR t.tgisinternal OR t.tgenabled<>'O' OR t.tgtype<>e.kind
    OR t.tgfoid IS DISTINCT FROM to_regprocedure(e.fn) OR t.tgnargs<>0 OR t.tgqual IS NOT NULL
    OR t.tgargs<>''::bytea OR t.tgconstraint<>0 OR t.tgdeferrable OR t.tginitdeferred
    OR t.tgoldtable IS NOT NULL OR t.tgnewtable IS NOT NULL
    OR coalesce((SELECT string_agg(a.attname,',' ORDER BY k.ord)
      FROM unnest(t.tgattr::smallint[]) WITH ORDINALITY k(num,ord)
      JOIN pg_catalog.pg_attribute a ON a.attrelid=t.tgrelid AND a.attnum=k.num),'')<>e.cols
), expected_constraints(rel,name,expression) AS (VALUES
  ('public.billing_invoice_records','billing_invoice_records_paid_date_only_when_paid','((paid_date IS NULL) OR (status = ''paid''::text))'),
  ('public.billing_invoice_records','billing_invoice_records_rejection_reason_when_rejected','((rejection_reason IS NULL) OR ((status = ''rejected''::text) AND (length(btrim(rejection_reason)) > 0)))'),
  ('public.billing_invoice_records','billing_invoice_records_resubmits_another','(resubmits_invoice_id IS DISTINCT FROM id)'),
  ('public.billing_invoice_records','reimbursement_explanation_consumed','(over_ceiling_input IS NULL)'),
  ('public.funding_awards','funding_awards_closure_basis_known','((closure_basis IS NULL) OR (closure_basis = ANY (ARRAY[''earned_coverage''::text, ''reconciled_with_balance''::text, ''recorded_on_import''::text, ''unrecorded_legacy''::text])))'),
  ('public.funding_awards','funding_awards_released_amount_matches_basis','(((NOT (closure_basis IS DISTINCT FROM ''reconciled_with_balance''::text)) = (closure_released_amount IS NOT NULL)) AND ((closure_released_amount IS NULL) OR (closure_released_amount > (0)::numeric)))'),
  ('public.funding_awards','funding_awards_reconciled_closure_states_its_basis','((closure_basis IS DISTINCT FROM ''reconciled_with_balance''::text) OR ((closure_note IS NOT NULL) AND (length(btrim(closure_note)) > 0)))'),
  ('public.workspaces','workspaces_time_zone_shape','((time_zone IS NULL) OR ((char_length(time_zone) >= 1) AND (char_length(time_zone) <= 64) AND (time_zone ~ ''^[A-Za-z][A-Za-z0-9_+/-]*$''::text)))'),
  ('public.workspaces','workspaces_home_country_code_iso','((home_country_code IS NULL) OR (home_country_code ~ ''^[A-Z]{2}$''::text))')
), constraint_differences AS (
  SELECT e.name FROM expected_constraints e LEFT JOIN pg_catalog.pg_constraint c
    ON c.conrelid=e.rel::regclass AND c.conname=e.name
  WHERE c.oid IS NULL OR c.contype<>'c' OR NOT c.convalidated OR c.condeferrable OR c.condeferred
    OR c.connoinherit OR NOT c.conislocal OR c.coninhcount<>0
    OR (regexp_replace(pg_catalog.pg_get_expr(c.conbin,c.conrelid,false),'[[:space:]]+',' ','g')
       IS DISTINCT FROM e.expression
      AND (e.name<>'workspaces_time_zone_shape' OR regexp_replace(pg_catalog.pg_get_expr(c.conbin,c.conrelid,false),'[[:space:]]+',' ','g')
       IS DISTINCT FROM '((time_zone IS NULL) OR (((char_length(time_zone) >= 1) AND (char_length(time_zone) <= 64)) AND (time_zone ~ ''^[A-Za-z][A-Za-z0-9_+/-]*$''::text)))'))
), checks AS (
  SELECT 'history count' AS check_name, '462'::text AS expected,
    (SELECT count(*)::text FROM supabase_migrations.schema_migrations) AS actual
  UNION ALL SELECT 'history newest','20261215000300',(SELECT max(version) FROM supabase_migrations.schema_migrations)
  UNION ALL SELECT 'all version and name pairs','d737afdabb6e92114e749eb1d254d489',
    (SELECT md5(string_agg(version || '_' || coalesce(name,''),E'\n' ORDER BY version)) FROM supabase_migrations.schema_migrations)
  UNION ALL SELECT 'function metadata and complete bodies','0',(SELECT count(*)::text FROM actual_functions WHERE metadata_differs)
  UNION ALL SELECT 'function direct and inherited EXECUTE ACL differences','0',(SELECT count(*)::text FROM function_acl_differences)
  UNION ALL SELECT 'all overload census','15',(SELECT count(*)::text FROM pg_catalog.pg_proc p
    WHERE p.pronamespace='public'::regnamespace AND p.proname IN (SELECT split_part(split_part(signature,'.',2),'(',1) FROM expected_functions))
  UNION ALL SELECT 'new helper name census','2',(SELECT count(*)::text FROM pg_catalog.pg_proc p
    WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('reimbursement_workspace_zone','check_award_payment_dates'))
  UNION ALL SELECT 'enabled prior trigger definitions','0',(SELECT count(*)::text FROM trigger_differences)
  UNION ALL SELECT 'prior CHECK expressions and enforcement','0',(SELECT count(*)::text FROM constraint_differences)
  UNION ALL SELECT 'seven tables retain enabled unforced RLS','7',(SELECT count(*)::text FROM pg_catalog.pg_class
    WHERE oid IN ('public.workspaces'::regclass,'public.workspace_members'::regclass,'public.billing_invoice_records'::regclass,
      'public.funding_awards'::regclass,'public.projects'::regclass,'public.project_milestones'::regclass,
      'public.funding_award_closure_receipts'::regclass) AND relrowsecurity AND NOT relforcerowsecurity)
  UNION ALL SELECT 'API roles and trusted service bypass','4',(SELECT count(*)::text FROM pg_catalog.pg_roles
    WHERE NOT rolsuper AND ((rolname IN ('anon','authenticated') AND NOT rolbypassrls)
       OR rolname='postgres' OR (rolname='service_role' AND rolbypassrls)))
  UNION ALL SELECT 'operator session and current user','true',(session_user='postgres' AND current_user='postgres')::text
  UNION ALL SELECT 'replication role','origin',current_setting('session_replication_role')
  UNION ALL SELECT 'isolation','read committed',current_setting('transaction_isolation')
  UNION ALL SELECT 'row security setting','on',current_setting('row_security')
  UNION ALL SELECT 'closure command GUC empty','',coalesce(current_setting('openplan.award_closure_command',true),'')
  UNION ALL SELECT 'country fallback entries','231',(SELECT count(*)::text FROM fallback f,jsonb_each_text(f.zones))
  UNION ALL SELECT 'distinct fallback names','216',(SELECT count(DISTINCT z.value)::text FROM fallback f,jsonb_each_text(f.zones) z)
  UNION ALL SELECT 'complete country fallback map','3d3726e1720098239c99b8550151c657',(SELECT md5(zones::text) FROM fallback)
  UNION ALL SELECT 'PostgreSQL missing fallback names including UTC','0',(SELECT count(*)::text FROM (
    SELECT z.value FROM fallback f,jsonb_each_text(f.zones) z UNION SELECT 'UTC') required
    WHERE NOT EXISTS (SELECT FROM pg_catalog.pg_timezone_names t WHERE t.name=required.value))
)
SELECT string_agg(check_name,', ' ORDER BY check_name) FILTER (WHERE actual IS DISTINCT FROM expected),count(*)
  INTO failures,checked FROM checks;
  IF checked<>20 OR failures IS NOT NULL THEN
    RAISE EXCEPTION 'Award calendar installation checks differ: %',coalesce(failures,'check cardinality');
  END IF;
END $check$;
SELECT 'award calendar installation checks passed' AS result;
