-- Read only. Counts inform follow-up, never backfill during installation.
SELECT count(DISTINCT funding_award_id) AS awards_with_requests
FROM public.billing_invoice_records WHERE funding_award_id IS NOT NULL;
SELECT count(*) AS prior_reviews FROM public.funding_award_handoff_revisions;
SELECT count(*) AS invitations_with_codes FROM public.workspace_invitations
WHERE token_hash IS NOT NULL OR token_prefix IS NOT NULL;
SELECT count(*) AS submittals_outside_award_scope FROM public.project_submittals s
WHERE s.funding_award_id IS NOT NULL AND NOT EXISTS (
  SELECT FROM public.projects p JOIN public.funding_awards a ON a.project_id=p.id AND a.workspace_id=p.workspace_id
  WHERE p.id=s.project_id AND a.id=s.funding_award_id
);
SELECT count(*) AS prior_policies_with_thresholds FROM public.title_vi_policies
WHERE disparate_impact_threshold_pct IS NOT NULL OR disproportionate_burden_threshold_pct IS NOT NULL;
