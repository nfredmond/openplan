-- Same transaction as the migrations. A mismatch aborts the installation.
DO $check$
DECLARE failures text;
BEGIN
  WITH link_function(signature, definer, body_md5) AS (VALUES
    ('public.linked_record_scope(text,uuid)', false, 'a54555afbe2f506e2157ef789c154387'),
    ('public.refuse_cross_workspace_link()', true, '012d11c28d21747b67f722b505ab3aef'),
    ('public.refuse_linked_record_move()', true, '8ba41dd6e1494ccd6601289caec70ffb')
  ), installed AS (
    SELECT p.*, e.definer, e.body_md5
      FROM link_function e JOIN pg_catalog.pg_proc p ON p.oid = to_regprocedure(e.signature)
  ), found(name, actual, expected) AS (
    SELECT 'link functions with the written body and settings', count(*), 3::bigint
      FROM installed
      WHERE md5(replace(prosrc, E'\r\n', E'\n')) = body_md5
        AND prosecdef = definer AND provolatile = 'v' AND proconfig = ARRAY['search_path=""']
    UNION ALL
    SELECT 'link functions owned by postgres', count(*), 3
      FROM installed WHERE proowner = 'postgres'::regrole
    UNION ALL
    SELECT 'link functions only their owner can execute', count(*), 3
      FROM installed
      WHERE (SELECT array_agg(a.grantee) = ARRAY[proowner] AND bool_and(a.privilege_type = 'EXECUTE' AND NOT a.is_grantable)
               FROM pg_catalog.aclexplode(coalesce(proacl, pg_catalog.acldefault('f', proowner))) a)
    UNION ALL
    SELECT 'trigger functions whose owner can run the lookup', count(*), 2
      FROM installed
      WHERE definer AND has_function_privilege(proowner, to_regprocedure('public.linked_record_scope(text,uuid)'), 'EXECUTE')
    UNION ALL
    -- The function's schema is printed only when it is off the search path.
    SELECT 'link and move triggers as written', count(*), 49
      FROM pg_catalog.pg_trigger t
      WHERE t.tgfoid IN (SELECT oid FROM installed)
        AND (SELECT md5(string_agg(replace(pg_get_triggerdef(d.oid), ' EXECUTE FUNCTION public.', ' EXECUTE FUNCTION '), E'\n'
                                   ORDER BY c.relname COLLATE "C", d.tgname COLLATE "C"))
               FROM pg_catalog.pg_trigger d JOIN pg_catalog.pg_class c ON c.oid = d.tgrelid
               WHERE d.tgfoid IN (SELECT oid FROM installed)) = '6ae316774213a993a3407e2ba4da0fc4'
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
    SELECT 'recorded clear policies as written, and no others', count(*), 2
      FROM pg_catalog.pg_policy p
      WHERE p.polrelid = to_regclass('public.project_budget_clears')
        AND (SELECT md5(string_agg(replace(format('%s %s %s %s %s %s', d.polname, d.polcmd, d.polpermissive, d.polroles::regrole[],
                                                  pg_get_expr(d.polqual, d.polrelid), pg_get_expr(d.polwithcheck, d.polrelid)), 'public.', ''),
                                   E'\n' ORDER BY d.polname COLLATE "C"))
               FROM pg_catalog.pg_policy d WHERE d.polrelid = p.polrelid) = '1f6cddf6f3c92c9a37e0a8a3c0bd2ae5'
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
