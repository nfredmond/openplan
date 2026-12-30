-- 20261229050000
DO $check$
DECLARE f regprocedure := 'public.bill_contract_actuals(uuid,uuid,jsonb)'::regprocedure;
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc WHERE oid = f
      AND encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') = '5bfd87cd418e1c1b5d9af1c3186d33f40b2fca3c695448cc7e65ec6a5229a854'
      AND prosecdef AND proconfig = ARRAY['search_path=pg_catalog, public, pg_temp']
      AND has_function_privilege('service_role', f, 'EXECUTE')
      AND NOT has_function_privilege('authenticated', f, 'EXECUTE')
      AND NOT has_function_privilege('anon', f, 'EXECUTE')
  ) THEN RAISE EXCEPTION 'Billing review or grants differ'; END IF;
END
$check$;
