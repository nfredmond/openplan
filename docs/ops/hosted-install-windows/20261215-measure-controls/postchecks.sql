-- Run inside the same transaction as both migrations. A difference aborts it.
DO $check$
DECLARE
  n bigint;
  period_clean boolean;
  recipient_clean boolean;
BEGIN
  IF (SELECT count(*) FROM supabase_migrations.schema_migrations) <> 461
     OR (SELECT max(version) FROM supabase_migrations.schema_migrations) IS DISTINCT FROM '20261215000200'
     OR (SELECT md5(string_agg(version || '_' || coalesce(name,''), E'\n' ORDER BY version))
       FROM supabase_migrations.schema_migrations) IS DISTINCT FROM 'f088b78cdfead078c657ed3f1644f953' THEN
    RAISE EXCEPTION 'Measure migration versions or names differ';
  END IF;
  IF current_setting('session_replication_role') IS DISTINCT FROM 'origin'
     OR (SELECT count(*) FROM pg_catalog.pg_class
      WHERE oid IN ('public.measure_recipients'::regclass, 'public.measure_fund_periods'::regclass,
          'public.measure_claims'::regclass, 'public.measure_claim_documents'::regclass,
          'public.measure_allocation_rules'::regclass, 'public.measure_period_off_the_top'::regclass,
          'public.measure_allocations'::regclass, 'public.measure_period_reserve'::regclass)
        AND relrowsecurity AND NOT relforcerowsecurity) <> 8
     OR (SELECT count(*) FROM (VALUES ('public.measure_claims'), ('public.measure_claim_documents')) t(rel)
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
             AND has_any_column_privilege('authenticated',t.rel,'UPDATE'))) <> 0 THEN
    RAISE EXCEPTION 'Measure row security, grants or replication role differ';
  END IF;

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
  SELECT count(*) INTO n FROM policy_differences;
  IF n<>0 THEN RAISE EXCEPTION 'Measure claim policy census, commands, roles or full expressions differ'; END IF;

  -- Existing mistakes stay in place. A clean relationship must be validated.
  SELECT NOT EXISTS (SELECT FROM public.measure_claims c WHERE NOT EXISTS (
      SELECT FROM public.measure_fund_periods p
      WHERE (p.id,p.measure_fund_id,p.workspace_id,p.fiscal_year_label) =
            (c.period_id,c.measure_fund_id,c.workspace_id,c.fiscal_year_label))) INTO period_clean;
  SELECT NOT EXISTS (SELECT FROM public.measure_claims c WHERE NOT EXISTS (
      SELECT FROM public.measure_recipients r
      WHERE (r.id,r.measure_fund_id,r.workspace_id) = (c.recipient_id,c.measure_fund_id,c.workspace_id))) INTO recipient_clean;
  SELECT count(*) INTO n FROM pg_catalog.pg_constraint c
  JOIN (VALUES
    ('public.measure_fund_periods'::regclass,'measure_period_claim_year_uniq','id,measure_fund_id,workspace_id,fiscal_year_label'),
    ('public.measure_recipients'::regclass,'measure_recipient_fund_workspace_uniq','id,measure_fund_id,workspace_id')
  ) u(rel,keyname,cols) ON c.conrelid=u.rel AND c.conname=u.keyname
  JOIN pg_catalog.pg_index i ON i.indexrelid=c.conindid
  WHERE c.contype='u' AND c.convalidated AND NOT c.condeferrable AND i.indisunique AND i.indisvalid AND i.indisready
    AND (SELECT string_agg(a.attname,',' ORDER BY k.ord)
         FROM unnest(c.conkey) WITH ORDINALITY k(num,ord)
         JOIN pg_catalog.pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num) = u.cols;
  IF n<>2 THEN RAISE EXCEPTION 'Measure claim parent keys differ'; END IF;
  SELECT count(*) INTO n FROM pg_catalog.pg_constraint c
  JOIN (VALUES
    ('measure_claims_period_fund_fk','public.measure_fund_periods'::regclass,period_clean,
     'period_id,measure_fund_id,workspace_id,fiscal_year_label','id,measure_fund_id,workspace_id,fiscal_year_label'),
    ('measure_claims_recipient_fund_fk','public.measure_recipients'::regclass,recipient_clean,
     'recipient_id,measure_fund_id,workspace_id','id,measure_fund_id,workspace_id')
  ) f(keyname,parent,clean,childcols,parentcols) ON c.conname=f.keyname AND c.confrelid=f.parent
  WHERE c.conrelid='public.measure_claims'::regclass AND c.contype='f'
    AND c.confdeltype='r' AND c.confupdtype='a' AND c.confmatchtype='s'
    AND NOT c.condeferrable AND c.convalidated=f.clean
    AND (SELECT string_agg(a.attname,',' ORDER BY k.ord)
         FROM unnest(c.conkey) WITH ORDINALITY k(num,ord)
         JOIN pg_catalog.pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num) = f.childcols
    AND (SELECT string_agg(a.attname,',' ORDER BY k.ord)
         FROM unnest(c.confkey) WITH ORDINALITY k(num,ord)
         JOIN pg_catalog.pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num) = f.parentcols
    AND (SELECT count(*) FROM pg_catalog.pg_trigger t WHERE t.tgconstraint=c.oid
         AND t.tgisinternal AND t.tgenabled='O')=4;
  IF n<>2 THEN RAISE EXCEPTION 'Claim relationship, validation state or enforcement differs'; END IF;

  -- Equality covers the complete PL/pgSQL bodies, including comments, after normalizing CRLF.
  SELECT count(*) INTO n FROM pg_catalog.pg_proc p
  JOIN (VALUES
    ('guard_measure_claim_decision_custody',true,'search_path=""','d359656afbc8a9f977afe4a071f433e2'),
    ('guard_measure_claim_document_custody',true,'search_path=""','89ec35ecc9af857f57fe31339bdc08b2'),
    ('measure_allocation_cap_write_lock',false,'search_path=pg_catalog, public','26db3e4f113d090fa1c331475093bdbd'),
    ('measure_allocation_cap_parent_guard',true,'search_path=pg_catalog, public','134bf0a1935c52c4f2c311f0f3d666b0'),
    ('measure_allocation_cap_take_guard',true,'search_path=pg_catalog, public','7063195cdbe791e9b901b44e065c8a58')
  ) g(fn,definer,setting,body_md5) ON p.proname=g.fn
  WHERE p.pronamespace='public'::regnamespace AND p.pronargs=0 AND p.prorettype='trigger'::regtype
    AND p.proowner='postgres'::regrole AND p.prosecdef=g.definer AND p.provolatile='v' AND NOT p.proisstrict
    AND p.proconfig=ARRAY[g.setting]::text[] AND p.prolang=(SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql')
    AND md5(replace(p.prosrc,E'\r\n',E'\n'))=g.body_md5
    AND NOT EXISTS (SELECT FROM pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
                    WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
    AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
    AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
    AND NOT has_function_privilege('service_role',p.oid,'EXECUTE');
  IF n<>5 THEN RAISE EXCEPTION 'Measure guard body, owner, settings or callers differ'; END IF;

  -- Check each enabled trigger, including row versus statement, events and UPDATE OF columns.
  SELECT count(*) INTO n FROM pg_catalog.pg_trigger t
  JOIN (VALUES
    ('public.measure_claims'::regclass,'measure_claim_decision_custody',23,'guard_measure_claim_decision_custody',''),
    ('public.measure_claim_documents'::regclass,'measure_claim_document_custody',31,'guard_measure_claim_document_custody',''),
    ('public.measure_period_off_the_top'::regclass,'aaa_measure_cap_take_lock',22,'measure_allocation_cap_write_lock',
     'id,workspace_id,measure_fund_id,period_id,off_the_top_id,amount,uncapped_amount,cap_amount,cap_basis,cap_status,allocation_rule_id'),
    ('public.measure_fund_periods'::regclass,'aaa_measure_cap_period_lock',22,'measure_allocation_cap_write_lock',
     'id,workspace_id,measure_fund_id,period_start,fiscal_year_label'),
    ('public.measure_allocation_rules'::regclass,'aaa_measure_cap_rule_lock',22,'measure_allocation_cap_write_lock',
     'id,workspace_id,measure_fund_id,effective_from,rule'),
    ('public.measure_fund_periods'::regclass,'measure_cap_period_identity',19,'measure_allocation_cap_parent_guard',
     'id,workspace_id,measure_fund_id,period_start,fiscal_year_label'),
    ('public.measure_allocation_rules'::regclass,'measure_cap_rule_identity',19,'measure_allocation_cap_parent_guard',
     'id,workspace_id,measure_fund_id,effective_from,rule'),
    ('public.measure_period_off_the_top'::regclass,'measure_cap_take_custody',23,'measure_allocation_cap_take_guard',
     'id,workspace_id,measure_fund_id,period_id,off_the_top_id,amount,uncapped_amount,cap_amount,cap_basis,cap_status,allocation_rule_id')
  ) g(rel,name,events,fn,cols) ON t.tgrelid=g.rel AND t.tgname=g.name
  WHERE NOT t.tgisinternal AND t.tgenabled='O' AND t.tgtype=g.events
    AND t.tgfoid=to_regprocedure('public.' || g.fn || '()') AND t.tgnargs=0 AND t.tgqual IS NULL
    AND coalesce((SELECT string_agg(a.attname,',' ORDER BY k.ord)
          FROM unnest(t.tgattr::smallint[]) WITH ORDINALITY k(num,ord)
          JOIN pg_catalog.pg_attribute a ON a.attrelid=t.tgrelid AND a.attnum=k.num),'')=g.cols;
  IF n<>8 THEN RAISE EXCEPTION 'Measure trigger relation, scope, events, columns or enabled state differ'; END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_proc p
      WHERE p.oid = to_regprocedure('public.replace_measure_period_allocation(uuid,uuid,jsonb,jsonb,jsonb)')
        AND p.proargnames = ARRAY['p_measure_fund_id','p_period_id','p_allocations','p_off_the_top','p_reserves']::text[]
        AND p.pronargdefaults = 1 AND pg_get_expr(p.proargdefaults,0) = $default$'[]'::jsonb$default$
        AND NOT p.prosecdef AND NOT p.proisstrict AND p.provolatile = 'v' AND p.prorettype = 'jsonb'::regtype
        AND p.prolang = (SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql')
        AND p.proconfig = ARRAY['search_path=public, pg_catalog']::text[]
        AND md5(replace(p.prosrc,E'\r\n',E'\n')) = '3ce5164f6998781fec3f7d9aad25ecea'
        AND has_function_privilege('authenticated',p.oid,'EXECUTE')
        AND has_function_privilege('service_role',p.oid,'EXECUTE')
        AND NOT has_function_privilege('anon',p.oid,'EXECUTE')) <> 1 THEN
    RAISE EXCEPTION 'Allocation procedure signature, security, body or callers differ';
  END IF;
END $check$;
SELECT 'measure installation checks passed' AS result;
