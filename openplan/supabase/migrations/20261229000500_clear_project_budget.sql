-- Which approved decisions cleared a project budget. The link lives outside
-- project_decisions because stored checksums and API replies cover that whole
-- row, so a new column there would report every old decision as changed.
-- No backfill. Older clears are still recognized by their generated wording.
CREATE TABLE public.project_budget_clears (
  decision_id uuid PRIMARY KEY REFERENCES public.project_decisions(id) ON DELETE CASCADE
);
ALTER TABLE public.project_budget_clears ENABLE ROW LEVEL SECURITY;

CREATE POLICY project_budget_clears_read ON public.project_budget_clears
  FOR SELECT TO authenticated USING (EXISTS (
    SELECT 1 FROM public.project_decisions d
    JOIN public.projects p ON p.id = d.project_id
    JOIN public.workspace_members wm ON wm.workspace_id = p.workspace_id
    WHERE d.id = project_budget_clears.decision_id AND wm.user_id = (SELECT auth.uid())
  ));
-- The function below runs as the caller, so the caller needs this policy. It
-- accepts only the caller's own approved decision on a project with no budget.
CREATE POLICY project_budget_clears_insert ON public.project_budget_clears
  FOR INSERT TO authenticated WITH CHECK (EXISTS (
    SELECT 1 FROM public.project_decisions d
    JOIN public.projects p ON p.id = d.project_id
    WHERE d.id = project_budget_clears.decision_id AND d.status = 'approved'
      AND d.created_by = (SELECT auth.uid()) AND p.budget_amount IS NULL
      AND public.workspace_member_can_write(p.workspace_id)
  ));

REVOKE ALL ON public.project_budget_clears FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.project_budget_clears TO authenticated;
GRANT SELECT ON public.project_budget_clears TO service_role;

-- The project update and both inserts use the same policies as direct
-- writes. Never accept a project, author or approval status from the JSON.
CREATE FUNCTION public.clear_project_budget(
  p_project_id uuid, p_workspace_id uuid, p_from numeric, p_decision jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  saved jsonb;
BEGIN
  IF nullif(btrim(p_decision->>'rationale'), '') IS NULL OR p_decision->>'decided_at' IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'A reason and approval date are required';
  END IF;

  UPDATE public.projects SET budget_amount = NULL
    WHERE id = p_project_id AND workspace_id = p_workspace_id AND budget_amount = p_from
    RETURNING jsonb_build_object('id', id, 'budget_amount', budget_amount::text, 'updated_at', updated_at)
    INTO saved;
  IF NOT FOUND THEN RETURN NULL; END IF;

  INSERT INTO public.project_decisions (
    id, project_id, title, rationale, status, impact_summary, decided_at, created_by
  ) VALUES (
    (p_decision->>'id')::uuid, p_project_id, p_decision->>'title', p_decision->>'rationale',
    'approved', p_decision->>'impact_summary', (p_decision->>'decided_at')::timestamptz, auth.uid()
  );
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Budget decision was not saved';
  END IF;
  INSERT INTO public.project_budget_clears (decision_id) VALUES ((p_decision->>'id')::uuid);
  RETURN saved;
END
$function$;

REVOKE ALL ON FUNCTION public.clear_project_budget(uuid, uuid, numeric, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.clear_project_budget(uuid, uuid, numeric, jsonb) TO authenticated;
