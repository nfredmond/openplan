-- Removes 20261229000400 and 20261229000500. It refuses once a budget clear is
-- recorded: keep that history and repair forward. Send it to the hosted database
-- as a new migration: see Undo in the README. The old history rows stay.
--
-- Dropping the table takes ACCESS EXCLUSIVE on it and on project_decisions until
-- the commit, so reads and writes on both wait. The kit sets a lock timeout of
-- one second. After a timeout everything rolls back.
LOCK TABLE public.project_budget_clears IN SHARE ROW EXCLUSIVE MODE;
DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM public.project_budget_clears) THEN
    RAISE EXCEPTION 'Keep the decision history. Use a forward repair.';
  END IF;
END
$guard$;
DROP FUNCTION public.clear_project_budget(uuid, uuid, numeric, jsonb);
DROP TABLE public.project_budget_clears;
DROP FUNCTION public.change_program_links(uuid, jsonb, jsonb);
