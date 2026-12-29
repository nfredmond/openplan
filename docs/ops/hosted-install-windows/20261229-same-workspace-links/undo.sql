-- Before app cutover only. Run in one transaction. Remove the five matching
-- history entries in that transaction only if every step succeeds.
LOCK TABLE public.project_decisions IN SHARE ROW EXCLUSIVE MODE;
DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM public.project_decisions WHERE decision_kind IS NOT NULL) THEN
    RAISE EXCEPTION 'Keep the decision history. Use a forward repair.';
  END IF;
END
$guard$;
DROP FUNCTION public.clear_project_budget(uuid, uuid, numeric, jsonb);
ALTER TABLE public.project_decisions DROP COLUMN decision_kind;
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
