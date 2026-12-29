-- Same transaction as the migrations. A mismatch aborts the installation.
DO $check$
DECLARE failures text;
BEGIN
  WITH found(name, actual, expected) AS (
    SELECT 'trigger functions run as owner with an empty search_path', count(*), 2::bigint
      FROM pg_catalog.pg_proc
      WHERE oid IN (to_regprocedure('public.refuse_cross_workspace_link()'), to_regprocedure('public.refuse_linked_record_move()'))
        AND prosecdef AND proconfig = ARRAY['search_path=""']
    UNION ALL
    SELECT 'lookup function runs as caller with an empty search_path', count(*), 1
      FROM pg_catalog.pg_proc
      WHERE oid = to_regprocedure('public.linked_record_scope(text,uuid)')
        AND NOT prosecdef AND proconfig = ARRAY['search_path=""']
    UNION ALL
    SELECT 'execute held by an API role', count(*), 0
      FROM pg_catalog.pg_proc p, unnest(ARRAY['anon', 'authenticated', 'service_role']) AS caller
      WHERE p.pronamespace = 'public'::regnamespace
        AND p.proname IN ('refuse_cross_workspace_link', 'refuse_linked_record_move', 'linked_record_scope')
        AND has_function_privilege(caller, p.oid, 'EXECUTE')
    UNION ALL
    SELECT 'link and move checks that lock what they read', count(*), 2
      FROM pg_catalog.pg_proc
      WHERE (oid = to_regprocedure('public.linked_record_scope(text,uuid)') AND provolatile = 'v' AND prosrc LIKE '%FOR KEY SHARE%')
        OR (oid = to_regprocedure('public.refuse_linked_record_move()') AND provolatile = 'v' AND prosrc LIKE '%FOR UPDATE%')
    UNION ALL
    SELECT 'program links lock and count', count(*), 1
      FROM pg_catalog.pg_proc
      WHERE oid = to_regprocedure('public.change_program_links(uuid,jsonb,jsonb)')
        AND prosrc LIKE '%FOR UPDATE%' AND prosrc LIKE '%final_count > 500 AND final_count > prior_count%'
    UNION ALL
    SELECT 'authenticated caller functions', count(*), 1
      FROM pg_catalog.pg_proc
      WHERE oid IN (to_regprocedure('public.change_program_links(uuid,jsonb,jsonb)'))
        AND NOT prosecdef AND proconfig = ARRAY['search_path=""'] AND provolatile = 'v'
        AND has_function_privilege('authenticated', oid, 'EXECUTE')
        AND NOT has_function_privilege('anon', oid, 'EXECUTE')
        AND NOT has_function_privilege('service_role', oid, 'EXECUTE')
    UNION ALL
    SELECT 'enabled link triggers', count(*), 27
      FROM pg_catalog.pg_trigger
      WHERE tgname = 'A_same_workspace_links' AND tgenabled = 'O'
        AND tgfoid = to_regprocedure('public.refuse_cross_workspace_link()')
    UNION ALL
    SELECT 'enabled move triggers', count(*), 22
      FROM pg_catalog.pg_trigger
      WHERE tgname = 'linked_record_keeps_workspace' AND tgenabled = 'O'
        AND tgfoid = to_regprocedure('public.refuse_linked_record_move()')
  )
  SELECT string_agg(format('%s: %s, expected %s', name, actual, expected), '; ') INTO failures
  FROM found WHERE actual <> expected;
  IF failures IS NOT NULL THEN
    RAISE EXCEPTION 'same-workspace links: %', failures;
  END IF;
END
$check$;
