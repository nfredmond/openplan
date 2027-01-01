create table public.request_receipts (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.billing_invoice_records(id) on delete cascade,
  line integer not null check (line > 0),
  kind text not null check (kind in ('payment','retention')),
  day date not null,
  amount numeric(14,2) not null check (amount >= 0),
  disallowed numeric(14,2) not null default 0 check (disallowed >= 0),
  reference text check (length(btrim(reference)) between 1 and 200),
  note text check (length(btrim(note)) between 1 and 1000),
  request_id uuid not null,
  request_hash text not null,
  recorded_by uuid not null,
  recorded_at timestamptz not null default now(),
  corrects uuid unique references public.request_receipts(id),
  withdrawn boolean not null default false,
  reason text,
  check (corrects is null or coalesce(length(btrim(reason)),0) between 1 and 500),
  check (not withdrawn or corrects is not null),
  unique (invoice_id, request_id, line),
  check (amount + disallowed > 0),
  check (disallowed = 0 or note is not null)
);
alter table public.request_receipts enable row level security;
revoke all on public.request_receipts from public, anon, authenticated, service_role;
grant select on public.request_receipts to authenticated, service_role;
create policy request_receipts_read on public.request_receipts for select to authenticated
  using (exists (select from public.billing_invoice_records i where i.id = invoice_id));

-- A PostgREST computed field returns one value per invoice. A capped child
-- relation could omit a correction and make the previous amount look current.
-- Keep the caller's row policies and return only the fields the register uses.
create function public.request_receipt_history(public.billing_invoice_records)
returns jsonb language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(entry)), '[]'::jsonb)
  from (
    select id, kind, day, amount::text, disallowed::text, reference, note,
           corrects, withdrawn, reason, recorded_at, line
    from public.request_receipts where invoice_id = ($1).id
  ) entry
$$;
revoke all on function public.request_receipt_history(public.billing_invoice_records) from public, anon;
grant execute on function public.request_receipt_history(public.billing_invoice_records) to authenticated, service_role;

create function public.request_receipt_totals(p_invoice uuid)
returns table(payments integer, paid numeric, disallowed numeric, last_day date, released numeric, release_cut numeric)
language sql stable security definer set search_path='' as $$
  select (count(*) filter (where r.kind='payment'))::integer,
         coalesce(sum(r.amount) filter (where r.kind='payment'),0),
         coalesce(sum(r.disallowed) filter (where r.kind='payment'),0),
         max(r.day) filter (where r.kind='payment' and r.amount>0),
         coalesce(sum(r.amount) filter (where r.kind='retention'),0),
         coalesce(sum(r.disallowed) filter (where r.kind='retention'),0)
    from public.request_receipts r
   where r.invoice_id=p_invoice and not r.withdrawn
     and not exists (select from public.request_receipts n where n.corrects=r.id)
$$;
revoke all on function public.request_receipt_totals(uuid) from public, anon, authenticated;
grant execute on function public.request_receipt_totals(uuid) to service_role;   -- the close-out command runs as service_role

-- p_entry: {"rows":[{kind,day,amount,disallowed,reference,note,corrects,withdrawn,reason}]}. Totals are checked after all rows are written.
create function public.record_request_receipts(p_invoice uuid, p_seen timestamptz, p_request uuid, p_entry jsonb)
returns timestamptz language plpgsql security definer set search_path='' as $$
declare i public.billing_invoice_records; o public.request_receipts; r public.request_receipts; t record; e jsonb;
  had_payments boolean;
  -- ECMAScript String.trim whitespace, independent of the database locale.
  whitespace constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  explanation text;
  today date; h text := encode(sha256(convert_to(p_entry::text,'UTF8')),'hex'); saved text; n integer := 0; net numeric; stamp timestamptz;
begin
  perform pg_advisory_xact_lock(713,1);
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Recording deposits requires read committed' using errcode='25000'; end if;
  select * into i from public.billing_invoice_records where id=p_invoice for update;
  if not found then raise exception 'Record not found' using errcode='PT404'; end if;
  perform public.record_writer(i.workspace_id, true);
  -- The shared writer permits UTC+14 for an unset zone. Reimbursement dates
  -- follow the workspace calendar, including its UTC fallback, on every save.
  today := (clock_timestamp() at time zone public.reimbursement_workspace_zone(i.workspace_id))::date;
  if p_request is null or p_entry is null then raise exception 'Check the deposit' using errcode='22023'; end if;
  select request_hash,recorded_at into saved,stamp from public.request_receipts where invoice_id=i.id and request_id=p_request limit 1;
  if found then
    if saved <> h then raise exception 'This save was already used for different deposits' using errcode='PT409'; end if;
    return stamp;
  end if;
  if i.updated_at is distinct from p_seen then
    raise exception 'This request changed since you opened it. Reload and try again' using errcode='PT409'; end if;
  if i.award_handoff_revision_id is not null or i.handoff_applicable_revision_id is not null
     -- Only an existing ordinary ledger can continue after conditions arrive.
     -- Neither a new ledger nor binding the old one to a revision is allowed.
     or (not exists (select from public.request_receipts where invoice_id=i.id)
         and exists (select from public.funding_awards a where a.id=i.funding_award_id
                and (a.latest_handoff_revision_id is not null or a.current_handoff_revision_id is not null))) then
    raise exception 'Deposits cannot be recorded on a request under award conditions yet' using errcode='22023'; end if;
  if i.currency_code is not null and i.currency_code <> 'USD' then
    raise exception 'Record deposits on requests in US dollars' using errcode='22023'; end if;
  if i.status not in ('approved_for_payment','paid') then
    raise exception 'Record a payment after the funder approves the request' using errcode='22023'; end if;
  if exists (select from public.funding_awards a where a.id=i.funding_award_id and a.spending_status='fully_spent'
             and a.closure_basis in ('earned_coverage','reconciled_with_balance')) then
    raise exception 'Reopen the award first' using errcode='22023'; end if;
  if jsonb_typeof(p_entry->'rows') is distinct from 'array' then raise exception 'List the payments' using errcode='22023'; end if;
  if jsonb_array_length(p_entry->'rows') not between 1 and 50 then raise exception 'Record 1 to 50 payments at a time' using errcode='22023'; end if;

  select payments > 0 into had_payments from public.request_receipt_totals(i.id);
  for e in select value from jsonb_array_elements(p_entry->'rows') loop
    n := n + 1; r := null; o := null;
    if e->>'corrects' is not null then
      select * into o from public.request_receipts where id=(e->>'corrects')::uuid and invoice_id=i.id;
      if not found then raise exception 'That payment is not on this request' using errcode='22023'; end if;
      if o.withdrawn or exists (select from public.request_receipts x where x.corrects=o.id) then
        raise exception 'That payment was already changed. Reload and try again' using errcode='PT409'; end if;
    end if;
    if (e ? 'reason' and jsonb_typeof(e->'reason') <> 'string')
       or (e ? 'note' and jsonb_typeof(e->'note') <> 'string')
       or (e ? 'reference' and jsonb_typeof(e->'reference') <> 'string') then
      raise exception 'Enter text for the reason, note and reference' using errcode='22023'; end if;
    explanation := btrim(e->>'reason', whitespace);
    if o.id is not null and coalesce(length(explanation),0) not between 1 and 500 then
      raise exception 'Give a reason for the change' using errcode='22023'; end if;
    if coalesce((e->>'withdrawn')::boolean,false) then
      if o.id is null then raise exception 'Choose a deposit to withdraw' using errcode='22023'; end if;
      r := o; r.withdrawn := true;
    else
      if coalesce(e->>'kind','') not in ('payment','retention') or (o.id is not null and o.kind <> e->>'kind')
        or jsonb_typeof(e->'amount') is distinct from 'string'
        or (e ? 'disallowed' and jsonb_typeof(e->'disallowed') <> 'string') then
        raise exception 'Check the deposit type and amounts' using errcode='22023'; end if;
      r.kind := e->>'kind'; r.day := public.record_day(e->>'day', today);
      r.amount := public.record_money(e->>'amount'); r.disallowed := public.record_money(coalesce(e->>'disallowed','0'));
      r.reference := nullif(btrim(e->>'reference', whitespace),''); r.note := nullif(btrim(e->>'note', whitespace),''); r.withdrawn := false;
      if r.amount + r.disallowed = 0 then raise exception 'Enter an amount' using errcode='22023'; end if;
      if length(r.reference)>200 or length(r.note)>1000 then
        raise exception 'Use up to 200 characters for the reference and 1,000 for the note' using errcode='22023'; end if;
      if r.disallowed > 0 and r.note is null then
        raise exception 'Say why % was not paid', r.disallowed using errcode='22023'; end if;
    end if;
    insert into public.request_receipts(invoice_id,line,kind,day,amount,disallowed,reference,note,corrects,withdrawn,reason,request_id,request_hash,recorded_by)
    values (i.id,n,r.kind,r.day,r.amount,r.disallowed,r.reference,r.note,o.id,r.withdrawn,
            case when o.id is not null then explanation end,p_request,h,auth.uid());
  end loop;

  if exists (select from public.request_receipts x where x.invoice_id=i.id and not x.withdrawn and x.reference is not null
              and not exists (select from public.request_receipts y where y.corrects=x.id)
              group by x.kind, x.day, x.amount, lower(x.reference) having count(*) > 1) then
    raise exception 'This payment is already recorded on this request' using errcode='22023'; end if;
  if exists (select from public.request_receipts x where x.invoice_id=i.id and not x.withdrawn and x.kind='payment' and x.day < i.invoice_date
              and not exists (select from public.request_receipts y where y.corrects=x.id)) then
    raise exception 'A payment cannot come before the invoice date' using errcode='22023'; end if;
  select * into t from public.request_receipt_totals(i.id);
  net := public.reimbursement_request_net(i.amount, i.retention_amount, i.retention_percent);
  if t.paid + t.disallowed > net then
    raise exception 'These payments and disallowed amounts total %, more than the % due', t.paid+t.disallowed, net using errcode='22023'; end if;
  if t.released + t.release_cut > 0 and i.status <> 'paid' then
    raise exception 'Record released retention after the request is paid' using errcode='22023'; end if;
  if t.released + t.release_cut > i.amount - net then
    raise exception 'Only % of retention was held on this request', i.amount-net using errcode='22023'; end if;
  if exists (select from public.request_receipts x where x.invoice_id=i.id and x.kind='retention' and not x.withdrawn
              and x.day < coalesce(t.last_day, i.paid_date, i.invoice_date)
              and not exists (select from public.request_receipts y where y.corrects=x.id)) then
    raise exception 'Retention cannot be released before the request was paid' using errcode='22023'; end if;
  -- An empty payment history means the old one-step payment. Withdrawing
  -- the last line must never turn a short payment into a full one.
  if i.status='paid' and t.payments=0 and had_payments then
    raise exception 'Replace the paid deposit in the same save' using errcode='22023'; end if;
  if i.status='paid' and t.payments > 0 and not had_payments then
    raise exception 'This request already has a one-step payment' using errcode='22023'; end if;
  if i.status='paid' and t.payments > 0 and t.paid + t.disallowed <> net then
    raise exception 'This request is paid. Its payments and disallowed amounts must total %', net using errcode='22023'; end if;
  if t.payments > 0 and t.paid + t.disallowed = net and t.paid = 0 then
    raise exception 'Nothing was paid. Reject the request instead' using errcode='22023'; end if;

  if t.payments > 0 and t.paid + t.disallowed = net then
    update public.billing_invoice_records set status='paid', paid_date=t.last_day, updated_at=now() where id=i.id returning updated_at into stamp;
  else
    update public.billing_invoice_records set updated_at=now() where id=i.id returning updated_at into stamp;
  end if;
  return stamp;
exception when invalid_text_representation then
  raise exception 'Check the deposit details' using errcode='22023';
end $$;
-- Older readers count the entire net as paid. Keep even direct calls
-- disabled until a separate migration after those readers have retired.
revoke all on function public.record_request_receipts(uuid,timestamptz,uuid,jsonb) from public, anon, authenticated, service_role;

create function public.guard_request_receipts() returns trigger
language plpgsql security definer set search_path='' as $$
declare t record;
begin
  if not exists (select from public.request_receipts where invoice_id=old.id) then return new; end if;
  if (new.award_handoff_revision_id,new.handoff_applicable_revision_id)
     is distinct from (old.award_handoff_revision_id,old.handoff_applicable_revision_id) then
    raise exception 'A request with deposit history cannot be bound to award conditions' using errcode='23514'; end if;
  if (new.workspace_id,new.currency_code) is distinct from (old.workspace_id,old.currency_code) then
    raise exception 'Keep the workspace and currency of the recorded deposits' using errcode='23514'; end if;
  if new.invoice_date is distinct from old.invoice_date and exists (
    select from public.request_receipts x where x.invoice_id=new.id and not x.withdrawn and x.day < new.invoice_date
    and not exists (select from public.request_receipts y where y.corrects=x.id)) then
    raise exception 'The invoice date cannot follow a deposit' using errcode='23514'; end if;
  select * into t from public.request_receipt_totals(new.id);
  if new.status='paid' and t.payments > 0 and (new.paid_date is distinct from t.last_day
     or t.paid+t.disallowed <> public.reimbursement_request_net(new.amount,new.retention_amount,new.retention_percent)) then
    raise exception 'Record the rest of the payment, with its date, on this request' using errcode='23514'; end if;
  if new.status='rejected' and t.payments > 0 then
    raise exception 'Withdraw the deposit entries before rejecting this request' using errcode='23514'; end if;
  return new;
end $$;
revoke all on function public.guard_request_receipts() from public, anon, authenticated, service_role;
create trigger request_receipts_guard before update of status, paid_date, invoice_date, workspace_id, currency_code,
  award_handoff_revision_id, handoff_applicable_revision_id on public.billing_invoice_records
  for each row execute function public.guard_request_receipts();

-- Preserve the existing command for installed clients. Only comparable
-- ordinary USD requests support financial closure.
CREATE OR REPLACE FUNCTION public.guard_reimbursement_request_status() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  replaced public.billing_invoice_records;
  old_rank integer;
  new_rank integer;
  payment_zone text;
  ranks constant jsonb := '{"draft":0,"internal_review":1,"submitted":2,"approved_for_payment":3,"paid":4}';
BEGIN
  -- Validate new dates and edits without blocking an unrelated clerical
  -- change or the rejection of a request with incomplete historical data.
  IF TG_OP = 'INSERT' OR ROW(NEW.invoice_date, NEW.period_start, NEW.period_end, NEW.due_date)
      IS DISTINCT FROM ROW(OLD.invoice_date, OLD.period_start, OLD.period_end, OLD.due_date) THEN
    IF NEW.period_start > NEW.period_end THEN
      RAISE EXCEPTION 'The billing period cannot end before it starts' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT FROM unnest(ARRAY[NEW.invoice_date, NEW.period_start, NEW.period_end, NEW.due_date]) AS d(value)
               WHERE d.value NOT BETWEEN DATE '0001-01-01' AND DATE '9999-12-31') THEN
      RAISE EXCEPTION 'Use a valid calendar date for each request date' USING ERRCODE = '23514';
    END IF;
    IF NEW.status = 'paid' AND NEW.invoice_date > NEW.paid_date THEN
      RAISE EXCEPTION 'The invoice date cannot follow payment' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'draft' THEN
      RAISE EXCEPTION 'A reimbursement request is created as a draft' USING ERRCODE = '23514';
    END IF;
    IF NEW.resubmits_invoice_id IS NOT NULL THEN
      SELECT * INTO replaced FROM public.billing_invoice_records WHERE id = NEW.resubmits_invoice_id;
      IF replaced.id IS NULL OR replaced.workspace_id <> NEW.workspace_id
         OR replaced.funding_award_id IS NULL OR replaced.funding_award_id IS DISTINCT FROM NEW.funding_award_id THEN
        RAISE EXCEPTION 'A resubmission names a request on the same award in this workspace' USING ERRCODE = '23514';
      END IF;
      IF replaced.status <> 'rejected' THEN
        RAISE EXCEPTION 'Only a rejected request can be resubmitted' USING ERRCODE = '23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.resubmits_invoice_id IS DISTINCT FROM OLD.resubmits_invoice_id THEN
    RAISE EXCEPTION 'The request a resubmission replaces is set when it is created' USING ERRCODE = '23514';
  END IF;

  IF OLD.status <> 'draft'
     AND ROW(NEW.amount, NEW.retention_percent, NEW.retention_amount, NEW.net_amount)
         IS DISTINCT FROM ROW(OLD.amount, OLD.retention_percent, OLD.retention_amount, OLD.net_amount) THEN
    RAISE EXCEPTION 'A % request''s amount and retention are fixed once it leaves draft', OLD.status USING ERRCODE = '23514';
  END IF;

  -- A resubmission and the request it replaces stay on one award. The
  -- award's ON DELETE SET NULL may still clear the link when the award is
  -- deleted.
  IF NEW.funding_award_id IS DISTINCT FROM OLD.funding_award_id
     AND NOT (NEW.funding_award_id IS NULL AND NOT EXISTS (SELECT FROM public.funding_awards f WHERE f.id = OLD.funding_award_id))
     AND (OLD.resubmits_invoice_id IS NOT NULL
          OR EXISTS (SELECT FROM public.billing_invoice_records r WHERE r.resubmits_invoice_id = OLD.id)) THEN
    RAISE EXCEPTION 'A resubmission and the request it replaces stay on one award' USING ERRCODE = '23514';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status IN ('paid', 'rejected') THEN
      RAISE EXCEPTION 'A % request is final; it cannot move to %', OLD.status, NEW.status USING ERRCODE = '23514';
    END IF;
    IF NEW.status = 'rejected' THEN
      IF OLD.status NOT IN ('submitted', 'approved_for_payment') THEN
        RAISE EXCEPTION 'Only a submitted or approved request can be marked rejected' USING ERRCODE = '23514';
      END IF;
      IF NEW.rejection_reason IS NULL OR length(btrim(NEW.rejection_reason)) = 0 THEN
        RAISE EXCEPTION 'Marking a request rejected needs the reason' USING ERRCODE = '23514';
      END IF;
    ELSIF NEW.status = 'paid' THEN
      IF OLD.status <> 'approved_for_payment' THEN
        RAISE EXCEPTION 'A request is marked paid only after it is approved for payment' USING ERRCODE = '23514';
      END IF;
      IF NEW.paid_date IS NULL THEN
        RAISE EXCEPTION 'Marking a request paid needs the payment date' USING ERRCODE = '23514';
      END IF;
      IF NOT isfinite(NEW.paid_date) OR NEW.paid_date < DATE '0001-01-01'
          OR NOT isfinite(NEW.invoice_date) OR NEW.invoice_date < DATE '0001-01-01'
          OR NEW.paid_date < NEW.invoice_date THEN
        RAISE EXCEPTION 'Check the invoice and payment dates. Payment cannot precede the invoice' USING ERRCODE = '23514';
      END IF;
      payment_zone := public.reimbursement_workspace_zone(NEW.workspace_id);
      IF NEW.paid_date > (clock_timestamp() AT TIME ZONE payment_zone)::date THEN
        RAISE EXCEPTION 'The payment date cannot be in the future' USING ERRCODE = '23514';
      END IF;
    ELSE
      old_rank := (ranks ->> OLD.status)::integer;
      new_rank := (ranks ->> NEW.status)::integer;
      IF old_rank IS NULL OR new_rank IS NULL OR new_rank <= old_rank THEN
        RAISE EXCEPTION 'A request moves forward only; it cannot move from % to %', OLD.status, NEW.status USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  IF NEW.paid_date IS DISTINCT FROM OLD.paid_date AND NOT (NEW.status = 'paid' AND OLD.status <> 'paid')
     AND NOT (OLD.status = 'paid' AND NEW.status = 'paid'
              AND EXISTS (SELECT FROM public.request_receipt_totals(NEW.id) t WHERE t.last_day = NEW.paid_date)) THEN
    RAISE EXCEPTION 'The payment date is recorded only when a request is marked paid' USING ERRCODE = '23514';
  END IF;
  IF NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason AND NOT (NEW.status = 'rejected' AND OLD.status <> 'rejected') THEN
    RAISE EXCEPTION 'The rejection reason is recorded only when a request is marked rejected' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END $$;

-- Preserve 20261212022752 except for eligibility of the ordinary ceiling comparison.
CREATE OR REPLACE FUNCTION public.guard_reimbursement_request_terms() RETURNS trigger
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
    -- A one-step payment has no deposit rows to protect its currency.
    -- The handoff guard checks current terms. Binding may fill a missing currency only.
    IF OLD.status <> 'draft' AND NEW.currency_code IS DISTINCT FROM OLD.currency_code
       AND (OLD.currency_code IS NOT NULL OR NEW.award_handoff_revision_id IS NULL) THEN
      RAISE EXCEPTION 'Keep the currency recorded when the request left draft' USING ERRCODE = '23514';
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
    -- The handoff guards already hold the writer mutex and award row lock.
    -- Only amounts entering this comparison matter. Leave drafts, rejected
    -- requests and settlement of existing claims outside the decision.
    SELECT CASE WHEN bool_and(i.award_handoff_revision_id IS NULL AND i.handoff_applicable_revision_id IS NULL
                              AND (i.currency_code IS NULL OR i.currency_code = 'USD'))
                THEN sum(i.amount) END INTO total
      FROM (
        SELECT NEW.amount, NEW.award_handoff_revision_id, NEW.handoff_applicable_revision_id, NEW.currency_code
        UNION ALL
        SELECT r.amount, r.award_handoff_revision_id, r.handoff_applicable_revision_id, r.currency_code
          FROM public.billing_invoice_records r
         WHERE r.funding_award_id = next_award AND r.id <> OLD.id
           AND r.status IN ('internal_review','submitted','approved_for_payment','paid')
      ) i;
    IF a.current_handoff_revision_id IS NOT NULL OR a.currency_code IS NOT NULL OR total IS NULL THEN
      RAISE EXCEPTION 'Check the currency and award conditions before claiming'
        USING ERRCODE = '23514', HINT = 'incompatible_claim_currency';
    END IF;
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

-- Both server commands use the same locked amounts and calendar checks.
-- Only the prior command lacks reviewed figures, and it cannot account for deposits.
CREATE FUNCTION public.apply_funding_award_closeout(
  p_actor uuid,
  p_award uuid,
  p_event text,
  p_note text,
  p_calendar_date date,
  p_reopen_spending_status text,
  p_paid numeric,
  p_ceiling numeric
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  a public.funding_awards;
  note text := nullif(btrim(coalesce(p_note, '')), '');
  paid numeric := 0;
  comparable boolean;
  open_count integer := 0;
  open_statuses jsonb;
  released numeric;
  basis jsonb;
  milestone_filed boolean := false;
  stamp timestamptz;
  closure_zone text;
  closure_day date;
BEGIN
  IF current_user NOT IN ('service_role', 'postgres') OR p_actor IS NULL THEN
    RAISE EXCEPTION 'Server actor required' USING ERRCODE = '42501';
  END IF;
  IF p_event IS NULL OR p_event NOT IN ('earned_coverage', 'reconciled_with_balance', 'recorded_on_import', 'reopen') THEN
    RAISE EXCEPTION 'Unknown close-out event' USING ERRCODE = '22023';
  END IF;
  IF p_calendar_date IS NULL OR NOT isfinite(p_calendar_date)
     OR (p_event IN ('reopen', 'recorded_on_import') AND
         p_calendar_date NOT BETWEEN (now() AT TIME ZONE 'UTC')::date - 1 AND (now() AT TIME ZONE 'UTC')::date + 1) THEN
    RAISE EXCEPTION 'Close-out date must be the workspace''s current calendar day' USING ERRCODE = '22023';
  END IF;
  IF p_reopen_spending_status IS NOT NULL AND p_event <> 'reopen' THEN
    RAISE EXCEPTION 'Reopen destination belongs only to reopen' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(713, 1);
  SELECT * INTO a FROM public.funding_awards WHERE id = p_award;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Funding award not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM FROM public.workspace_members
   WHERE workspace_id = a.workspace_id AND user_id = p_actor AND role IN ('owner', 'admin')
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Current award administrator required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO STRICT a FROM public.funding_awards WHERE id = p_award FOR UPDATE;
  IF a.latest_handoff_revision_id IS NOT NULL THEN
    RAISE EXCEPTION 'This award has award conditions; close or reopen it through the version-bound close-out' USING ERRCODE = 'PT409';
  END IF;

  PERFORM FROM public.billing_invoice_records WHERE funding_award_id = a.id ORDER BY id FOR UPDATE;
  SELECT
    coalesce(sum(public.reimbursement_request_net(i.amount, i.retention_amount, i.retention_percent) - t.disallowed + t.released) FILTER (WHERE i.status = 'paid'), 0),
    count(*) FILTER (WHERE i.status IN ('draft', 'internal_review', 'submitted', 'approved_for_payment')),
    bool_and(i.award_handoff_revision_id IS NULL AND i.handoff_applicable_revision_id IS NULL
               AND (i.currency_code IS NULL OR i.currency_code = 'USD'))
  INTO paid, open_count, comparable
  FROM public.billing_invoice_records i CROSS JOIN LATERAL public.request_receipt_totals(i.id) t WHERE i.funding_award_id = a.id;
  -- An ordinary award has no currency of its own. Check the locked award even with no requests.
  IF a.current_handoff_revision_id IS NOT NULL OR a.currency_code IS NOT NULL OR comparable IS FALSE THEN
    IF p_event IN ('earned_coverage', 'reconciled_with_balance') THEN
      RAISE EXCEPTION 'The award and its linked requests cannot be compared in US dollars' USING ERRCODE = '22023';
    END IF;
    paid := NULL;
  END IF;
  IF p_event IN ('earned_coverage', 'reconciled_with_balance') THEN
    IF p_paid IS NOT NULL OR p_ceiling IS NOT NULL THEN
      IF paid IS DISTINCT FROM p_paid OR a.awarded_amount IS DISTINCT FROM p_ceiling THEN
        RAISE EXCEPTION 'The award amounts changed since review. Reload and check the close-out again.' USING ERRCODE = 'PT409';
      END IF;
    ELSIF a.spending_status <> 'fully_spent' AND EXISTS (
      SELECT FROM public.billing_invoice_records i JOIN public.request_receipts r ON r.invoice_id = i.id
       WHERE i.funding_award_id = a.id
    ) THEN
      RAISE EXCEPTION 'Review the deposits and award amounts in the updated app before closing.' USING ERRCODE = 'PT409';
    END IF;
  END IF;
  SELECT coalesce(jsonb_object_agg(s.status, s.n), '{}'::jsonb) INTO open_statuses
  FROM (SELECT i.status, count(*) AS n FROM public.billing_invoice_records i
         WHERE i.funding_award_id = a.id AND i.status IN ('draft', 'internal_review', 'submitted', 'approved_for_payment')
         GROUP BY i.status) s;

  basis := jsonb_build_object(
    'previousClosure', jsonb_build_object('basis', a.closure_basis, 'closedAt', a.closed_at, 'note', a.closure_note),
    'expectedCurrent', NULL,
    'note', note,
    'ceiling', a.awarded_amount::text,
    'paid', paid::text,
    'openRequests', open_count
  );

  IF p_event = 'reopen' THEN
    IF a.spending_status <> 'fully_spent' THEN
      RAISE EXCEPTION 'This award is not closed' USING ERRCODE = 'PT409';
    END IF;
    IF note IS NULL THEN
      RAISE EXCEPTION 'Reopening needs a written reason' USING ERRCODE = '22023';
    END IF;
    IF coalesce(p_reopen_spending_status, '') NOT IN ('not_started', 'active', 'delayed') THEN
      RAISE EXCEPTION 'Reopen destination must be not_started, active or delayed' USING ERRCODE = '22023';
    END IF;
    basis := basis || jsonb_build_object('reopenSpendingStatus', p_reopen_spending_status);
  ELSE
    IF a.spending_status = 'fully_spent' THEN
      RETURN jsonb_build_object('status', 'already_closed', 'awardId', a.id, 'closureBasis', a.closure_basis,
        'paid', paid::text, 'ceiling', a.awarded_amount::text);
    END IF;
    IF open_count > 0 THEN
      RAISE EXCEPTION 'Close-out needs every linked request paid or rejected; % still open', open_count
        USING ERRCODE = '22023', DETAIL = open_statuses::text;
    END IF;
    IF p_event = 'earned_coverage' THEN
      IF a.awarded_amount <= 0 THEN
        RAISE EXCEPTION 'Paid coverage is unassessed: record a positive award ceiling first' USING ERRCODE = '22023';
      END IF;
      IF paid < a.awarded_amount THEN
        RAISE EXCEPTION 'Paid requests are below the award ceiling' USING ERRCODE = '22023';
      END IF;
      IF paid > a.awarded_amount AND note IS NULL THEN
        RAISE EXCEPTION 'Paid requests exceed the award ceiling; state the basis (for example, an amendment) in the close-out note' USING ERRCODE = '22023';
      END IF;
    ELSIF p_event = 'reconciled_with_balance' THEN
      IF a.awarded_amount <= 0 THEN
        RAISE EXCEPTION 'A reconciled close-out needs a positive award ceiling' USING ERRCODE = '22023';
      END IF;
      IF paid >= a.awarded_amount THEN
        RAISE EXCEPTION 'Paid requests reach the ceiling; use the earned close-out' USING ERRCODE = '22023';
      END IF;
      IF note IS NULL THEN
        RAISE EXCEPTION 'A reconciled close-out needs a written note' USING ERRCODE = '22023';
      END IF;
      released := a.awarded_amount - paid;
      basis := basis || jsonb_build_object('released', released::text);
    ELSE
      IF note IS NULL THEN
        RAISE EXCEPTION 'A closure recorded on import needs a written basis' USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;

  IF p_event IN ('earned_coverage', 'reconciled_with_balance') THEN
    closure_zone := public.reimbursement_workspace_zone(a.workspace_id);
    stamp := clock_timestamp();
    closure_day := (stamp AT TIME ZONE closure_zone)::date;
    IF p_calendar_date IS DISTINCT FROM closure_day THEN
      RAISE EXCEPTION 'The workspace day changed. Review the closeout again' USING ERRCODE = 'PT409';
    END IF;
    PERFORM public.check_award_payment_dates(a.id, closure_day);
  ELSE
    stamp := clock_timestamp();
  END IF;
  PERFORM set_config('openplan.award_closure_command', a.id::text, true);

  IF p_event = 'reopen' THEN
    UPDATE public.funding_awards
       SET spending_status = p_reopen_spending_status, closure_basis = NULL, closed_at = NULL, closed_by = NULL,
           closure_note = NULL, closure_released_amount = NULL,
           reopened_at = stamp, reopened_by = p_actor, reopen_reason = note
     WHERE id = a.id;
  ELSE
    UPDATE public.funding_awards
       SET spending_status = 'fully_spent', closure_basis = p_event, closed_at = stamp, closed_by = p_actor,
           closure_note = note, closure_released_amount = released
     WHERE id = a.id;
    -- An award closed, reopened and closed again keeps the milestone from its
    -- first close-out, as recordEarnedFundingAwardCloseout always did. An
    -- imported closure files none: nobody performed that sign-off here.
    IF p_event IN ('earned_coverage', 'reconciled_with_balance')
       AND NOT EXISTS (SELECT FROM public.project_milestones
                        WHERE project_id = a.project_id AND funding_award_id = a.id AND milestone_type = 'closeout') THEN
      INSERT INTO public.project_milestones(project_id, funding_award_id, title, summary, milestone_type, phase_code,
                                            status, target_date, actual_date, created_by)
      VALUES (a.project_id, a.id, 'Closeout: ' || a.title,
              coalesce(note, 'Close-out on paid requests covering the award ceiling.'),
              'closeout', 'closeout', 'complete', closure_day, closure_day, p_actor);
      milestone_filed := true;
    END IF;
  END IF;

  -- Invalidate the cached posture in the transaction; the route rebuilds it.
  UPDATE public.projects SET rtp_posture = NULL, rtp_posture_updated_at = NULL WHERE id = a.project_id;

  RETURN jsonb_build_object(
    'status', CASE WHEN p_event = 'reopen' THEN 'reopened' ELSE 'closed' END,
    'awardId', a.id,
    'closureBasis', CASE WHEN p_event = 'reopen' THEN NULL ELSE p_event END,
    'priorClosureBasis', a.closure_basis,
    'closedAt', CASE WHEN p_event = 'reopen' THEN NULL ELSE stamp END,
    'reopenedAt', CASE WHEN p_event = 'reopen' THEN stamp END,
    'spendingStatus', CASE WHEN p_event = 'reopen' THEN p_reopen_spending_status ELSE 'fully_spent' END,
    'ceiling', a.awarded_amount::text,
    'paid', paid::text,
    'released', released::text,
    'basis', basis,
    'milestoneFiled', milestone_filed
  );
END $$;

REVOKE ALL ON FUNCTION public.apply_funding_award_closeout(uuid,uuid,text,text,date,text,numeric,numeric)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_funding_award_closeout(uuid,uuid,text,text,date,text,numeric,numeric)
  TO service_role;

-- Keep the old signature during upgrades and rollbacks, including reopens.
CREATE OR REPLACE FUNCTION public.funding_award_closeout_command(
  p_actor uuid, p_award uuid, p_event text, p_note text, p_calendar_date date,
  p_reopen_spending_status text DEFAULT NULL
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT public.apply_funding_award_closeout(p_actor, p_award, p_event, p_note,
    p_calendar_date, p_reopen_spending_status, NULL, NULL)
$$;

CREATE FUNCTION public.reviewed_funding_award_closeout(
  p_actor uuid, p_award uuid, p_event text, p_note text, p_calendar_date date,
  p_paid numeric, p_ceiling numeric
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF p_event IS NULL OR p_event NOT IN ('earned_coverage', 'reconciled_with_balance') THEN
    RAISE EXCEPTION 'Choose a financial close-out basis' USING ERRCODE = '22023';
  END IF;
  IF p_paid IS NULL OR p_ceiling IS NULL THEN
    RAISE EXCEPTION 'Review both award amounts before closing.' USING ERRCODE = 'PT409';
  END IF;
  RETURN public.apply_funding_award_closeout(p_actor, p_award, p_event, p_note,
    p_calendar_date, NULL, p_paid, p_ceiling);
END $$;
REVOKE ALL ON FUNCTION public.reviewed_funding_award_closeout(uuid,uuid,text,text,date,numeric,numeric)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reviewed_funding_award_closeout(uuid,uuid,text,text,date,numeric,numeric)
  TO service_role;

-- Preserve 20261212022752 except for the deposit adjustment.
CREATE OR REPLACE FUNCTION public.guard_financial_closeout_retention() RETURNS trigger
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
                       ELSE public.reimbursement_request_net(i.amount, i.retention_amount, i.retention_percent) END
                       - t.released - t.release_cut), 0)
      INTO held
      FROM public.billing_invoice_records i CROSS JOIN LATERAL public.request_receipt_totals(i.id) t
     WHERE i.funding_award_id = NEW.id AND i.status = 'paid';
    IF held > 0 THEN
      RAISE EXCEPTION 'Paid requests still show % in held retention. Keep the award open.', held
        USING ERRCODE = '22023';
    END IF;
  END IF;
  RETURN NEW;
END $$;
