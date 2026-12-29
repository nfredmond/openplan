-- Keep a model run, a scenario entry and a network connector from naming a
-- record in another workspace.
--
-- Row access checks each record on its own. A person who can edit in two
-- workspaces passes every check while pairing one workspace's run with the
-- other's model or scenario, and the Data API takes the write directly. The app
-- routes refuse the pair. This makes the database refuse it for every writer.
--
-- Rows already stored are neither read nor changed. A link is checked when the
-- row is inserted, when the link changes, and when the row moves to another
-- workspace, so an old row that breaks the rule stays editable elsewhere, and
-- ON DELETE SET NULL still clears its links.
--
-- A record in another workspace and a record that does not exist get the same
-- answer, so the refusal tells a caller nothing new. For that the triggers run
-- AFTER the row's own access rules, which answer a stranger first, and their
-- capital A sorts them before the foreign keys' own RI_ triggers.
--
-- model_runs.project_id is not listed: model_runs_project_workspace_fk already
-- holds it to the run's workspace.

-- The workspace a record belongs to, or null when there is no such record.
-- A network zone belongs to a package version instead, because its connectors
-- must stay inside that version. The singular names are the link_type values
-- of model_links, plan_links and program_links.
--
-- Each record read is locked FOR KEY SHARE, the lock a foreign key takes, until
-- the caller's transaction ends. refuse_linked_record_move() (20261229000300)
-- takes the lock that conflicts with it, so a link and a move made at the same
-- moment wait for each other and the second one sees the first. Ordinary edits
-- to the record are not held up. The locks make this function VOLATILE.
CREATE OR REPLACE FUNCTION public.linked_record_scope(p_kind text, p_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  CASE p_kind
    WHEN 'projects', 'project_record' THEN
      RETURN (SELECT workspace_id FROM public.projects WHERE id = p_id FOR KEY SHARE);
    WHEN 'runs', 'run' THEN
      RETURN (SELECT workspace_id FROM public.runs WHERE id = p_id FOR KEY SHARE);
    WHEN 'model_runs' THEN
      RETURN (SELECT workspace_id FROM public.model_runs WHERE id = p_id FOR KEY SHARE);
    WHEN 'county_runs' THEN
      RETURN (SELECT workspace_id FROM public.county_runs WHERE id = p_id FOR KEY SHARE);
    WHEN 'models' THEN
      RETURN (SELECT workspace_id FROM public.models WHERE id = p_id FOR KEY SHARE);
    WHEN 'scenario_sets', 'scenario_set' THEN
      RETURN (SELECT workspace_id FROM public.scenario_sets WHERE id = p_id FOR KEY SHARE);
    WHEN 'scenario_entries' THEN
      RETURN public.linked_record_scope('scenario_sets',
        (SELECT scenario_set_id FROM public.scenario_entries WHERE id = p_id FOR KEY SHARE));
    WHEN 'network_packages' THEN
      RETURN (SELECT workspace_id FROM public.network_packages WHERE id = p_id FOR KEY SHARE);
    WHEN 'network_package_versions' THEN
      RETURN public.linked_record_scope('network_packages',
        (SELECT package_id FROM public.network_package_versions WHERE id = p_id FOR KEY SHARE));
    WHEN 'network_zones' THEN
      RETURN (SELECT package_version_id FROM public.network_zones WHERE id = p_id FOR KEY SHARE);
    WHEN 'plans', 'plan' THEN
      RETURN (SELECT workspace_id FROM public.plans WHERE id = p_id FOR KEY SHARE);
    WHEN 'programs' THEN
      RETURN (SELECT workspace_id FROM public.programs WHERE id = p_id FOR KEY SHARE);
    WHEN 'reports', 'report' THEN
      RETURN (SELECT workspace_id FROM public.reports WHERE id = p_id FOR KEY SHARE);
    WHEN 'report_artifacts' THEN
      RETURN public.linked_record_scope('reports',
        (SELECT report_id FROM public.report_artifacts WHERE id = p_id FOR KEY SHARE));
    WHEN 'engagement_campaigns', 'engagement_campaign' THEN
      RETURN (SELECT workspace_id FROM public.engagement_campaigns WHERE id = p_id FOR KEY SHARE);
    WHEN 'rtp_cycles' THEN
      RETURN (SELECT workspace_id FROM public.rtp_cycles WHERE id = p_id FOR KEY SHARE);
    WHEN 'rtp_cycle_chapters' THEN
      RETURN (SELECT workspace_id FROM public.rtp_cycle_chapters WHERE id = p_id FOR KEY SHARE);
    WHEN 'land_use_plans' THEN
      RETURN (SELECT workspace_id FROM public.land_use_plans WHERE id = p_id FOR KEY SHARE);
    WHEN 'funding_opportunities' THEN
      RETURN (SELECT workspace_id FROM public.funding_opportunities WHERE id = p_id FOR KEY SHARE);
    WHEN 'kb_documents' THEN
      RETURN (SELECT workspace_id FROM public.kb_documents WHERE id = p_id FOR KEY SHARE);
    WHEN 'data_connectors' THEN
      RETURN (SELECT workspace_id FROM public.data_connectors WHERE id = p_id FOR KEY SHARE);
    WHEN 'data_datasets', 'data_dataset' THEN
      RETURN (SELECT workspace_id FROM public.data_datasets WHERE id = p_id FOR KEY SHARE);
    ELSE
      RETURN NULL;
  END CASE;
END;
$$;

-- Trigger arguments:
--   first, how the row says where it belongs: a column that holds the workspace
--   (or package version) itself, or 'column=table' for a parent record that does;
--   then one 'column=table' for each link. 'column=@other' reads the kind of the
--   linked record from the row's own column.
--
-- The refusal's detail is 'column=id' as the caller sent it, so a route that
-- copies many rows can tell which link to leave out.
--
-- SECURITY DEFINER so the check reads where each record really belongs, not the
-- caller's view of it, and answers every writer alike, workers included.
CREATE OR REPLACE FUNCTION public.refuse_cross_workspace_link()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  new_row constant jsonb := to_jsonb(NEW);
  old_row constant jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END;
  home_column constant text := split_part(TG_ARGV[0], '=', 1);
  home_kind constant text := split_part(TG_ARGV[0], '=', 2);
  home uuid := (new_row ->> home_column)::uuid;
  home_changed constant boolean := (new_row -> home_column) IS DISTINCT FROM (old_row -> home_column);
  link_column text;
  link_kind text;
  old_kind text;
BEGIN
  IF home_kind <> '' THEN
    home := public.linked_record_scope(home_kind, home);
  END IF;

  FOR i IN 1 .. TG_NARGS - 1 LOOP
    link_column := split_part(TG_ARGV[i], '=', 1);
    link_kind := split_part(TG_ARGV[i], '=', 2);
    old_kind := link_kind;
    IF link_kind LIKE '@%' THEN
      old_kind := old_row ->> substr(link_kind, 2);
      link_kind := new_row ->> substr(link_kind, 2);
    END IF;

    CONTINUE WHEN (new_row ->> link_column) IS NULL;
    CONTINUE WHEN NOT home_changed
      AND (new_row -> link_column) = (old_row -> link_column)
      AND link_kind = old_kind;

    IF public.linked_record_scope(link_kind, (new_row ->> link_column)::uuid) IS DISTINCT FROM home
       OR home IS NULL THEN
      RAISE EXCEPTION 'Linked record not found in this workspace'
        USING ERRCODE = 'foreign_key_violation',
              DETAIL = link_column || '=' || (new_row ->> link_column),
              SCHEMA = TG_TABLE_SCHEMA, TABLE = TG_TABLE_NAME, COLUMN = link_column;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.linked_record_scope(text, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.refuse_cross_workspace_link() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, model_id, scenario_set_id, scenario_entry_id, source_analysis_run_id
  ON public.model_runs
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'workspace_id',
    'model_id=models', 'scenario_set_id=scenario_sets', 'scenario_entry_id=scenario_entries',
    'source_analysis_run_id=runs');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF scenario_set_id, attached_run_id, attached_model_run_id
  ON public.scenario_entries
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'scenario_set_id=scenario_sets',
    'attached_run_id=runs', 'attached_model_run_id=model_runs');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF package_version_id, zone_id
  ON public.network_connectors
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'package_version_id', 'zone_id=network_zones');
