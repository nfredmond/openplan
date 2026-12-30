-- Read only. Require one row, billing writer|1, before replacing the function.
SELECT 'billing writer|' || count(*) FROM pg_catalog.pg_proc
WHERE oid = 'public.bill_contract_actuals(uuid,uuid,jsonb)'::regprocedure
  AND encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') = 'c7e33fec7f89c9777d67914d0f49a613509e16dcc223387a350c5bbfb1700cec'
  AND prosecdef AND proconfig = ARRAY['search_path=pg_catalog, public, pg_temp']
  AND has_function_privilege('service_role', oid, 'EXECUTE')
  AND NOT has_function_privilege('authenticated', oid, 'EXECUTE')
  AND NOT has_function_privilege('anon', oid, 'EXECUTE');
