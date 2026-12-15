-- Kit probe mode only, after 20261215000300 (461 to 462). Rehearse on an
-- isolated copy first. The kit supplies BEGIN and bounded timeouts, replaces
-- final ROLLBACK with its completion exception, and rolls back its one message.
-- No existing business rows, real memberships, uploaded bytes or outgoing
-- actions. All identities are random. Normal triggers remain active throughout.
-- The existing global transaction mutex (713,1) can delay other writers.
-- Keep this one bounded DO statement. Do not add sleeps or network round trips.
-- Static preparation alone establishes no database or physical rollback result.
DO $probe$
DECLARE
  owner_id uuid := gen_random_uuid(); admin_id uuid := gen_random_uuid();
  member_id uuid := gen_random_uuid(); viewer_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid(); actor uuid; close_actor uuid;
  ws uuid; project uuid; opportunity uuid; document uuid; award uuid; request uuid;
  denied_request uuid; revision uuid;
  east_zone text; west_zone text; workspace_zone text; session_zone text;
  anchor timestamptz := clock_timestamp(); day date; bad_day date;
  direction integer; lane integer; delta integer; n integer;
  event text; message text; wanted text; signature text; role_name text;
  result jsonb; terms jsonb; preview jsonb; receipt jsonb;
  request_before jsonb; award_before jsonb; project_before jsonb;
  milestones_before jsonb; receipts_before jsonb;
  stored_award public.funding_awards; milestone public.project_milestones;
  started timestamptz; finished timestamptz;
  phase text := 'setup';
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed'
     OR current_setting('session_replication_role') <> 'origin'
     OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Requires postgres, READ COMMITTED and normal triggers';
  END IF;
  -- Independent calendar oracle: choose different days, both away from midnight.
  -- The 25-hour extreme pair ensures a candidate at every UTC hour. Fail closed
  -- if no pair has a three-minute margin. Never mock or advance the clock.
  SELECT e.z, w.z INTO STRICT east_zone, west_zone
    FROM unnest(ARRAY['Pacific/Kiritimati','Asia/Tokyo','Asia/Dubai']) e(z)
    CROSS JOIN unnest(ARRAY['Pacific/Pago_Pago','America/Los_Angeles','America/New_York']) w(z)
    WHERE (anchor AT TIME ZONE e.z)::date > (anchor AT TIME ZONE w.z)::date
      AND least(extract(epoch FROM (anchor AT TIME ZONE e.z)::time),
        86400-extract(epoch FROM (anchor AT TIME ZONE e.z)::time),
        extract(epoch FROM (anchor AT TIME ZONE w.z)::time),
        86400-extract(epoch FROM (anchor AT TIME ZONE w.z)::time)) > 180
    ORDER BY least(extract(epoch FROM (anchor AT TIME ZONE e.z)::time),
        86400-extract(epoch FROM (anchor AT TIME ZONE e.z)::time),
        extract(epoch FROM (anchor AT TIME ZONE w.z)::time),
        86400-extract(epoch FROM (anchor AT TIME ZONE w.z)::time)) DESC, e.z, w.z
    LIMIT 1;
  INSERT INTO auth.users(id,email) VALUES
    (owner_id,owner_id::text||'@example.test'),(admin_id,admin_id::text||'@example.test'),
    (member_id,member_id::text||'@example.test'),(viewer_id,viewer_id::text||'@example.test'),
    (outsider_id,outsider_id::text||'@example.test');
  EXECUTE 'SET LOCAL ROLE authenticated'; EXECUTE 'RESET ROLE';
  EXECUTE 'SET LOCAL ROLE service_role'; EXECUTE 'RESET ROLE';

  -- ACL metadata only. Runtime client refusals below exercise these boundaries.
  FOREACH signature IN ARRAY ARRAY[
    'public.funding_award_closeout_command(uuid,uuid,text,text,date,text)',
    'public.managed_award_closeout(uuid,uuid,uuid,text,text)',
    'public.managed_award_closeout(uuid,uuid,uuid,text,text,text)',
    'public.reimbursement_workspace_zone(uuid)',
    'public.check_award_payment_dates(uuid,date)'
  ] LOOP
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_function_privilege(role_name,signature,'EXECUTE') THEN
        RAISE EXCEPTION 'Client command grant present';
      END IF;
    END LOOP;
    IF NOT has_function_privilege('service_role',signature,'EXECUTE') THEN
      RAISE EXCEPTION 'Service command grant missing';
    END IF;
  END LOOP;

  FOR direction IN 1..2 LOOP
    workspace_zone := CASE direction WHEN 1 THEN east_zone ELSE west_zone END;
    session_zone := CASE direction WHEN 1 THEN west_zone ELSE east_zone END;
    ws := gen_random_uuid(); project := gen_random_uuid();
    opportunity := gen_random_uuid(); document := gen_random_uuid();
    phase := 'calendar fixtures';
    INSERT INTO public.workspaces(id,name,slug,time_zone,home_country_code)
      VALUES(ws,'SYNTHETIC award calendar',ws::text,workspace_zone,'JP');
    INSERT INTO public.workspace_members(workspace_id,user_id,role) VALUES
      (ws,owner_id,'owner'),(ws,admin_id,'admin'),(ws,member_id,'member'),(ws,viewer_id,'viewer');
    INSERT INTO public.projects(id,workspace_id,name) VALUES(project,ws,'SYNTHETIC award calendar');
    INSERT INTO public.funding_opportunities(id,workspace_id,project_id,title,pursuit_kind)
      VALUES(opportunity,ws,project,'SYNTHETIC notice','grant');
    -- Synthetic object metadata only, never a claim to have uploaded/verified PDF
    -- bytes. The handoff command below establishes the real version relationship.
    INSERT INTO storage.objects(bucket_id,name,metadata)
      VALUES('kb-documents',ws::text||'/'||document::text||'/notice.pdf','{"size":5}');
    INSERT INTO public.kb_documents(id,workspace_id,title,source_kind,content_type,byte_size,checksum,storage_ref,status)
      VALUES(document,ws,'SYNTHETIC notice identity','uploaded_pdf','application/pdf',5,repeat('a',64),
        'storage://kb-documents/'||ws::text||'/'||document::text||'/notice.pdf','stored');

    phase := 'workspace resolver precedence and fallback';
    EXECUTE 'SET LOCAL ROLE service_role';
    IF public.reimbursement_workspace_zone(ws) IS DISTINCT FROM workspace_zone THEN
      RAISE EXCEPTION 'Saved zone did not take precedence over country';
    END IF;
    EXECUTE 'RESET ROLE';
    UPDATE public.workspaces SET time_zone=NULL WHERE id=ws;
    EXECUTE 'SET LOCAL ROLE service_role';
    IF public.reimbursement_workspace_zone(ws) IS DISTINCT FROM 'Asia/Tokyo' THEN
      RAISE EXCEPTION 'Single-zone country fallback differs';
    END IF;
    EXECUTE 'RESET ROLE';
    UPDATE public.workspaces SET home_country_code='US' WHERE id=ws;
    EXECUTE 'SET LOCAL ROLE service_role';
    IF public.reimbursement_workspace_zone(ws) IS DISTINCT FROM 'UTC' THEN
      RAISE EXCEPTION 'Multi-zone country fallback differs';
    END IF;
    EXECUTE 'RESET ROLE';
    UPDATE public.workspaces SET time_zone=workspace_zone,home_country_code='JP' WHERE id=ws;
    PERFORM set_config('TimeZone',session_zone,true);
    day := (clock_timestamp() AT TIME ZONE workspace_zone)::date;
    IF current_date=day OR abs(extract(epoch FROM clock_timestamp()-transaction_timestamp()))>60 THEN
      RAISE EXCEPTION 'Different session day fixture unavailable';
    END IF;

    -- Three request writers retain positive controls. Only current owner/admin
    -- close awards (awards.close). Swap those actors between calendar directions
    -- so each closes ordinary earned, ordinary reconciled and managed earned.
    FOR lane IN 1..3 LOOP
      phase := 'award and version fixtures';
      award := gen_random_uuid(); request := gen_random_uuid(); revision := NULL;
      event := CASE lane WHEN 2 THEN 'reconciled_with_balance' ELSE 'earned_coverage' END;
      close_actor := CASE direction
        WHEN 1 THEN CASE lane WHEN 2 THEN admin_id ELSE owner_id END
        ELSE CASE lane WHEN 2 THEN owner_id ELSE admin_id END END;
      SELECT role::text INTO STRICT role_name FROM public.workspace_members
        WHERE workspace_id=ws AND user_id=close_actor;
      IF role_name IS DISTINCT FROM (CASE WHEN close_actor=owner_id THEN 'owner' ELSE 'admin' END) THEN
        RAISE EXCEPTION 'Closeout authority fixture differs';
      END IF;
      INSERT INTO public.funding_awards(id,workspace_id,project_id,funding_opportunity_id,title,awarded_amount,spending_status)
        VALUES(award,ws,project,CASE WHEN lane=3 THEN opportunity END,
          'SYNTHETIC calendar award',CASE WHEN lane=2 THEN 200 ELSE 100.01 END,'active');
      IF lane=3 THEN
        -- Same terms contract as awardTermsFixture, with one source and no
        -- reporting occurrences. No schedule records are needed for this probe.
        terms := jsonb_build_object(
          'ceiling','100.01','match','0.00',
          'currency',jsonb_build_object('code','USD','minorUnits',2,'source','Synthetic notice currency provision'),
          'issued',true,'issuanceDisposition',jsonb_build_object('state','issued','evidence','Synthetic issued notice','priorRevisionId',NULL),
          'recipient','Synthetic recipient','funder','Synthetic funder','scope','Synthetic scope',
          'differences','Synthetic unchanged scope','commitments','Synthetic unresolved reports',
          'applicability','Unresolved','submissionReceipt','Not recorded','scheduleCoverage','Unresolved',
          'acceptance','not_recorded','acceptanceEvidence','Not recorded','acceptanceSourceId',NULL,
          'authorization',jsonb_build_object('state','not_recorded','amount',NULL,'amountCurrencyCode',NULL,
            'unknownReason','Not recorded','sourceId',NULL,'authority','Unresolved','scope','Unresolved','period','Unresolved','evidence','Not recorded'),
          'effective',true,'effectiveEvidence','Synthetic effective notice','noticeSourceId',document,
          'sources',jsonb_build_array(jsonb_build_object('family','kb_pdf','id',document,'version','Synthetic v1',
            'sourceDate',day::text,'citation','Synthetic page 1')),'invoiceApplicability','[]'::jsonb,'occurrences','[]'::jsonb);
        EXECUTE 'SET LOCAL ROLE service_role';
        preview := public.award_handoff_command(owner_id,award,'preview',
          jsonb_build_object('requestKey',gen_random_uuid(),'opportunityId',opportunity,'terms',terms));
        receipt := public.award_handoff_command(owner_id,award,'apply',preview->'reviewed',preview->>'reviewHash',
          (SELECT jsonb_agg(jsonb_build_object('id',s->>'id','checksum',s->>'checksum','byteSize',s->'byteSize','objectIdentity',s->'objectIdentity'))
            FROM jsonb_array_elements(preview->'reviewed'->'state'->'sources') s));
        revision := (receipt->>'revisionId')::uuid;
        IF revision IS NULL OR NOT EXISTS(SELECT FROM public.funding_awards WHERE id=award
            AND current_handoff_revision_id=revision AND latest_handoff_revision_id=revision AND currency_code='USD') THEN
          RAISE EXCEPTION 'Managed fixture did not retain current terms';
        END IF;
        EXECUTE 'RESET ROLE';
      END IF;

      phase := 'authorized request creation and approval';
      actor := CASE lane WHEN 2 THEN admin_id ELSE owner_id END;
      PERFORM set_config('request.jwt.claim.sub',actor::text,true);
      PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
      EXECUTE 'SET LOCAL ROLE authenticated';
      IF lane=3 THEN EXECUTE 'RESET ROLE'; EXECUTE 'SET LOCAL ROLE service_role'; END IF;
      INSERT INTO public.billing_invoice_records(id,workspace_id,project_id,funding_award_id,invoice_number,
        status,amount,retention_amount,retention_percent,net_amount,currency_code,award_handoff_revision_id,invoice_date)
        VALUES(request,ws,project,award,request::text,'draft',100.01,0,0,100.01,'USD',revision,day-2);
      UPDATE public.billing_invoice_records SET status='approved_for_payment' WHERE id=request;
      GET DIAGNOSTICS n=ROW_COUNT;
      IF n<>1 THEN RAISE EXCEPTION 'Approval did not reach exactly one row'; END IF;
      SELECT to_jsonb(i) INTO STRICT request_before FROM public.billing_invoice_records i WHERE i.id=request;

      phase := 'future and pre-invoice payment refusals';
      FOR delta IN 1..2 LOOP
        bad_day := CASE delta WHEN 1 THEN day+1 ELSE day-3 END;
        wanted := CASE delta WHEN 1 THEN 'The payment date cannot be in the future'
          ELSE 'Check the invoice and payment dates. Payment cannot precede the invoice' END;
        BEGIN
          UPDATE public.billing_invoice_records SET status='paid',paid_date=bad_day WHERE id=request;
          RAISE EXCEPTION 'Invalid payment accepted';
        EXCEPTION WHEN check_violation THEN
          GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
          IF message IS DISTINCT FROM wanted THEN RAISE EXCEPTION 'Wrong payment refusal'; END IF;
        END;
        IF (SELECT to_jsonb(i) FROM public.billing_invoice_records i WHERE i.id=request) IS DISTINCT FROM request_before THEN
          RAISE EXCEPTION 'Refused payment altered request';
        END IF;
      END LOOP;
      UPDATE public.billing_invoice_records SET status='paid',paid_date=day WHERE id=request;
      GET DIAGNOSTICS n=ROW_COUNT;
      IF n<>1 OR NOT EXISTS(SELECT FROM public.billing_invoice_records WHERE id=request AND status='paid' AND paid_date=day) THEN
        RAISE EXCEPTION 'Workspace-day payment did not persist';
      END IF;
      EXECUTE 'RESET ROLE';
      SELECT to_jsonb(i) INTO STRICT request_before FROM public.billing_invoice_records i WHERE i.id=request;
      SELECT to_jsonb(a) INTO STRICT award_before FROM public.funding_awards a WHERE a.id=award;
      SELECT to_jsonb(p) INTO STRICT project_before FROM public.projects p WHERE p.id=project;
      SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.id),'[]'::jsonb) INTO milestones_before
        FROM public.project_milestones m WHERE m.funding_award_id=award;
      SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.id),'[]'::jsonb) INTO receipts_before
        FROM public.funding_award_closure_receipts c WHERE c.award_id=award;

      phase := 'actual RLS denials and client command refusal';
      FOREACH actor IN ARRAY ARRAY[member_id,viewer_id,outsider_id] LOOP
        PERFORM set_config('request.jwt.claim.sub',actor::text,true);
        PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
        EXECUTE 'SET LOCAL ROLE authenticated';
        SELECT count(*) INTO n FROM public.billing_invoice_records WHERE id=request;
        IF n <> (CASE WHEN actor=outsider_id THEN 0 ELSE 1 END) THEN RAISE EXCEPTION 'Request visibility differs'; END IF;
        denied_request := gen_random_uuid();
        BEGIN
          INSERT INTO public.billing_invoice_records(id,workspace_id,project_id,funding_award_id,invoice_number,
            status,amount,retention_amount,retention_percent,net_amount,currency_code,award_handoff_revision_id,invoice_date)
            VALUES(denied_request,ws,project,award,denied_request::text,'draft',0,0,0,0,'USD',revision,day-2);
          RAISE EXCEPTION 'Non-writer inserted request';
        EXCEPTION WHEN insufficient_privilege THEN
          GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
          IF message IS DISTINCT FROM 'new row violates row-level security policy for table "billing_invoice_records"' THEN
            RAISE EXCEPTION 'Wrong non-writer insert refusal';
          END IF;
        END;
        UPDATE public.billing_invoice_records SET notes='Unauthorized synthetic edit' WHERE id=request;
        GET DIAGNOSTICS n=ROW_COUNT;
        IF n<>0 THEN RAISE EXCEPTION 'Non-writer edited request'; END IF;
        BEGIN
          IF lane=3 THEN
            PERFORM public.managed_award_closeout(owner_id,award,revision,event,'Synthetic closeout',NULL);
          ELSE
            PERFORM public.funding_award_closeout_command(owner_id,award,event,'Synthetic closeout',day,NULL);
          END IF;
          RAISE EXCEPTION 'Authenticated caller executed server command';
        EXCEPTION WHEN insufficient_privilege THEN
          GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
          wanted := CASE WHEN lane=3 THEN 'permission denied for function managed_award_closeout'
            ELSE 'permission denied for function funding_award_closeout_command' END;
          IF message IS DISTINCT FROM wanted THEN RAISE EXCEPTION 'Wrong client command refusal'; END IF;
        END;
        EXECUTE 'RESET ROLE';
        IF EXISTS(SELECT FROM public.billing_invoice_records WHERE id=denied_request)
           OR (SELECT to_jsonb(i) FROM public.billing_invoice_records i WHERE i.id=request) IS DISTINCT FROM request_before THEN
          RAISE EXCEPTION 'Denied caller changed request set';
        END IF;
      END LOOP;

      phase := 'service command denies non-authority actor';
      EXECUTE 'SET LOCAL ROLE service_role';
      FOREACH actor IN ARRAY ARRAY[member_id,viewer_id,outsider_id] LOOP
        role_name := NULL;
        SELECT role::text INTO role_name FROM public.workspace_members
          WHERE workspace_id=ws AND user_id=actor;
        wanted := CASE WHEN actor=member_id THEN 'member' WHEN actor=viewer_id THEN 'viewer' ELSE NULL END;
        IF role_name IS DISTINCT FROM wanted THEN RAISE EXCEPTION 'Non-authority fixture differs'; END IF;
        BEGIN
          IF lane=3 THEN
            PERFORM public.managed_award_closeout(actor,award,revision,event,'Synthetic closeout',NULL);
          ELSE
            PERFORM public.funding_award_closeout_command(actor,award,event,'Synthetic closeout',day,NULL);
          END IF;
          RAISE EXCEPTION 'Non-authority actor closed award';
        EXCEPTION WHEN insufficient_privilege THEN
          GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
          IF message IS DISTINCT FROM 'Current award administrator required' THEN RAISE EXCEPTION 'Wrong actor refusal'; END IF;
        END;
      END LOOP;
      IF direction=1 THEN
        -- A real setting change can make a previously valid payment future.
        -- Move only this synthetic workspace to the earlier calendar. This
        -- reaches the closeout evidence guard without seeding impossible rows
        -- or bypassing a trigger. Restore its saved zone before the valid close.
        phase := 'closeout rejects payment future in changed workspace calendar';
        EXECUTE 'RESET ROLE';
        UPDATE public.workspaces SET time_zone=west_zone WHERE id=ws;
        EXECUTE 'SET LOCAL ROLE service_role';
        BEGIN
          IF lane=3 THEN
            PERFORM public.managed_award_closeout(close_actor,award,revision,event,'Synthetic closeout',NULL);
          ELSE
            PERFORM public.funding_award_closeout_command(close_actor,award,event,'Synthetic closeout',
              (clock_timestamp() AT TIME ZONE west_zone)::date,NULL);
          END IF;
          RAISE EXCEPTION 'Closeout accepted future payment evidence';
        EXCEPTION WHEN check_violation THEN
          GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
          IF message IS DISTINCT FROM 'Check payment and invoice dates before closing this award' THEN
            RAISE EXCEPTION 'Wrong closeout chronology refusal';
          END IF;
        END;
        EXECUTE 'RESET ROLE';
        UPDATE public.workspaces SET time_zone=workspace_zone WHERE id=ws;
        EXECUTE 'SET LOCAL ROLE service_role';
      END IF;
      IF lane<>3 THEN
        phase := 'ordinary stale workspace-day refusal';
        FOREACH delta IN ARRAY ARRAY[-1,1] LOOP
          BEGIN
            PERFORM public.funding_award_closeout_command(close_actor,award,event,'Synthetic closeout',day+delta,NULL);
            RAISE EXCEPTION 'Stale closeout day accepted';
          EXCEPTION WHEN SQLSTATE 'PT409' THEN
            GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
            IF message IS DISTINCT FROM 'The workspace day changed. Review the closeout again' THEN
              RAISE EXCEPTION 'Wrong stale-day refusal';
            END IF;
          END;
        END LOOP;
      ELSE
        phase := 'managed stale version refusal';
        BEGIN
          PERFORM public.managed_award_closeout(close_actor,award,gen_random_uuid(),event,'Synthetic closeout',NULL);
          RAISE EXCEPTION 'Stale managed terms accepted';
        EXCEPTION WHEN SQLSTATE 'PT409' THEN
          GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
          IF message IS DISTINCT FROM 'Review current effective terms before closing or reopening' THEN
            RAISE EXCEPTION 'Wrong managed version refusal';
          END IF;
        END;
      END IF;
      IF (SELECT to_jsonb(a) FROM public.funding_awards a WHERE a.id=award) IS DISTINCT FROM award_before
         OR (SELECT to_jsonb(p) FROM public.projects p WHERE p.id=project) IS DISTINCT FROM project_before
         OR (SELECT to_jsonb(i) FROM public.billing_invoice_records i WHERE i.id=request) IS DISTINCT FROM request_before
         OR (SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.id),'[]'::jsonb) FROM public.project_milestones m
               WHERE m.funding_award_id=award) IS DISTINCT FROM milestones_before
         OR (SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.id),'[]'::jsonb) FROM public.funding_award_closure_receipts c
               WHERE c.award_id=award) IS DISTINCT FROM receipts_before THEN
        RAISE EXCEPTION 'Refused closeout changed synthetic state';
      END IF;

      phase := 'matching financial closeout and stored decision';
      actor := close_actor;
      started := clock_timestamp();
      IF lane=3 THEN
        result := public.managed_award_closeout(actor,award,revision,event,'Synthetic closeout',NULL);
      ELSE
        result := public.funding_award_closeout_command(actor,award,event,'Synthetic closeout',day,NULL);
      END IF;
      finished := clock_timestamp();
      SELECT * INTO STRICT stored_award FROM public.funding_awards WHERE id=award;
      SELECT * INTO STRICT milestone FROM public.project_milestones WHERE funding_award_id=award AND milestone_type='closeout';
      IF result->>'status' IS DISTINCT FROM 'closed' OR result->>'awardId' IS DISTINCT FROM award::text
         OR stored_award.spending_status IS DISTINCT FROM 'fully_spent'
         OR stored_award.closure_basis IS DISTINCT FROM event OR stored_award.closed_by IS DISTINCT FROM actor
         OR (result->>'closedAt')::timestamptz IS DISTINCT FROM stored_award.closed_at
         OR coalesce(stored_award.closed_at BETWEEN started AND finished,false) IS NOT TRUE
         OR milestone.actual_date IS DISTINCT FROM (stored_award.closed_at AT TIME ZONE workspace_zone)::date
         OR milestone.actual_date IS DISTINCT FROM day OR milestone.created_by IS DISTINCT FROM actor
         OR milestone.status IS DISTINCT FROM 'complete' THEN
        RAISE EXCEPTION 'Closure actor, timestamp or workspace milestone date differs';
      END IF;
      IF lane<>3 THEN
        IF milestone.target_date IS DISTINCT FROM milestone.actual_date
           OR result->>'milestoneFiled' IS DISTINCT FROM 'true'
           OR stored_award.closure_released_amount IS DISTINCT FROM (CASE WHEN lane=2 THEN 99.99::numeric ELSE NULL::numeric END)
           OR EXISTS(SELECT FROM public.funding_award_closure_receipts WHERE award_id=award) THEN
          RAISE EXCEPTION 'Ordinary milestone, released balance or receipt differs';
        END IF;
      ELSE
        IF (SELECT count(*) FROM public.funding_award_closure_receipts WHERE award_id=award)<>1
           OR NOT EXISTS(SELECT FROM public.funding_award_closure_receipts c WHERE c.award_id=award
             AND c.id=(result->>'closureReceiptId')::uuid AND c.revision_id=revision AND c.actor_id=actor
             AND c.event='earned_coverage' AND c.basis->>'expectedCurrent'=revision::text
             AND (c.basis->>'paid')::numeric=100.01 AND (c.basis->>'ceiling')::numeric=100.01) THEN
          RAISE EXCEPTION 'Managed closure receipt differs';
        END IF;
      END IF;
      IF (SELECT to_jsonb(i) FROM public.billing_invoice_records i WHERE i.id=request) IS DISTINCT FROM request_before THEN
        RAISE EXCEPTION 'Closeout rewrote payment evidence';
      END IF;
      EXECUTE 'RESET ROLE';
    END LOOP;
    -- Both clocks must stay on their selected dates for this acceptance claim.
    IF (clock_timestamp() AT TIME ZONE workspace_zone)::date IS DISTINCT FROM day
       OR (clock_timestamp() AT TIME ZONE session_zone)::date IS DISTINCT FROM current_date THEN
      RAISE EXCEPTION 'Calendar rolled over during probe; no behavior pass';
    END IF;
  END LOOP;
  phase := 'completion';
  IF current_setting('session_replication_role') <> 'origin' THEN RAISE EXCEPTION 'Normal triggers required'; END IF;
  RAISE NOTICE 'award calendar probe: opposite session days, payment chronology, actual roles, ordinary stale-day and stored ordinary/managed closeout checked';
EXCEPTION WHEN OTHERS THEN
  -- Fixed labels and SQLSTATE only. Do not echo raw errors, rows or RPC output.
  RAISE EXCEPTION 'AWARD CALENDAR PROBE FAILED at % (SQLSTATE %); no behavior pass',phase,SQLSTATE;
END $probe$;
ROLLBACK;
