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
    SELECT 'project_decisions keeps its ten columns', count(*), 10
      FROM pg_catalog.pg_attribute
      WHERE attrelid = 'public.project_decisions'::regclass AND attnum > 0 AND NOT attisdropped
    UNION ALL
    SELECT 'recorded clears are readable and insertable under row security only', count(*), 1
      FROM pg_catalog.pg_class c
      WHERE c.oid = to_regclass('public.project_budget_clears') AND c.relrowsecurity
        AND has_table_privilege('authenticated', c.oid, 'SELECT') AND has_table_privilege('authenticated', c.oid, 'INSERT')
        AND NOT has_table_privilege('authenticated', c.oid, 'UPDATE, DELETE, TRUNCATE')
        AND NOT has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
        AND NOT has_table_privilege('service_role', c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')
    UNION ALL
    SELECT 'recorded clear insert checks author, budget and role', count(*), 1
      FROM pg_catalog.pg_policy p
      WHERE p.polrelid = to_regclass('public.project_budget_clears') AND p.polcmd = 'a'
        AND pg_get_expr(p.polwithcheck, p.polrelid) LIKE '%created_by%budget_amount IS NULL%workspace_member_can_write%'
    UNION ALL
    SELECT 'decision insert still requires a writer', count(*), 1
      FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
      WHERE c.oid = 'public.project_decisions'::regclass AND c.relrowsecurity
        AND p.polname = 'project_decisions_writer_only_insert' AND NOT p.polpermissive AND p.polcmd = 'a'
        AND pg_get_expr(p.polwithcheck, p.polrelid) LIKE '%workspace_member_can_write%'
    UNION ALL
    SELECT 'clear checks amount and writes a recorded decision', count(*), 1
      FROM pg_catalog.pg_proc
      WHERE oid = to_regprocedure('public.clear_project_budget(uuid,uuid,numeric,jsonb)')
        AND prosrc LIKE '%budget_amount = p_from%' AND prosrc LIKE '%INSERT INTO public.project_decisions%'
        AND prosrc LIKE '%INSERT INTO public.project_budget_clears%'
    UNION ALL
    SELECT 'authenticated caller functions', count(*), 2
      FROM pg_catalog.pg_proc
      WHERE oid IN (to_regprocedure('public.change_program_links(uuid,jsonb,jsonb)'),
                    to_regprocedure('public.clear_project_budget(uuid,uuid,numeric,jsonb)'))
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
