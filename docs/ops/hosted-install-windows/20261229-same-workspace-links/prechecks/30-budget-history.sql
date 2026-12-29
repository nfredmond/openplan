-- No old row violates a new rule. These ids still depend on legacy wording.
SELECT project_id, count(*) AS legacy_clears, array_agg(id ORDER BY id) AS decision_ids
FROM public.project_decisions
WHERE status = 'approved' AND title LIKE 'Project budget of $% cleared'
  AND impact_summary LIKE 'No project budget is entered. Approved %'
GROUP BY project_id ORDER BY project_id;
