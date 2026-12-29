-- No default or backfill. Existing decisions and older writers keep the
-- legacy title and impact convention until they have a kind.
ALTER TABLE public.project_decisions ADD COLUMN decision_kind text;

-- The project update and decision insert use the same policies as direct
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
    id, project_id, title, rationale, status, impact_summary, decided_at, created_by, decision_kind
  ) VALUES (
    (p_decision->>'id')::uuid, p_project_id, p_decision->>'title', p_decision->>'rationale',
    'approved', p_decision->>'impact_summary', (p_decision->>'decided_at')::timestamptz, auth.uid(), 'budget_clear'
  );
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Budget decision was not saved';
  END IF;
  RETURN saved;
END
$function$;

REVOKE ALL ON FUNCTION public.clear_project_budget(uuid, uuid, numeric, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.clear_project_budget(uuid, uuid, numeric, jsonb) TO authenticated;
