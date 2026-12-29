-- Takes all four migrations out again. No row was changed by them, so nothing
-- else needs restoring. Run in one transaction, then remove the four entries
-- from supabase_migrations.schema_migrations.
DROP FUNCTION public.change_program_links(uuid, jsonb, jsonb);
DO $undo$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT tgname, tgrelid::regclass AS on_table
    FROM pg_catalog.pg_trigger
    WHERE tgfoid IN (to_regprocedure('public.refuse_cross_workspace_link()'), to_regprocedure('public.refuse_linked_record_move()'))
  LOOP
    EXECUTE format('DROP TRIGGER %I ON %s', t.tgname, t.on_table);
  END LOOP;
END
$undo$;
DROP FUNCTION public.refuse_linked_record_move();
DROP FUNCTION public.refuse_cross_workspace_link();
DROP FUNCTION public.linked_record_scope(text, uuid);
