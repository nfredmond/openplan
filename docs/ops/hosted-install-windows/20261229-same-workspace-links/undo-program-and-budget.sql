-- Removes 20261229000400 and 20261229000500. Run it in one transaction. It
-- refuses once a budget clear is recorded: keep that history and repair forward.
-- Remove the two matching history entries in the same transaction, only if every
-- step succeeds.
--
-- Dropping the table takes ACCESS EXCLUSIVE on it and on project_decisions until
-- the commit, so reads and writes on both wait. If a lock takes more than a
-- second, everything rolls back. Run it again then.
SET LOCAL lock_timeout = '1s';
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
