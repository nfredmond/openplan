-- After both measure custody migrations, use hosted-install kit probe mode only.
-- The final ROLLBACK is the kit's required marker. The kit substitutes its
-- completion exception and rolls back the single message. Never use install mode.
-- Rehearse on the verified restored copy before hosted execution.
-- Only randomized synthetic rows are read or written. Auth signup may create
-- additional synthetic workspaces inside this same rolled-back scope.
-- No Storage bytes, messages, shared records, DDL or guard overrides are used.
-- Existing cap triggers acquire their global transaction mutex, including at
-- fixture setup. This probe can briefly contend with real allocation writers.
-- This sequential probe does not establish concurrent locking, route behavior,
-- historical reconciliation, installed ACL completeness or physical rollback.
DO $probe$
DECLARE
  owner_id uuid := gen_random_uuid();
  member_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  access_actor uuid;
  ws uuid := gen_random_uuid();
  other_ws uuid := gen_random_uuid();
  fund uuid := gen_random_uuid();
  other_fund uuid := gen_random_uuid();
  q1 uuid := gen_random_uuid();
  q2 uuid := gen_random_uuid();
  recipient uuid := gen_random_uuid();
  other_recipient uuid := gen_random_uuid();
  claim uuid := gen_random_uuid();
  denied_claim uuid := gen_random_uuid();
  draft_claim uuid := gen_random_uuid();
  draft_link uuid := gen_random_uuid();
  refused_claim uuid := gen_random_uuid();
  doc uuid := gen_random_uuid();
  extra_doc uuid := gen_random_uuid();
  foreign_doc uuid := gen_random_uuid();
  link uuid := gen_random_uuid();
  refused_link uuid := gen_random_uuid();
  initial_rule uuid := gen_random_uuid();
  amended_rule uuid := gen_random_uuid();
  claim_before jsonb;
  period_before jsonb;
  link_before jsonb;
  draft_before jsonb;
  draft_link_before jsonb;
  documents_before jsonb;
  allocations_before jsonb;
  takes_before jsonb;
  reserves_before jsonb;
  rule_body jsonb;
  allocation_rows jsonb;
  take_rows jsonb;
  reserve_rows jsonb;
  current_version timestamptz;
  stale_version timestamptz;
  n integer;
  phase text := 'setup';
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Probe requires READ COMMITTED';
  END IF;
  INSERT INTO auth.users(id,aud,role,email) VALUES
    (owner_id,'authenticated','authenticated',owner_id::text || '@example.test'),
    (member_id,'authenticated','authenticated',member_id::text || '@example.test'),
    (viewer_id,'authenticated','authenticated',viewer_id::text || '@example.test'),
    (outsider_id,'authenticated','authenticated',outsider_id::text || '@example.test');
  INSERT INTO public.workspaces(id,name,slug) VALUES
    (ws,'SYNTHETIC measure custody',ws::text),
    (other_ws,'SYNTHETIC other custody',other_ws::text);
  INSERT INTO public.workspace_members(workspace_id,user_id,role) VALUES
    (ws,owner_id,'owner'),(ws,member_id,'member'),
    (ws,viewer_id,'viewer'),(other_ws,outsider_id,'owner');
  INSERT INTO public.programs(id,workspace_id,title,program_type,cycle_name) VALUES
    (fund,ws,'SYNTHETIC measure','local_measure','FY2030'),
    (other_fund,ws,'SYNTHETIC other measure','local_measure','FY2030');
  INSERT INTO public.measure_funds(id,workspace_id,program_id,receipt_cadence,currency_code) VALUES
    (fund,ws,fund,'quarterly','USD'),(other_fund,ws,other_fund,'quarterly','USD');
  INSERT INTO public.measure_fund_periods
    (id,workspace_id,measure_fund_id,period_label,fiscal_year_label,period_start,period_end,received_amount)
    VALUES (q1,ws,fund,'Q1','FY2030','2029-07-01','2029-09-30',1000),
           (q2,ws,fund,'Q2','FY2030','2029-10-01','2029-12-31',1000);
  INSERT INTO public.measure_recipients(id,workspace_id,measure_fund_id,name) VALUES
    (recipient,ws,fund,'SYNTHETIC recipient'),
    (other_recipient,ws,other_fund,'SYNTHETIC other recipient');
  INSERT INTO public.kb_documents(id,workspace_id,title,source_kind) VALUES
    (doc,ws,'SYNTHETIC invoice','pasted_text'),
    (extra_doc,ws,'SYNTHETIC progress','pasted_text'),
    (foreign_doc,other_ws,'SYNTHETIC other invoice','pasted_text');
  SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id) INTO documents_before
    FROM public.kb_documents d WHERE d.id IN (doc,extra_doc,foreign_doc);
  EXECUTE 'SET LOCAL ROLE authenticated';
  EXECUTE 'RESET ROLE';
  EXECUTE 'SET LOCAL ROLE service_role';
  EXECUTE 'RESET ROLE';

  phase := 'member files and edits own draft';
  PERFORM set_config('request.jwt.claim.sub',member_id::text,true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',member_id,'role','authenticated')::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  INSERT INTO public.measure_claims
    (id,workspace_id,measure_fund_id,recipient_id,period_id,fiscal_year_label,category_id,amount)
    VALUES (claim,ws,fund,recipient,q1,'FY2030','streets',100);
  UPDATE public.measure_claims SET amount=120,description='SYNTHETIC corrected draft' WHERE id=claim;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 OR NOT EXISTS (SELECT FROM public.measure_claims WHERE id=claim
      AND amount=120 AND status='draft' AND created_by=member_id AND decided_by IS NULL) THEN
    RAISE EXCEPTION 'Valid draft or authenticated authorship failed';
  END IF;
  SELECT to_jsonb(c) INTO STRICT claim_before FROM public.measure_claims c WHERE c.id=claim;

  phase := 'claim year and recipient integrity, 23503';
  BEGIN
    INSERT INTO public.measure_claims
      (id,workspace_id,measure_fund_id,recipient_id,period_id,fiscal_year_label,category_id,amount,status,submitted_on)
      VALUES (refused_claim,ws,fund,recipient,q1,'FY2031','streets',100,'submitted','2029-08-01');
    RAISE EXCEPTION 'Mismatched submitted year accepted';
  EXCEPTION WHEN SQLSTATE '23503' THEN NULL;
  END;
  IF EXISTS (SELECT FROM public.measure_claims WHERE id=refused_claim) THEN
    RAISE EXCEPTION 'Refused insert left a claim';
  END IF;
  BEGIN
    UPDATE public.measure_claims SET fiscal_year_label='FY2031' WHERE id=claim;
    RAISE EXCEPTION 'Mismatched draft year accepted';
  EXCEPTION WHEN SQLSTATE '23503' THEN NULL;
  END;
  BEGIN
    UPDATE public.measure_claims SET recipient_id=other_recipient WHERE id=claim;
    RAISE EXCEPTION 'Cross-fund draft recipient accepted';
  EXCEPTION WHEN SQLSTATE '23503' THEN NULL;
  END;
  IF NOT EXISTS (SELECT FROM public.measure_claims c WHERE c.id=claim AND to_jsonb(c)=claim_before) THEN
    RAISE EXCEPTION 'Refused draft changes altered the row';
  END IF;
  SELECT to_jsonb(p) INTO STRICT period_before FROM public.measure_fund_periods p WHERE p.id=q1;
  BEGIN
    UPDATE public.measure_fund_periods SET fiscal_year_label='FY2031' WHERE id=q1;
    RAISE EXCEPTION 'Period year changed beneath claim';
  EXCEPTION WHEN SQLSTATE '23503' THEN NULL;
  END;
  IF NOT EXISTS (SELECT FROM public.measure_fund_periods p WHERE p.id=q1 AND to_jsonb(p)=period_before)
     OR NOT EXISTS (SELECT FROM public.measure_claims c WHERE c.id=claim AND to_jsonb(c)=claim_before) THEN
    RAISE EXCEPTION 'Refused parent year change altered rows';
  END IF;

  phase := 'draft document workspace and attribution, 23514';
  BEGIN
    INSERT INTO public.measure_claim_documents(id,workspace_id,claim_id,kb_document_id)
      VALUES (refused_link,ws,claim,foreign_doc);
    RAISE EXCEPTION 'Foreign document linked';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;
  BEGIN
    INSERT INTO public.measure_claim_documents(id,workspace_id,claim_id,kb_document_id,attached_by)
      VALUES (refused_link,ws,claim,doc,owner_id);
    RAISE EXCEPTION 'Forged document author accepted';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;
  IF EXISTS (SELECT FROM public.measure_claim_documents WHERE id=refused_link)
     OR NOT EXISTS (SELECT FROM public.measure_claims c WHERE c.id=claim AND to_jsonb(c)=claim_before) THEN
    RAISE EXCEPTION 'Refused attachments altered rows';
  END IF;

  phase := 'draft attach, detach and exact submission version';
  stale_version := (claim_before->>'updated_at')::timestamptz;
  INSERT INTO public.measure_claim_documents(id,workspace_id,claim_id,kb_document_id,document_role)
    VALUES (link,ws,claim,doc,'invoice');
  IF NOT EXISTS (SELECT FROM public.measure_claim_documents WHERE id=link AND attached_by=member_id
      AND attached_at BETWEEN transaction_timestamp() AND clock_timestamp()) THEN
    RAISE EXCEPTION 'Valid attachment lost authenticated attribution';
  END IF;
  SELECT updated_at INTO STRICT current_version FROM public.measure_claims WHERE id=claim;
  IF current_version<=stale_version THEN RAISE EXCEPTION 'Attach did not advance claim version'; END IF;
  DELETE FROM public.measure_claim_documents WHERE id=link;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 OR EXISTS (SELECT FROM public.measure_claim_documents WHERE id=link)
     OR NOT EXISTS (SELECT FROM public.measure_claims WHERE id=claim AND updated_at>current_version) THEN
    RAISE EXCEPTION 'Valid draft detach or its version failed';
  END IF;
  INSERT INTO public.measure_claim_documents(id,workspace_id,claim_id,kb_document_id,document_role)
    VALUES (link,ws,claim,doc,'invoice');
  SELECT to_jsonb(c) INTO STRICT claim_before FROM public.measure_claims c WHERE c.id=claim;
  UPDATE public.measure_claims SET status='submitted',submitted_on='2029-08-01'
    WHERE id=claim AND updated_at=stale_version;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>0 OR NOT EXISTS (SELECT FROM public.measure_claims c WHERE c.id=claim AND to_jsonb(c)=claim_before) THEN
    RAISE EXCEPTION 'Stale draft submission altered the claim';
  END IF;
  UPDATE public.measure_claims SET status='submitted',submitted_on='2029-08-01'
    WHERE id=claim AND status='draft' AND updated_at=(claim_before->>'updated_at')::timestamptz;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 OR NOT EXISTS (SELECT FROM public.measure_claims WHERE id=claim AND status='submitted'
      AND amount=120 AND created_by=member_id AND decided_by IS NULL) THEN
    RAISE EXCEPTION 'Current draft submission failed';
  END IF;
  SELECT to_jsonb(c) INTO STRICT claim_before FROM public.measure_claims c WHERE c.id=claim;
  SELECT to_jsonb(a) INTO STRICT link_before FROM public.measure_claim_documents a WHERE a.id=link;

  phase := 'authenticated submitted claim deletion returns zero and preserves link';
  DELETE FROM public.measure_claims WHERE id=claim;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>0 OR NOT EXISTS (SELECT FROM public.measure_claims c WHERE c.id=claim AND to_jsonb(c)=claim_before)
     OR NOT EXISTS (SELECT FROM public.measure_claim_documents a WHERE a.id=link AND to_jsonb(a)=link_before) THEN
    RAISE EXCEPTION 'Submitted claim deletion changed the claim or supporting link';
  END IF;

  phase := 'submitted document custody, PT409';
  BEGIN
    DELETE FROM public.measure_claim_documents WHERE id=link;
    RAISE EXCEPTION 'Submitted backup detached';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  BEGIN
    INSERT INTO public.measure_claim_documents(id,workspace_id,claim_id,kb_document_id)
      VALUES (refused_link,ws,claim,extra_doc);
    RAISE EXCEPTION 'Submitted backup expanded';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  IF EXISTS (SELECT FROM public.measure_claim_documents WHERE id=refused_link)
     OR NOT EXISTS (SELECT FROM public.measure_claim_documents a WHERE a.id=link AND to_jsonb(a)=link_before)
     OR NOT EXISTS (SELECT FROM public.measure_claims c WHERE c.id=claim AND to_jsonb(c)=claim_before) THEN
    RAISE EXCEPTION 'Refused backup changes altered rows';
  END IF;

  phase := 'member cannot decide, 42501';
  BEGIN
    UPDATE public.measure_claims SET status='approved',decided_by=member_id,decided_at=clock_timestamp()
      WHERE id=claim;
    RAISE EXCEPTION 'Member approved claim';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  IF NOT EXISTS (SELECT FROM public.measure_claims c WHERE c.id=claim AND to_jsonb(c)=claim_before) THEN
    RAISE EXCEPTION 'Refused member decision altered row';
  END IF;

  phase := 'draft access-control fixture';
  INSERT INTO public.measure_claims
    (id,workspace_id,measure_fund_id,recipient_id,period_id,fiscal_year_label,category_id,amount)
    VALUES (draft_claim,ws,fund,recipient,q1,'FY2030','streets',1);
  INSERT INTO public.measure_claim_documents(id,workspace_id,claim_id,kb_document_id)
    VALUES (draft_link,ws,draft_claim,doc);
  SELECT to_jsonb(c) INTO STRICT draft_before FROM public.measure_claims c WHERE c.id=draft_claim;
  SELECT to_jsonb(a) INTO STRICT draft_link_before FROM public.measure_claim_documents a WHERE a.id=draft_link;
  EXECUTE 'RESET ROLE';
  FOR access_actor IN SELECT actor FROM (VALUES (viewer_id),(outsider_id)) actors(actor) LOOP
    phase := CASE WHEN access_actor=viewer_id THEN 'viewer reads claims and links but cannot write'
      ELSE 'outside-workspace user cannot read or write claims and links' END;
    PERFORM set_config('request.jwt.claim.sub',access_actor::text,true);
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',access_actor,'role','authenticated')::text,true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT count(*) INTO n FROM public.measure_claims WHERE id IN (claim,draft_claim);
    IF n<>(CASE WHEN access_actor=viewer_id THEN 2 ELSE 0 END) THEN
      RAISE EXCEPTION 'Claim read boundary differs';
    END IF;
    SELECT count(*) INTO n FROM public.measure_claim_documents WHERE id IN (link,draft_link);
    IF n<>(CASE WHEN access_actor=viewer_id THEN 2 ELSE 0 END) THEN
      RAISE EXCEPTION 'Supporting link read boundary differs';
    END IF;
    -- Use a draft so submitted-record triggers cannot mask a missing RLS gate.
    BEGIN
      INSERT INTO public.measure_claims
        (id,workspace_id,measure_fund_id,recipient_id,period_id,fiscal_year_label,category_id,amount)
        VALUES (refused_claim,ws,fund,recipient,q1,'FY2030','streets',1);
      RAISE EXCEPTION 'Restricted actor inserted a claim';
    EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
    END;
    UPDATE public.measure_claims SET amount=2 WHERE id=draft_claim;
    GET DIAGNOSTICS n=ROW_COUNT;
    IF n<>0 THEN RAISE EXCEPTION 'Restricted actor updated a draft'; END IF;
    DELETE FROM public.measure_claims WHERE id=draft_claim;
    GET DIAGNOSTICS n=ROW_COUNT;
    IF n<>0 THEN RAISE EXCEPTION 'Restricted actor deleted a draft'; END IF;
    BEGIN
      INSERT INTO public.measure_claim_documents(id,workspace_id,claim_id,kb_document_id)
        VALUES (refused_link,ws,draft_claim,extra_doc);
      RAISE EXCEPTION 'Restricted actor attached a draft link';
    EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
    END;
    BEGIN
      UPDATE public.measure_claim_documents SET document_role='other' WHERE id=draft_link;
      RAISE EXCEPTION 'Restricted actor received supporting link UPDATE privilege';
    EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
    END;
    DELETE FROM public.measure_claim_documents WHERE id=draft_link;
    GET DIAGNOSTICS n=ROW_COUNT;
    IF n<>0 THEN RAISE EXCEPTION 'Restricted actor detached a draft link'; END IF;
    EXECUTE 'RESET ROLE';
    -- Read as the operator so hidden or deleted rows cannot make this vacuous.
    IF EXISTS (SELECT FROM public.measure_claims WHERE id=refused_claim)
       OR EXISTS (SELECT FROM public.measure_claim_documents WHERE id=refused_link)
       OR NOT EXISTS (SELECT FROM public.measure_claims c WHERE c.id=draft_claim AND to_jsonb(c)=draft_before)
       OR NOT EXISTS (SELECT FROM public.measure_claim_documents a WHERE a.id=draft_link AND to_jsonb(a)=draft_link_before)
       OR NOT EXISTS (SELECT FROM public.measure_claims c WHERE c.id=claim AND to_jsonb(c)=claim_before)
       OR NOT EXISTS (SELECT FROM public.measure_claim_documents a WHERE a.id=link AND to_jsonb(a)=link_before) THEN
      RAISE EXCEPTION 'Restricted actor changed claims or supporting links';
    END IF;
  END LOOP;
  phase := 'authenticated member deletes draft and its link';
  PERFORM set_config('request.jwt.claim.sub',member_id::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',member_id,'role','authenticated')::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  DELETE FROM public.measure_claims WHERE id=draft_claim;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'Authenticated draft deletion did not delete one row'; END IF;
  EXECUTE 'RESET ROLE';
  IF EXISTS (SELECT FROM public.measure_claims WHERE id=draft_claim)
     OR EXISTS (SELECT FROM public.measure_claim_documents WHERE id=draft_link)
     OR NOT EXISTS (SELECT FROM public.measure_claims c WHERE c.id=claim AND to_jsonb(c)=claim_before)
     OR NOT EXISTS (SELECT FROM public.measure_claim_documents a WHERE a.id=link AND to_jsonb(a)=link_before) THEN
    RAISE EXCEPTION 'Draft deletion or cascade changed the submitted record';
  END IF;

  phase := 'owner review and stale decision';
  stale_version := (claim_before->>'updated_at')::timestamptz;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  UPDATE public.measure_claims SET status='under_review',decision_note='SYNTHETIC evidence checked'
    WHERE id=claim AND status='submitted' AND updated_at=stale_version;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 OR NOT EXISTS (SELECT FROM public.measure_claims WHERE id=claim AND status='under_review'
      AND decided_by=owner_id AND decided_at BETWEEN transaction_timestamp() AND clock_timestamp()
      AND updated_at>stale_version) THEN
    RAISE EXCEPTION 'Owner review or server attribution failed';
  END IF;
  SELECT to_jsonb(c) INTO STRICT claim_before FROM public.measure_claims c WHERE c.id=claim;
  -- Keep the status predicate current to test the timestamp predicate itself.
  UPDATE public.measure_claims SET status='approved' WHERE id=claim AND status='under_review'
    AND updated_at=stale_version;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>0 OR NOT EXISTS (SELECT FROM public.measure_claims c WHERE c.id=claim AND to_jsonb(c)=claim_before) THEN
    RAISE EXCEPTION 'Stale decision altered the reviewed claim';
  END IF;
  UPDATE public.measure_claims SET status='approved' WHERE id=claim AND status='under_review'
    AND updated_at=(claim_before->>'updated_at')::timestamptz;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 OR NOT EXISTS (SELECT FROM public.measure_claims WHERE id=claim AND status='approved'
      AND decided_by=owner_id AND decision_note='SYNTHETIC evidence checked'
      AND updated_at>(claim_before->>'updated_at')::timestamptz) THEN
    RAISE EXCEPTION 'Current owner approval failed';
  END IF;
  SELECT to_jsonb(c) INTO STRICT claim_before FROM public.measure_claims c WHERE c.id=claim;
  phase := 'approved request and decision remain fixed, 23514';
  BEGIN
    UPDATE public.measure_claims SET amount=121 WHERE id=claim;
    RAISE EXCEPTION 'Approved amount rewritten';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;
  BEGIN
    UPDATE public.measure_claims SET decision_note='SYNTHETIC overwritten decision' WHERE id=claim;
    RAISE EXCEPTION 'Approval note rewritten without a decision';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;
  IF NOT EXISTS (SELECT FROM public.measure_claims c WHERE c.id=claim AND to_jsonb(c)=claim_before) THEN
    RAISE EXCEPTION 'Refused approved changes altered row';
  END IF;

  phase := 'owner records reasoned denial';
  INSERT INTO public.measure_claims
    (id,workspace_id,measure_fund_id,recipient_id,period_id,fiscal_year_label,category_id,amount,status,submitted_on)
    VALUES (denied_claim,ws,fund,recipient,q1,'FY2030','streets',1,'submitted','2029-08-01');
  UPDATE public.measure_claims SET status='denied',denial_reason='SYNTHETIC ineligible cost' WHERE id=denied_claim;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 OR NOT EXISTS (SELECT FROM public.measure_claims WHERE id=denied_claim AND status='denied'
      AND decided_by=owner_id AND decided_at IS NOT NULL AND denial_reason='SYNTHETIC ineligible cost') THEN
    RAISE EXCEPTION 'Reasoned owner denial failed';
  END IF;
  EXECUTE 'RESET ROLE';
  phase := 'service_role trusted DELETE bypass on unlinked denied claim';
  -- The claim trigger handles INSERT/UPDATE only. BYPASSRLS service_role may
  -- delete non-draft claims and cascade their links. This is a trusted boundary.
  -- This fixture has no links; the authenticated deletion check above has one.
  EXECUTE 'SET LOCAL ROLE service_role';
  DELETE FROM public.measure_claims WHERE id=denied_claim;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'Expected trusted service DELETE bypass differs'; END IF;
  EXECUTE 'RESET ROLE';
  IF EXISTS (SELECT FROM public.measure_claims WHERE id=denied_claim) THEN
    RAISE EXCEPTION 'Trusted service DELETE did not remove its synthetic claim';
  END IF;
  IF (SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id) FROM public.kb_documents d
      WHERE d.id IN (doc,extra_doc,foreign_doc)) IS DISTINCT FROM documents_before THEN
    RAISE EXCEPTION 'Claim link operations changed source documents';
  END IF;

  phase := 'cap rule fixture';
  rule_body := jsonb_build_object('version',1,
    'offTheTop',jsonb_build_array(jsonb_build_object('id','admin','label','Administration','amount',100,
      'capAmount',100,'capBasis','fiscal_year')),
    'categories',jsonb_build_array(jsonb_build_object('id','streets','label','Streets',
      'percentOfAllocable',100,'distribution',jsonb_build_object('kind','pooled'))),
    'basisDefinitions','[]'::jsonb);
  INSERT INTO public.measure_allocation_rules
    (id,workspace_id,measure_fund_id,rule,effective_from,adopted_note,stated_by,stated_on)
    VALUES (initial_rule,ws,fund,rule_body,'2029-07-01','SYNTHETIC initial annual cap',owner_id,'2029-07-01'),
      (amended_rule,ws,fund,jsonb_set(rule_body,'{offTheTop,0,capAmount}','80'::jsonb),
       '2029-10-01','SYNTHETIC lower annual cap',owner_id,'2029-10-01');
  EXECUTE 'SET LOCAL ROLE authenticated';
  -- Nonempty allocations and reserves ensure a refused replacement must undo
  -- deletes and inserts across all three financial child tables.
  allocation_rows := jsonb_build_array(jsonb_build_object('workspace_id',ws,'measure_fund_id',fund,
    'period_id',q1,'category_id','streets','allocation_rule_id',initial_rule,'amount',910,
    'computation_basis','descriptor','stated_by',owner_id,'stated_on','2029-08-01'));
  take_rows := jsonb_build_array(jsonb_build_object('workspace_id',ws,'measure_fund_id',fund,
    'period_id',q1,'off_the_top_id','admin','label','Administration','allocation_rule_id',initial_rule,
    'amount',80,'uncapped_amount',100,'cap_amount',100,'cap_basis','fiscal_year','cap_status','capped',
    'stated_by',owner_id,'stated_on','2029-08-01'));
  reserve_rows := jsonb_build_array(jsonb_build_object('workspace_id',ws,'measure_fund_id',fund,
    'period_id',q1,'reserve_id','history','label','SYNTHETIC reserve','basis_kind','gross',
    'basis_amount',1000,'percent',1,'amount',10,'computed_amount',10,'allocation_rule_id',initial_rule,
    'stated_by',owner_id,'stated_on','2029-08-01'));
  phase := 'Q1 deduction 80 under annual cap 100';
  PERFORM public.replace_measure_period_allocation(fund,q1,allocation_rows,take_rows,reserve_rows);
  phase := 'Q2 zero deduction records later annual cap 80';
  PERFORM public.replace_measure_period_allocation(fund,q2,
    jsonb_set(jsonb_set(jsonb_set(allocation_rows,'{0,period_id}',to_jsonb(q2)),
      '{0,allocation_rule_id}',to_jsonb(amended_rule)),'{0,amount}','990'::jsonb),
    jsonb_set(jsonb_set(jsonb_set(jsonb_set(take_rows,'{0,period_id}',to_jsonb(q2)),
      '{0,allocation_rule_id}',to_jsonb(amended_rule)),'{0,amount}','0'::jsonb),'{0,cap_amount}','80'::jsonb),
    jsonb_set(jsonb_set(reserve_rows,'{0,period_id}',to_jsonb(q2)),
      '{0,allocation_rule_id}',to_jsonb(amended_rule)));
  IF (SELECT count(*) FROM public.measure_allocations WHERE measure_fund_id=fund)<>2
     OR (SELECT count(*) FROM public.measure_period_reserve WHERE measure_fund_id=fund AND amount=10)<>2
     OR (SELECT count(*) FROM public.measure_period_off_the_top WHERE measure_fund_id=fund)<>2
     OR NOT EXISTS (SELECT FROM public.measure_allocations WHERE period_id=q1 AND amount=910)
     OR NOT EXISTS (SELECT FROM public.measure_allocations WHERE period_id=q2 AND amount=990)
     OR NOT EXISTS (SELECT FROM public.measure_period_off_the_top WHERE period_id=q1 AND amount=80
       AND cap_amount=100 AND allocation_rule_id=initial_rule)
     OR NOT EXISTS (SELECT FROM public.measure_period_off_the_top WHERE period_id=q2 AND amount=0
       AND cap_amount=80 AND allocation_rule_id=amended_rule) THEN
    RAISE EXCEPTION 'Valid period allocations, reserves or annual limits differ';
  END IF;
  SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) INTO allocations_before
    FROM public.measure_allocations a WHERE a.measure_fund_id=fund;
  SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) INTO takes_before
    FROM public.measure_period_off_the_top t WHERE t.measure_fund_id=fund;
  SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) INTO reserves_before
    FROM public.measure_period_reserve r WHERE r.measure_fund_id=fund;
  phase := 'Q1 correction 80.01 refused by later limit, P0CAP';
  BEGIN
    PERFORM public.replace_measure_period_allocation(fund,q1,
      jsonb_set(allocation_rows,'{0,amount}','909.99'::jsonb),
      jsonb_set(take_rows,'{0,amount}','80.01'::jsonb),reserve_rows);
    RAISE EXCEPTION 'Earlier correction exceeded later recorded cap';
  EXCEPTION WHEN SQLSTATE 'P0CAP' THEN NULL;
  END;
  IF (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.measure_allocations a
       WHERE a.measure_fund_id=fund) IS DISTINCT FROM allocations_before
     OR (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.measure_period_off_the_top t
       WHERE t.measure_fund_id=fund) IS DISTINCT FROM takes_before
     OR (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM public.measure_period_reserve r
       WHERE r.measure_fund_id=fund) IS DISTINCT FROM reserves_before THEN
    RAISE EXCEPTION 'Refused replacement failed to retain all three row sets';
  END IF;

  phase := 'service direct correction 80.01 also refused, P0CAP';
  EXECUTE 'RESET ROLE';
  EXECUTE 'SET LOCAL ROLE service_role';
  BEGIN
    UPDATE public.measure_period_off_the_top SET amount=80.01 WHERE period_id=q1 AND measure_fund_id=fund;
    RAISE EXCEPTION 'Direct correction escaped later recorded cap';
  EXCEPTION WHEN SQLSTATE 'P0CAP' THEN NULL;
  END;
  IF (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.measure_allocations a
       WHERE a.measure_fund_id=fund) IS DISTINCT FROM allocations_before
     OR (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.measure_period_off_the_top t
       WHERE t.measure_fund_id=fund) IS DISTINCT FROM takes_before
     OR (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM public.measure_period_reserve r
       WHERE r.measure_fund_id=fund) IS DISTINCT FROM reserves_before THEN
    RAISE EXCEPTION 'Refused direct correction altered financial rows';
  END IF;
  EXECUTE 'RESET ROLE';
  -- Notices and failures contain only fixed labels and SQLSTATE, never UUIDs,
  -- row values, raw database error text or RPC results.
  RAISE NOTICE 'measure probe: claim deletion, viewer and outside reads/writes, trusted service DELETE, years, backup, stale decisions and later annual cap checked';
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'MEASURE PROBE FAILED at % (SQLSTATE %); no behavior pass',phase,SQLSTATE;
END $probe$;
ROLLBACK;
