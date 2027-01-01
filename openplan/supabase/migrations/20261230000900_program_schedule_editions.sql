create table public.program_schedule_editions (
  id uuid primary key default gen_random_uuid(),
  -- Only workspace teardown removes history. NO ACTION checks the program
  -- reference after both workspace cascades have run.
  program_id uuid not null references public.programs(id) on delete no action,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  revision integer not null check (revision > 0),
  kind text not null check (kind in ('opening','draft','adopted','discarded','correction')),
  based_on integer,
  content_json jsonb not null,
  source_note text,
  decision_body text, decision_day date, decision_reference text,
  reason text,
  request_id uuid not null,
  request_hash text not null,
  recorded_by uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  unique (program_id, workspace_id, request_id),
  unique (program_id, workspace_id, revision),
  check (kind not in ('opening','adopted','correction') or (decision_body is not null and decision_day is not null and decision_reference is not null)),
  check (kind <> 'opening' or source_note is not null),
  check (kind <> 'correction' or coalesce(length(btrim(reason)),0) between 1 and 500)
);
-- Moving a program with editions would orphan them and obstruct teardown.
create trigger scheduled_program_keeps_workspace
  before update of id, workspace_id on public.programs
  for each row execute function public.refuse_linked_record_move('workspace_id', 'program_schedule_editions.program_id');
create index program_schedule_workspace on public.program_schedule_editions (workspace_id);
alter table public.program_schedule_editions enable row level security;
revoke all on public.program_schedule_editions from public, anon, authenticated, service_role;
grant select on public.program_schedule_editions to authenticated, service_role;
create policy program_schedule_editions_read on public.program_schedule_editions for select to authenticated
  using (exists (select 1 from public.programs p where p.id = program_id
    and p.workspace_id = program_schedule_editions.workspace_id));

-- content: {"years":[{label,start,end}],"lines":[{projectId|null,project,phase,fund,year,amount}],"limits":[{fund,year,amount}]}
create function public.check_schedule_content(p_workspace uuid, c jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare l jsonb;
  -- Match JavaScript whitespace independent of the database locale. Fund and
  -- phase names allow only a single ordinary space between words.
  spaces constant text := U&' \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  bad_spacing constant text := '(^ | $|  |[' || substr(spaces, 2) || '])';
begin
  if jsonb_typeof(c) is distinct from 'object' or octet_length(c::text) > 2000000 or jsonb_typeof(c->'years') is distinct from 'array'
     or jsonb_typeof(c->'lines') is distinct from 'array' or jsonb_typeof(c->'limits') is distinct from 'array' then
    raise exception 'The schedule is incomplete or too large' using errcode='22023'; end if;
  if c - array['years','lines','limits'] <> '{}' then raise exception 'Check the schedule fields' using errcode='22023'; end if;
  if jsonb_array_length(c->'years') not between 1 and 30 then raise exception 'List 1 to 30 program years' using errcode='22023'; end if;
  for l in select value from jsonb_array_elements(c->'years') loop
    if jsonb_typeof(l->'label') is distinct from 'string' or l->>'label' <> btrim(l->>'label', spaces) or length(l->>'label') not between 1 and 200
       or l - array['label','start','end'] <> '{}' or public.record_day(l->>'start',date '9999-12-31') >= public.record_day(l->>'end',date '9999-12-31') then
      raise exception 'Each year needs a name, a start and a later end' using errcode='22023'; end if;
  end loop;
  if exists (select from jsonb_array_elements(c->'years') with ordinality a(v,n) join jsonb_array_elements(c->'years') with ordinality b(v,n) on a.n<b.n
              where lower(btrim(a.v->>'label'))=lower(btrim(b.v->>'label'))
                 or ((a.v->>'start')::date <= (b.v->>'end')::date and (b.v->>'start')::date <= (a.v->>'end')::date)) then
    raise exception 'Program years overlap or repeat a name' using errcode='22023'; end if;
  for l in select value from jsonb_array_elements((c->'lines')||(c->'limits')) loop
    if jsonb_typeof(l->'amount') is distinct from 'string' or jsonb_typeof(l->'fund') is distinct from 'string'
       or jsonb_typeof(l->'year') is distinct from 'string' then
      raise exception 'Enter a fund, year and amount in dollars and cents' using errcode='22023'; end if;
    perform public.record_money(l->>'amount');
    if length(l->>'fund') not between 1 and 200 or l->>'fund' ~ bad_spacing then
      raise exception 'Check the spacing in fund name "%"', l->>'fund' using errcode='22023'; end if;
    if not exists (select from jsonb_array_elements(c->'years') y where y->>'label'=l->>'year') then
      raise exception 'Year "%" is not in this schedule', l->>'year' using errcode='22023'; end if;
  end loop;
  for l in select value from jsonb_array_elements(c->'lines') loop
    if jsonb_typeof(l->'project') is distinct from 'string' or length(l->>'project') not between 1 and 500
       or btrim(l->>'project', spaces) = '' or jsonb_typeof(l->'phase') is distinct from 'string'
       or length(l->>'phase') not between 1 and 200 or l->>'phase' ~ bad_spacing
       or l - array['projectId','project','phase','fund','year','amount'] <> '{}' then
      raise exception 'Each line needs a project and a phase' using errcode='22023'; end if;
    if l->>'projectId' is not null then
      if l->>'projectId' !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then
        raise exception 'Check the project link' using errcode='22023'; end if;
      perform from public.projects p where p.id=(l->>'projectId')::uuid and p.workspace_id=p_workspace for share;
      if not found then raise exception 'Project not found' using errcode='PT404'; end if;
    end if;
  end loop;
  if exists (select from (select distinct value->>'fund' f from jsonb_array_elements((c->'lines')||(c->'limits'))) x group by lower(f) having count(*)>1)
     or exists (select from (select distinct value->>'phase' f from jsonb_array_elements(c->'lines')) x group by lower(btrim(f)) having count(*)>1) then
    raise exception 'A fund or phase is spelled two ways' using errcode='22023'; end if;
  if exists (select from jsonb_array_elements(c->'limits') x where x - array['fund','year','amount'] <> '{}') then
    raise exception 'Check the fund limit fields' using errcode='22023'; end if;
  if exists (select from jsonb_array_elements(c->'limits') x group by x->>'fund', x->>'year' having count(*)>1) then
    raise exception 'A fund has two limits for one year' using errcode='22023'; end if;
end $$;

revoke all on function public.check_schedule_content(uuid,jsonb) from public, anon, authenticated, service_role;

create function public.save_program_schedule(p_program uuid, p_workspace uuid, p_expected integer, p_request uuid, p_entry jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare w constant uuid := p_workspace; today date; h text := encode(sha256(convert_to(jsonb_build_array(p_expected,p_entry)::text,'UTF8')),'hex'); k text := p_entry->>'kind';
  saved public.program_schedule_editions; in_force public.program_schedule_editions; draft public.program_schedule_editions;
  r public.program_schedule_editions; latest integer;
  -- Use the same whitespace as check_schedule_content and JavaScript trim().
  spaces constant text := U&' \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
begin
  if k is null or k not in ('opening','draft','adopted','discarded','correction') then raise exception 'Unknown schedule step' using errcode='22023'; end if;
  today := public.record_writer(w, k in ('opening','adopted','correction'));
  perform from public.programs where id=p_program and workspace_id=w for update;
  if not found then raise exception 'Record not found' using errcode='PT404'; end if;
  if p_request is null then raise exception 'Start this save again' using errcode='22023'; end if;
  select * into saved from public.program_schedule_editions where program_id=p_program and workspace_id=w and request_id=p_request;
  if found then
    if saved.recorded_by <> auth.uid() or saved.request_hash <> h then raise exception 'This save was already used for a different schedule' using errcode='PT409'; end if;
    return saved.revision;
  end if;
  select coalesce(max(revision),0) into latest from public.program_schedule_editions where program_id=p_program and workspace_id=w;
  if latest is distinct from p_expected then raise exception 'The schedule changed since you opened it. Reload and try again' using errcode='PT409'; end if;
  select * into in_force from public.program_schedule_editions where program_id=p_program and workspace_id=w and kind in ('opening','adopted','correction') order by revision desc limit 1;
  -- Corrections leave the draft open but invalidate its comparison.
  select * into draft from public.program_schedule_editions where program_id=p_program and workspace_id=w
    and kind <> 'correction' order by revision desc limit 1;
  if draft.kind is distinct from 'draft' then draft := null; end if;

  if k='opening' and in_force.id is not null then raise exception 'An opening schedule is already recorded. Correct it instead' using errcode='22023'; end if;
  if k<>'opening' and in_force.id is null then raise exception 'Record the opening schedule first' using errcode='22023'; end if;
  if k in ('adopted','discarded') and draft.id is null then raise exception 'There is no open draft' using errcode='22023'; end if;
  if k='adopted' and draft.based_on is distinct from in_force.revision then
    raise exception 'The schedule in force changed after this draft. Review and save the draft again' using errcode='PT409'; end if;

  if exists (select from jsonb_each(p_entry - 'content') e
    where not (k='correction' and e.key='sourceNote' and e.value='null'::jsonb)
      and (jsonb_typeof(e.value)<>'string' or length(e.value #>> '{}') > 500 or btrim(e.value #>> '{}', spaces) = '')) or
    p_entry - (case k
      when 'opening' then array['kind','content','sourceNote','decisionBody','decisionDay','decisionReference']
      when 'adopted' then array['kind','decisionBody','decisionDay','decisionReference']
      when 'correction' then array['kind','content','sourceNote','reason','decisionBody','decisionDay','decisionReference']
      when 'draft' then array['kind','content','sourceNote']
      else array['kind'] end) <> '{}' or (k='correction' and not p_entry ? 'reason') then
    raise exception 'Check the schedule details and the reason for any correction' using errcode='22023'; end if;
  if k in ('adopted','discarded') then r.content_json := draft.content_json; r.source_note := draft.source_note; r.based_on := draft.revision;
  else
    r.content_json := p_entry->'content';
    r.source_note := nullif(btrim(p_entry->>'sourceNote', spaces),''); r.based_on := in_force.revision;
  end if;
  -- A project may have left this workspace since the last draft. Lock the
  -- links again before recording adoption. Discarding remains possible.
  if k <> 'discarded' then perform public.check_schedule_content(w, r.content_json); end if;
  if k in ('opening','adopted','correction') then
    r.decision_body := nullif(btrim(p_entry->>'decisionBody', spaces),''); r.decision_day := public.record_day(p_entry->>'decisionDay', today);
    r.decision_reference := nullif(btrim(p_entry->>'decisionReference', spaces),'');
    if r.decision_body is null or r.decision_reference is null then raise exception 'Name the body and its decision' using errcode='22023'; end if;
    if k='opening' and r.source_note is null then raise exception 'Name the document this schedule comes from' using errcode='22023'; end if;
    -- Omission inherits the previous citation. An explicit JSON null removes it.
    if k='correction' and not (p_entry ? 'sourceNote') then r.source_note := in_force.source_note; end if;
  end if;
  insert into public.program_schedule_editions(program_id,workspace_id,revision,kind,based_on,content_json,source_note,decision_body,decision_day,decision_reference,reason,request_id,request_hash,recorded_by)
  values (p_program,w,latest+1,k,r.based_on,r.content_json,r.source_note,r.decision_body,r.decision_day,r.decision_reference,nullif(btrim(p_entry->>'reason', spaces),''),p_request,h,auth.uid());
  return latest+1;
end $$;
revoke all on function public.save_program_schedule(uuid,uuid,integer,uuid,jsonb) from public, anon, service_role;
grant execute on function public.save_program_schedule(uuid,uuid,integer,uuid,jsonb) to authenticated;

-- Read one consistent pair. A historical comparison uses the edition in force
-- just before the selected revision, even if a later correction has been made.
create function public.read_program_schedule(p_program uuid, p_workspace uuid, p_revision integer default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  with entries as not materialized (
    select revision, kind, based_on, content_json, source_note, decision_body, decision_day,
           decision_reference, reason, recorded_at
    from public.program_schedule_editions where program_id=p_program and workspace_id=p_workspace
  ), effective as (
    select * from entries where kind in ('opening','correction','adopted')
      and (p_revision is null or revision<p_revision) order by revision desc limit 1
  ), chosen as (
    select * from entries where (p_revision is null and kind <> 'correction') or revision=p_revision
    order by revision desc limit 1
  )
  select jsonb_build_object(
    'latest', coalesce((select max(revision) from entries),0),
    'current', (select to_jsonb(e) from effective e),
    'selected', (select to_jsonb(c) from chosen c where p_revision is not null or kind='draft')
  ) from public.programs where id=p_program and workspace_id=p_workspace;
$$;
revoke all on function public.read_program_schedule(uuid,uuid,integer) from public, anon, service_role;
grant execute on function public.read_program_schedule(uuid,uuid,integer) to authenticated;
