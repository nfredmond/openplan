-- Kit probe mode only, after migration. The kit replaces final ROLLBACK
-- with its completion raise and then rolls back. Never run as install SQL.
-- Synthetic UUIDs, example.test users, workspace, project, awards and requests.
-- No existing business rows are selected. No DDL, trigger disabling or secrets.
-- Run on the verified restored copy before hosted. Local schema checks are separate.
DO $probe$
DECLARE
 owner_id uuid:=gen_random_uuid(); member_id uuid:=gen_random_uuid();
 ws uuid:=gen_random_uuid(); project uuid:=gen_random_uuid();
 cap uuid:=gen_random_uuid(); smaller uuid:=gen_random_uuid(); high uuid:=gen_random_uuid();
 holding uuid:=gen_random_uuid(); explicit_held uuid:=gen_random_uuid(); covered uuid:=gen_random_uuid();
 clean uuid:=gen_random_uuid(); unknown_ceiling uuid:=gen_random_uuid();
 first_request uuid:=gen_random_uuid(); excess_request uuid:=gen_random_uuid();
 held_request uuid:=gen_random_uuid(); explicit_request uuid:=gen_random_uuid();
 covered_request uuid:=gen_random_uuid(); clean_request uuid:=gen_random_uuid();
 zero_request uuid:=gen_random_uuid(); unused uuid:=gen_random_uuid();
 n integer; hint text; message text; result jsonb; review jsonb; bad jsonb;
 history jsonb; event jsonb; a_id uuid; close_event text;
 today date:=(now() AT TIME ZONE 'UTC')::date;
BEGIN
 BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
   RAISE EXCEPTION 'probe needs READ COMMITTED';
  END IF;
  INSERT INTO auth.users(id,email) VALUES(owner_id,owner_id||'@example.test'),(member_id,member_id||'@example.test');
  INSERT INTO public.workspaces(id,name,slug) VALUES(ws,'Synthetic finance packet',ws::text);
  INSERT INTO public.workspace_members(workspace_id,user_id,role) VALUES(ws,owner_id,'owner'),(ws,member_id,'member');
  INSERT INTO public.projects(id,workspace_id,name) VALUES(project,ws,'Synthetic finance corridor');
  INSERT INTO public.funding_awards(id,workspace_id,project_id,title,awarded_amount,spending_status) VALUES
   (cap,ws,project,'Synthetic cap',1000,'active'),(smaller,ws,project,'Synthetic smaller',75,'active'),
   (high,ws,project,'Synthetic high',5000,'active'),(holding,ws,project,'Synthetic held percent',1000,'active'),
   (explicit_held,ws,project,'Synthetic explicit held',1000,'active'),(covered,ws,project,'Synthetic net covers ceiling',360,'active'),
   (clean,ws,project,'Synthetic no retention',1000,'active'),(unknown_ceiling,ws,project,'Synthetic unassessed ceiling',0,'active');
  EXECUTE 'SET LOCAL ROLE authenticated'; EXECUTE 'RESET ROLE';
  EXECUTE 'SET LOCAL ROLE service_role'; EXECUTE 'RESET ROLE';
 EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'PROBE SETUP FAILED, finance (not behavior evidence): % (SQLSTATE %)',SQLERRM,SQLSTATE;
 END;

 BEGIN
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  INSERT INTO public.billing_invoice_records(id,workspace_id,project_id,funding_award_id,invoice_number,amount,retention_percent,net_amount)
   VALUES(first_request,ws,project,cap,'SYN-1',600,20,480),
         (excess_request,ws,project,cap,'SYN-2',500,0,500);
  UPDATE public.billing_invoice_records SET status='approved_for_payment' WHERE id=first_request;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'positive control: first claim did not reach a row'; END IF;

  -- Gross 600+500=1100 exceeds 1000, even though 480+500 net remains below the ceiling.
  BEGIN
   UPDATE public.billing_invoice_records SET status='submitted' WHERE id=excess_request;
   RAISE EXCEPTION 'unreviewed excess gross claim accepted';
  EXCEPTION WHEN check_violation THEN
   GET STACKED DIAGNOSTICS hint=PG_EXCEPTION_HINT;
   IF hint IS DISTINCT FROM 'over_award_ceiling' THEN RAISE EXCEPTION 'wrong gross refusal hint: %',hint; END IF;
  END;
  review:=jsonb_build_object('requestId',excess_request,'awardId',cap,'gross',500,'ceiling',1000,
                            'claimedAfter',1100,'note','  Synthetic scope change  ');
  -- Each monetary field, identity and exact shape binds the reviewed input.
  FOREACH bad IN ARRAY ARRAY[
   review||jsonb_build_object('requestId',unused),review||jsonb_build_object('awardId',high),
   review||jsonb_build_object('gross',501),review||jsonb_build_object('ceiling',1001),
   review||jsonb_build_object('claimedAfter',1099),review||jsonb_build_object('actorId',member_id),
   review||jsonb_build_object('gross','500')
  ] LOOP
   BEGIN
    UPDATE public.billing_invoice_records SET status='submitted',over_ceiling_input=bad WHERE id=excess_request;
    RAISE EXCEPTION 'stale, forged or extra-field review accepted';
   EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS hint=PG_EXCEPTION_HINT;
    IF hint IS DISTINCT FROM 'ceiling_review_changed' THEN RAISE EXCEPTION 'wrong review refusal hint: %',hint; END IF;
   END;
  END LOOP;
  FOREACH bad IN ARRAY ARRAY[
   review||jsonb_build_object('note','   '),review||jsonb_build_object('note',chr(160)||chr(65279)),
   review||jsonb_build_object('note',repeat('x',2001)),review||jsonb_build_object('note',1)
  ] LOOP
   BEGIN
    UPDATE public.billing_invoice_records SET status='submitted',over_ceiling_input=bad WHERE id=excess_request;
    RAISE EXCEPTION 'empty, oversized or non-string note accepted';
   EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS hint=PG_EXCEPTION_HINT;
    IF hint IS DISTINCT FROM 'over_award_ceiling' THEN RAISE EXCEPTION 'wrong note refusal hint: %',hint; END IF;
   END;
  END LOOP;
  IF NOT EXISTS(SELECT FROM public.billing_invoice_records WHERE id=excess_request AND status='draft'
                AND over_ceiling_note IS NULL AND over_ceiling_input IS NULL AND over_ceiling_history='[]'::jsonb) THEN
   RAISE EXCEPTION 'refused reviews left a status or event change';
  END IF;
  UPDATE public.billing_invoice_records SET status='submitted',over_ceiling_input=review WHERE id=excess_request;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'reviewed claim did not reach a row'; END IF;
  SELECT over_ceiling_history INTO STRICT history FROM public.billing_invoice_records WHERE id=excess_request;
  event:=history->0;
  IF jsonb_array_length(history)<>1 OR event->>'actorId' IS DISTINCT FROM owner_id::text
     OR event->>'awardId' IS DISTINCT FROM cap::text OR event->>'requestId' IS DISTINCT FROM excess_request::text
     OR (event->>'gross')::numeric IS DISTINCT FROM 500::numeric
     OR (event->>'ceiling')::numeric IS DISTINCT FROM 1000::numeric
     OR (event->>'claimedAfter')::numeric IS DISTINCT FROM 1100::numeric
     OR event->>'note' IS DISTINCT FROM 'Synthetic scope change'
     OR coalesce((event->>'at')::timestamptz BETWEEN transaction_timestamp() AND clock_timestamp(),false) IS NOT TRUE
     OR NOT EXISTS(SELECT FROM public.billing_invoice_records WHERE id=excess_request AND over_ceiling_input IS NULL
                   AND over_ceiling_note='Synthetic scope change') THEN
   RAISE EXCEPTION 'event actor, timestamp, figures, trimmed note or consumed input differ';
  END IF;
  BEGIN UPDATE public.billing_invoice_records SET over_ceiling_history='[]'::jsonb WHERE id=excess_request;
   RAISE EXCEPTION 'event history overwritten';
  EXCEPTION WHEN check_violation THEN
   IF SQLERRM NOT LIKE 'Ceiling explanation history is recorded%' THEN RAISE; END IF;
  END;
  BEGIN UPDATE public.billing_invoice_records SET over_ceiling_note='Changed later' WHERE id=excess_request;
   RAISE EXCEPTION 'current note overwritten';
  EXCEPTION WHEN check_violation THEN
   IF SQLERRM NOT LIKE 'Ceiling explanation history is recorded%' THEN RAISE; END IF;
  END;
  BEGIN UPDATE public.billing_invoice_records SET over_ceiling_input=review WHERE id=excess_request;
   RAISE EXCEPTION 'same claim added another event';
  EXCEPTION WHEN check_violation THEN
   IF SQLERRM NOT LIKE 'Record a ceiling explanation only%' THEN RAISE; END IF;
  END;
  BEGIN INSERT INTO public.billing_invoice_records(workspace_id,project_id,funding_award_id,invoice_number,amount,over_ceiling_note)
   VALUES(ws,project,high,'SYN-FORGED',10,'Forged note');
   RAISE EXCEPTION 'draft inserted with an explanation';
  EXCEPTION WHEN check_violation THEN
   IF SQLERRM NOT LIKE 'A draft cannot supply a ceiling explanation%' THEN RAISE; END IF;
  END;

  BEGIN UPDATE public.billing_invoice_records SET funding_award_id=smaller WHERE id=excess_request;
   RAISE EXCEPTION 'relinked excess claim without fresh review';
  EXCEPTION WHEN check_violation THEN
   GET STACKED DIAGNOSTICS hint=PG_EXCEPTION_HINT;
   IF hint IS DISTINCT FROM 'over_award_ceiling' THEN RAISE EXCEPTION 'wrong relink refusal'; END IF;
  END;
  UPDATE public.billing_invoice_records SET funding_award_id=smaller,
   over_ceiling_input=jsonb_build_object('requestId',excess_request,'awardId',smaller,'gross',500,'ceiling',75,
                                      'claimedAfter',500,'note','Synthetic new award review') WHERE id=excess_request;
  SELECT over_ceiling_history INTO STRICT history FROM public.billing_invoice_records WHERE id=excess_request;
  IF jsonb_array_length(history)<>2 OR history->0 IS DISTINCT FROM event
     OR history->1->>'awardId' IS DISTINCT FROM smaller::text OR history->1->>'actorId' IS DISTINCT FROM owner_id::text
     OR (history->1->>'ceiling')::numeric IS DISTINCT FROM 75::numeric
     OR (history->1->>'claimedAfter')::numeric IS DISTINCT FROM 500::numeric THEN
   RAISE EXCEPTION 'relink lost prior award event or recorded wrong new figures';
  END IF;
  UPDATE public.billing_invoice_records SET funding_award_id=high WHERE id=excess_request;
  UPDATE public.billing_invoice_records SET status='approved_for_payment' WHERE id=excess_request;
  UPDATE public.billing_invoice_records SET status='paid',paid_date=today WHERE id=excess_request;
  IF NOT EXISTS(SELECT FROM public.billing_invoice_records WHERE id=excess_request AND funding_award_id=high
                AND status='paid' AND over_ceiling_note IS NULL AND over_ceiling_input IS NULL
                AND over_ceiling_history=history) THEN
   RAISE EXCEPTION 'under-ceiling relink or normal status advance changed history';
  END IF;
  INSERT INTO public.billing_invoice_records(id,workspace_id,project_id,funding_award_id,invoice_number,amount)
   VALUES(zero_request,ws,project,unknown_ceiling,'SYN-ZERO',500);
  UPDATE public.billing_invoice_records SET status='internal_review' WHERE id=zero_request;
  IF NOT EXISTS(SELECT FROM public.billing_invoice_records WHERE id=zero_request AND status='internal_review'
                AND over_ceiling_history='[]'::jsonb) THEN RAISE EXCEPTION 'zero ceiling was treated as a positive authorization'; END IF;
  RAISE NOTICE 'finance probe: reviewed gross sums, stale inputs and actor/event custody hold';

  INSERT INTO public.billing_invoice_records(id,workspace_id,project_id,funding_award_id,invoice_number,amount,retention_percent,retention_amount,net_amount)
   VALUES(held_request,ws,project,holding,'SYN-HOLD-PERCENT',400,10,0,360),
         (explicit_request,ws,project,explicit_held,'SYN-HOLD-EXPLICIT',400,20,40,360),
         (covered_request,ws,project,covered,'SYN-HOLD-COVERED',400,10,0,360),
         (clean_request,ws,project,clean,'SYN-CLEAN',1000,0,0,1000);
  UPDATE public.billing_invoice_records SET status='approved_for_payment'
   WHERE id IN (held_request,explicit_request,clean_request);
  UPDATE public.billing_invoice_records SET status='approved_for_payment',over_ceiling_input=
   jsonb_build_object('requestId',covered_request,'awardId',covered,'gross',400,'ceiling',360,
                     'claimedAfter',400,'note','Synthetic additional documented costs') WHERE id=covered_request;
  UPDATE public.billing_invoice_records SET status='paid',paid_date=today
   WHERE id IN (held_request,explicit_request,covered_request,clean_request);
  EXECUTE 'RESET ROLE';
  EXECUTE 'SET LOCAL ROLE service_role';
  FOREACH a_id IN ARRAY ARRAY[holding,explicit_held,covered] LOOP
   close_event:=CASE WHEN a_id=covered THEN 'earned_coverage' ELSE 'reconciled_with_balance' END;
   BEGIN
    PERFORM public.funding_award_closeout_command(member_id,a_id,close_event,'Synthetic close-out note',today,NULL);
    RAISE EXCEPTION 'financial close-out accepted held retention';
   EXCEPTION WHEN invalid_parameter_value THEN
    GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
    IF message IS DISTINCT FROM 'Paid requests still show 40.00 in held retention. Keep the award open.' THEN
     RAISE EXCEPTION 'wrong retention refusal: %',message;
    END IF;
   END;
   IF NOT EXISTS(SELECT FROM public.funding_awards WHERE id=a_id AND spending_status='active' AND closure_basis IS NULL)
      OR EXISTS(SELECT FROM public.project_milestones WHERE funding_award_id=a_id AND milestone_type='closeout') THEN
    RAISE EXCEPTION 'retention refusal left closure or milestone effects';
   END IF;
  END LOOP;
  RAISE NOTICE 'finance probe: earned and reconciled close-out refuse held retention';

  result:=public.funding_award_closeout_command(member_id,clean,'earned_coverage',NULL,today,NULL);
  IF result->>'status' IS DISTINCT FROM 'closed' OR result->>'milestoneFiled' IS DISTINCT FROM 'true'
     OR NOT EXISTS(SELECT FROM public.funding_awards WHERE id=clean AND spending_status='fully_spent'
                   AND closure_basis='earned_coverage' AND closed_by=member_id)
     OR (SELECT count(*) FROM public.project_milestones WHERE funding_award_id=clean AND milestone_type='closeout'
          AND created_by=member_id)<>1 THEN RAISE EXCEPTION 'clean close-out actor or milestone differs'; END IF;
  EXECUTE 'RESET ROLE';
  EXECUTE 'SET LOCAL ROLE authenticated';
  UPDATE public.billing_invoice_records SET notes='Synthetic clerical edit' WHERE id=clean_request;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'clerical edit on closed ordinary award refused'; END IF;
  BEGIN INSERT INTO public.billing_invoice_records(workspace_id,project_id,funding_award_id,invoice_number,amount)
   VALUES(ws,project,clean,'SYN-CLOSED-NEW',1);
   RAISE EXCEPTION 'added request to financially closed award';
  EXCEPTION WHEN check_violation THEN
   IF SQLERRM NOT LIKE 'Reopen the closed award%' THEN RAISE; END IF;
  END;
  -- There is no DELETE policy. An authenticated owner's delete sees zero
  -- eligible rows, so it cannot exercise the row trigger. Check both layers.
  DELETE FROM public.billing_invoice_records WHERE id=clean_request;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>0 OR NOT EXISTS(SELECT FROM public.billing_invoice_records WHERE id=clean_request AND funding_award_id=clean AND status='paid')
    THEN RAISE EXCEPTION 'owner delete did not preserve the financially closed request'; END IF;
  EXECUTE 'RESET ROLE'; EXECUTE 'SET LOCAL ROLE service_role';
  BEGIN DELETE FROM public.billing_invoice_records WHERE id=clean_request;
   RAISE EXCEPTION 'deleted request from financially closed award';
  EXCEPTION WHEN check_violation THEN
   IF SQLERRM NOT LIKE 'Reopen the closed award%' THEN RAISE; END IF;
  END;
  IF NOT EXISTS(SELECT FROM public.billing_invoice_records WHERE id=clean_request AND funding_award_id=clean AND status='paid')
    THEN RAISE EXCEPTION 'service delete did not preserve the financially closed request'; END IF;
  result:=public.funding_award_closeout_command(owner_id,clean,'reopen','Synthetic corrected set',today,'active');
  IF result->>'status' IS DISTINCT FROM 'reopened' THEN RAISE EXCEPTION 'ordinary reopen changed'; END IF;

  -- Imported closure remains a historical assertion, not earned coverage.
  result:=public.funding_award_closeout_command(member_id,holding,'recorded_on_import','Synthetic prior external closure',today,NULL);
  IF result->>'status' IS DISTINCT FROM 'closed' OR result->>'milestoneFiled' IS DISTINCT FROM 'false'
     OR NOT EXISTS(SELECT FROM public.funding_awards WHERE id=holding AND closure_basis='recorded_on_import' AND closed_by=member_id)
     OR EXISTS(SELECT FROM public.project_milestones WHERE funding_award_id=holding AND milestone_type='closeout') THEN
   RAISE EXCEPTION 'imported closure was reinterpreted as earned financial close-out';
  END IF;
  EXECUTE 'RESET ROLE'; EXECUTE 'SET LOCAL ROLE authenticated';
  INSERT INTO public.billing_invoice_records(workspace_id,project_id,funding_award_id,invoice_number,amount)
   VALUES(ws,project,holding,'SYN-IMPORTED-CLERICAL',1);
  EXECUTE 'RESET ROLE';
  RAISE NOTICE 'finance probe: clean close-out, financial-set custody, reopen and imported basis hold';
 EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'PROBE CHECK FAILED, finance: % (SQLSTATE %)',SQLERRM,SQLSTATE;
 END;
END $probe$;
ROLLBACK;
