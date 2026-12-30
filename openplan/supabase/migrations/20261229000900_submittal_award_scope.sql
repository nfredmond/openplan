-- All three tables already take the 713,1 handoff statement lock.
-- Lock both parents on a new link. A second FK would break the existing
-- unqualified funding_awards(title) embed. See also guard_handoff_record.
-- The invoker can already read both sides of every valid workspace link.
CREATE FUNCTION public.check_submittal_award_scope() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_NAME = 'project_submittals' THEN
    IF NEW.funding_award_id IS NULL OR (TG_OP='UPDATE' AND
      (NEW.project_id,NEW.funding_award_id) IS NOT DISTINCT FROM (OLD.project_id,OLD.funding_award_id))
      THEN RETURN NEW; END IF;
    PERFORM FROM public.projects p JOIN public.funding_awards a
      ON a.project_id=p.id AND a.workspace_id=p.workspace_id
      WHERE p.id=NEW.project_id AND a.id=NEW.funding_award_id FOR SHARE OF p,a;
    IF FOUND THEN RETURN NEW; END IF;
  ELSIF TG_TABLE_NAME = 'funding_awards' THEN
    -- Restrict only moves that would break an existing valid link. Both
    -- parent checks use the existing project_submittals(project_id,...) index.
    IF NOT EXISTS (SELECT FROM public.project_submittals s JOIN public.projects p ON p.id=s.project_id
        WHERE s.project_id=OLD.project_id AND s.funding_award_id=OLD.id AND p.workspace_id=OLD.workspace_id)
      THEN RETURN NEW; END IF;
  ELSE
    IF NOT EXISTS (SELECT FROM public.project_submittals s JOIN public.funding_awards a ON a.id=s.funding_award_id
        WHERE s.project_id=OLD.id AND a.project_id=OLD.id AND a.workspace_id=OLD.workspace_id)
      THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'Choose an award recorded on this project.' USING ERRCODE='23503';
END $$;
REVOKE ALL ON FUNCTION public.check_submittal_award_scope() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER submittal_award_scope BEFORE INSERT OR UPDATE OF project_id,funding_award_id
  ON public.project_submittals FOR EACH ROW EXECUTE FUNCTION public.check_submittal_award_scope();
CREATE TRIGGER submittal_award_scope BEFORE UPDATE OF project_id,workspace_id
  ON public.funding_awards FOR EACH ROW
  WHEN (NEW.project_id IS DISTINCT FROM OLD.project_id OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id)
  EXECUTE FUNCTION public.check_submittal_award_scope();
CREATE TRIGGER submittal_award_scope BEFORE UPDATE OF workspace_id
  ON public.projects FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id)
  EXECUTE FUNCTION public.check_submittal_award_scope();
