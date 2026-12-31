-- Run in the kit's rollback-only probe mode. Never create a record or change an account.
DO $checks$
DECLARE ghost uuid := gen_random_uuid();
BEGIN
  IF public.record_money('12.01') IS DISTINCT FROM 12.01 THEN RAISE EXCEPTION 'Amount check failed'; END IF;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',ghost,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  IF EXISTS (SELECT FROM public.submittal_steps)
     OR EXISTS (SELECT FROM public.report_deliveries)
     OR EXISTS (SELECT FROM public.measure_retention_payments)
     OR EXISTS (SELECT FROM public.measure_observations)
     OR EXISTS (SELECT FROM public.rtp_measure_results)
     OR EXISTS (SELECT FROM public.request_cost_links)
     OR EXISTS (SELECT FROM public.request_receipts)
     OR EXISTS (SELECT FROM public.award_contributions)
     OR EXISTS (SELECT FROM public.program_schedule_editions)
     OR public.read_program_schedule(ghost,ghost,NULL) IS NOT NULL
  THEN RAISE EXCEPTION 'Record outside membership'; END IF;
  BEGIN
    PERFORM public.record_writer(ghost,true);
    RAISE EXCEPTION 'Internal helper executable';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.request_receipt_totals(ghost);
    RAISE EXCEPTION 'Receipt totals callable';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF has_function_privilege(current_user,
      'public.record_request_receipts(uuid,timestamptz,uuid,jsonb)','EXECUTE') IS DISTINCT FROM false
  THEN RAISE EXCEPTION 'Receipt entry opened before old readers retired'; END IF;
  RESET ROLE;
  SET LOCAL ROLE anon;
  IF has_function_privilege(current_user,'public.read_program_schedule(uuid,uuid,integer)','EXECUTE') IS DISTINCT FROM false
  THEN RAISE EXCEPTION 'Anonymous schedule read'; END IF;
  BEGIN
    PERFORM 1 FROM public.report_deliveries LIMIT 1;
    RAISE EXCEPTION 'Anonymous delivery read';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.read_program_schedule(ghost,ghost,NULL);
    RAISE EXCEPTION 'Anonymous schedule read';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
END
$checks$;
ROLLBACK;
