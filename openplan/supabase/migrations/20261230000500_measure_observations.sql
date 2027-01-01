-- The year belongs to a series, even after the originating plan or measure is removed.
CREATE TABLE public.measure_observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  rtp_cycle_id uuid REFERENCES public.rtp_cycles(id) ON DELETE SET NULL,
  plan_title text NOT NULL,
  geography text,
  measure_key text NOT NULL,
  measure_label text NOT NULL,
  unit text,
  yr integer NOT NULL CHECK (yr BETWEEN 1900 AND 2200),
  value numeric(18,4) NOT NULL,
  source text NOT NULL CHECK (length(source) BETWEEN 1 AND 500),
  note text CHECK (length(note) BETWEEN 1 AND 1000),
  target_value numeric(18,4),
  target_year integer,
  request_id uuid NOT NULL,
  request_hash text NOT NULL,
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  corrects uuid UNIQUE REFERENCES public.measure_observations(id),
  withdrawn boolean NOT NULL DEFAULT false,
  reason text,
  CHECK (corrects IS NULL OR coalesce(length(reason),0) BETWEEN 1 AND 500),
  CHECK (NOT withdrawn OR corrects IS NOT NULL),
  UNIQUE (workspace_id, request_id)
);
CREATE INDEX measure_observations_key ON public.measure_observations(workspace_id, measure_key, yr);
CREATE INDEX measure_observations_cycle ON public.measure_observations(rtp_cycle_id);

ALTER TABLE public.measure_observations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.measure_observations FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.measure_observations TO authenticated, service_role;
CREATE POLICY measure_observations_read ON public.measure_observations FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT m.workspace_id FROM public.workspace_members m WHERE m.user_id = (SELECT auth.uid())));

-- Freeze definitions and membership in one statement snapshot. A timestamp alone
-- admits an earlier, still uncommitted entry made through another matching plan.
ALTER TABLE public.rtp_cycles ADD COLUMN performance_closed_at timestamptz,
  ADD COLUMN performance_snapshot jsonb;
CREATE FUNCTION public.close_plan_performance() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.performance_closed_at := NULL;
  NEW.performance_snapshot := NULL;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.workspace_id IS DISTINCT FROM NEW.workspace_id OR OLD.id IS DISTINCT FROM NEW.id THEN
      -- Never move another workspace's evidence with a reassigned row.
      RETURN NEW;
    END IF;
    IF OLD.performance_snapshot IS NOT NULL OR OLD.status IN ('adopted','archived') THEN
      NEW.performance_closed_at := OLD.performance_closed_at;
      NEW.performance_snapshot := OLD.performance_snapshot;
      -- Reopening a pre-installation plan cannot establish what it contained.
      IF OLD.performance_snapshot IS NULL AND NEW.status NOT IN ('adopted','archived') THEN
        NEW.performance_snapshot := 'null'::jsonb;
      END IF;
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.status IN ('adopted','archived') THEN
    NEW.performance_closed_at := clock_timestamp();
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', m.id, 'measureKey', m.measure_key, 'label', m.label, 'unit', m.unit,
      'sortOrder', m.sort_order, 'updatedAt', m.updated_at,
      'baselineValue', trim_scale(m.baseline_value)::text, 'baselineYear', m.baseline_year,
      'targetValue', trim_scale(m.target_value)::text, 'targetYear', m.target_year,
      'dataSource', m.data_source, 'notes', m.notes,
      -- A later acceptance can reuse the measure id, even for the same value.
      -- Require both ends of the current acceptance. Null records that none
      -- matched. Keep the quote even if the document title is unavailable.
      'citation', (
        SELECT jsonb_build_object(
          'candidateId', c.id, 'kbDocumentId', r.kb_document_id, 'documentTitle', d.title,
          'page', c.source_page, 'quote', c.source_quote,
          -- Preserve the exact decimal digits for the public revision check.
          'proposedJson', jsonb_strip_nulls(jsonb_build_object(
            'baselineValue', c.proposed_json->>'baselineValue', 'baselineYear', c.proposed_json->'baselineYear',
            'targetValue', c.proposed_json->>'targetValue', 'targetYear', c.proposed_json->'targetYear',
            'unit', c.proposed_json->'unit', 'dataSource', c.proposed_json->'dataSource'
          ))
        )
        FROM public.rtp_extraction_candidates c
        JOIN public.rtp_extraction_runs r ON r.id = c.run_id
          AND r.workspace_id = m.workspace_id AND r.rtp_cycle_id = m.rtp_cycle_id
        LEFT JOIN public.kb_documents d ON d.id = r.kb_document_id AND d.workspace_id = m.workspace_id
        WHERE c.id = m.extraction_candidate_id AND c.accepted_row_id = m.id
          AND c.workspace_id = m.workspace_id AND c.rtp_cycle_id = m.rtp_cycle_id
          AND c.target_kind = 'performance_measure' AND c.status = 'accepted' AND c.quote_verified
      ),
      'results', ARRAY(SELECT o.id FROM public.measure_observations o
        WHERE o.workspace_id = NEW.workspace_id AND o.measure_key = m.measure_key
          AND (o.rtp_cycle_id = NEW.id OR
            nullif(lower(btrim(o.geography)), '') = nullif(lower(btrim(NEW.geography_label)), '')))
    ) ORDER BY m.sort_order, m.id), '[]'::jsonb) INTO NEW.performance_snapshot
    FROM public.rtp_performance_measures m
    WHERE m.workspace_id = NEW.workspace_id AND m.rtp_cycle_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.close_plan_performance() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER close_plan_performance BEFORE INSERT OR UPDATE OF status, id, workspace_id, performance_closed_at, performance_snapshot ON public.rtp_cycles
  FOR EACH ROW EXECUTE FUNCTION public.close_plan_performance();

-- Monitoring follows current geography and measures, including choices for a new
-- series. A closed document reads only its pinned revisions and comparison unit.
CREATE VIEW public.rtp_measure_results WITH (security_invoker = true) AS
SELECT d.workspace_id, d.rtp_cycle_id, d.measure_id, d.label, d.sort_order,
  o.id, o.measure_key, o.measure_label, o.plan_title, o.rtp_cycle_id = d.rtp_cycle_id AS own_plan,
  o.yr, o.unit, trim_scale(o.value)::text AS value, o.source, o.note,
  trim_scale(o.target_value)::text AS target_value, o.target_year,
  d.unit IS DISTINCT FROM o.unit AS unit_differs,
  CASE WHEN d.unit IS NOT DISTINCT FROM o.unit THEN trim_scale(o.value - o.target_value)::text END AS difference,
  o.recorded_at, o.corrects, o.withdrawn, o.reason, d.in_document, d.in_editor
FROM (
  SELECT c.workspace_id, c.id AS rtp_cycle_id, m.id AS measure_id, m.label, m.sort_order, m.unit, r.id AS result_id,
    c.status NOT IN ('adopted','archived') AND c.performance_snapshot IS NULL AS in_document, true AS in_editor
  FROM public.rtp_cycles c
  JOIN public.measure_observations r ON r.workspace_id = c.workspace_id AND
    (r.rtp_cycle_id = c.id OR nullif(lower(btrim(r.geography)), '') = nullif(lower(btrim(c.geography_label)), ''))
  LEFT JOIN public.rtp_performance_measures m ON m.rtp_cycle_id = c.id AND m.workspace_id = c.workspace_id AND m.measure_key = r.measure_key
  UNION ALL
  SELECT c.workspace_id, c.id, m.id, m.label, m."sortOrder", m.unit, unnest(m.results), true, false
  FROM public.rtp_cycles c
  CROSS JOIN LATERAL jsonb_to_recordset(nullif(c.performance_snapshot, 'null'::jsonb))
    AS m(id uuid, label text, "sortOrder" integer, unit text, results uuid[])
  WHERE c.performance_closed_at IS NOT NULL
) d
JOIN public.measure_observations o ON o.workspace_id = d.workspace_id AND o.id = d.result_id;
REVOKE ALL ON public.rtp_measure_results FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.rtp_measure_results TO authenticated, service_role;

CREATE FUNCTION public.record_measure_observation(p_workspace uuid, p_cycle uuid, p_measure uuid, p_request uuid, p_entry jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  m public.rtp_performance_measures;
  c public.rtp_cycles;
  r public.measure_observations;
  saved public.measure_observations;
  today date := public.record_writer(p_workspace, false);
  h text := md5(jsonb_build_array(auth.uid(),p_cycle,p_measure,p_entry)::text);
  previous uuid;
  whitespace text := E' \t\r\n\f';
BEGIN
  SELECT * INTO c FROM public.rtp_cycles WHERE id=p_cycle AND workspace_id=p_workspace FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Record not found' USING ERRCODE='PT404'; END IF;
  SELECT * INTO m FROM public.rtp_performance_measures
    WHERE id=p_measure AND workspace_id=p_workspace AND rtp_cycle_id=p_cycle FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Record not found' USING ERRCODE='PT404'; END IF;

  -- A request is unique even across different measures. Serialize the series too:
  -- two simultaneous entries for the same year must not both pass the current-row check.
  PERFORM pg_advisory_xact_lock(hashtextextended('result-request:'||p_workspace||':'||p_request,0));
  SELECT * INTO saved FROM public.measure_observations WHERE workspace_id=p_workspace AND request_id=p_request;
  IF FOUND THEN
    IF saved.request_hash <> h THEN RAISE EXCEPTION 'This save was used for a different result. Reload and try again.' USING ERRCODE='PT409'; END IF;
    RETURN saved.id;
  END IF;
  IF p_request IS NULL OR jsonb_typeof(p_entry) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Check the result and try again.' USING ERRCODE='22023';
  END IF;
  IF p_entry->>'updatedAt' IS DISTINCT FROM (to_jsonb(m)->>'updated_at') OR
     p_entry->>'planUpdatedAt' IS DISTINCT FROM (to_jsonb(c)->>'updated_at') THEN
    RAISE EXCEPTION 'This plan or measure changed. Reload and try again.' USING ERRCODE='PT409';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('measure_observations:'||p_workspace||':'||m.measure_key,0));
  IF p_entry ? 'corrects' THEN
    BEGIN
      previous := (p_entry->>'corrects')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'Choose the result to change.' USING ERRCODE='22023';
    END;
    SELECT * INTO r FROM public.measure_observations WHERE id=previous AND workspace_id=p_workspace
      AND measure_key=m.measure_key AND (rtp_cycle_id=c.id OR nullif(lower(btrim(geography)), '')=nullif(lower(btrim(c.geography_label)), ''));
    IF NOT FOUND THEN RAISE EXCEPTION 'Record not found' USING ERRCODE='PT404'; END IF;
    IF r.withdrawn OR EXISTS (SELECT FROM public.measure_observations WHERE corrects=previous) THEN
      RAISE EXCEPTION 'This result changed. Reload and try again.' USING ERRCODE='PT409';
    END IF;
    r.reason := nullif(btrim(p_entry->>'reason',whitespace),'');
    IF jsonb_typeof(p_entry->'reason') IS DISTINCT FROM 'string' OR r.reason IS NULL OR length(r.reason)>500 THEN
      RAISE EXCEPTION 'Give a reason in 500 characters or fewer.' USING ERRCODE='22023';
    END IF;
  ELSE
    r.rtp_cycle_id := c.id; r.plan_title := c.title; r.geography := c.geography_label;
    r.measure_label := m.label; r.unit := m.unit; r.target_value := m.target_value; r.target_year := m.target_year;
  END IF;
  IF p_entry ? 'withdrawn' AND jsonb_typeof(p_entry->'withdrawn') <> 'boolean' THEN
    RAISE EXCEPTION 'Check the withdrawal.' USING ERRCODE='22023';
  END IF;
  r.withdrawn := coalesce((p_entry->>'withdrawn')::boolean,false);
  IF r.withdrawn AND previous IS NULL THEN
    RAISE EXCEPTION 'Choose the result to withdraw.' USING ERRCODE='22023';
  END IF;
  IF NOT r.withdrawn THEN
    IF jsonb_typeof(p_entry->'value') IS DISTINCT FROM 'string' OR p_entry->>'value' !~ '^-?[0-9]{1,14}([.][0-9]{1,4})?$' THEN
      RAISE EXCEPTION 'Enter a result with up to four decimal places.' USING ERRCODE='22023';
    END IF;
    IF coalesce(p_entry->>'year','') !~ '^[0-9]{4}$' THEN RAISE EXCEPTION 'Enter a four-digit year.' USING ERRCODE='22023'; END IF;
    r.value := (p_entry->>'value')::numeric; r.yr := (p_entry->>'year')::integer;
    IF r.yr < 1900 OR r.yr > least(2200,extract(year FROM today)) THEN
      RAISE EXCEPTION 'Enter a year from 1900 through this year.' USING ERRCODE='22023';
    END IF;
    r.source := nullif(btrim(p_entry->>'source',whitespace),'');
    r.note := nullif(btrim(p_entry->>'note',whitespace),'');
    IF jsonb_typeof(p_entry->'source') IS DISTINCT FROM 'string' OR r.source IS NULL OR length(r.source)>500 THEN
      RAISE EXCEPTION 'Name the source in 500 characters or fewer.' USING ERRCODE='22023';
    END IF;
    IF (p_entry ? 'note' AND jsonb_typeof(p_entry->'note') NOT IN ('null','string')) OR length(r.note)>1000 THEN
      RAISE EXCEPTION 'Use 1,000 characters or fewer for the note.' USING ERRCODE='22023';
    END IF;
    IF EXISTS (SELECT FROM public.measure_observations x WHERE x.workspace_id=p_workspace AND x.measure_key=m.measure_key
      AND x.id IS DISTINCT FROM previous AND x.yr=r.yr AND x.unit IS NOT DISTINCT FROM r.unit AND NOT x.withdrawn
      AND NOT EXISTS (SELECT FROM public.measure_observations y WHERE y.corrects=x.id)
      AND (x.rtp_cycle_id=r.rtp_cycle_id OR nullif(lower(btrim(x.geography)),'')=nullif(lower(btrim(r.geography)),''))) THEN
      RAISE EXCEPTION 'This year already has a result. Correct it instead.' USING ERRCODE='PT409';
    END IF;
  END IF;
  INSERT INTO public.measure_observations(workspace_id,rtp_cycle_id,plan_title,geography,measure_key,measure_label,unit,yr,value,
    source,note,target_value,target_year,corrects,withdrawn,reason,request_id,request_hash,recorded_by)
  VALUES (p_workspace,r.rtp_cycle_id,r.plan_title,r.geography,m.measure_key,r.measure_label,r.unit,r.yr,r.value,
    r.source,r.note,r.target_value,r.target_year,previous,r.withdrawn,r.reason,p_request,h,auth.uid())
  RETURNING id INTO r.id;
  RETURN r.id;
END;
$$;
REVOKE ALL ON FUNCTION public.record_measure_observation(uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.record_measure_observation(uuid,uuid,uuid,uuid,jsonb) TO authenticated;
