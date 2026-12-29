DO $check$
DECLARE f regprocedure;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_index WHERE indexrelid = to_regclass('public.idx_safety_crashes_workspace_place')
      AND indrelid = 'public.safety_crashes'::regclass AND indisvalid AND indisready AND indpred IS NULL
      AND pg_get_indexdef(indexrelid) LIKE '%USING btree (workspace_id, latitude, longitude)')
  THEN RAISE EXCEPTION 'The crash place index is missing or differs'; END IF;
  FOREACH f IN ARRAY ARRAY[
    'public.engagement_items_with_nearby_crashes(uuid,uuid,double precision,integer,integer)'::regprocedure,
    'public.safety_ksi_tract_burden_for_ingests(uuid,uuid[],double precision,double precision,double precision,double precision,uuid,text[],integer)'::regprocedure,
    'public.safety_ksi_tract_burden(uuid,double precision,double precision,double precision,double precision,uuid,text[],integer)'::regprocedure]
  LOOP
    IF NOT EXISTS (SELECT FROM pg_proc WHERE oid = f AND NOT prosecdef AND provolatile = 's'
        AND proconfig = ARRAY['search_path=public, pg_catalog']
        AND prosrc ~ 'latitude BETWEEN [pt]\.south AND [pt]\.north'
        AND prosrc ~ 'longitude BETWEEN [pt]\.west AND [pt]\.east'
        AND prosrc ~ 'ST_DWithin|ST_Covers')
    THEN RAISE EXCEPTION '% differs', f; END IF;
    IF NOT has_function_privilege('authenticated', f, 'EXECUTE')
      OR NOT has_function_privilege('service_role', f, 'EXECUTE')
    THEN RAISE EXCEPTION 'Permissions on % differ', f; END IF;
  END LOOP;
END
$check$;
