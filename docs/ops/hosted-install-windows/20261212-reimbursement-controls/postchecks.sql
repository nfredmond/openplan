-- Only DO and SELECT, called by build_install inside dry run/install.
-- History is 459 here. Failure aborts the transaction, leaving 458.
DO $check$
DECLARE n bigint;
BEGIN
 IF (SELECT count(*) FROM supabase_migrations.schema_migrations)<>459
    OR (SELECT max(version) FROM supabase_migrations.schema_migrations) IS DISTINCT FROM '20261212022752'
    OR NOT EXISTS(SELECT FROM supabase_migrations.schema_migrations
                  WHERE version='20261212022752' AND name='reimbursement_retention_and_ceiling') THEN
  RAISE EXCEPTION 'finance post-check: expected 459 through reimbursement_retention_and_ceiling';
 END IF;
 SELECT count(*) INTO n FROM pg_catalog.pg_attribute a
 LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
 WHERE a.attrelid='public.billing_invoice_records'::regclass AND NOT a.attisdropped
   AND ((a.attname='over_ceiling_note' AND a.atttypid='text'::regtype AND NOT a.attnotnull AND d.oid IS NULL)
     OR (a.attname='over_ceiling_input' AND a.atttypid='jsonb'::regtype AND NOT a.attnotnull AND d.oid IS NULL)
     OR (a.attname='over_ceiling_history' AND a.atttypid='jsonb'::regtype AND a.attnotnull
         AND pg_catalog.pg_get_expr(d.adbin,d.adrelid)=$default$'[]'::jsonb$default$));
 IF n<>3 THEN RAISE EXCEPTION 'finance post-check: columns/default differ'; END IF;
 IF EXISTS(SELECT FROM public.billing_invoice_records WHERE over_ceiling_note IS NOT NULL
           OR over_ceiling_input IS NOT NULL OR over_ceiling_history IS DISTINCT FROM '[]'::jsonb) THEN
  RAISE EXCEPTION 'finance post-check: migration populated new review data';
 END IF;
 IF NOT EXISTS(SELECT FROM pg_catalog.pg_constraint c
               WHERE c.conrelid='public.billing_invoice_records'::regclass
                 AND c.conname='reimbursement_explanation_consumed' AND c.contype='c' AND c.convalidated
                 AND pg_catalog.pg_get_constraintdef(c.oid) LIKE '%over_ceiling_input IS NULL%') THEN
  RAISE EXCEPTION 'finance post-check: consumed-input CHECK missing or different';
 END IF;

 -- Exact source-body hashes after CRLF normalization. These include every
 -- gross-sum, isolation, input-review, event and retention condition.
 SELECT count(*) INTO n FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace ns ON ns.oid=p.pronamespace
 JOIN (VALUES
   ('guard_reimbursement_request_terms','021000159ac33f58a1e43771d0a06500'),
   ('guard_financial_closeout_retention','e158df443471282b9ca18ca88fa71d9b')
 ) expected(name,body_md5) ON p.proname=expected.name
 WHERE ns.nspname='public' AND p.pronargs=0 AND p.prorettype='trigger'::regtype
   AND p.prosecdef AND p.provolatile='v' AND NOT p.proisstrict
   AND p.prolang=(SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql')
   AND p.proconfig=ARRAY['search_path=""']::text[]
   AND md5(replace(p.prosrc,E'\r\n',E'\n'))=expected.body_md5;
 IF n<>2 THEN RAISE EXCEPTION 'finance post-check: guard body, language, security or settings differ'; END IF;
 IF EXISTS(SELECT FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace ns ON ns.oid=p.pronamespace,
           LATERAL pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) acl
           WHERE ns.nspname='public' AND p.proname IN ('guard_reimbursement_request_terms','guard_financial_closeout_retention')
             AND acl.privilege_type='EXECUTE'
             AND (acl.grantee=0 OR acl.grantee IN (SELECT oid FROM pg_catalog.pg_roles
                                                 WHERE rolname IN ('anon','authenticated','service_role')))) THEN
  RAISE EXCEPTION 'finance post-check: guard executable by a Data API role or PUBLIC';
 END IF;
 SELECT count(*) INTO n FROM pg_catalog.pg_trigger t JOIN (VALUES
  ('public.billing_invoice_records'::regclass,'reimbursement_request_terms_custody',31,'public.guard_reimbursement_request_terms()'),
  ('public.funding_awards'::regclass,'funding_award_retention_custody',23,'public.guard_financial_closeout_retention()')
 ) expected(rel,name,kind,fn) ON t.tgrelid=expected.rel AND t.tgname=expected.name
 WHERE NOT t.tgisinternal AND t.tgenabled='O' AND t.tgtype=expected.kind AND t.tgfoid=to_regprocedure(expected.fn)
   AND t.tgnargs=0 AND t.tgattr=''::int2vector AND t.tgqual IS NULL;
 IF n<>2 THEN RAISE EXCEPTION 'finance post-check: trigger relation, events, function or enabled state differ'; END IF;
 IF EXISTS(SELECT FROM (VALUES ('anon'),('authenticated'),('service_role')) r(name)
           CROSS JOIN (VALUES ('public.guard_reimbursement_request_terms()'),('public.guard_financial_closeout_retention()')) f(signature)
           WHERE pg_catalog.has_function_privilege(r.name,f.signature,'EXECUTE')) THEN
  RAISE EXCEPTION 'finance post-check: guard EXECUTE is inherited by an API role';
 END IF;
 SELECT count(*) INTO n FROM pg_catalog.pg_trigger t JOIN (VALUES
  ('public.billing_invoice_records'::regclass,'aaa_handoff_statement',30,'public.handoff_statement_lock()'),
  ('public.funding_awards'::regclass,'aaa_handoff_statement',30,'public.handoff_statement_lock()'),
  ('public.billing_invoice_records'::regclass,'handoff_invoice_guard',31,'public.guard_handoff_invoice()'),
  ('public.billing_invoice_records'::regclass,'reimbursement_request_status_custody',23,'public.guard_reimbursement_request_status()'),
  ('public.funding_awards'::regclass,'funding_award_closure_custody',23,'public.guard_funding_award_closure()'),
  ('public.funding_awards'::regclass,'handoff_award_guard',31,'public.guard_handoff_award()')
 ) prior(rel,name,kind,fn) ON t.tgrelid=prior.rel AND t.tgname=prior.name
 WHERE NOT t.tgisinternal AND t.tgenabled='O' AND t.tgtype=prior.kind AND t.tgfoid=to_regprocedure(prior.fn);
 IF n<>6 THEN RAISE EXCEPTION 'finance post-check: prior lock or custody trigger differs'; END IF;
 IF NOT pg_catalog.has_function_privilege('service_role','public.funding_award_closeout_command(uuid,uuid,text,text,date,text)','EXECUTE')
    OR pg_catalog.has_function_privilege('authenticated','public.funding_award_closeout_command(uuid,uuid,text,text,date,text)','EXECUTE')
    OR pg_catalog.has_function_privilege('anon','public.funding_award_closeout_command(uuid,uuid,text,text,date,text)','EXECUTE') THEN
  RAISE EXCEPTION 'finance post-check: existing closeout command privilege changed';
 END IF;
 IF (SELECT count(*) FROM pg_catalog.pg_class WHERE oid IN
      ('public.billing_invoice_records'::regclass,'public.funding_awards'::regclass) AND relrowsecurity)<>2 THEN
  RAISE EXCEPTION 'finance post-check: affected table RLS differs';
 END IF;
END $check$;
SELECT 'finance custody post-checks passed' AS result;
