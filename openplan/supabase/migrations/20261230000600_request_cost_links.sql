-- Each edit appends differences. Releasing a rejected request returns the
-- balance without erasing what the funder saw. Only the invoice owns history.
-- Guards need to see holds across requests regardless of the editor's role.
create table public.request_cost_links (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.billing_invoice_records(id) on delete cascade,
  line integer not null check (line > 0),
  spend_entry_id uuid not null,                  -- no foreign key: the snapshot outlives the cost
  kind text not null check (kind in ('link','release')),
  amount numeric(14,2) not null check (amount <> 0),
  spend_day date, description text, vendor text, spend_amount numeric(14,2),
  reason text,
  request_id uuid not null,
  request_hash text not null,
  recorded_by uuid not null,
  recorded_at timestamptz not null default now(),
  sequence bigint generated always as identity,
  unique (invoice_id, request_id, line),
  check ((kind='release' and amount < 0) or (kind='link' and spend_day is not null and description is not null and spend_amount is not null)),
  check (kind='link' or coalesce(length(btrim(reason)),0) between 1 and 500)
);
create index request_cost_links_spend on public.request_cost_links(spend_entry_id);
alter table public.request_cost_links enable row level security;
revoke all on public.request_cost_links from public, anon, authenticated, service_role;
revoke all on sequence public.request_cost_links_sequence_seq from public, anon, authenticated, service_role;
grant select on public.request_cost_links to authenticated, service_role;
create policy request_cost_links_read on public.request_cost_links for select to authenticated
  using (exists (select from public.billing_invoice_records i
    join public.workspace_members m on i.workspace_id=m.workspace_id
    where i.id=invoice_id and m.user_id=auth.uid()));

-- A work program packet reserves every cost in its period, including those it
-- marked $0 eligible. Only a cost with an eligible amount is claimed.
create function public.work_program_claimed_entries(p_claims uuid[])
returns table(claim_id uuid, entry_id uuid) language sql stable security invoker set search_path='' as $$
  select c.id, v.entry_id from public.work_program_reimbursement_claims c
    cross join lateral jsonb_array_elements(c.draft->'costs') d
    join public.work_program_actual_versions v on v.id=(d->>'actualVersionId')::uuid
   where c.id=any(p_claims) and coalesce(d->>'eligibleAmount','') !~ '^0+([.]0+)?$';
$$;
revoke all on function public.work_program_claimed_entries(uuid[]) from public, anon, service_role;
grant execute on function public.work_program_claimed_entries(uuid[]) to authenticated;

-- p_entry: {"lines":[{"spendEntryId":"..","amount":"60.00"}]} is the full list, or {"release":"reason"}.
create function public.set_request_costs(p_invoice uuid, p_seen timestamptz, p_request uuid, p_entry jsonb)
returns timestamptz language plpgsql security definer set search_path='' as $$
declare under_terms boolean; project_checked boolean := false; i public.billing_invoice_records; s public.project_spend_entries; l record;
  h text := encode(sha256(convert_to(p_entry::text,'UTF8')),'hex'); saved text; n integer := 0; total numeric := 0; others numeric; stamp timestamptz;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Listing costs requires read committed' using errcode='25000'; end if;
  perform pg_advisory_xact_lock(713,1);
  select * into i from public.billing_invoice_records where id=p_invoice for update;
  if not found then raise exception 'Record not found' using errcode='PT404'; end if;
  perform public.record_writer(i.workspace_id, true);
  if p_request is null or jsonb_typeof(p_entry) is distinct from 'object' then
    raise exception 'Check the cost list and try again' using errcode='22023'; end if;
  -- The invoice timestamp trigger also uses now(). Return the original receipt on retry.
  select request_hash, recorded_at into saved, stamp from public.request_cost_links where invoice_id=i.id and request_id=p_request limit 1;
  if found then
    if saved <> h then raise exception 'This save was already used for different costs' using errcode='PT409'; end if;
    return stamp;
  end if;
  if i.updated_at is distinct from p_seen then
    raise exception 'This request changed since you opened it. Reload and try again' using errcode='PT409'; end if;

  if p_entry ? 'release' then
    if i.status <> 'rejected' then raise exception 'Costs are released only from a rejected request' using errcode='22023'; end if;
    if p_entry - 'release' <> '{}' or jsonb_typeof(p_entry->'release') is distinct from 'string'
       or (p_entry->>'release') !~ '[^[:space:]]' or coalesce(length(btrim(p_entry->>'release')),0) not between 1 and 500 then
      raise exception 'Give the reason for releasing these costs' using errcode='22023'; end if;
    insert into public.request_cost_links(invoice_id,line,spend_entry_id,kind,amount,reason,request_id,request_hash,recorded_by)
    select i.id, row_number() over (order by c.spend_entry_id), c.spend_entry_id, 'release', -c.held, btrim(p_entry->>'release'), p_request, h, auth.uid()
      from (select spend_entry_id, sum(amount) held from public.request_cost_links where invoice_id=i.id group by 1) c where c.held <> 0;
    get diagnostics n = row_count;
  else
    if i.status not in ('draft','internal_review') then
      raise exception 'Costs are set while the request is a draft or in internal review' using errcode='22023'; end if;
    if p_entry - 'lines' <> '{}' or jsonb_typeof(p_entry->'lines') is distinct from 'array' then raise exception 'List the costs' using errcode='22023'; end if;
    if jsonb_array_length(p_entry->'lines') > 500 then raise exception 'Use at most 500 costs on a request' using errcode='22023'; end if;
    -- The first pending handoff also makes an unbound request ambiguous.
    -- Keep existing lines removable without allowing a replacement or increase.
    under_terms := i.award_handoff_revision_id is not null or i.handoff_applicable_revision_id is not null
      or exists (select from public.funding_awards a where a.id=i.funding_award_id
        and (a.latest_handoff_revision_id is not null or a.current_handoff_revision_id is not null));
    if exists (select from jsonb_array_elements(p_entry->'lines') e
        where jsonb_typeof(e->'amount') is distinct from 'string'
           or coalesce(e->>'spendEntryId','') !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$') then
      raise exception 'Choose a cost and give its amount in dollars and cents' using errcode='22023'; end if;
    if exists (select from jsonb_array_elements(p_entry->'lines') e group by (e->>'spendEntryId')::uuid having count(*) > 1) then
      raise exception 'A cost is listed twice' using errcode='22023'; end if;
    for l in
      select coalesce(w.id,o.id) as id, w.amount is not null as listed, coalesce(w.amount,0) as wanted, coalesce(o.held,0) as held
        from (select (e->>'spendEntryId')::uuid id, public.record_money(e->>'amount') amount
                from jsonb_array_elements(p_entry->'lines') e) w
        full join (select spend_entry_id id, sum(amount) held from public.request_cost_links where invoice_id=i.id group by 1) o on o.id=w.id
       order by 1
    loop
      if l.listed and l.wanted <= 0 then
        raise exception 'Give a positive amount for each cost' using errcode='22023'; end if;
      total := total + l.wanted;
      continue when l.wanted = l.held;
      -- The spend guard already owns this row and never waits for the invoice
      -- or advisory lock. After waiting here, read the current amount and holds.
      select * into s from public.project_spend_entries where id=l.id and project_id=i.project_id for update;
      if l.wanted > 0 then
        if under_terms or coalesce(i.currency_code,'USD') <> 'USD' then
          raise exception 'Costs cannot be linked to a request under award conditions yet' using errcode='22023'; end if;
        if not project_checked then
          perform from public.projects where id=i.project_id and workspace_id=i.workspace_id for share;
          if not found then raise exception 'Choose the project for this request first' using errcode='22023'; end if;
          project_checked := true;
        end if;
        if s.id is null then
          raise exception 'A listed cost is not recorded on this project' using errcode='22023'; end if;
        if exists (select from public.work_program_reimbursement_sources r
            cross join lateral public.work_program_claimed_entries(array[r.claim_id]) e
            where r.workspace_id=i.workspace_id and r.source_identity='spend:'||s.id and e.entry_id=r.entry_id) then
          raise exception 'This cost is already claimed through a work program: %', s.description using errcode='22023'; end if;
        select coalesce(sum(amount),0) into others from public.request_cost_links where spend_entry_id=s.id and invoice_id<>i.id;
        if others + l.wanted > s.amount then
          raise exception 'Only % of this cost is left to claim: %', greatest(s.amount-others,0), s.description using errcode='22023'; end if;
      elsif s.id is null then
        -- A project deletion cascades to spending, but the history still needs a snapshot.
        select spend_day, description, vendor, spend_amount
          into strict s.entry_date, s.description, s.vendor_label, s.amount
          from public.request_cost_links where invoice_id=i.id and spend_entry_id=l.id and kind='link'
          order by sequence desc limit 1;
      end if;
      n := n + 1;
      insert into public.request_cost_links(invoice_id,line,spend_entry_id,kind,amount,spend_day,description,vendor,spend_amount,request_id,request_hash,recorded_by)
      values (i.id,n,l.id,'link',l.wanted-l.held,s.entry_date,s.description,s.vendor_label,s.amount,p_request,h,auth.uid());
    end loop;
    if total > i.amount then
      raise exception 'Linked costs of % are more than this request of %', total, i.amount using errcode='22023'; end if;
  end if;
  if n = 0 then raise exception 'No costs changed. Check the list.' using errcode='22023'; end if;
  update public.billing_invoice_records set updated_at=now() where id=i.id returning updated_at into stamp;
  return stamp;
end $$;

create function public.guard_request_costs() returns trigger
language plpgsql security definer set search_path='' as $$
declare held numeric;
begin
  select coalesce(sum(amount),0) into held from public.request_cost_links where invoice_id=new.id;
  if new.workspace_id is distinct from old.workspace_id and exists
     (select from public.request_cost_links where invoice_id=old.id) then
    raise exception 'A request with cost history stays in its workspace' using errcode='23514'; end if;
  if held > 0 and (new.award_handoff_revision_id is not null or new.handoff_applicable_revision_id is not null
      or coalesce(new.currency_code,'USD') <> 'USD') then
    raise exception 'Remove listed costs before changing the terms or currency' using errcode='23514'; end if;
  if new.project_id is distinct from old.project_id and held <> 0
     and (new.project_id is not null or exists (select from public.projects where id=old.project_id)) then
    raise exception 'Remove the linked costs before changing the project' using errcode='23514'; end if;
  if held > new.amount then
    raise exception 'Linked costs of % are more than this request of %', held, new.amount using errcode='23514'; end if;
  return new;
end $$;
create trigger request_costs_guard before update of status, project_id, workspace_id, amount, award_handoff_revision_id, handoff_applicable_revision_id, currency_code on public.billing_invoice_records
  for each row execute function public.guard_request_costs();

-- The linked-record move guard already requires read committed and locks the
-- project before an id or workspace change. Check holds after that lock.
create function public.guard_claimed_project() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists (select from public.project_spend_entries s join public.request_cost_links l on l.spend_entry_id=s.id
      where s.project_id=old.id group by s.id having sum(l.amount)>0) then
    raise exception 'Remove or release claimed costs before moving this project' using errcode='23514'; end if;
  return new;
end $$;
create trigger claimed_project_guard after update of id, workspace_id on public.projects
  for each row when (old.id is distinct from new.id or old.workspace_id is distinct from new.workspace_id)
  execute function public.guard_claimed_project();

create function public.guard_claimed_spend() returns trigger
language plpgsql security definer set search_path='' as $$
declare held numeric; unpaid numeric;
begin
  if tg_op='UPDATE' and new.id=old.id and new.project_id=old.project_id and new.amount=old.amount then return new; end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Changing project costs requires read committed' using errcode='25000'; end if;
  select coalesce(sum(l.amount),0), coalesce(sum(l.amount) filter (where i.status<>'paid'),0) into held, unpaid
    from public.request_cost_links l join public.billing_invoice_records i on i.id=l.invoice_id where l.spend_entry_id=old.id;
  if held <> 0 and exists (select from public.projects where id=old.project_id) then
    if tg_op='DELETE' then
      raise exception 'This cost is on a reimbursement request. Remove it there first' using errcode='23514'; end if;
    if new.project_id is distinct from old.project_id or new.id <> old.id then
      raise exception 'This cost is on a reimbursement request. Remove it there before moving it' using errcode='23514'; end if;
    if new.amount < old.amount and new.amount < held and unpaid > 0 then
      RAISE EXCEPTION 'This cost is on a reimbursement request. Reduce the claim first' USING ERRCODE='23514'; end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
create trigger claimed_spend_guard before delete or update of id, project_id, amount on public.project_spend_entries
  for each row execute function public.guard_claimed_spend();

create function public.guard_work_program_cost_source() returns trigger
language plpgsql security definer set search_path='' as $$
declare s public.project_spend_entries;
begin
  -- This also runs when a corrected packet keeps a source it already reserved.
  if new.source_identity like 'spend:%' then
    if current_setting('transaction_isolation') <> 'read committed' then
      raise exception 'Reserving project costs requires read committed' using errcode='25000'; end if;
    select * into s from public.project_spend_entries where id=substr(new.source_identity,7)::uuid for update;
    if (select coalesce(sum(amount),0) from public.request_cost_links where spend_entry_id=s.id) > 0
       and exists (select from public.work_program_claimed_entries(array[new.claim_id]) e where e.entry_id=new.entry_id) then
      raise exception 'This cost is already on a reimbursement request: %', s.description using errcode='PT409'; end if;
  end if;
  return new;
end $$;
create trigger work_program_cost_source_guard before insert on public.work_program_reimbursement_sources
  for each row execute function public.guard_work_program_cost_source();

revoke all on function public.guard_request_costs(), public.guard_claimed_project(), public.guard_claimed_spend(),
  public.guard_work_program_cost_source() from public, anon, authenticated, service_role;
revoke all on function public.set_request_costs(uuid,timestamptz,uuid,jsonb) from public, anon, service_role;
grant execute on function public.set_request_costs(uuid,timestamptz,uuid,jsonb) to authenticated;

-- A single snapshot for a worksheet or an opened request. Invoker RLS applies
-- to each relation. Only finance editors need the other costs on the project.
-- A scalar JSON result avoids silently truncating the ledger at a REST row cap.
create function public.read_request_costs(p_invoices uuid[], p_picker boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',i.id,'seen',i.updated_at,'status',i.status,'gross',i.amount::text,
    'canEdit',access.edit,'readOnly',case when access.open then rule.stop end,'canRelease',access.manage and i.status='rejected',
    'history',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',l.spend_entry_id,'kind',l.kind,'amount',l.amount::text,'day',l.spend_day,
        'description',l.description,'vendor',l.vendor,'cost',l.spend_amount::text,
        'reason',l.reason,'at',l.recorded_at) order by l.sequence)
      from public.request_cost_links l where l.invoice_id=i.id
    ),'[]'::jsonb),
    'costs',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',s.id,'day',s.entry_date,'description',s.description,'vendor',s.vendor_label,
        'amount',s.amount::text,'held',h.total::text,
        'unavailable',case when not access.edit or h.mine>0 then null
          when s.amount=0 then 'zero' when s.amount<=h.total then 'claimed'
          when s.id=any(packets.spends) then 'work_program' end,
        'contract',access.edit and exists (select from public.contract_actual_versions v where v.spend_entry_id=s.id)
      ) order by s.entry_date desc,s.id)
      from public.project_spend_entries s
      cross join lateral (select coalesce(sum(l.amount),0) total, coalesce(sum(l.amount) filter (where l.invoice_id=i.id),0) mine,
          coalesce(sum(l.amount) filter (where l.invoice_id=i.id and l.kind='link'),0)>0 listed
        from public.request_cost_links l where l.spend_entry_id=s.id) h
      where s.project_id=i.project_id and (h.listed or (access.edit and rule.stop is null))
    ),'[]'::jsonb)
  )), '[]'::jsonb)
  from public.billing_invoice_records i
  join public.workspace_members m on m.workspace_id=i.workspace_id and m.user_id=auth.uid()
  -- Why a request that is still open cannot list costs.
  cross join lateral (select case
    when i.award_handoff_revision_id is not null or i.handoff_applicable_revision_id is not null
      or exists (select from public.funding_awards a where a.id=i.funding_award_id
        and (a.latest_handoff_revision_id is not null or a.current_handoff_revision_id is not null)) then 'terms'
    when coalesce(i.currency_code,'USD')<>'USD' then 'currency'
    when not exists (select from public.projects where id=i.project_id and workspace_id=i.workspace_id) then 'project' end as stop) rule
  cross join lateral (
    select g.manage, g.open, g.open and (rule.stop is null or ((rule.stop='terms' or (rule.stop='project' and i.project_id is null))
        and (select coalesce(sum(amount),0) from public.request_cost_links where invoice_id=i.id)>0)) as edit
      from (select p_picker and m.role in ('owner','admin') as manage,
        p_picker and m.role in ('owner','admin') and i.status in ('draft','internal_review') as open) g
  ) access
  cross join lateral (select case when access.edit and rule.stop is null then array(
    select substr(r.source_identity,7)::uuid from public.work_program_reimbursement_sources r
      join public.work_program_claimed_entries(array(select distinct q.claim_id from public.work_program_reimbursement_sources q
        where q.workspace_id=i.workspace_id and q.source_identity like 'spend:%')) e on e.claim_id=r.claim_id and e.entry_id=r.entry_id
     where r.workspace_id=i.workspace_id and r.source_identity like 'spend:%') end as spends) packets
  where i.id=any(p_invoices);
$$;
revoke all on function public.read_request_costs(uuid[],boolean) from public, anon, service_role;
grant execute on function public.read_request_costs(uuid[],boolean) to authenticated;
