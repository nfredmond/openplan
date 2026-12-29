-- Kit read mode only. Rows stored before the rule that it would refuse today.
-- One line for each link that has any: how many point into another workspace
-- (another package version, for connectors), how many point at a record that is
-- gone, and the ids of those rows (dataset ids for data_dataset_project_links,
-- which has no id of its own). No line means no such row. The triggers leave
-- stored rows alone, so nothing here stops the installation. Some saves copy an
-- old link and would then fail: see Old links in the README before installing.
WITH links(link, row_id, home, target) AS (
  SELECT 'data_dataset_project_links.project_id', r.dataset_id, (SELECT workspace_id FROM public.data_datasets WHERE id = r.dataset_id),
    (SELECT workspace_id FROM public.projects WHERE id = r.project_id)
  FROM public.data_dataset_project_links r WHERE r.project_id IS NOT NULL
  UNION ALL
  SELECT 'data_datasets.connector_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.data_connectors WHERE id = r.connector_id)
  FROM public.data_datasets r WHERE r.connector_id IS NOT NULL
  UNION ALL
  SELECT 'engagement_campaigns.project_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.projects WHERE id = r.project_id)
  FROM public.engagement_campaigns r WHERE r.project_id IS NOT NULL
  UNION ALL
  SELECT 'engagement_campaigns.rtp_cycle_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.rtp_cycles WHERE id = r.rtp_cycle_id)
  FROM public.engagement_campaigns r WHERE r.rtp_cycle_id IS NOT NULL
  UNION ALL
  SELECT 'engagement_campaigns.rtp_cycle_chapter_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.rtp_cycle_chapters WHERE id = r.rtp_cycle_chapter_id)
  FROM public.engagement_campaigns r WHERE r.rtp_cycle_chapter_id IS NOT NULL
  UNION ALL
  SELECT 'funding_awards.project_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.projects WHERE id = r.project_id)
  FROM public.funding_awards r WHERE r.project_id IS NOT NULL
  UNION ALL
  SELECT 'funding_awards.program_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.programs WHERE id = r.program_id)
  FROM public.funding_awards r WHERE r.program_id IS NOT NULL
  UNION ALL
  SELECT 'funding_awards.funding_opportunity_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.funding_opportunities WHERE id = r.funding_opportunity_id)
  FROM public.funding_awards r WHERE r.funding_opportunity_id IS NOT NULL
  UNION ALL
  SELECT 'funding_opportunities.project_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.projects WHERE id = r.project_id)
  FROM public.funding_opportunities r WHERE r.project_id IS NOT NULL
  UNION ALL
  SELECT 'funding_opportunities.program_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.programs WHERE id = r.program_id)
  FROM public.funding_opportunities r WHERE r.program_id IS NOT NULL
  UNION ALL
  SELECT 'funding_opportunity_attachments.opportunity_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.funding_opportunities WHERE id = r.opportunity_id)
  FROM public.funding_opportunity_attachments r WHERE r.opportunity_id IS NOT NULL
  UNION ALL
  SELECT 'funding_opportunity_attachments.kb_document_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.kb_documents WHERE id = r.kb_document_id)
  FROM public.funding_opportunity_attachments r WHERE r.kb_document_id IS NOT NULL
  UNION ALL
  SELECT 'funding_opportunity_attachments.report_artifact_id', r.id, r.workspace_id,
    (SELECT p.workspace_id FROM public.report_artifacts x JOIN public.reports p ON p.id = x.report_id WHERE x.id = r.report_artifact_id)
  FROM public.funding_opportunity_attachments r WHERE r.report_artifact_id IS NOT NULL
  UNION ALL
  SELECT 'land_use_plan_consultation_records.evidence_document_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.kb_documents WHERE id = r.evidence_document_id)
  FROM public.land_use_plan_consultation_records r WHERE r.evidence_document_id IS NOT NULL
  UNION ALL
  SELECT 'land_use_plan_content_nodes.evidence_document_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.kb_documents WHERE id = r.evidence_document_id)
  FROM public.land_use_plan_content_nodes r WHERE r.evidence_document_id IS NOT NULL
  UNION ALL
  SELECT 'land_use_plan_decisions.supporting_document_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.kb_documents WHERE id = r.supporting_document_id)
  FROM public.land_use_plan_decisions r WHERE r.supporting_document_id IS NOT NULL
  UNION ALL
  SELECT 'land_use_plan_implementation_actions.evidence_document_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.kb_documents WHERE id = r.evidence_document_id)
  FROM public.land_use_plan_implementation_actions r WHERE r.evidence_document_id IS NOT NULL
  UNION ALL
  SELECT 'land_use_plan_implementation_actions.project_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.projects WHERE id = r.project_id)
  FROM public.land_use_plan_implementation_actions r WHERE r.project_id IS NOT NULL
  UNION ALL
  SELECT 'land_use_plan_implementation_actions.program_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.programs WHERE id = r.program_id)
  FROM public.land_use_plan_implementation_actions r WHERE r.program_id IS NOT NULL
  UNION ALL
  SELECT 'land_use_plan_process_records.evidence_document_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.kb_documents WHERE id = r.evidence_document_id)
  FROM public.land_use_plan_process_records r WHERE r.evidence_document_id IS NOT NULL
  UNION ALL
  SELECT 'land_use_plan_review_events.evidence_document_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.kb_documents WHERE id = r.evidence_document_id)
  FROM public.land_use_plan_review_events r WHERE r.evidence_document_id IS NOT NULL
  UNION ALL
  SELECT 'land_use_plan_review_events.engagement_campaign_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.engagement_campaigns WHERE id = r.engagement_campaign_id)
  FROM public.land_use_plan_review_events r WHERE r.engagement_campaign_id IS NOT NULL
  UNION ALL
  SELECT 'land_use_plan_review_releases.external_review_document_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.kb_documents WHERE id = r.external_review_document_id)
  FROM public.land_use_plan_review_releases r WHERE r.external_review_document_id IS NOT NULL
  UNION ALL
  SELECT 'land_use_plan_review_releases.engagement_campaign_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.engagement_campaigns WHERE id = r.engagement_campaign_id)
  FROM public.land_use_plan_review_releases r WHERE r.engagement_campaign_id IS NOT NULL
  UNION ALL
  SELECT 'model_links.linked_id', r.id, (SELECT workspace_id FROM public.models WHERE id = r.model_id),
    CASE r.link_type
      WHEN 'project_record' THEN (SELECT workspace_id FROM public.projects WHERE id = r.linked_id)
      WHEN 'run' THEN (SELECT workspace_id FROM public.runs WHERE id = r.linked_id)
      WHEN 'scenario_set' THEN (SELECT workspace_id FROM public.scenario_sets WHERE id = r.linked_id)
      WHEN 'plan' THEN (SELECT workspace_id FROM public.plans WHERE id = r.linked_id)
      WHEN 'report' THEN (SELECT workspace_id FROM public.reports WHERE id = r.linked_id)
      WHEN 'engagement_campaign' THEN (SELECT workspace_id FROM public.engagement_campaigns WHERE id = r.linked_id)
      WHEN 'data_dataset' THEN (SELECT workspace_id FROM public.data_datasets WHERE id = r.linked_id)
      END
  FROM public.model_links r WHERE r.linked_id IS NOT NULL
  UNION ALL
  SELECT 'model_runs.model_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.models WHERE id = r.model_id)
  FROM public.model_runs r WHERE r.model_id IS NOT NULL
  UNION ALL
  SELECT 'model_runs.scenario_set_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.scenario_sets WHERE id = r.scenario_set_id)
  FROM public.model_runs r WHERE r.scenario_set_id IS NOT NULL
  UNION ALL
  SELECT 'model_runs.scenario_entry_id', r.id, r.workspace_id,
    (SELECT p.workspace_id FROM public.scenario_entries x JOIN public.scenario_sets p ON p.id = x.scenario_set_id WHERE x.id = r.scenario_entry_id)
  FROM public.model_runs r WHERE r.scenario_entry_id IS NOT NULL
  UNION ALL
  SELECT 'model_runs.source_analysis_run_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.runs WHERE id = r.source_analysis_run_id)
  FROM public.model_runs r WHERE r.source_analysis_run_id IS NOT NULL
  UNION ALL
  SELECT 'models.project_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.projects WHERE id = r.project_id)
  FROM public.models r WHERE r.project_id IS NOT NULL
  UNION ALL
  SELECT 'models.scenario_set_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.scenario_sets WHERE id = r.scenario_set_id)
  FROM public.models r WHERE r.scenario_set_id IS NOT NULL
  UNION ALL
  SELECT 'models.network_package_version_id', r.id, r.workspace_id,
    (SELECT p.workspace_id FROM public.network_package_versions x JOIN public.network_packages p ON p.id = x.package_id WHERE x.id = r.network_package_version_id)
  FROM public.models r WHERE r.network_package_version_id IS NOT NULL
  UNION ALL
  SELECT 'network_connectors.zone_id', r.id, r.package_version_id,
    (SELECT package_version_id FROM public.network_zones WHERE id = r.zone_id)
  FROM public.network_connectors r WHERE r.zone_id IS NOT NULL
  UNION ALL
  SELECT 'plan_links.linked_id', r.id, (SELECT workspace_id FROM public.plans WHERE id = r.plan_id),
    CASE r.link_type
      WHEN 'project_record' THEN (SELECT workspace_id FROM public.projects WHERE id = r.linked_id)
      WHEN 'run' THEN (SELECT workspace_id FROM public.runs WHERE id = r.linked_id)
      WHEN 'scenario_set' THEN (SELECT workspace_id FROM public.scenario_sets WHERE id = r.linked_id)
      WHEN 'plan' THEN (SELECT workspace_id FROM public.plans WHERE id = r.linked_id)
      WHEN 'report' THEN (SELECT workspace_id FROM public.reports WHERE id = r.linked_id)
      WHEN 'engagement_campaign' THEN (SELECT workspace_id FROM public.engagement_campaigns WHERE id = r.linked_id)
      WHEN 'data_dataset' THEN (SELECT workspace_id FROM public.data_datasets WHERE id = r.linked_id)
      END
  FROM public.plan_links r WHERE r.linked_id IS NOT NULL
  UNION ALL
  SELECT 'plans.project_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.projects WHERE id = r.project_id)
  FROM public.plans r WHERE r.project_id IS NOT NULL
  UNION ALL
  SELECT 'program_links.linked_id', r.id, (SELECT workspace_id FROM public.programs WHERE id = r.program_id),
    CASE r.link_type
      WHEN 'project_record' THEN (SELECT workspace_id FROM public.projects WHERE id = r.linked_id)
      WHEN 'run' THEN (SELECT workspace_id FROM public.runs WHERE id = r.linked_id)
      WHEN 'scenario_set' THEN (SELECT workspace_id FROM public.scenario_sets WHERE id = r.linked_id)
      WHEN 'plan' THEN (SELECT workspace_id FROM public.plans WHERE id = r.linked_id)
      WHEN 'report' THEN (SELECT workspace_id FROM public.reports WHERE id = r.linked_id)
      WHEN 'engagement_campaign' THEN (SELECT workspace_id FROM public.engagement_campaigns WHERE id = r.linked_id)
      WHEN 'data_dataset' THEN (SELECT workspace_id FROM public.data_datasets WHERE id = r.linked_id)
      END
  FROM public.program_links r WHERE r.linked_id IS NOT NULL
  UNION ALL
  SELECT 'programs.project_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.projects WHERE id = r.project_id)
  FROM public.programs r WHERE r.project_id IS NOT NULL
  UNION ALL
  SELECT 'report_runs.run_id', r.id, (SELECT workspace_id FROM public.reports WHERE id = r.report_id),
    (SELECT workspace_id FROM public.runs WHERE id = r.run_id)
  FROM public.report_runs r WHERE r.run_id IS NOT NULL
  UNION ALL
  SELECT 'report_runs.model_run_id', r.id, (SELECT workspace_id FROM public.reports WHERE id = r.report_id),
    (SELECT workspace_id FROM public.model_runs WHERE id = r.model_run_id)
  FROM public.report_runs r WHERE r.model_run_id IS NOT NULL
  UNION ALL
  SELECT 'report_runs.county_run_id', r.id, (SELECT workspace_id FROM public.reports WHERE id = r.report_id),
    (SELECT workspace_id FROM public.county_runs WHERE id = r.county_run_id)
  FROM public.report_runs r WHERE r.county_run_id IS NOT NULL
  UNION ALL
  SELECT 'reports.project_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.projects WHERE id = r.project_id)
  FROM public.reports r WHERE r.project_id IS NOT NULL
  UNION ALL
  SELECT 'reports.rtp_cycle_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.rtp_cycles WHERE id = r.rtp_cycle_id)
  FROM public.reports r WHERE r.rtp_cycle_id IS NOT NULL
  UNION ALL
  SELECT 'reports.engagement_campaign_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.engagement_campaigns WHERE id = r.engagement_campaign_id)
  FROM public.reports r WHERE r.engagement_campaign_id IS NOT NULL
  UNION ALL
  SELECT 'reports.land_use_plan_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.land_use_plans WHERE id = r.land_use_plan_id)
  FROM public.reports r WHERE r.land_use_plan_id IS NOT NULL
  UNION ALL
  SELECT 'reports.modeling_county_run_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.county_runs WHERE id = r.modeling_county_run_id)
  FROM public.reports r WHERE r.modeling_county_run_id IS NOT NULL
  UNION ALL
  SELECT 'scenario_entries.attached_run_id', r.id, (SELECT workspace_id FROM public.scenario_sets WHERE id = r.scenario_set_id),
    (SELECT workspace_id FROM public.runs WHERE id = r.attached_run_id)
  FROM public.scenario_entries r WHERE r.attached_run_id IS NOT NULL
  UNION ALL
  SELECT 'scenario_entries.attached_model_run_id', r.id, (SELECT workspace_id FROM public.scenario_sets WHERE id = r.scenario_set_id),
    (SELECT workspace_id FROM public.model_runs WHERE id = r.attached_model_run_id)
  FROM public.scenario_entries r WHERE r.attached_model_run_id IS NOT NULL
  UNION ALL
  SELECT 'scenario_sets.project_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.projects WHERE id = r.project_id)
  FROM public.scenario_sets r WHERE r.project_id IS NOT NULL
  UNION ALL
  SELECT 'stage_gate_decisions.run_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.runs WHERE id = r.run_id)
  FROM public.stage_gate_decisions r WHERE r.run_id IS NOT NULL
  UNION ALL
  SELECT 'stage_gate_decisions.model_run_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.model_runs WHERE id = r.model_run_id)
  FROM public.stage_gate_decisions r WHERE r.model_run_id IS NOT NULL
  UNION ALL
  SELECT 'stage_gate_decisions.county_run_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.county_runs WHERE id = r.county_run_id)
  FROM public.stage_gate_decisions r WHERE r.county_run_id IS NOT NULL
  UNION ALL
  SELECT 'workspace_gis_layers.project_id', r.id, r.workspace_id,
    (SELECT workspace_id FROM public.projects WHERE id = r.project_id)
  FROM public.workspace_gis_layers r WHERE r.project_id IS NOT NULL
)
SELECT link,
  count(*) FILTER (WHERE target IS NOT NULL) AS in_another_workspace,
  count(*) FILTER (WHERE target IS NULL) AS record_is_gone,
  array_agg(row_id ORDER BY row_id) AS row_ids
FROM links
WHERE target IS DISTINCT FROM home
GROUP BY link
ORDER BY link;
