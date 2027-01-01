-- One kit postcheck, after all nine history inserts and the catalog comparison.
DO $checks$
DECLARE
  helper text;
  bad_relation text;
BEGIN
  IF (SELECT count(*)=487 AND max(version)='20261230000900'
      AND md5(string_agg(version,',' ORDER BY version COLLATE "C"))='a57b56150b35f075e200b47378c49779'
      AND array_agg(name::text ORDER BY version) FILTER (WHERE version>'20261229050000')
          IS NOT DISTINCT FROM ARRAY[
    'record_helpers','submittal_steps','report_deliveries',
    'measure_retention_payments','measure_observations','request_cost_links',
    'request_receipts','award_contributions','program_schedule_editions']
      FROM supabase_migrations.schema_migrations) IS NOT TRUE
  THEN RAISE EXCEPTION 'Migration history check failed'; END IF;

  -- The builder already hashed all names and statements. Compare its maps without rereading SQL.
  IF to_regclass('pg_temp.openplan_before') IS NOT NULL THEN
    IF (SELECT count(*) FROM pg_temp.openplan_before b JOIN pg_temp.openplan_after a USING (k)
        WHERE b.k LIKE 'hist:%' AND b.h=a.h)<>478
    THEN RAISE EXCEPTION 'Prior history changed'; END IF;
  END IF;

  -- Check ownership and linkage without advancing or resetting the history counter.
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_class t
    JOIN pg_catalog.pg_attribute a ON a.attrelid=t.oid
      AND a.attname='sequence' AND a.attnum>0 AND NOT a.attisdropped
      AND a.atttypid='bigint'::regtype AND a.attidentity='a'
    JOIN pg_catalog.pg_depend d ON d.refclassid='pg_class'::regclass
      AND d.refobjid=t.oid AND d.refobjsubid=a.attnum AND d.deptype='i'
      AND d.classid='pg_class'::regclass AND d.objsubid=0
    JOIN pg_catalog.pg_class s ON s.oid=d.objid AND s.relkind='S'
    JOIN pg_catalog.pg_proc writer ON writer.oid=to_regprocedure(
      'public.set_request_costs(uuid,timestamptz,uuid,jsonb)')
    WHERE t.oid=to_regclass('public.request_cost_links') AND t.relkind='r'
      AND s.oid=to_regclass('public.request_cost_links_sequence_seq')
      AND s.oid=pg_get_serial_sequence('public.request_cost_links','sequence')::regclass
      AND current_user='postgres' AND t.relowner='postgres'::regrole
      AND s.relowner=t.relowner AND writer.proowner=t.relowner AND writer.prosecdef
      -- Superuser access alone does not prove that the owner retained its grants.
      AND (SELECT bool_and(p.grantee=s.relowner AND NOT p.is_grantable)
             AND array_agg(p.privilege_type ORDER BY p.privilege_type COLLATE "C")
                 =ARRAY['SELECT','UPDATE','USAGE']
           FROM aclexplode(coalesce(s.relacl,acldefault('s',s.relowner))) p)
      AND has_sequence_privilege(s.relowner,s.oid,'USAGE')
      AND has_sequence_privilege(s.relowner,s.oid,'SELECT')
      AND has_sequence_privilege(s.relowner,s.oid,'UPDATE')
      AND NOT EXISTS (
        SELECT FROM (VALUES ('anon'),('authenticated'),('service_role')) roles(role_name)
        WHERE has_sequence_privilege(role_name::name,s.oid,'USAGE,SELECT,UPDATE') IS NOT FALSE)
  ) THEN RAISE EXCEPTION 'Request cost sequence check failed'; END IF;

  -- Pin the receipt gate in both close-out paths and all helper, reader and writer bodies.
  IF EXISTS (
WITH expected(sig,args,result,lang,vol,definer,member_exec,service_exec,body_md5) AS (VALUES
    ('record_writer(uuid,boolean)','p_workspace,p_finance','date','plpgsql','v',true,false,false,'149a2c35d3f7cb2eb8005cf5eaebbabd'),
    ('record_money(text)','p','numeric','plpgsql','i',false,false,false,'4b86282416a717e025d64dea1d52a6d0'),
    ('record_day(text,date)','p,p_today','date','plpgsql','i',false,false,false,'21a8d1b730e8b7a412cbb020766d9f43'),
    ('require_active_submittal_outcome()','','trigger','plpgsql','v',false,false,false,'cc6c0ba8a0e1836fe195a8770cfd2a9f'),
    ('record_submittal_step(uuid,uuid,timestamptz,uuid,jsonb)','p_project,p_submittal,p_seen,p_request,p_entry','timestamptz','plpgsql','v',true,true,false,'854009f3f5ce439020b82bc7d6df9f4f'),
    ('remove_deleted_report_deliveries()','','trigger','plpgsql','v',true,false,false,'08b106dafa4a71c4af91169f865d6c75'),
    ('report_delivery_identity(public.report_artifacts)','','jsonb','sql','s',false,true,false,'890e1bc0c2a92f58d46efd9cc8b60902'),
    ('record_report_delivery(uuid,uuid,uuid,jsonb)','p_report,p_artifact,p_request,p_entry','uuid','plpgsql','v',true,true,false,'45c5f9b904542bb7a7c2f3012ba96c7d'),
    ('record_measure_retention_payment(uuid,uuid,jsonb)','p_claim,p_request,p_entry','uuid','plpgsql','v',true,true,false,'87d76ef64d2517ea7c14b952ec64cf54'),
    ('close_plan_performance()','','trigger','plpgsql','v',false,false,false,'7009d16115c5033f81d73ddcefe0dc7b'),
    ('record_measure_observation(uuid,uuid,uuid,uuid,jsonb)','p_workspace,p_cycle,p_measure,p_request,p_entry','uuid','plpgsql','v',true,true,false,'79b794c258871ed16c46e3b94fd28277'),
    ('work_program_claimed_entries(uuid[])','p_claims,claim_id,entry_id','record','sql','s',false,true,false,'8f7ea4b7dd7b2d01654dd1610c2d191f'),
    ('set_request_costs(uuid,timestamptz,uuid,jsonb)','p_invoice,p_seen,p_request,p_entry','timestamptz','plpgsql','v',true,true,false,'917cd559d4b63363d95df375f3fd165f'),
    ('guard_request_costs()','','trigger','plpgsql','v',true,false,false,'a2201bc51fbecba33d40afcd33abcf40'),
    ('guard_claimed_project()','','trigger','plpgsql','v',true,false,false,'1eb5da315601268af9ccfaa0b9309bad'),
    ('guard_claimed_spend()','','trigger','plpgsql','v',true,false,false,'6bedddb8b3ddfa0f49662838eedf7fcd'),
    ('guard_work_program_cost_source()','','trigger','plpgsql','v',true,false,false,'ea0237e5557c27e391c4290015628380'),
    ('read_request_costs(uuid[],boolean)','p_invoices,p_picker','jsonb','sql','s',false,true,false,'db068576b0d29edea4cbbb3002f2ddf9'),
    ('request_receipt_history(public.billing_invoice_records)','','jsonb','sql','s',false,true,true,'e5f0e3925dd6fa09e1b0b48895885648'),
    ('request_receipt_totals(uuid)','p_invoice,payments,paid,disallowed,last_day,released,release_cut','record','sql','s',true,false,true,'d6c1b2776ad7bf7da22034afb56f4998'),
    ('record_request_receipts(uuid,timestamptz,uuid,jsonb)','p_invoice,p_seen,p_request,p_entry','timestamptz','plpgsql','v',true,false,false,'8da6efc38dd4e941dbde95e7c0df010c'),
    ('guard_request_receipts()','','trigger','plpgsql','v',true,false,false,'afd7b68cc4a45b6691a647cf84929e02'),
    ('guard_reimbursement_request_status()','','trigger','plpgsql','v',true,false,false,'221d032623727f34cd0ddb41cd5d0fb1'),
    ('guard_reimbursement_request_terms()','','trigger','plpgsql','v',true,false,false,'429fee3a00795bb29478593f2db01da4'),
    ('apply_funding_award_closeout(uuid,uuid,text,text,date,text,numeric,numeric)','p_actor,p_award,p_event,p_note,p_calendar_date,p_reopen_spending_status,p_paid,p_ceiling','jsonb','plpgsql','v',false,false,true,'513b3cdbccb2e38863016346a7509416'),
    ('funding_award_closeout_command(uuid,uuid,text,text,date,text)','p_actor,p_award,p_event,p_note,p_calendar_date,p_reopen_spending_status','jsonb','sql','v',false,false,true,'a518dff18e56bff06b162eca80bc738a'),
    ('reviewed_funding_award_closeout(uuid,uuid,text,text,date,numeric,numeric)','p_actor,p_award,p_event,p_note,p_calendar_date,p_paid,p_ceiling','jsonb','plpgsql','v',false,false,true,'69a87631e51ab44b976b2ab8136229ef'),
    ('guard_financial_closeout_retention()','','trigger','plpgsql','v',true,false,false,'d91d5cea6822fc20b12ac895fc6d8868'),
    ('record_award_contribution(uuid,uuid,jsonb)','p_award,p_request,p_entry','uuid','plpgsql','v',true,true,false,'7b30521c5dc24c5c4a27521c9cf53446'),
    ('check_schedule_content(uuid,jsonb)','p_workspace,c','void','plpgsql','v',true,false,false,'58a68b1d7c203905fea55a9e5f29f164'),
    ('save_program_schedule(uuid,uuid,integer,uuid,jsonb)','p_program,p_workspace,p_expected,p_request,p_entry','integer','plpgsql','v',true,true,false,'c5d64c484e1519d44cabf63630ad0053'),
    ('read_program_schedule(uuid,uuid,integer)','p_program,p_workspace,p_revision','jsonb','sql','s',false,true,false,'59319d7158f5059aa7592db6dc26b5a9')
), bad_functions AS (
  SELECT FROM expected e
  LEFT JOIN pg_catalog.pg_proc p ON p.pronamespace='public'::regnamespace
    AND p.proname=split_part(e.sig,'(',1)
  WHERE p.oid IS NULL OR p.oid IS DISTINCT FROM to_regprocedure('public.'||e.sig)
    OR p.proowner<>current_user::regrole OR p.prokind<>'f' OR p.proisstrict OR p.proleakproof
    OR p.prolang<>(SELECT oid FROM pg_catalog.pg_language WHERE lanname=e.lang)
    OR p.provolatile::text<>e.vol OR p.prosecdef<>e.definer
    OR p.prorettype<>to_regtype(e.result) OR p.proretset<>(e.result='record')
    OR coalesce(array_to_string(p.proargnames,','),'')<>e.args
    OR pg_get_expr(p.proargdefaults,0) IS DISTINCT FROM CASE p.proname
         WHEN 'funding_award_closeout_command' THEN 'NULL::text'
         WHEN 'read_program_schedule' THEN 'NULL::integer' END
    OR p.proconfig[1] IS DISTINCT FROM 'search_path=""'
    OR cardinality(p.proconfig)<>CASE WHEN p.proname='report_delivery_identity' THEN 2 ELSE 1 END
    OR (p.proname='report_delivery_identity' AND lower(p.proconfig[2]) IS DISTINCT FROM 'timezone=utc')
    OR md5(replace(p.prosrc,E'\r\n',E'\n'))<>e.body_md5
    OR has_function_privilege('anon',p.oid,'EXECUTE')
    OR has_function_privilege('authenticated',p.oid,'EXECUTE')<>e.member_exec
    OR has_function_privilege('service_role',p.oid,'EXECUTE')<>e.service_exec
    OR EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE a.is_grantable OR NOT (a.grantee=p.proowner
        OR (e.member_exec AND a.grantee='authenticated'::regrole)
        OR (e.service_exec AND a.grantee='service_role'::regrole)))
)
SELECT FROM bad_functions)
  THEN RAISE EXCEPTION 'Function or permission check failed'; END IF;

  -- The definers run as postgres. Check only helpers they call directly.
  FOREACH helper IN ARRAY ARRAY[
    'auth.uid()', 'public.record_writer(uuid,boolean)', 'public.record_money(text)',
    'public.record_day(text,date)', 'public.check_schedule_content(uuid,jsonb)',
    'public.report_delivery_identity(public.report_artifacts)', 'public.can_read_engagement_report(uuid)',
    'public.work_program_claimed_entries(uuid[])', 'public.request_receipt_totals(uuid)',
    'public.reimbursement_workspace_zone(uuid)', 'public.reimbursement_request_net(numeric,numeric,numeric)'
  ] LOOP
    IF has_function_privilege(current_user,to_regprocedure(helper),'EXECUTE') IS NOT TRUE
    THEN RAISE EXCEPTION 'Record owner cannot execute %', helper; END IF;
  END LOOP;

  -- tgtype combines row level, timing and events. Keep UPDATE OF order and move arguments.
  IF EXISTS (
    SELECT FROM (VALUES
    ('billing_invoice_records','reimbursement_request_status_custody','guard_reimbursement_request_status',23,'',false,''),
    ('billing_invoice_records','reimbursement_request_terms_custody','guard_reimbursement_request_terms',31,'',false,''),
    ('funding_awards','funding_award_retention_custody','guard_financial_closeout_retention',23,'',false,''),
    ('project_submittals','active_submittal_outcome','require_active_submittal_outcome',19,'status,submitted_at,review_cycle,notes',true,''),
    ('reports','report_deliveries_keep_report','refuse_linked_record_move',19,'id,workspace_id',true,'workspace_id,report_deliveries.report_id'),
    ('reports','remove_deleted_report_deliveries','remove_deleted_report_deliveries',9,'',false,''),
    ('rtp_cycles','close_plan_performance','close_plan_performance',23,'status,id,workspace_id,performance_closed_at,performance_snapshot',false,''),
    ('billing_invoice_records','request_costs_guard','guard_request_costs',19,'status,project_id,workspace_id,amount,award_handoff_revision_id,handoff_applicable_revision_id,currency_code',false,''),
    ('projects','claimed_project_guard','guard_claimed_project',17,'id,workspace_id',true,''),
    ('project_spend_entries','claimed_spend_guard','guard_claimed_spend',27,'id,project_id,amount',false,''),
    ('work_program_reimbursement_sources','work_program_cost_source_guard','guard_work_program_cost_source',7,'',false,''),
    ('billing_invoice_records','request_receipts_guard','guard_request_receipts',19,'status,paid_date,invoice_date,workspace_id,currency_code,award_handoff_revision_id,handoff_applicable_revision_id',false,''),
    ('programs','scheduled_program_keeps_workspace','refuse_linked_record_move',19,'id,workspace_id',false,'workspace_id,program_schedule_editions.program_id')
    ) e(rel,guard,fn,kind,cols,conditional,args)
    WHERE NOT EXISTS (SELECT FROM pg_catalog.pg_trigger t
      WHERE t.tgrelid=to_regclass('public.'||e.rel) AND t.tgname=e.guard
        AND t.tgfoid=to_regprocedure('public.'||e.fn||'()') AND t.tgenabled='O'
        AND NOT t.tgisinternal AND t.tgtype=e.kind AND (t.tgqual IS NOT NULL)=e.conditional
        AND t.tgargs=CASE WHEN e.args='' THEN ''::bytea ELSE
          convert_to(split_part(e.args,',',1),'UTF8')||decode('00','hex')||
          convert_to(split_part(e.args,',',2),'UTF8')||decode('00','hex') END
        AND ARRAY(SELECT a.attname::text FROM unnest(t.tgattr) WITH ORDINALITY u(num,i)
          JOIN pg_catalog.pg_attribute a ON a.attrelid=t.tgrelid AND a.attnum=u.num
          ORDER BY u.i)=string_to_array(e.cols,',')))
  THEN RAISE EXCEPTION 'Custody trigger check failed'; END IF;

  -- API roles can only read. Definers append to tables and remove deliveries on report deletion.
  SELECT e.rel INTO bad_relation
    FROM (VALUES
    ('submittal_steps','%project_submittals%submittal_id%'),
    ('report_deliveries','%workspace_member_can_write%report_artifacts%reports%report_delivery_identity%file_identity%'),
    ('measure_retention_payments','%measure_claims%claim_id%'),
    ('measure_observations','%workspace_members%user_id%uid()%'),
    ('request_cost_links','%billing_invoice_records%workspace_members%invoice_id%uid()%'),
    ('request_receipts','%billing_invoice_records%invoice_id%'),
    ('award_contributions','%funding_awards%award_id%workspace_id%'),
    ('program_schedule_editions','%programs%program_id%workspace_id%'),
    ('rtp_measure_results',NULL)
    ) e(rel,scope)
    LEFT JOIN pg_catalog.pg_class c ON c.oid=to_regclass('public.'||e.rel)
    WHERE c.oid IS NULL OR c.relowner<>current_user::regrole
      OR NOT has_table_privilege('authenticated',c.oid,'SELECT')
      OR NOT has_table_privilege('service_role',c.oid,'SELECT')
      OR has_table_privilege('anon',c.oid,'SELECT')
      OR EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r(role_name)
        WHERE has_table_privilege(r.role_name::name,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))
      OR EXISTS (SELECT FROM pg_catalog.pg_attribute WHERE attrelid=c.oid AND attacl IS NOT NULL)
      OR EXISTS (SELECT FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
        WHERE a.grantee<>c.relowner AND (a.is_grantable OR a.privilege_type<>'SELECT'
          OR a.grantee NOT IN ('authenticated'::regrole,'service_role'::regrole)))
      OR CASE WHEN e.scope IS NULL THEN c.relkind<>'v'
        OR NOT coalesce(c.reloptions @> ARRAY['security_invoker=true'],false)
        OR lower(pg_get_viewdef(c.oid)) NOT LIKE '%in_document%in_editor%performance_snapshot%union all%jsonb_to_recordset%performance_closed_at%measure_observations%workspace_id%result_id%'
      ELSE c.relkind<>'r' OR NOT c.relrowsecurity OR c.relforcerowsecurity
        OR NOT has_table_privilege(c.relowner,c.oid,'SELECT')
        OR NOT has_table_privilege(c.relowner,c.oid,'INSERT')
        OR (e.rel='report_deliveries' AND NOT has_table_privilege(c.relowner,c.oid,'DELETE'))
        OR (SELECT count(*) FROM pg_catalog.pg_policy WHERE polrelid=c.oid)<>1
        OR NOT EXISTS (SELECT FROM pg_catalog.pg_policy p WHERE p.polrelid=c.oid
          AND p.polname=e.rel||'_read' AND p.polcmd='r' AND p.polpermissive
          AND p.polroles=ARRAY['authenticated'::regrole::oid]
          AND lower(pg_get_expr(p.polqual,c.oid)) LIKE e.scope
          AND lower(pg_get_expr(p.polqual,c.oid)) NOT LIKE '% or %')
      END;
  IF FOUND THEN RAISE EXCEPTION 'Record access check failed for %', bad_relation; END IF;

  -- Compare complete key sets. In particular, no account or file deletion may erase history.
  IF EXISTS (
    WITH records(rel,request_key,correctable) AS (VALUES
      ('submittal_steps','submittal_id,request_id',true),
      ('report_deliveries','artifact_id,request_id',true),
      ('measure_retention_payments','claim_id,request_id',true),
      ('measure_observations','workspace_id,request_id',true),
      ('request_cost_links','invoice_id,request_id,line',false),
      ('request_receipts','invoice_id,request_id,line',true),
      ('award_contributions','award_id,request_id',true),
      ('program_schedule_editions','program_id,workspace_id,request_id',false)
    ), wanted(rel,kind,cols,parent,target,del) AS (
      SELECT rel,'p','id','','','' FROM records
      UNION ALL SELECT rel,'u',request_key,'','','' FROM records
      UNION ALL SELECT rel,'u','corrects','','','' FROM records WHERE correctable
      UNION ALL SELECT rel,'f','corrects',rel,'id','a' FROM records WHERE correctable
      UNION ALL VALUES
      ('program_schedule_editions','u','program_id,workspace_id,revision','','',''),
      ('submittal_steps','f','submittal_id','project_submittals','id','c'),
      ('submittal_steps','f','document_id','kb_documents','id','n'),
      ('measure_retention_payments','f','claim_id,workspace_id','measure_claims','id,workspace_id','c'),
      ('measure_observations','f','workspace_id','workspaces','id','c'),
      ('measure_observations','f','rtp_cycle_id','rtp_cycles','id','n'),
      ('request_cost_links','f','invoice_id','billing_invoice_records','id','c'),
      ('request_receipts','f','invoice_id','billing_invoice_records','id','c'),
      ('award_contributions','f','award_id','funding_awards','id','c'),
      ('program_schedule_editions','f','program_id','programs','id','a'),
      ('program_schedule_editions','f','workspace_id','workspaces','id','c')
    ), actual AS (
      SELECT r.rel,k.contype::text,
        (SELECT string_agg(a.attname,',' ORDER BY u.i) FROM unnest(k.conkey) WITH ORDINALITY u(num,i)
         JOIN pg_catalog.pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=u.num),
        coalesce(p.relname::text,''),
        coalesce((SELECT string_agg(a.attname,',' ORDER BY u.i) FROM unnest(k.confkey) WITH ORDINALITY u(num,i)
         JOIN pg_catalog.pg_attribute a ON a.attrelid=k.confrelid AND a.attnum=u.num),''),
        CASE WHEN k.contype='f' THEN k.confdeltype::text ELSE '' END
      FROM records r JOIN pg_catalog.pg_constraint k ON k.conrelid=to_regclass('public.'||r.rel)
      LEFT JOIN pg_catalog.pg_class p ON p.oid=k.confrelid AND p.relnamespace='public'::regnamespace
      WHERE k.contype IN ('p','u','f') AND k.convalidated AND NOT k.condeferrable
        AND (k.contype<>'f' OR k.confupdtype='a')
    )
    (TABLE wanted EXCEPT ALL TABLE actual) UNION ALL (TABLE actual EXCEPT ALL TABLE wanted)
    UNION ALL SELECT rel,'','','','','' FROM records r WHERE
      (SELECT count(*) FROM pg_catalog.pg_attribute WHERE attrelid=to_regclass('public.'||r.rel)
        AND NOT attisdropped AND attnotnull AND attname IN ('request_id','request_hash','recorded_by','recorded_at'))<>4
      OR EXISTS (SELECT FROM pg_catalog.pg_constraint k WHERE k.conrelid=to_regclass('public.'||r.rel)
        AND (NOT k.convalidated OR k.condeferrable OR (k.contype='f' AND k.confupdtype<>'a')))
  ) THEN RAISE EXCEPTION 'Record key check failed'; END IF;

  -- New ledgers start empty. Do not count or return existing agency records.
  IF EXISTS (SELECT FROM public.submittal_steps) OR
     EXISTS (SELECT FROM public.report_deliveries) OR
     EXISTS (SELECT FROM public.measure_retention_payments) OR
     EXISTS (SELECT FROM public.measure_observations) OR
     EXISTS (SELECT FROM public.request_cost_links) OR
     EXISTS (SELECT FROM public.request_receipts) OR
     EXISTS (SELECT FROM public.award_contributions) OR
     EXISTS (SELECT FROM public.program_schedule_editions)
  THEN RAISE EXCEPTION 'Unexpected initial records'; END IF;

  IF (SELECT count(*) FROM pg_catalog.pg_attribute
      WHERE attrelid=to_regclass('public.rtp_cycles') AND NOT attisdropped
        AND NOT attnotnull AND NOT atthasdef AND NOT atthasmissing
        AND ((attname='performance_snapshot' AND atttypid='jsonb'::regtype)
          OR (attname='performance_closed_at' AND atttypid='timestamptz'::regtype)))<>2
    OR EXISTS (SELECT FROM public.rtp_cycles
      WHERE performance_closed_at IS NOT NULL OR performance_snapshot IS NOT NULL)
  THEN RAISE EXCEPTION 'Plan custody check failed'; END IF;
END
$checks$;
