-- Removes 20261229000100 to 20261229000300. Works at any time, before or after
-- the other undo. It changes no stored row. Links between workspaces can be
-- saved again afterwards. Send it to the hosted database as a new migration:
-- see Undo in the README. The old history rows stay.
--
-- Dropping a trigger takes ACCESS EXCLUSIVE on its table until the commit, so
-- reads and writes on 39 tables wait. The kit sets a lock timeout of one second.
-- After a timeout everything rolls back.
DO $undo$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT tgname, tgrelid::regclass AS on_table
    FROM pg_catalog.pg_trigger
    WHERE tgfoid IN (to_regprocedure('public.refuse_cross_workspace_link()'), to_regprocedure('public.refuse_linked_record_move()'))
    ORDER BY tgrelid::regclass::text, tgname
  LOOP
    EXECUTE format('DROP TRIGGER %I ON %s', t.tgname, t.on_table);
  END LOOP;
END
$undo$;
DROP FUNCTION public.refuse_linked_record_move();
DROP FUNCTION public.refuse_cross_workspace_link();
DROP FUNCTION public.linked_record_scope(text, uuid);
