-- Removes 20261229000100 to 20261229000300. Run it in one transaction, at any
-- time, before or after the other undo. It changes no stored row. Links between
-- workspaces can be saved again afterwards. Remove the three matching history
-- entries in the same transaction, only if every step succeeds.
--
-- Dropping a trigger takes ACCESS EXCLUSIVE on its table until the commit, so
-- reads and writes on 39 tables wait. If a lock takes more than a second,
-- everything rolls back. Run it again then.
SET LOCAL lock_timeout = '1s';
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
