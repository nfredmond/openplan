-- Kit read mode. No result rows. A failed or unknown condition raises division by zero.
-- Version digest covers all sorted versions, including older rows with varying history formats.
WITH expected(sig,args,result,lang,vol,definer,member_exec,service_exec,body_md5) AS (VALUES
    ('reimbursement_request_net(numeric,numeric,numeric)','p_amount,p_retention_amount,p_retention_percent','numeric','sql','i',false,false,true,'0c174f15043c5ab026a6772b18235fff'),
    ('funding_award_closeout_command(uuid,uuid,text,text,date,text)','p_actor,p_award,p_event,p_note,p_calendar_date,p_reopen_spending_status','jsonb','plpgsql','v',false,false,true,'29ce09d0614103be3a81eac026e02186'),
    ('guard_reimbursement_request_terms()','','trigger','plpgsql','v',true,false,false,'021000159ac33f58a1e43771d0a06500'),
    ('guard_financial_closeout_retention()','','trigger','plpgsql','v',true,false,false,'e158df443471282b9ca18ca88fa71d9b'),
    ('reimbursement_workspace_zone(uuid)','p_workspace','text','plpgsql','v',false,false,true,'7119668d3f837ccb7d0f0b7d04013f96'),
    ('check_award_payment_dates(uuid,date)','p_award,p_day','void','plpgsql','v',false,false,true,'fe3536ca9bc83f630370790574bf92a0'),
    ('guard_reimbursement_request_status()','','trigger','plpgsql','v',true,false,false,'4460ae4f67b7ef290541c73ab4924265'),
    ('refuse_linked_record_move()','','trigger','plpgsql','v',true,false,false,'8ba41dd6e1494ccd6601289caec70ffb')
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
),
required(rel,guard,fn,kind) AS (VALUES
    ('billing_invoice_records','reimbursement_request_status_custody','guard_reimbursement_request_status',23),
    ('billing_invoice_records','reimbursement_request_terms_custody','guard_reimbursement_request_terms',31),
    ('funding_awards','funding_award_retention_custody','guard_financial_closeout_retention',23),
    ('projects','linked_record_keeps_workspace','refuse_linked_record_move',19),
    ('project_submittals','submittal_award_scope','check_submittal_award_scope',23),
    ('projects','submittal_award_scope','check_submittal_award_scope',19),
    ('funding_awards','submittal_award_scope','check_submittal_award_scope',19)
), ready AS (
  SELECT count(*)=478 AND max(version)='20261229050000'
    AND md5(string_agg(version,',' ORDER BY version COLLATE "C"))='f0cdc9e7c74d696e6bbfed7362d30bfa'
    AND current_setting('transaction_read_only')='on'
    AND has_schema_privilege('public','CREATE')
    AND NOT EXISTS (SELECT FROM bad_functions)
    AND has_function_privilege('authenticated',to_regprocedure('public.workspace_member_can_write(uuid)'),'EXECUTE')
    AND has_function_privilege('authenticated',to_regprocedure('public.can_read_engagement_report(uuid)'),'EXECUTE')
    AND EXISTS (SELECT FROM pg_catalog.pg_class WHERE oid=to_regclass('public.active_project_submittals')
      AND relkind='v' AND reloptions @> ARRAY['security_invoker=true']
      AND has_table_privilege('authenticated',oid,'SELECT'))
    AND NOT EXISTS (SELECT FROM unnest(ARRAY[
    'billing_invoice_records','contract_actual_versions','funding_awards',
    'kb_documents','measure_claims','measure_fund_periods',
    'measure_recipients','programs','project_milestones',
    'project_spend_entries','project_submittals','projects',
    'report_artifacts','reports','rtp_cycles',
    'rtp_extraction_candidates','rtp_extraction_runs','rtp_performance_measures',
    'work_program_actual_versions','work_program_reimbursement_claims','work_program_reimbursement_sources',
    'workspace_members','workspaces'
    ]) r(rel) LEFT JOIN pg_catalog.pg_class c ON c.oid=to_regclass('public.'||r.rel)
      WHERE c.oid IS NULL OR c.relkind<>'r' OR NOT c.relrowsecurity)
    -- PL/pgSQL can defer resolution of referenced columns until a user's first save.
    AND NOT EXISTS (SELECT FROM (VALUES
      ('workspaces','time_zone'), ('workspace_members','workspace_id,user_id,role'),
      ('project_submittals','handoff_origin_revision_id,status,submitted_at,review_cycle,notes,updated_at'),
      ('report_artifacts','report_id,artifact_kind,generated_at,storage_path,metadata_json'),
      ('measure_claims','workspace_id,retention_amount,retention_percent,paid_on'),
      ('rtp_cycles','status,workspace_id,geography_label,updated_at'),
      ('rtp_performance_measures','measure_key,extraction_candidate_id,rtp_cycle_id,unit'),
      ('rtp_extraction_candidates','accepted_row_id,quote_verified,proposed_json'),
      ('rtp_extraction_runs','workspace_id,rtp_cycle_id,kb_document_id'),
      ('project_spend_entries','project_id,amount,entry_date,vendor_label'),
      ('work_program_reimbursement_sources','claim_id,source_identity'),
      ('funding_awards','current_handoff_revision_id,awarded_amount,closure_basis,currency_code'),
      ('billing_invoice_records','status,amount,retention_percent,retention_amount,paid_date,invoice_date,currency_code,award_handoff_revision_id,handoff_applicable_revision_id,over_ceiling_history')
    ) e(rel,cols) CROSS JOIN LATERAL unnest(string_to_array(e.cols,',')) u(col)
      WHERE NOT EXISTS (SELECT FROM pg_catalog.pg_attribute
        WHERE attrelid=to_regclass('public.'||e.rel) AND attname=u.col AND NOT attisdropped))
    AND NOT EXISTS (SELECT FROM required e WHERE NOT EXISTS (
      SELECT FROM pg_catalog.pg_trigger t WHERE t.tgrelid=to_regclass('public.'||e.rel)
        AND t.tgname=e.guard AND t.tgenabled='O' AND t.tgtype=e.kind
        AND t.tgfoid=to_regprocedure('public.'||e.fn||'()')))
    -- Refuse a partial or conflicting installation, including unexpected overloads.
    AND NOT EXISTS (SELECT FROM pg_catalog.pg_proc WHERE pronamespace='public'::regnamespace AND proname IN (
    'record_writer','record_money','record_day',
    'require_active_submittal_outcome','record_submittal_step','remove_deleted_report_deliveries',
    'report_delivery_identity','record_report_delivery','record_measure_retention_payment',
    'close_plan_performance','record_measure_observation','work_program_claimed_entries',
    'set_request_costs','guard_request_costs','guard_claimed_project',
    'guard_claimed_spend','guard_work_program_cost_source','read_request_costs',
    'request_receipt_history','request_receipt_totals','record_request_receipts',
    'guard_request_receipts','apply_funding_award_closeout','reviewed_funding_award_closeout',
    'record_award_contribution','check_schedule_content','save_program_schedule',
    'read_program_schedule'))
    AND NOT EXISTS (SELECT FROM pg_catalog.pg_class WHERE relnamespace='public'::regnamespace AND relname IN (
    'submittal_steps','report_deliveries','measure_retention_payments',
    'measure_observations','request_cost_links','request_receipts',
    'award_contributions','program_schedule_editions','rtp_measure_results',
    'request_cost_links_sequence_seq','submittal_steps_document','report_deliveries_history',
    'measure_retention_payments_workspace','measure_observations_key','measure_observations_cycle',
    'request_cost_links_spend','award_contributions_workspace','program_schedule_workspace'))
    AND NOT EXISTS (SELECT FROM pg_catalog.pg_attribute WHERE attrelid=to_regclass('public.rtp_cycles')
      AND NOT attisdropped AND attname IN ('performance_closed_at','performance_snapshot'))
    AND NOT EXISTS (SELECT FROM (VALUES
    ('project_submittals','active_submittal_outcome'),
    ('reports','report_deliveries_keep_report'),
    ('reports','remove_deleted_report_deliveries'),
    ('rtp_cycles','close_plan_performance'),
    ('billing_invoice_records','request_costs_guard'),
    ('projects','claimed_project_guard'),
    ('project_spend_entries','claimed_spend_guard'),
    ('work_program_reimbursement_sources','work_program_cost_source_guard'),
    ('billing_invoice_records','request_receipts_guard'),
    ('programs','scheduled_program_keeps_workspace')
    ) e(rel,guard) JOIN pg_catalog.pg_trigger t ON t.tgrelid=to_regclass('public.'||e.rel) AND t.tgname=e.guard)
    AS ok
  FROM supabase_migrations.schema_migrations
)
SELECT FROM ready WHERE 1 / coalesce(ok,false)::integer <> 1;
