-- Keep the other direct links between planning records inside one workspace.
--
-- Uses public.refuse_cross_workspace_link() from 20261229000100, which says how
-- a link is checked and what its arguments mean. Stored rows are neither read
-- nor changed.
--
-- Already held by the database, so not repeated here:
--   stage_gate_decisions.project_id (a key that carries workspace_id);
--   land_use_plan_designations layer and version, workspace_gis_layers
--   .current_version_id and scenario_sets.baseline_entry_id (their own triggers);
--   land-use plan and version links (keys that carry workspace_id).
-- These are listed though something else covers part of them:
--   engagement_campaigns.project_id is checked elsewhere only when the project
--   changes, not when the campaign's workspace does;
--   funding_opportunity_attachments.opportunity_id is checked by the row access
--   rules, which the service role does not pass through;
--   models.network_package_version_id, reports.modeling_county_run_id and the
--   run ids on stage_gate_decisions have check constraints that compare
--   workspaces. Those answer first, but they take no lock, so a record moved at
--   the same moment got past them.

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, project_id, scenario_set_id, network_package_version_id
  ON public.models
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'workspace_id', 'project_id=projects', 'scenario_set_id=scenario_sets',
    'network_package_version_id=network_package_versions');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, project_id ON public.scenario_sets
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link('workspace_id', 'project_id=projects');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, project_id ON public.plans
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link('workspace_id', 'project_id=projects');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, project_id ON public.programs
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link('workspace_id', 'project_id=projects');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, project_id ON public.workspace_gis_layers
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link('workspace_id', 'project_id=projects');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, project_id, rtp_cycle_id, engagement_campaign_id, land_use_plan_id,
    modeling_county_run_id
  ON public.reports
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'workspace_id', 'project_id=projects', 'rtp_cycle_id=rtp_cycles',
    'engagement_campaign_id=engagement_campaigns', 'land_use_plan_id=land_use_plans',
    'modeling_county_run_id=county_runs');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF report_id, run_id, model_run_id, county_run_id ON public.report_runs
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'report_id=reports', 'run_id=runs', 'model_run_id=model_runs', 'county_run_id=county_runs');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, run_id, model_run_id, county_run_id ON public.stage_gate_decisions
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'workspace_id', 'run_id=runs', 'model_run_id=model_runs', 'county_run_id=county_runs');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, project_id, rtp_cycle_id, rtp_cycle_chapter_id
  ON public.engagement_campaigns
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'workspace_id', 'project_id=projects', 'rtp_cycle_id=rtp_cycles',
    'rtp_cycle_chapter_id=rtp_cycle_chapters');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, project_id, program_id ON public.funding_opportunities
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'workspace_id', 'project_id=projects', 'program_id=programs');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, project_id, program_id, funding_opportunity_id
  ON public.funding_awards
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'workspace_id', 'project_id=projects', 'program_id=programs',
    'funding_opportunity_id=funding_opportunities');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, opportunity_id, kb_document_id, report_artifact_id
  ON public.funding_opportunity_attachments
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'workspace_id', 'opportunity_id=funding_opportunities', 'kb_document_id=kb_documents',
    'report_artifact_id=report_artifacts');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, connector_id ON public.data_datasets
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'workspace_id', 'connector_id=data_connectors');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF dataset_id, project_id ON public.data_dataset_project_links
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'dataset_id=data_datasets', 'project_id=projects');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF model_id, link_type, linked_id ON public.model_links
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link('model_id=models', 'linked_id=@link_type');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF plan_id, link_type, linked_id ON public.plan_links
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link('plan_id=plans', 'linked_id=@link_type');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF program_id, link_type, linked_id ON public.program_links
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link('program_id=programs', 'linked_id=@link_type');

-- Land-use plan evidence, and the campaigns, projects and programs the same
-- rows name.
CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, evidence_document_id ON public.land_use_plan_content_nodes
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'workspace_id', 'evidence_document_id=kb_documents');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, evidence_document_id ON public.land_use_plan_process_records
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'workspace_id', 'evidence_document_id=kb_documents');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, evidence_document_id ON public.land_use_plan_consultation_records
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'workspace_id', 'evidence_document_id=kb_documents');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, evidence_document_id, project_id, program_id
  ON public.land_use_plan_implementation_actions
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'workspace_id', 'evidence_document_id=kb_documents', 'project_id=projects', 'program_id=programs');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, evidence_document_id, engagement_campaign_id
  ON public.land_use_plan_review_events
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'workspace_id', 'evidence_document_id=kb_documents', 'engagement_campaign_id=engagement_campaigns');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, external_review_document_id, engagement_campaign_id
  ON public.land_use_plan_review_releases
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'workspace_id', 'external_review_document_id=kb_documents', 'engagement_campaign_id=engagement_campaigns');

CREATE OR REPLACE TRIGGER "A_same_workspace_links"
  AFTER INSERT OR UPDATE OF workspace_id, supporting_document_id ON public.land_use_plan_decisions
  FOR EACH ROW EXECUTE FUNCTION public.refuse_cross_workspace_link(
    'workspace_id', 'supporting_document_id=kb_documents');
