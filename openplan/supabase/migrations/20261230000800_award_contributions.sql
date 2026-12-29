-- Keep the original workspace even if an award moves. No link to an account
-- or revision: removing a user or rescinding terms must not erase the record.
CREATE TABLE public.award_contributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  award_id uuid NOT NULL REFERENCES public.funding_awards(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  contributor text NOT NULL CHECK (length(btrim(contributor)) BETWEEN 1 AND 200),
  form text NOT NULL CHECK (form IN ('cash', 'in_kind')),
  status text NOT NULL CHECK (status IN ('proposed', 'confirmed')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  received_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (received_amount BETWEEN 0 AND amount),
  received_on date,
  currency_code text NOT NULL,
  reference text CHECK (length(btrim(reference)) BETWEEN 1 AND 200),
  evidence text CHECK (length(btrim(evidence)) BETWEEN 1 AND 1000),
  request_id uuid NOT NULL,
  request_hash text NOT NULL,
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  corrects uuid UNIQUE REFERENCES public.award_contributions(id),
  withdrawn boolean NOT NULL DEFAULT false,
  reason text,
  CHECK (corrects IS NULL OR coalesce(length(btrim(reason)), 0) BETWEEN 1 AND 500),
  CHECK (NOT withdrawn OR corrects IS NOT NULL),
  CHECK ((received_amount > 0) = (received_on IS NOT NULL)),
  CHECK (status = 'confirmed' OR received_amount = 0),
  CHECK (status = 'proposed' OR evidence IS NOT NULL),
  UNIQUE (award_id, request_id)
);
CREATE INDEX award_contributions_workspace ON public.award_contributions(workspace_id, recorded_at, id);
ALTER TABLE public.award_contributions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.award_contributions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.award_contributions TO authenticated, service_role;
CREATE POLICY award_contributions_read ON public.award_contributions FOR SELECT TO authenticated USING (
  EXISTS (SELECT FROM public.funding_awards a WHERE a.id = award_id AND a.workspace_id = award_contributions.workspace_id)
);

CREATE FUNCTION public.record_award_contribution(p_award uuid, p_request uuid, p_entry jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a public.funding_awards;
  previous public.award_contributions;
  saved public.award_contributions;
  r public.award_contributions;
  today date;
  fingerprint text := encode(sha256(convert_to(p_entry::text, 'UTF8')), 'hex');
  whitespace constant text := E' \t\r\n';
BEGIN
  SELECT * INTO a FROM public.funding_awards WHERE id = p_award;
  IF NOT FOUND OR a.workspace_id::text IS DISTINCT FROM p_entry->>'workspaceId'
      OR a.project_id::text IS DISTINCT FROM p_entry->>'projectId' THEN
    RAISE EXCEPTION 'Record not found' USING ERRCODE = 'PT404';
  END IF;
  today := public.record_writer(a.workspace_id, true);
  -- Serialize appends with each other and with a change of terms or project.
  SELECT * INTO a FROM public.funding_awards WHERE id = p_award AND workspace_id = a.workspace_id
    AND project_id = a.project_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Record not found' USING ERRCODE = 'PT404'; END IF;
  SELECT * INTO saved FROM public.award_contributions WHERE award_id = p_award AND request_id = p_request;
  IF FOUND THEN
    IF saved.recorded_by <> auth.uid() OR saved.request_hash IS DISTINCT FROM fingerprint THEN
      RAISE EXCEPTION 'This save was already used for a different contribution' USING ERRCODE = 'PT409';
    END IF;
    RETURN saved.id;
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed'
      OR a.updated_at IS DISTINCT FROM (p_entry->>'expectedUpdatedAt')::timestamptz
      OR (SELECT count(*)::text FROM public.award_contributions WHERE award_id = p_award AND workspace_id = a.workspace_id)
          IS DISTINCT FROM p_entry->>'expectedCount' THEN
    RAISE EXCEPTION 'The award or its contributions changed. Reload and try again' USING ERRCODE = 'PT409';
  END IF;
  IF p_request IS NULL OR (p_entry ? 'withdrawn' AND jsonb_typeof(p_entry->'withdrawn') <> 'boolean') THEN
    RAISE EXCEPTION 'Check the contribution details' USING ERRCODE = '22023';
  END IF;
  IF p_entry->>'corrects' IS NOT NULL THEN
    SELECT * INTO previous FROM public.award_contributions
      WHERE id = (p_entry->>'corrects')::uuid AND award_id = p_award AND workspace_id = a.workspace_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'That contribution is not on this award' USING ERRCODE = '22023';
    END IF;
    IF previous.withdrawn OR EXISTS (SELECT FROM public.award_contributions WHERE corrects = previous.id) THEN
      RAISE EXCEPTION 'That contribution was already changed. Reload and try again' USING ERRCODE = 'PT409';
    END IF;
    r.reason := btrim(p_entry->>'reason', whitespace);
    IF jsonb_typeof(p_entry->'reason') IS DISTINCT FROM 'string' OR length(r.reason) NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Give a reason in 500 characters or fewer' USING ERRCODE = '22023';
    END IF;
  END IF;
  r.withdrawn := coalesce((p_entry->>'withdrawn')::boolean, false);
  IF r.withdrawn THEN
    IF previous.id IS NULL THEN RAISE EXCEPTION 'Choose a contribution to withdraw' USING ERRCODE = '22023'; END IF;
    r.contributor := previous.contributor;
    r.form := previous.form;
    r.status := previous.status;
    r.amount := previous.amount;
    r.received_amount := previous.received_amount;
    r.received_on := previous.received_on;
    r.currency_code := previous.currency_code;
    r.reference := previous.reference;
    r.evidence := previous.evidence;
  ELSE
    r.contributor := btrim(p_entry->>'contributor', whitespace);
    r.form := p_entry->>'form';
    r.status := p_entry->>'status';
    IF jsonb_typeof(p_entry->'contributor') IS DISTINCT FROM 'string' OR length(r.contributor) NOT BETWEEN 1 AND 200 THEN
      RAISE EXCEPTION 'Name the contributor in 200 characters or fewer' USING ERRCODE = '22023';
    END IF;
    IF coalesce(r.form,'') NOT IN ('cash','in_kind') OR coalesce(r.status,'') NOT IN ('proposed','confirmed') THEN
      RAISE EXCEPTION 'Choose a form and status' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(p_entry->'amount') IS DISTINCT FROM 'string'
       OR jsonb_typeof(p_entry->'receivedAmount') <> 'string' THEN
      RAISE EXCEPTION 'Enter amounts as text' USING ERRCODE = '22023';
    END IF;
    r.amount := public.record_money(p_entry->>'amount');
    r.received_amount := public.record_money(coalesce(p_entry->>'receivedAmount','0'));
    IF r.amount = 0 THEN RAISE EXCEPTION 'Enter a contribution above zero' USING ERRCODE = '22023'; END IF;
    IF r.received_amount > r.amount THEN
      RAISE EXCEPTION 'Received cannot be more than the contribution' USING ERRCODE = '22023';
    END IF;
    IF r.received_amount > 0 THEN
      IF r.status <> 'confirmed' THEN RAISE EXCEPTION 'Confirm the contribution before recording a receipt' USING ERRCODE = '22023'; END IF;
      r.received_on := public.record_day(p_entry->>'receivedOn', today);
    ELSIF nullif(p_entry->>'receivedOn','') IS NOT NULL THEN
      RAISE EXCEPTION 'Enter the amount received or clear the date' USING ERRCODE = '22023';
    END IF;
    r.reference := nullif(btrim(p_entry->>'reference', whitespace),'');
    r.evidence := nullif(btrim(p_entry->>'evidence', whitespace),'');
    IF jsonb_typeof(p_entry->'reference') NOT IN ('null','string') OR length(r.reference) > 200
       OR jsonb_typeof(p_entry->'evidence') NOT IN ('null','string') OR length(r.evidence) > 1000 THEN
      RAISE EXCEPTION 'Check the length of the reference and evidence' USING ERRCODE = '22023';
    END IF;
    IF r.status = 'confirmed' AND r.evidence IS NULL THEN
      RAISE EXCEPTION 'Name the letter, agreement or valuation that confirms this' USING ERRCODE = '22023';
    END IF;
    r.currency_code := CASE WHEN a.current_handoff_revision_id IS NULL THEN 'USD' ELSE a.currency_code END;
    IF r.currency_code IS NULL OR (a.current_handoff_revision_id IS NULL AND a.currency_code IS NOT NULL) THEN
      RAISE EXCEPTION 'Check the award currency first' USING ERRCODE = '22023';
    END IF;
  END IF;
  INSERT INTO public.award_contributions
    (award_id, workspace_id, contributor, form, status, amount, received_amount, received_on, currency_code,
     reference, evidence, corrects, withdrawn, reason, request_id, request_hash, recorded_by)
  VALUES
    (p_award, a.workspace_id, r.contributor, r.form, r.status, r.amount, r.received_amount, r.received_on, r.currency_code,
     r.reference, r.evidence, previous.id, r.withdrawn, r.reason, p_request, fingerprint, auth.uid())
  RETURNING id INTO saved.id;
  RETURN saved.id;
END;
$$;
REVOKE ALL ON FUNCTION public.record_award_contribution(uuid, uuid, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.record_award_contribution(uuid, uuid, jsonb) TO authenticated;
