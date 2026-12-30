create table public.submittal_steps (
  id uuid primary key default gen_random_uuid(),
  submittal_id uuid not null references public.project_submittals(id) on delete cascade,
  kind text not null check (kind in ('sent','returned','accepted')),
  step integer not null check (step > 0),
  cycle integer not null check (cycle between 1 and 99),
  day date not null,
  agency text check (length(btrim(agency)) between 1 and 200),
  reference text check (length(btrim(reference)) between 1 and 200),
  return_reason text check (length(btrim(return_reason)) between 1 and 2000),
  document_id uuid references public.kb_documents(id) on delete set null,
  document_title text,
  from_status text not null, from_submitted_at timestamptz, from_cycle integer not null,
  request_id uuid not null,
  request_hash text not null,
  recorded_by uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  -- The existing BEFORE UPDATE trigger stamps the parent with now().
  saved_at timestamptz not null default now(),
  corrects uuid unique references public.submittal_steps(id),
  withdrawn boolean not null default false,
  reason text,
  check (corrects is null or coalesce(length(btrim(reason)),0) between 1 and 500),
  check (not withdrawn or corrects is not null),
  unique (submittal_id, request_id),
  check (kind <> 'returned' or return_reason is not null)
);
create index submittal_steps_document on public.submittal_steps(document_id) where document_id is not null;
alter table public.submittal_steps enable row level security;
revoke all on public.submittal_steps from public, anon, authenticated, service_role;
grant select on public.submittal_steps to authenticated, service_role;
create policy submittal_steps_read on public.submittal_steps for select to authenticated
  using (exists (select from public.project_submittals s where s.id = submittal_id));

-- Keep retired submittals readable, but reject stale outcomes as zero-row
-- updates. Award revisions lock the same submittal before changing its use.
create function public.require_active_submittal_outcome()
returns trigger language plpgsql volatile security invoker set search_path = '' as $$
begin
  if not exists (select from public.active_project_submittals where id = old.id) then
    return null;
  end if;
  return new;
end $$;

revoke all on function public.require_active_submittal_outcome() from public, anon, authenticated, service_role;
create trigger active_submittal_outcome
  before update of status, submitted_at, review_cycle, notes on public.project_submittals
  for each row when (old.handoff_origin_revision_id is not null)
  execute function public.require_active_submittal_outcome();

create function public.record_submittal_step(p_project uuid, p_submittal uuid, p_seen timestamptz, p_request uuid, p_entry jsonb)
returns timestamptz language plpgsql security definer set search_path='' as $$
declare s public.project_submittals; o public.submittal_steps; last public.submittal_steps; r public.submittal_steps;
  saved public.submittal_steps; w uuid; today date; h text := encode(sha256(convert_to(p_entry::text,'UTF8')),'hex'); zone text; sent public.submittal_steps; sent_day date; stamp timestamptz;
  results constant jsonb := '{"sent":"submitted","returned":"revise_and_resubmit","accepted":"accepted"}';
begin
  perform pg_advisory_xact_lock(713,1);
  select p.workspace_id into w from public.project_submittals x join public.projects p on p.id=x.project_id where x.id=p_submittal and p.id=p_project;
  if not found then raise exception 'Record not found' using errcode='PT404'; end if;
  today := public.record_writer(w, false); zone := public.reimbursement_workspace_zone(w);
  select * into s from public.project_submittals where id=p_submittal and project_id=p_project for update;
  if not found then raise exception 'Record not found' using errcode='PT404'; end if;
  if p_request is null or jsonb_typeof(p_entry) is distinct from 'object' then
    raise exception 'Check the review entry' using errcode='22023'; end if;
  select * into saved from public.submittal_steps where submittal_id=s.id and request_id=p_request;
  if found then
    if saved.request_hash <> h or saved.recorded_by <> auth.uid() then raise exception 'This save was already used for a different step' using errcode='PT409'; end if;
    return saved.saved_at;
  end if;
  if not exists (select from public.active_project_submittals where id=s.id) then
    raise exception 'This submittal is no longer active' using errcode='PT409'; end if;
  if s.updated_at is distinct from p_seen then
    raise exception 'This submittal changed since you opened it. Reload and try again' using errcode='PT409'; end if;
  select x.* into last from public.submittal_steps x where x.submittal_id=s.id and not x.withdrawn
     and not exists (select from public.submittal_steps y where y.corrects=x.id) order by x.step desc limit 1;

  if exists (select from jsonb_each(p_entry) field
    where field.key in ('agency','reference','returnReason','reason','day','kind')
      and jsonb_typeof(field.value) not in ('string','null')) then
    raise exception 'Check the review entry' using errcode='22023'; end if;
  if p_entry ? 'withdrawn' and jsonb_typeof(p_entry->'withdrawn') <> 'boolean'
     or p_entry->>'corrects' is null and p_entry->>'withdrawn'='true' then
    raise exception 'Choose a step to withdraw' using errcode='22023'; end if;
  if p_entry->>'corrects' is not null then
    if coalesce(length(btrim(p_entry->>'reason', E' \t\n\r')),0) not between 1 and 500 then
      raise exception 'Give a reason for this change' using errcode='22023'; end if;
    select * into o from public.submittal_steps where id=(p_entry->>'corrects')::uuid and submittal_id=s.id;
    if not found then raise exception 'That step is not on this submittal' using errcode='22023'; end if;
    if p_entry ? 'kind' and p_entry->>'kind' is distinct from o.kind then
      raise exception 'Withdraw the step to change its type' using errcode='22023'; end if;
    if o.withdrawn or exists (select from public.submittal_steps x where x.corrects=o.id) then
      raise exception 'That step was already changed. Reload and try again' using errcode='PT409'; end if;
    r := o; r.withdrawn := coalesce((p_entry->>'withdrawn')::boolean,false);
    if r.withdrawn and o.id is distinct from last.id then
      raise exception 'Withdraw the latest step first' using errcode='22023'; end if;
  else
    r.kind := p_entry->>'kind'; r.withdrawn := false;
    if r.kind is null or not results ? r.kind then raise exception 'Choose sent, returned or accepted' using errcode='22023'; end if;
    if (r.kind='sent' and s.status not in ('draft','internal_review','revise_and_resubmit'))
       or (r.kind='returned' and s.status not in ('submitted','accepted')) or (r.kind='accepted' and s.status<>'submitted') then
      raise exception 'This step does not follow the current status' using errcode='22023'; end if;
    select coalesce(max(step),0)+1 into r.step from public.submittal_steps where submittal_id=s.id;
    r.cycle := case when r.kind='sent' and last.kind='returned' then greatest(s.review_cycle, last.cycle+1)
                    when r.kind='sent' and s.status='revise_and_resubmit' then s.review_cycle+1 else s.review_cycle end;
    if r.cycle > 99 then raise exception 'Check the review round. The limit is 99' using errcode='22023'; end if;
    r.from_status := s.status; r.from_submitted_at := s.submitted_at; r.from_cycle := s.review_cycle;
  end if;
  if not r.withdrawn then
    r.day := public.record_day(p_entry->>'day', today);
    if r.kind in ('returned','accepted') then
      -- A recorded send is covered by step ordering below. For a legacy
      -- response, the next active send captured the date it replaced.
      select x.* into sent from public.submittal_steps x where x.submittal_id=s.id and x.kind='sent'
        and (x.step>r.step or x.cycle=r.cycle) and not x.withdrawn
        and not exists (select from public.submittal_steps y where y.corrects=x.id)
        order by x.step limit 1;
      if sent.id is null or sent.step>r.step then
        sent_day := (case when sent.id is null and s.review_cycle=r.cycle then s.submitted_at
                          when sent.from_cycle=r.cycle then sent.from_submitted_at
                          else r.from_submitted_at end at time zone zone)::date;
        if r.day < sent_day then raise exception 'Enter a date on or after the sent day' using errcode='22023'; end if;
      end if;
    end if;
    r.agency := nullif(btrim(p_entry->>'agency'),''); r.reference := nullif(btrim(p_entry->>'reference'),'');
    r.return_reason := case when r.kind='returned' then nullif(btrim(p_entry->>'returnReason', E' \t\n\r'),'') end;
    if r.kind='returned' and r.return_reason is null then raise exception 'Say why it was returned' using errcode='22023'; end if;
    if p_entry ? 'documentId' then
      r.document_id := (p_entry->>'documentId')::uuid; r.document_title := null;
    end if;
    if p_entry ? 'documentId' and r.document_id is not null then
      select d.title into r.document_title from public.kb_documents d where d.id=r.document_id and d.workspace_id=w
         -- A title in history is visible to every reader of the submittal.
         and d.work_program_report_id is null and d.contract_snapshot_id is null
         and (d.project_id is null or d.project_id=s.project_id) for share;
      if not found then raise exception 'Choose a document from this project' using errcode='22023'; end if;
    end if;
  end if;
  insert into public.submittal_steps(submittal_id,kind,step,cycle,day,agency,reference,return_reason,document_id,document_title,
      from_status,from_submitted_at,from_cycle,corrects,withdrawn,reason,request_id,request_hash,recorded_by)
  values (s.id,r.kind,r.step,r.cycle,r.day,r.agency,r.reference,r.return_reason,r.document_id,r.document_title,
      r.from_status,r.from_submitted_at,r.from_cycle,o.id,r.withdrawn,case when o.id is not null then btrim(p_entry->>'reason') end,p_request,h,auth.uid());
  -- Only the new or corrected step could break date order.
  if not r.withdrawn and exists (
    select from public.submittal_steps x where x.submittal_id=s.id and not x.withdrawn
      and not exists (select from public.submittal_steps y where y.corrects=x.id)
      and ((x.step<r.step and x.day>r.day) or (x.step>r.step and x.day<r.day))
  ) then raise exception 'Keep the dates in order' using errcode='22023'; end if;

  if o.id is null then
    s.status := results->>r.kind; s.review_cycle := r.cycle;
  elsif r.withdrawn and s.status = results->>r.kind then
    s.status := r.from_status; s.review_cycle := r.from_cycle;
  end if;
  -- The sent day can also be edited on the submittal, so it changes only when this save changes it.
  if r.kind='sent' then
    sent_day := (s.submitted_at at time zone zone)::date;
    if r.withdrawn then
      if sent_day = o.day then
        s.submitted_at := r.from_submitted_at;
        -- The send before may have been corrected since this one was recorded.
        select x.* into sent from public.submittal_steps x where x.submittal_id=s.id and x.kind='sent' and x.step<r.step and not x.withdrawn
          and not exists (select from public.submittal_steps y where y.corrects=x.id) order by x.step desc limit 1;
        if sent.day is distinct from (select x.day from public.submittal_steps x where x.submittal_id=s.id and x.step=sent.step
            and x.recorded_at < (select min(y.recorded_at) from public.submittal_steps y where y.submittal_id=s.id and y.step=r.step)
            order by x.recorded_at desc limit 1) then
          s.submitted_at := (sent.day + time '12:00') at time zone zone;
        end if;
      end if;
    elsif (o.id is null and sent_day is distinct from r.day) or (r.day<>o.day and not exists (
        select from public.submittal_steps x where x.submittal_id=s.id and x.kind='sent' and x.step>r.step and not x.withdrawn
          and not exists (select from public.submittal_steps y where y.corrects=x.id))) then
      s.submitted_at := (r.day + time '12:00') at time zone zone;
    end if;
  end if;
  update public.project_submittals set status=s.status, review_cycle=s.review_cycle, submitted_at=s.submitted_at
    where id=s.id returning updated_at into stamp;
  return stamp;
exception when invalid_text_representation then
  raise exception 'Check the review entry' using errcode='22023';
end $$;

revoke all on function public.record_submittal_step(uuid,uuid,timestamptz,uuid,jsonb) from public, anon, service_role;
grant execute on function public.record_submittal_step(uuid,uuid,timestamptz,uuid,jsonb) to authenticated;
