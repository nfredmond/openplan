DO $check$
BEGIN
  IF public.award_review_numbers('[0.00,1.23400,{"n":9007199254740993}]'::jsonb)::text
       IS DISTINCT FROM '[0, "1.234", {"n": "9007199254740993"}]'
    OR NOT EXISTS (SELECT FROM pg_proc WHERE oid='public.award_handoff_state(uuid,uuid,uuid,jsonb)'::regprocedure
      AND prosrc LIKE '%public.award_review_numbers(raw_state)%' AND prosrc LIKE '%rawStateSha256%')
    OR NOT has_function_privilege('service_role','public.award_review_numbers(jsonb)','EXECUTE')
    OR EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated']) r
      WHERE has_function_privilege(r,'public.award_review_numbers(jsonb)','EXECUTE'))
  THEN RAISE EXCEPTION 'Award review conversion or permissions differ'; END IF;

  IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='workspace_invitations'
      AND policyname='workspace_invitations_member_read' AND qual LIKE '%owner%' AND qual LIKE '%admin%' AND qual LIKE '%auth.uid()%')
    OR NOT has_column_privilege('authenticated','public.workspace_invitations','email','SELECT')
    OR EXISTS (SELECT FROM unnest(ARRAY['token_hash','token_prefix']) col
      WHERE has_column_privilege('authenticated','public.workspace_invitations',col,'SELECT')
         OR has_column_privilege('anon','public.workspace_invitations',col,'SELECT')
         OR NOT has_column_privilege('service_role','public.workspace_invitations',col,'SELECT'))
  THEN RAISE EXCEPTION 'Invitation scope or token permissions differ'; END IF;

  IF (SELECT count(*) FROM pg_trigger WHERE tgfoid='public.check_submittal_award_scope()'::regprocedure
      AND tgname='submittal_award_scope' AND tgenabled='O' AND tgrelid IN
        ('public.project_submittals'::regclass,'public.funding_awards'::regclass,'public.projects'::regclass))<>3
    OR EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated']) r
      WHERE has_function_privilege(r,'public.check_submittal_award_scope()','EXECUTE'))
  THEN RAISE EXCEPTION 'Submittal scope guards differ'; END IF;

  IF (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='title_vi_policies'
      AND column_name IN ('disparate_impact_measure','disproportionate_burden_measure')
      AND data_type='text' AND is_nullable='YES' AND column_default IS NULL)<>2
    OR (SELECT count(*) FROM pg_constraint WHERE conrelid='public.title_vi_policies'::regclass
      AND conname IN ('title_vi_impact_measure','title_vi_burden_measure') AND contype='c'
      AND pg_get_constraintdef(oid) LIKE '%relative_percent%' AND pg_get_constraintdef(oid) LIKE '%percentage_points%')<>2
  THEN RAISE EXCEPTION 'Threshold units or checks differ'; END IF;
END
$check$;
