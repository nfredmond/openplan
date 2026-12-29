-- An agency can adopt different measures for the two comparisons. NULL
-- preserves an unknown measure. Do not infer one from earlier form labels.
ALTER TABLE public.title_vi_policies
  ADD COLUMN disparate_impact_measure text,
  ADD COLUMN disproportionate_burden_measure text,
  ADD CONSTRAINT title_vi_impact_measure CHECK (
    disparate_impact_measure IS NULL OR (
      disparate_impact_threshold_pct IS NOT NULL AND
      (disparate_impact_measure='relative_percent' OR
       (disparate_impact_measure='percentage_points' AND disparate_impact_threshold_pct<=100))
    )
  ) NOT VALID,
  ADD CONSTRAINT title_vi_burden_measure CHECK (
    disproportionate_burden_measure IS NULL OR (
      disproportionate_burden_threshold_pct IS NOT NULL AND
      (disproportionate_burden_measure='relative_percent' OR
       (disproportionate_burden_measure='percentage_points' AND disproportionate_burden_threshold_pct<=100))
    )
  ) NOT VALID;
