-- Later payments are evidence against the original claim, never a new allocation.
CREATE TABLE public.measure_retention_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  claim_id uuid NOT NULL,
  day date NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  reference text CHECK (length(btrim(reference)) BETWEEN 1 AND 200),
  note text CHECK (length(btrim(note)) BETWEEN 1 AND 1000),
  request_id uuid NOT NULL,
  request_hash text NOT NULL,
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  corrects uuid UNIQUE REFERENCES public.measure_retention_payments(id),
  withdrawn boolean NOT NULL DEFAULT false,
  reason text,
  CHECK (corrects IS NULL OR coalesce(length(btrim(reason)),0) BETWEEN 1 AND 500),
  CHECK (NOT withdrawn OR corrects IS NOT NULL),
  UNIQUE (claim_id, request_id),
  FOREIGN KEY (claim_id, workspace_id) REFERENCES public.measure_claims(id, workspace_id) ON DELETE CASCADE
);
CREATE INDEX measure_retention_payments_workspace ON public.measure_retention_payments(workspace_id);
ALTER TABLE public.measure_retention_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.measure_retention_payments FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.measure_retention_payments TO authenticated, service_role;
CREATE POLICY measure_retention_payments_read ON public.measure_retention_payments FOR SELECT
  TO authenticated USING (EXISTS (SELECT FROM public.measure_claims c WHERE c.id = claim_id));

-- Only this writer can append. Never lock the period or fund during allocation replacement.
CREATE FUNCTION public.record_measure_retention_payment(p_claim uuid, p_request uuid, p_entry jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  c public.measure_claims;
  old_payment public.measure_retention_payments;
  payment public.measure_retention_payments;
  saved public.measure_retention_payments;
  today date;
  fingerprint text := md5(p_entry::text);
  held numeric;
  total numeric;
BEGIN
  SELECT * INTO c FROM public.measure_claims WHERE id = p_claim;
  IF NOT FOUND OR c.measure_fund_id::text IS DISTINCT FROM p_entry->>'measureId'
      OR c.workspace_id::text IS DISTINCT FROM p_entry->>'workspaceId' THEN
    RAISE EXCEPTION 'Record not found' USING ERRCODE = 'PT404';
  END IF;
  today := public.record_writer(c.workspace_id, true);
  SELECT * INTO c FROM public.measure_claims WHERE id = p_claim AND workspace_id = c.workspace_id
    AND measure_fund_id = c.measure_fund_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Record not found' USING ERRCODE = 'PT404'; END IF;

  SELECT * INTO saved FROM public.measure_retention_payments WHERE claim_id = c.id AND request_id = p_request;
  IF FOUND THEN
    IF saved.request_hash IS DISTINCT FROM fingerprint THEN
      RAISE EXCEPTION 'This save was already used for another payment' USING ERRCODE = 'PT409';
    END IF;
    RETURN saved.id;
  END IF;
  -- Historical claims can predate the composite foreign keys. Check both parents without locking the period.
  IF NOT EXISTS (SELECT FROM public.measure_fund_periods p
       WHERE (p.id,p.measure_fund_id,p.workspace_id,p.fiscal_year_label)
           = (c.period_id,c.measure_fund_id,c.workspace_id,c.fiscal_year_label))
     OR NOT EXISTS (SELECT FROM public.measure_recipients r
       WHERE (r.id,r.measure_fund_id,r.workspace_id)
           = (c.recipient_id,c.measure_fund_id,c.workspace_id)) THEN
    RAISE EXCEPTION 'Check the claim fund, fiscal year and recipient before recording retention' USING ERRCODE = '23514';
  END IF;
  -- Appending never touches updated_at. The immutable row count also detects a concurrent payment.
  IF current_setting('transaction_isolation') <> 'read committed'
     OR c.updated_at IS DISTINCT FROM (p_entry->>'expectedUpdatedAt')::timestamptz
     OR (SELECT count(*)::text FROM public.measure_retention_payments WHERE claim_id = c.id)
        IS DISTINCT FROM p_entry->>'expectedCount' THEN
    RAISE EXCEPTION 'The claim or its payments changed. Reload and try again' USING ERRCODE = 'PT409';
  END IF;
  IF c.status <> 'paid' THEN
    RAISE EXCEPTION 'Record this after the claim is paid' USING ERRCODE = '22023';
  END IF;
  IF p_entry->>'corrects' IS NOT NULL THEN
    SELECT * INTO old_payment FROM public.measure_retention_payments
      WHERE id = (p_entry->>'corrects')::uuid AND claim_id = c.id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'That payment is not on this claim' USING ERRCODE = '22023';
    END IF;
    IF old_payment.withdrawn OR EXISTS (SELECT FROM public.measure_retention_payments WHERE corrects = old_payment.id) THEN
      RAISE EXCEPTION 'That payment was already changed. Reload and try again' USING ERRCODE = 'PT409';
    END IF;
    IF coalesce(length(btrim(p_entry->>'reason')),0) NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Give a reason in 500 characters or fewer' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF p_entry->'withdrawn' = 'true'::jsonb THEN
    IF old_payment.id IS NULL THEN RAISE EXCEPTION 'Choose a payment to withdraw' USING ERRCODE = '22023'; END IF;
    payment := old_payment;
    payment.withdrawn := true;
  ELSE
    payment.day := public.record_day(p_entry->>'day', today);
    IF payment.day < c.paid_on THEN
      RAISE EXCEPTION 'Retention cannot be paid before the claim' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(p_entry->'amount') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Enter the amount as text' USING ERRCODE = '22023';
    END IF;
    payment.amount := public.record_money(p_entry->>'amount');
    IF payment.amount = 0 THEN RAISE EXCEPTION 'Enter the amount paid' USING ERRCODE = '22023'; END IF;
    payment.withdrawn := false;
    payment.reference := nullif(btrim(p_entry->>'reference'),'');
    payment.note := nullif(btrim(p_entry->>'note'),'');
  END IF;

  INSERT INTO public.measure_retention_payments
    (workspace_id, claim_id, day, amount, reference, note, corrects, withdrawn, reason, request_id, request_hash, recorded_by)
  VALUES (c.workspace_id, c.id, payment.day, payment.amount, payment.reference, payment.note,
    old_payment.id, payment.withdrawn, CASE WHEN old_payment.id IS NOT NULL THEN btrim(p_entry->>'reason') END,
    p_request, fingerprint, auth.uid()) RETURNING id INTO payment.id;

  held := c.amount - public.reimbursement_request_net(c.amount, c.retention_amount, c.retention_percent);
  SELECT coalesce(sum(x.amount),0) INTO total FROM public.measure_retention_payments x
    WHERE x.claim_id = c.id AND NOT x.withdrawn
      AND NOT EXISTS (SELECT FROM public.measure_retention_payments y WHERE y.corrects = x.id);
  IF total > held THEN
    RAISE EXCEPTION 'Retention payments of % are more than the % held', total, held USING ERRCODE = '22023';
  END IF;
  RETURN payment.id;
END;
$$;
REVOKE ALL ON FUNCTION public.record_measure_retention_payment(uuid, uuid, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.record_measure_retention_payment(uuid, uuid, jsonb) TO authenticated;
