-- Claim requests and their backup become a fixed record on submission.
-- Existing rows are retained, including historical parent mismatches. No RPC,
-- policy or new caller privilege is added. Authenticated routes keep writing
-- the same tables, including the previous deployment's author/date payloads.
ALTER TABLE public.measure_recipients
  ADD CONSTRAINT measure_recipient_fund_workspace_uniq UNIQUE (id, measure_fund_id, workspace_id);

-- A claim is counted by its own year in exports. Match the period's year
-- on direct filing, draft edits and period corrections, even when two
-- transactions write at the same time. Do not move a filed claim across years.
ALTER TABLE public.measure_fund_periods
  ADD CONSTRAINT measure_period_claim_year_uniq UNIQUE (id, measure_fund_id, workspace_id, fiscal_year_label);

ALTER TABLE public.measure_claims
  ADD CONSTRAINT measure_claims_period_fund_fk
    FOREIGN KEY (period_id, measure_fund_id, workspace_id, fiscal_year_label)
    REFERENCES public.measure_fund_periods (id, measure_fund_id, workspace_id, fiscal_year_label)
    ON DELETE RESTRICT NOT VALID,
  ADD CONSTRAINT measure_claims_recipient_fund_fk
    FOREIGN KEY (recipient_id, measure_fund_id, workspace_id)
    REFERENCES public.measure_recipients (id, measure_fund_id, workspace_id)
    ON DELETE RESTRICT NOT VALID;

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM public.measure_claims c LEFT JOIN public.measure_fund_periods p
    ON (p.id,p.measure_fund_id,p.workspace_id,p.fiscal_year_label)
      =(c.period_id,c.measure_fund_id,c.workspace_id,c.fiscal_year_label) WHERE p.id IS NULL) THEN
    ALTER TABLE public.measure_claims VALIDATE CONSTRAINT measure_claims_period_fund_fk;
  ELSE
    RAISE WARNING 'Historical claim period/fund/fiscal year mismatches retained; reconcile before validating measure_claims_period_fund_fk';
  END IF;
  IF NOT EXISTS (SELECT FROM public.measure_claims c LEFT JOIN public.measure_recipients r
    ON (r.id,r.measure_fund_id,r.workspace_id)=(c.recipient_id,c.measure_fund_id,c.workspace_id) WHERE r.id IS NULL) THEN
    ALTER TABLE public.measure_claims VALIDATE CONSTRAINT measure_claims_recipient_fund_fk;
  ELSE
    RAISE WARNING 'Historical claim recipient/fund mismatches retained; reconcile before validating measure_claims_recipient_fund_fk';
  END IF;
END $$;

CREATE FUNCTION public.guard_measure_claim_decision_custody() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  authenticated_writer boolean := current_setting('role', true) = 'authenticated';
  decision boolean;
  stamp timestamptz := clock_timestamp();
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Trusted server imports remain possible, as before. Authenticated writers
    -- can file only a draft or a submitted request, with their own authorship.
    IF authenticated_writer THEN
      IF NEW.status NOT IN ('draft', 'submitted')
        OR ROW(NEW.decided_by, NEW.decided_at, NEW.decision_note, NEW.denial_reason, NEW.paid_on, NEW.payment_reference)
          IS DISTINCT FROM ROW(NULL::uuid,NULL::timestamptz,NULL::text,NULL::text,NULL::date,NULL::text)
        OR (NEW.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM actor) THEN
        RAISE EXCEPTION 'File a draft or submitted claim with your own authorship and no decision' USING ERRCODE = '23514';
      END IF;
      NEW.created_by := actor;
      NEW.created_at := stamp;
    END IF;
    NEW.updated_at := stamp;
    RETURN NEW;
  END IF;

  IF ROW(NEW.id,NEW.workspace_id,NEW.measure_fund_id,NEW.created_at)
     IS DISTINCT FROM ROW(OLD.id,OLD.workspace_id,OLD.measure_fund_id,OLD.created_at)
     OR (NEW.created_by IS DISTINCT FROM OLD.created_by AND NOT
       (NEW.created_by IS NULL AND NOT EXISTS (SELECT FROM auth.users WHERE id=OLD.created_by))) THEN
    RAISE EXCEPTION 'Claim identity and authorship are fixed' USING ERRCODE = '23514';
  END IF;
  IF OLD.status <> 'draft' AND ROW(NEW.recipient_id,NEW.period_id,NEW.fiscal_year_label,NEW.category_id,
      NEW.claim_reference,NEW.description,NEW.amount,NEW.retention_percent,NEW.retention_amount,NEW.submitted_on)
    IS DISTINCT FROM ROW(OLD.recipient_id,OLD.period_id,OLD.fiscal_year_label,OLD.category_id,
      OLD.claim_reference,OLD.description,OLD.amount,OLD.retention_percent,OLD.retention_amount,OLD.submitted_on) THEN
    RAISE EXCEPTION 'A submitted claim request is fixed; file a corrected claim' USING ERRCODE = '23514';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status='draft' AND NEW.status IN ('submitted','withdrawn')) OR
    (OLD.status='submitted' AND NEW.status IN ('under_review','approved','denied','withdrawn')) OR
    (OLD.status='under_review' AND NEW.status IN ('approved','denied','withdrawn')) OR
    (OLD.status='approved' AND NEW.status IN ('paid','denied'))
  ) THEN
    RAISE EXCEPTION 'Invalid claim transition from % to %', OLD.status, NEW.status USING ERRCODE = '23514';
  END IF;
  -- Keep historical mistakes visible for correction. They cannot become
  -- submitted or payable just because an unchanged foreign key was grandfathered.
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('submitted','under_review','approved','paid') THEN
    IF NOT EXISTS (SELECT FROM public.measure_fund_periods p
           WHERE (p.id,p.measure_fund_id,p.workspace_id,p.fiscal_year_label)
             = (NEW.period_id,NEW.measure_fund_id,NEW.workspace_id,NEW.fiscal_year_label))
       OR NOT EXISTS (SELECT FROM public.measure_recipients r
           WHERE (r.id,r.measure_fund_id,r.workspace_id)
             = (NEW.recipient_id,NEW.measure_fund_id,NEW.workspace_id))
       OR EXISTS (SELECT FROM public.measure_claim_documents a
           LEFT JOIN public.kb_documents d ON d.id=a.kb_document_id AND d.workspace_id=NEW.workspace_id
           WHERE a.claim_id=OLD.id AND d.id IS NULL) THEN
      RAISE EXCEPTION 'Check the fund, fiscal year, recipient and supporting records before continuing' USING ERRCODE = '23514';
    END IF;
  END IF;
  decision := NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('under_review','approved','denied','paid');
  IF decision THEN
    IF NOT authenticated_writer THEN actor := NEW.decided_by; END IF;
    -- Lock membership through commit, so a concurrent role removal cannot
    -- leave a decision signed by someone who no longer has that authority.
    PERFORM FROM public.workspace_members WHERE workspace_id=OLD.workspace_id
      AND user_id=actor AND role IN ('owner','admin') FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Claim decisions require a current owner or admin' USING ERRCODE = '42501';
    END IF;
    IF authenticated_writer THEN
      IF NEW.decided_by IS DISTINCT FROM OLD.decided_by AND NEW.decided_by IS DISTINCT FROM actor THEN
        RAISE EXCEPTION 'A claim decision must name its authenticated author' USING ERRCODE = '23514';
      END IF;
      NEW.decided_by := actor;
    END IF;
    NEW.decided_at := stamp;
  ELSIF ROW(NEW.decided_by,NEW.decided_at,NEW.decision_note)
    IS DISTINCT FROM ROW(OLD.decided_by,OLD.decided_at,OLD.decision_note) THEN
    RAISE EXCEPTION 'Decision fields change only with a new decision' USING ERRCODE = '23514';
  END IF;
  IF NEW.denial_reason IS DISTINCT FROM OLD.denial_reason AND NOT (decision AND NEW.status='denied') THEN
    RAISE EXCEPTION 'A denial reason belongs to the denial transition' USING ERRCODE = '23514';
  END IF;
  IF ROW(NEW.paid_on,NEW.payment_reference) IS DISTINCT FROM ROW(OLD.paid_on,OLD.payment_reference)
    AND NOT (decision AND NEW.status='paid') THEN
    RAISE EXCEPTION 'Payment fields belong to the approved payment transition' USING ERRCODE = '23514';
  END IF;
  -- A caller cannot preserve or forge the review version, including by issuing
  -- two writes inside one transaction. Preserve microseconds end to end.
  NEW.updated_at := greatest(stamp, OLD.updated_at + interval '1 microsecond');
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_measure_claim_decision_custody() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER measure_claim_decision_custody BEFORE INSERT OR UPDATE ON public.measure_claims
  FOR EACH ROW EXECUTE FUNCTION public.guard_measure_claim_decision_custody();

CREATE FUNCTION public.guard_measure_claim_document_custody() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  c public.measure_claims;
  link public.measure_claim_documents;
BEGIN
  IF TG_OP='DELETE' THEN link := OLD; ELSE link := NEW; END IF;
  IF TG_OP='UPDATE' THEN
    -- ON DELETE SET NULL on attached_by must still work for account removal.
    IF NEW.attached_by IS NULL AND OLD.attached_by IS NOT NULL
      AND NOT EXISTS (SELECT FROM auth.users WHERE id=OLD.attached_by)
      AND (to_jsonb(NEW)-'attached_by')=(to_jsonb(OLD)-'attached_by') THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Detach and attach draft backup instead of rewriting its attribution' USING ERRCODE = '23514';
  END IF;
  -- This lock also serializes against submit, approve and draft deletion.
  SELECT * INTO c FROM public.measure_claims WHERE id=link.claim_id FOR UPDATE;
  IF NOT FOUND THEN
    -- Permit the existing workspace/fund/draft cascades, never an orphan insert.
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Claim not found' USING ERRCODE = '23503';
  END IF;
  IF c.status <> 'draft' THEN
    RAISE EXCEPTION 'Claim backup is fixed after submission; file a corrected claim' USING ERRCODE = 'PT409';
  END IF;
  -- A draft may still have a mismatched link from before this check. Its
  -- writer can remove that link without reading or altering the document.
  IF link.workspace_id IS DISTINCT FROM c.workspace_id OR (TG_OP='INSERT' AND NOT EXISTS (
    SELECT FROM public.kb_documents d WHERE d.id=link.kb_document_id AND d.workspace_id=c.workspace_id
  )) THEN
    RAISE EXCEPTION 'Claim backup must belong to the same workspace' USING ERRCODE = '23514';
  END IF;
  IF TG_OP='INSERT' AND current_setting('role', true)='authenticated' THEN
    IF NEW.attached_by IS NOT NULL AND NEW.attached_by IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Claim backup must name its authenticated author' USING ERRCODE = '23514';
    END IF;
    NEW.attached_by := auth.uid();
    NEW.attached_at := clock_timestamp();
  END IF;
  UPDATE public.measure_claims SET updated_at=clock_timestamp() WHERE id=c.id;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_measure_claim_document_custody() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER measure_claim_document_custody BEFORE INSERT OR UPDATE OR DELETE ON public.measure_claim_documents
  FOR EACH ROW EXECUTE FUNCTION public.guard_measure_claim_document_custody();
