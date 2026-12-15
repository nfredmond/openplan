-- KI-2026-11-17-031 and -033. Keep the original close-out command, request
-- history and managed award terms. Do not reinterpret free-text notes or
-- change a prior closure. These checks apply to new financial decisions.
ALTER TABLE public.billing_invoice_records
  ADD COLUMN over_ceiling_note text,
  ADD COLUMN over_ceiling_input jsonb CONSTRAINT reimbursement_explanation_consumed CHECK (over_ceiling_input IS NULL),
  ADD COLUMN over_ceiling_history jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.billing_invoice_records.over_ceiling_note IS
  'Planner explanation recorded with the claim on its current ordinary award. Printed on reimbursement worksheets. Does not amend the award.';
COMMENT ON COLUMN public.billing_invoice_records.over_ceiling_input IS
  'Write-only review of an award, request gross, ceiling, resulting claimed sum and note. Consumed by the row guard. A later relink requires another explicit review.';
COMMENT ON COLUMN public.billing_invoice_records.over_ceiling_history IS
  'Database-recorded explanation events for this request, including prior awards. No historical decisions are inferred from general notes.';

-- The existing aaa_handoff_statement mutex serializes all award and request
-- writers before row locks. handoff_invoice_guard then locks the old and new
-- awards in UUID order. Run after those guards and request status custody.
-- The volatile query sees earlier rows of this statement and preceding
-- commits under READ COMMITTED. A frozen snapshot cannot establish that.
CREATE FUNCTION public.guard_reimbursement_request_terms() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  a public.funding_awards;
  previous_award uuid;
  next_award uuid;
  introducing_claim boolean;
  total numeric;
  explanation text;
BEGIN
  IF TG_OP <> 'INSERT' THEN previous_award := OLD.funding_award_id; END IF;
  IF TG_OP <> 'DELETE' THEN next_award := NEW.funding_award_id; END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id THEN
      RAISE EXCEPTION 'A reimbursement request keeps its identity and workspace' USING ERRCODE = '23514';
    END IF;
    IF NEW.over_ceiling_history IS DISTINCT FROM OLD.over_ceiling_history
       OR NEW.over_ceiling_note IS DISTINCT FROM OLD.over_ceiling_note THEN
      RAISE EXCEPTION 'Ceiling explanation history is recorded with the claim' USING ERRCODE = '23514';
    END IF;
  END IF;

  -- A closed set can still receive a clerical edit. Changing which requests
  -- it includes or what they contribute requires reopening first. A parent
  -- deletion may cascade or remove its reference.
  IF TG_OP <> 'UPDATE' OR previous_award IS DISTINCT FROM next_award
     OR NEW.status IS DISTINCT FROM OLD.status THEN
    IF (previous_award IS NOT NULL OR next_award IS NOT NULL)
       AND current_setting('transaction_isolation') <> 'read committed' THEN
      RAISE EXCEPTION 'Award request changes require a read committed transaction' USING ERRCODE = '25000';
    END IF;
    IF EXISTS (
      SELECT FROM public.funding_awards f
      WHERE f.id IN (previous_award, next_award)
        AND f.spending_status = 'fully_spent'
        AND f.closure_basis IN ('earned_coverage', 'reconciled_with_balance')
        AND EXISTS (SELECT FROM public.workspaces w WHERE w.id = f.workspace_id)
    ) THEN
      RAISE EXCEPTION 'Reopen the closed award before changing its reimbursement requests' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;

  IF next_award IS NOT NULL AND (TG_OP = 'INSERT'
     OR previous_award IS DISTINCT FROM next_award OR OLD.project_id IS DISTINCT FROM NEW.project_id
     OR OLD.status IS DISTINCT FROM NEW.status) THEN
    SELECT * INTO a FROM public.funding_awards WHERE id = next_award AND workspace_id = NEW.workspace_id;
    IF NOT FOUND OR (NEW.project_id IS NOT NULL AND a.project_id IS NOT NULL AND a.project_id <> NEW.project_id) THEN
      RAISE EXCEPTION 'Use an award in the same workspace and project' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.over_ceiling_note IS NOT NULL OR NEW.over_ceiling_input IS NOT NULL
       OR NEW.over_ceiling_history IS DISTINCT FROM '[]'::jsonb THEN
      RAISE EXCEPTION 'A draft cannot supply a ceiling explanation or its history' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  introducing_claim := next_award IS NOT NULL
    AND NEW.status IN ('internal_review','submitted','approved_for_payment','paid')
    AND (OLD.status NOT IN ('internal_review','submitted','approved_for_payment','paid')
         OR previous_award IS DISTINCT FROM next_award);

  -- Managed invoices follow the version-bound award ledger. A zero recorded
  -- ceiling does not distinguish an unknown amount from zero authorization.
  IF introducing_claim AND a.latest_handoff_revision_id IS NULL AND a.awarded_amount > 0 THEN
    SELECT coalesce(sum(i.amount), 0) + NEW.amount INTO total
      FROM public.billing_invoice_records i
     WHERE i.funding_award_id = next_award AND i.id <> OLD.id
       AND i.status IN ('internal_review','submitted','approved_for_payment','paid');
    IF total > a.awarded_amount THEN
      -- Trim the same whitespace as the application, including no-break spaces.
      explanation := nullif(btrim(NEW.over_ceiling_input->>'note',
        E' \t\n\r\f' || chr(11) || U&'\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff'), '');
      IF explanation IS NULL OR length(explanation) > 2000
         OR jsonb_typeof(NEW.over_ceiling_input->'note') IS DISTINCT FROM 'string' THEN
        RAISE EXCEPTION 'Claims exceed the award ceiling. Review the current figures and add a note for this award.'
          USING ERRCODE = '23514', HINT = 'over_award_ceiling';
      END IF;
      -- The review is one input, not an editable award ID beside an old note.
      -- Compare monetary JSON numbers as NUMERIC before recording the exception.
      IF NEW.over_ceiling_input IS DISTINCT FROM jsonb_build_object(
         'awardId', next_award, 'requestId', NEW.id, 'gross', NEW.amount, 'ceiling', a.awarded_amount,
         'claimedAfter', total, 'note', NEW.over_ceiling_input->>'note') THEN
        RAISE EXCEPTION 'The request, award or claimed amount has changed. Review the figures again.'
          USING ERRCODE = '23514', HINT = 'ceiling_review_changed';
      END IF;
      NEW.over_ceiling_input := NULL;
      NEW.over_ceiling_note := explanation;
      NEW.over_ceiling_history := OLD.over_ceiling_history || jsonb_build_array(jsonb_build_object(
        'requestId', NEW.id, 'awardId', next_award, 'actorId', auth.uid(), 'at', clock_timestamp(),
        'gross', NEW.amount::text, 'ceiling', a.awarded_amount::text, 'claimedAfter', total::text,
        'note', explanation));
      RETURN NEW;
    END IF;
  END IF;

  IF NEW.over_ceiling_input IS NOT NULL THEN
    RAISE EXCEPTION 'Record a ceiling explanation only when a new claim exceeds this award'
      USING ERRCODE = '23514';
  END IF;
  IF previous_award IS DISTINCT FROM next_award THEN
    NEW.over_ceiling_note := NULL;
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.guard_reimbursement_request_terms() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER reimbursement_request_terms_custody
  BEFORE INSERT OR UPDATE OR DELETE ON public.billing_invoice_records
  FOR EACH ROW EXECUTE FUNCTION public.guard_reimbursement_request_terms();

-- Neither a payment net of retention nor a request for the full ceiling
-- settles withheld funds. The command's update, milestone and audit must
-- succeed or roll back together. Historical assertions remain distinct.
CREATE FUNCTION public.guard_financial_closeout_retention() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  held numeric;
BEGIN
  IF NEW.spending_status = 'fully_spent'
     AND (TG_OP = 'INSERT' OR OLD.spending_status IS DISTINCT FROM 'fully_spent')
     AND NEW.closure_basis IN ('earned_coverage', 'reconciled_with_balance') THEN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
      RAISE EXCEPTION 'Award close-out requires a read committed transaction' USING ERRCODE = '25000';
    END IF;
    SELECT coalesce(sum(i.amount - CASE WHEN i.award_handoff_revision_id IS NOT NULL THEN i.net_amount
                       ELSE public.reimbursement_request_net(i.amount, i.retention_amount, i.retention_percent) END), 0)
      INTO held
      FROM public.billing_invoice_records i
     WHERE i.funding_award_id = NEW.id AND i.status = 'paid';
    IF held > 0 THEN
      RAISE EXCEPTION 'Paid requests still show % in held retention. Keep the award open.', held
        USING ERRCODE = '22023';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_financial_closeout_retention() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER funding_award_retention_custody
  BEFORE INSERT OR UPDATE ON public.funding_awards
  FOR EACH ROW EXECUTE FUNCTION public.guard_financial_closeout_retention();
