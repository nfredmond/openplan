-- Keep a record in its workspace while other records are linked to it.
--
-- 20261229000100 and 20261229000200 check a link when it is made. Without this,
-- a person who can edit in two workspaces could still make a crossing link by
-- moving the record at the other end, or by giving it a new id and its old id to
-- a record elsewhere. Nothing in the app does either, and a record nothing is
-- linked to can still do both. The precedent is guard_rtp_link_parent_workspace
-- (20261102140000).
--
-- The id is watched on every table. model_links, plan_links and program_links
-- name a record with no foreign key. A foreign key alone is not enough for the
-- rest: it accepts a statement that gives the old id to another row at once, as
-- an upsert of two rows can.
--
-- Trigger arguments: first, how the row says where it belongs, as in
-- refuse_cross_workspace_link(); then one 'table.column' for each place that
-- names this record, or 'table.column.kind' where link_type says what the
-- column names.
CREATE OR REPLACE FUNCTION public.refuse_linked_record_move()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  home_column constant text := split_part(TG_ARGV[0], '=', 1);
  home_kind constant text := split_part(TG_ARGV[0], '=', 2);
  old_home uuid := (to_jsonb(OLD) ->> home_column)::uuid;
  new_home uuid := (to_jsonb(NEW) ->> home_column)::uuid;
  place text[];
  linked boolean;
BEGIN
  IF home_kind <> '' THEN
    old_home := public.linked_record_scope(home_kind, old_home);
    new_home := public.linked_record_scope(home_kind, new_home);
  END IF;
  IF new_home IS NOT DISTINCT FROM old_home AND NEW.id = OLD.id THEN
    RETURN NEW;
  END IF;

  -- An older snapshot would miss a link committed since it was taken.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Record moves require read committed isolation' USING ERRCODE = '25001';
  END IF;

  -- Waits for any transaction that is linking to this record now, and makes a
  -- later one wait for this move. See linked_record_scope() in 20261229000100.
  EXECUTE format('SELECT 1 FROM public.%I WHERE id = $1 FOR UPDATE', TG_TABLE_NAME) USING OLD.id;

  FOR i IN 1 .. TG_NARGS - 1 LOOP
    place := string_to_array(TG_ARGV[i], '.');
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE %I = $1%s)', place[1], place[2],
                   CASE WHEN place[3] IS NOT NULL THEN ' AND link_type = $2' END)
      INTO linked USING OLD.id, place[3];
    IF linked THEN
      RAISE EXCEPTION 'A record with linked records cannot change its workspace or id'
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.refuse_linked_record_move() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, workspace_id ON public.projects
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move(
    'workspace_id', 'models.project_id', 'scenario_sets.project_id', 'plans.project_id', 'programs.project_id',
    'workspace_gis_layers.project_id', 'reports.project_id', 'engagement_campaigns.project_id',
    'funding_opportunities.project_id', 'funding_awards.project_id', 'data_dataset_project_links.project_id',
    'land_use_plan_implementation_actions.project_id',
    'model_links.linked_id.project_record', 'plan_links.linked_id.project_record',
    'program_links.linked_id.project_record');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, workspace_id ON public.runs
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move(
    'workspace_id', 'model_runs.source_analysis_run_id', 'scenario_entries.attached_run_id', 'report_runs.run_id',
    'stage_gate_decisions.run_id', 'model_links.linked_id.run');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, workspace_id ON public.model_runs
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move(
    'workspace_id', 'scenario_entries.attached_model_run_id', 'report_runs.model_run_id',
    'stage_gate_decisions.model_run_id');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, workspace_id ON public.county_runs
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move(
    'workspace_id', 'report_runs.county_run_id', 'reports.modeling_county_run_id', 'stage_gate_decisions.county_run_id');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, workspace_id ON public.models
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move('workspace_id', 'model_runs.model_id', 'model_links.model_id');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, workspace_id ON public.scenario_sets
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move(
    'workspace_id', 'scenario_entries.scenario_set_id', 'model_runs.scenario_set_id', 'models.scenario_set_id',
    'model_links.linked_id.scenario_set', 'plan_links.linked_id.scenario_set');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, scenario_set_id ON public.scenario_entries
  FOR EACH ROW WHEN (NEW.scenario_set_id IS DISTINCT FROM OLD.scenario_set_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move('scenario_set_id=scenario_sets', 'model_runs.scenario_entry_id');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, workspace_id ON public.network_packages
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move('workspace_id', 'network_package_versions.package_id');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, package_id ON public.network_package_versions
  FOR EACH ROW WHEN (NEW.package_id IS DISTINCT FROM OLD.package_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move('package_id=network_packages', 'models.network_package_version_id');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, package_version_id ON public.network_zones
  FOR EACH ROW WHEN (NEW.package_version_id IS DISTINCT FROM OLD.package_version_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move('package_version_id', 'network_connectors.zone_id');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, workspace_id ON public.plans
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move(
    'workspace_id', 'plan_links.plan_id', 'model_links.linked_id.plan', 'program_links.linked_id.plan');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, workspace_id ON public.programs
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move(
    'workspace_id', 'program_links.program_id', 'funding_opportunities.program_id', 'funding_awards.program_id',
    'land_use_plan_implementation_actions.program_id');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, workspace_id ON public.reports
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move(
    'workspace_id', 'report_runs.report_id', 'report_artifacts.report_id',
    'model_links.linked_id.report', 'plan_links.linked_id.report', 'program_links.linked_id.report');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, report_id ON public.report_artifacts
  FOR EACH ROW WHEN (NEW.report_id IS DISTINCT FROM OLD.report_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move(
    'report_id=reports', 'funding_opportunity_attachments.report_artifact_id');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, workspace_id ON public.engagement_campaigns
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move(
    'workspace_id', 'reports.engagement_campaign_id', 'land_use_plan_review_events.engagement_campaign_id',
    'land_use_plan_review_releases.engagement_campaign_id',
    'plan_links.linked_id.engagement_campaign', 'program_links.linked_id.engagement_campaign');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, workspace_id ON public.rtp_cycles
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move(
    'workspace_id', 'reports.rtp_cycle_id', 'engagement_campaigns.rtp_cycle_id');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, workspace_id ON public.rtp_cycle_chapters
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move('workspace_id', 'engagement_campaigns.rtp_cycle_chapter_id');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, workspace_id ON public.land_use_plans
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move('workspace_id', 'reports.land_use_plan_id');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, workspace_id ON public.funding_opportunities
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move(
    'workspace_id', 'funding_awards.funding_opportunity_id', 'funding_opportunity_attachments.opportunity_id');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, workspace_id ON public.kb_documents
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move(
    'workspace_id', 'funding_opportunity_attachments.kb_document_id',
    'land_use_plan_content_nodes.evidence_document_id', 'land_use_plan_process_records.evidence_document_id',
    'land_use_plan_consultation_records.evidence_document_id',
    'land_use_plan_implementation_actions.evidence_document_id', 'land_use_plan_review_events.evidence_document_id',
    'land_use_plan_review_releases.external_review_document_id', 'land_use_plan_decisions.supporting_document_id');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, workspace_id ON public.data_connectors
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move('workspace_id', 'data_datasets.connector_id');

CREATE OR REPLACE TRIGGER linked_record_keeps_workspace
  BEFORE UPDATE OF id, workspace_id ON public.data_datasets
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move(
    'workspace_id', 'data_dataset_project_links.dataset_id', 'model_links.linked_id.data_dataset');
