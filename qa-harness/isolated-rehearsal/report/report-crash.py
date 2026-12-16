"""PRIVATE DRAFT. SELECT-only crash supplement verification before isolated teardown.

No execution entry point, connections, application imports or file writes.
The lead must validate the earlier regional phase before the F fixture exists.
"""
from pathlib import Path
import collections
import copy
import hashlib
import json
import os
import re

UUID = r'[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}'
HEX = r'[a-f0-9]{64}'
CASES = ('failed-only', 'older-pending', 'older-failed', 'completed-zero')
PHASES = ('source', 'rating', 'evidence')
FLAGS = ('realNavigation','cycleIdentity','savedPartial','truthfulStatus','sourceDetails',
         'retainedCounts','disclosures','noFalseZero','projectLinks','keyboard','textFits',
         'domControls','noOverflow','cookieStable','shellStable','noSelectionWrite','noUnexpectedWrite')


def require(value, reason):
    if not value:
        raise ValueError('crash ' + reason)


def digest(value):
    return hashlib.sha256(value).hexdigest()


def text_hash(value):
    return digest(value.encode('utf-8'))


def literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def regular(file, limit):
    require(file.is_file() and not file.is_symlink() and file.resolve() == file and
            0 < file.stat().st_size <= limit, 'bounded regular file')
    return file.read_bytes()


def load(file, limit=96000):
    return json.loads(regular(file, limit))


SOURCE_SHA256 = '9e8571b5105d7a7beb9e6a65d1e54c5c5bba3b73248a7049a6d3ea0da67ddad8'
SCHEMA_SQL = "select encode(sha256(convert_to(jsonb_build_object(\n 'constraints',(select jsonb_agg(jsonb_build_array(n.nspname,c.conrelid::regclass::text,c.conname,c.convalidated,pg_get_constraintdef(c.oid)) order by n.nspname,c.conrelid::regclass::text,c.conname) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname in ('public','safety_comparison_private')),\n 'triggers',(select jsonb_agg(jsonb_build_array(c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid)) order by c.relname,t.tgname) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not t.tgisinternal),\n 'functions',(select jsonb_agg(jsonb_build_array(p.oid::regprocedure::text,pg_get_functiondef(p.oid)) order by p.oid::regprocedure::text) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','safety_comparison_private') and p.prokind='f'),\n 'policies',(select jsonb_agg(to_jsonb(p) order by p.tablename,p.policyname) from pg_policies p where p.schemaname='public'),\n 'rls',(select jsonb_agg(jsonb_build_array(c.relname,c.relrowsecurity,c.relforcerowsecurity) order by c.relname) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p'))\n )::text,'UTF8')),'hex')"

def signature(tables, workspaces, actors, ignored=None):
    """Construct an independent workspace snapshot in SQL; return only its hash."""
    ids = ','.join(map(literal, workspaces))
    def rows(table, predicate):
        return ("(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) "
                f'from public.{table} t where {predicate})')
    items = [('workspaces', rows('workspaces', f'id in ({ids})'))]
    for table in tables:
        where = f'workspace_id in ({ids})'
        if table == 'workspace_members' and ignored:
            where += (f' and not (workspace_id={literal(ignored[0])} '
                      f'and user_id={literal(ignored[1])})')
        items.append((table, rows(table, where)))
    for table in ('report_sections', 'report_artifacts', 'report_runs'):
        if table not in tables:
            items.append((table, rows(table, 'report_id in (select id from public.reports '
                                     f'where workspace_id in ({ids}))')))
    identities = ','.join(map(literal, actors))
    items.append(('identities', "(select jsonb_agg(jsonb_build_object('id',id,'email',email,"
                  "'confirmed',email_confirmed_at,'created',created_at,'updated',updated_at) "
                  f'order by id) from auth.users where id in ({identities}))'))
    values = ','.join('(' + literal(key) + ',' + value + ')' for key, value in items)
    return ("select encode(sha256(convert_to((select jsonb_object_agg(k,v) from (values "
            + values + ") items(k,v))::text,'UTF8')),'hex')")


def original(home, folder, result, app, build, label, read):
    """Inspect original queue output and live fixture rows without writing files."""
    queue_file = home.parent / 'queue' / 'runs' / label / 'observations.json'
    require(queue_file.resolve() == queue_file, 'queue path')
    queue = load(queue_file, 4 * 1024 * 1024)
    history = load(folder / 'pages/review-history.json', 64000)
    owner = load(folder / 'pages/report-workspaces.json', 48000)
    p, w, r = (result['synthetic'][k] for k in ('projectId', 'workspaceId', 'reportId'))
    qp, qw = (queue['synthetic'][k] for k in ('projectId', 'workspaceId'))
    require(all(re.fullmatch(UUID, v) for v in (p, w, r, qp, qw)) and
            len({p, w, r, qp, qw}) == 5, 'saved identifiers')
    require(history.get('complete') is True and history.get('stage') == 'checked' and
            history.get('acceptanceClaim') is False and history.get('db', {}).get('count') == 201 and
            history['db'].get('verifiedOwner') is True and
            all(re.fullmatch(HEX, history['db'].get(k, '')) for k in ('actorSha256', 'holdSha256')),
            'history prerequisite')
    gate = history['db']['gate']
    require(gate in ('G02_AGREEMENTS_PROCUREMENT_CIVIL_RIGHTS', 'agreement-pe-authorization'), 'gate')
    common = ("and u.email_confirmed_at is not null and "
              "u.email ~ '^report-[a-f0-9]{24}@openplan[.]test$' "
              'and (select count(*) from public.workspace_members where workspace_id=w.id)=1 '
              'and (select count(*) from public.projects where workspace_id=w.id)=1')
    actor_sql = f"""select u.id from auth.users u
      join public.workspace_members m on m.user_id=u.id
      join public.workspaces w on w.id=m.workspace_id
      join public.projects p on p.workspace_id=w.id and p.created_by=u.id
      join public.reports r on r.workspace_id=w.id and r.project_id=p.id and r.created_by=u.id
      join public.stage_gate_decisions d on d.workspace_id=w.id and d.project_id=p.id and d.decided_by=u.id
      where w.id={literal(w)} and p.id={literal(p)} and r.id={literal(r)} and m.role='owner'
      and w.name={literal('Reports '+label+' synthetic demonstration workspace')}
      and p.name={literal('Synthetic report standing '+label+' demonstration project')}
      and r.title={literal('Synthetic report standing '+label)} {common}
      and d.gate_id={literal(gate)} and d.decision='HOLD' and d.rationale='Traffic count source needs review.'
      and d.template_id=w.stage_gate_template_id
      and encode(sha256(convert_to(d.id::text,'UTF8')),'hex')={literal(history['db']['holdSha256'])}
      and encode(sha256(convert_to(u.id::text,'UTF8')),'hex')={literal(history['db']['actorSha256'])}
      and (select count(*) from public.reports where workspace_id=w.id)=1
      and (select count(*) from public.stage_gate_decisions where workspace_id=w.id)=201"""
    queue_sql = f"""select u.id from auth.users u
      join public.workspace_members m on m.user_id=u.id
      join public.workspaces w on w.id=m.workspace_id
      join public.projects p on p.workspace_id=w.id and p.created_by=u.id
      where w.id={literal(qw)} and p.id={literal(qp)} and m.role='owner'
      and w.name={literal('Queue '+label+' synthetic demonstration workspace')}
      and p.name={literal('Synthetic queue standing '+label+' demonstration project')} {common}"""
    actors = []
    for sql in (actor_sql, queue_sql):
        actor = read(sql)
        require(re.fullmatch(UUID, actor), 'confirmed owner identity')
        require(read(sql + ' and true') == actor and
                read(sql.replace("m.role='owner'", "m.role='viewer'")) == '', 'database owner controls')
        actors.append(actor)
    actor, second = actors
    require(actor != second and text_hash(actor) == history['db']['actorSha256'], 'separate owners')
    b = read('select id from public.workspaces where slug=' + literal('report-workspaces-' + label) +
             ' and name=' + literal('Reports ' + label + ' cross-workspace fixture'))
    require(re.fullmatch(UUID, b) and text_hash(b) == owner['fixture']['workspaceSha256'], 'B identity')
    require(read(f"select count(*),count(*) filter(where user_id={literal(actor)} and role='owner') "
                 f'from public.workspace_members where workspace_id={literal(b)}') == '1|1', 'B membership')
    table_sql = ("select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace "
                 "join pg_attribute a on a.attrelid=c.oid where n.nspname='public' and c.relkind in ('r','p') "
                 "and a.attname='workspace_id' and not a.attisdropped order by c.relname")
    tables = read(table_sql).splitlines()
    require(len(tables) > 20 and tables == sorted(set(tables)) and
            all(re.fullmatch('[a-z][a-z0-9_]*', t) for t in tables) and
            {'workspace_members', 'projects', 'reports', 'stage_gate_decisions'} <= set(tables), 'table catalog')
    protected_sql = signature(tables, [w, b, qw], actors)
    protected = read(protected_sql)
    require(re.fullmatch(HEX, protected) and read(protected_sql + ' where true') == protected and
            read(protected_sql.replace("'hex'", "'base64'")) != protected, 'database signature controls')
    c_name, c_slug = 'Reports ' + label + ' viewer fixture', 'report-viewer-' + label
    find = f'select id from public.workspaces where name={literal(c_name)} or slug={literal(c_slug)}'
    c = read(find)
    require(re.fullmatch(UUID, c) and len({p, w, r, qp, qw, b, c, actor, second}) == 9, 'C identity')
    def aggregate(table, fields, predicate, order='id'):
        pairs = ','.join(literal(k) + ',' + k for k in fields)
        return (f"(select coalesce(jsonb_agg(jsonb_build_object({pairs}) order by {order}),'[]'::jsonb) "
                f'from public.{table} where {predicate})')
    predicate = f'workspace_id={literal(c)}'
    data = [
        ('workspaces', aggregate('workspaces', ('id', 'name', 'slug'), f'id={literal(c)}')),
        ('members', aggregate('workspace_members', ('workspace_id', 'user_id', 'role'), predicate, 'user_id')),
        ('projects', aggregate('projects', ('id', 'workspace_id', 'name', 'summary', 'created_by'), predicate)),
        ('reports', aggregate('reports', ('id', 'workspace_id', 'project_id', 'created_by', 'title', 'report_type',
                                         'status', 'generated_at', 'latest_artifact_url', 'latest_artifact_kind', 'metadata_json'), predicate)),
        ('cycles', aggregate('rtp_cycles', ('id','workspace_id','title','status','created_by','geography_label',
                                             'horizon_start_year','horizon_end_year'), predicate)),
        ('links', aggregate('project_rtp_cycle_links', ('id','workspace_id','project_id','rtp_cycle_id','portfolio_role',
                                                       'priority_rationale','priority_scores','estimated_cost','cost_basis_year',
                                                       'created_by','horizon_band_id','evidence_model_run_id'), predicate)),
        ('older', f'(select f.created_at<o.created_at from public.workspaces f cross join public.workspaces o where f.id={literal(c)} and o.id={literal(w)})'),
    ]
    for child in ('report_artifacts', 'report_sections', 'report_runs'):
        data.append((child, f'(select count(*) from public.{child} where report_id in (select id from public.reports where {predicate}))'))
    db = json.loads(read('select jsonb_build_object(' + ','.join(literal(k) + ',' + v for k, v in data) + ')::text'))
    immutable = read(signature(tables, [c], actors, (c, actor)))
    require(re.fullmatch(HEX, immutable), 'fixture signature')
    queue_sources = {}
    for name in ('queue-browser.cjs', 'queue-steps.cjs', 'queue-guards.cjs', 'queue-adapter.cjs', 'offline-controls.cjs', 'source-lock.json'):
        file = home.parent / 'queue' / name
        payload = file.read_bytes()
        committed = 'overview-lock.json' if name == 'source-lock.json' else name
        require(payload == (home.parent.parent / 'operator/qa-harness/isolated-rehearsal/queue' / committed).read_bytes() and
                (name != 'source-lock.json' or payload == (home.parent/'queue/overview-lock.json').read_bytes()), 'queue operator bytes')
        queue_sources[str(file)] = digest(payload)
    return dict(p=p, w=w, r=r, b=b, qp=qp, qw=qw, c=c, actor=actor, second=second,
                db=db, owner=owner, history=history, tables=tables, protected=protected,
                immutable=immutable, queue=queue, queue_sha=digest(queue_file.read_bytes()),
                queue_sources=queue_sources)



def gather(home, folder, result, app, build, label, read):
    old = original(home, folder, result, app, build, label, read)
    prior = load(folder/'pages/report-region.json', 48000)
    viewer = load(folder/'pages/report-viewer.json', 48000)
    require(prior['schema'] == 'private.report-region.v1' and prior['status'] == 'observations-recorded' and
            prior['stage'] == 'checked' and prior['acceptanceClaim'] is False and prior['restored'] is True and
            prior['preserved'] is True, 'regional prerequisite')
    require(viewer['protectedSha256'] == old['protected'] and viewer['fixtureImmutableSha256'] == old['immutable'],
            'original viewer signatures')
    expected = dict(app=app, operator=result['environment']['operator'] if 'operator' in result['environment'] else prior['pins']['operator'],
                    buildId=build, label=label, projectSha256=text_hash(old['p']),
                    workspaceSha256=text_hash(old['w']), actorSha256=text_hash(old['actor']))
    require(prior['pins'] == expected, 'regional pins')
    existing = [old[k] for k in ('w', 'b', 'qw', 'c')]
    require(read(signature(old['tables'], existing, [old['actor'], old['second']])) == prior['existingSha256'],
            'A B C signatures')
    de = []
    for slug, key in (('report-region-', 'wSha256'), ('report-region-excluded-', 'eSha256')):
        found = read('select id from public.workspaces where slug=' + literal(slug+label))
        require(re.fullmatch(UUID, found) and text_hash(found) == prior['fixture'][key], 'D E identity')
        de.append(found)
    require(read(signature(old['tables'], de, [old['actor'], old['second']])) == prior['fixture']['immutableSha256'],
            'D E signature')
    existing.extend(de)
    w = read('select id from public.workspaces where slug=' + literal('report-crash-'+label) +
             ' and name=' + literal('Reports '+label+' crash fixture'))
    require(re.fullmatch(UUID, w) and len(set(existing+[w])) == 7 and
            read('select id from public.workspaces order by id') == '\n'.join(sorted(existing+[w])), 'F identity and roster')
    preserved = read(signature(old['tables'], existing, [old['actor'], old['second']]))
    immutable = read(signature(old['tables'], [w], [old['actor'], old['second']]))
    require(all(re.fullmatch(HEX, h) for h in (preserved, immutable)), 'signature format')
    own = f'select user_id from public.workspace_members where workspace_id={literal(w)} and user_id={literal(old["actor"])} and role=\'owner\''
    require(read(own) == old['actor'] and read(own+' and true') == old['actor'] and
            read(own.replace("role='owner'", "role='viewer'")) == '', 'F owner controls')
    require(read('select count(*),max(version) from supabase_migrations.schema_migrations') == '461|20261215000200', 'catalog')
    require(read("select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in ('safety_crashes','safety_crash_ingests','safety_crash_parties') and not t.tgisinternal and t.tgenabled<>'O'") == '0', 'enabled crash fences')
    schema = read(SCHEMA_SQL)
    require(re.fullmatch(HEX, schema) and read(SCHEMA_SQL+' where true') == schema and
            read(SCHEMA_SQL.replace("'hex'", "'base64'")) != schema, 'schema controls')
    require(read(signature(old['tables'], existing, [old['actor'], old['second']])+' where true') == preserved and
            read(signature(old['tables'], existing, [old['actor'], old['second']]).replace("'hex'", "'base64'")) != preserved,
            'signature controls')
    pred = 'workspace_id='+literal(w)
    def rows(table, fields, where=pred, order='id'):
        fields = ','.join(literal(k)+','+k for k in fields)
        return (f"(select coalesce(jsonb_agg(jsonb_build_object({fields}) order by {order}),'[]'::jsonb) "
                f'from public.{table} where {where})')
    data = [
        ('workspaces', rows('workspaces', ('id','name','slug'), 'id='+literal(w))),
        ('members', rows('workspace_members', ('workspace_id','user_id','role'), order='user_id')),
        ('projects', rows('projects', ('id','workspace_id','name','summary','created_by'))),
        ('cycles', rows('rtp_cycles', ('id','workspace_id','title','status','geography_label','horizon_start_year','horizon_end_year','created_by'))),
        ('links', rows('project_rtp_cycle_links', ('id','workspace_id','project_id','rtp_cycle_id','portfolio_role','priority_rationale','priority_scores','created_by','evidence_model_run_id','estimated_cost','cost_basis_year','horizon_band_id'))),
        ('ingests', rows('safety_crash_ingests', ('id','workspace_id','project_id','min_lon','min_lat','max_lon','max_lat','source_id','source_label','attribution','coverage_state','severity_completeness','years_requested','status','crash_count','geocoded_count','stored_count','truncated','fetch_error','requested_by','party_completeness','party_count','created_at','evidence_revision','dimension_coverage','published_through','published_through_provenance'))),
        ('crashes', rows('safety_crashes', ('id','workspace_id','ingest_id','source_id','external_id','collision_date','collision_year','severity','killed_count','injured_count','latitude','longitude'))),
        ('parties', f'(select count(*) from public.safety_crash_parties where {pred})'),
        ('reports', f'(select count(*) from public.reports where {pred})'),
        ('decisions', f'(select count(*) from public.stage_gate_decisions where {pred})'),
    ]
    db = json.loads(read('select jsonb_build_object('+','.join(literal(k)+','+v for k,v in data)+')::text'))
    return dict(old=old, w=w, db=db, existing=preserved, immutable=immutable, schema=schema,
                region_sha=digest(regular(folder/'pages/report-region.json',48000)))


def check(report, proof, result, images, source, app, operator, build, label):
    old, db, w = proof['old'], proof['db'], proof['w']
    expected = dict(app=app, operator=operator, buildId=build, label=label,
                    projectSha256=text_hash(old['p']), workspaceSha256=text_hash(old['w']), actorSha256=text_hash(old['actor']))
    require(report['pins'] == expected, 'pins')
    require(report['schema'] == 'private.report-crash.v1' and report['acceptanceClaim'] is False and
            report['status'] == 'observations-recorded' and report['stage'] == 'checked', 'completion')
    require(report['sourceSha256'] == SOURCE_SHA256 == digest(source.decode('utf-8').replace('\r\n','\n').replace('\r','\n').encode()), 'source digest')
    require(report['regionSha256'] == proof['region_sha'] == proof['verified_region'], 'regional custody')
    require(report['existingSha256'] == proof['existing'] and report['fixture']['immutableSha256'] == proof['immutable'], 'preservation')
    require(report['schemaSha256'] == proof['schema'], 'schema preservation')
    require(report['fixtureChoice'] == 'fresh-F-only' and report['fixture']['workspaceSha256'] == text_hash(w), 'fixture choice')
    require(report['restored'] is True and report['preserved'] is True and
            all(type(report[k]) is int and report[k] == 16 for k in ('switches','selectionPosts','activeCookieWrites')) and
            all(type(report[k]) is int and report[k] == 0 for k in ('unexpectedWrites','consoleErrors','httpErrors','requestFailures')), 'restoration')
    require(report.get('imageControls') == dict(allowed=2,rejected=7) and 'nonWeb' not in report and
            type(report.get('embeddedImages')) is int and 0<=report['embeddedImages']<=512, 'image requests')
    require(report['noticeControls'] == dict(allowed=5,rejected=21) and 'refused' not in report and
            isinstance(report['policyReports'],list) and len(report['policyReports'])<=48 and
            all(n == dict(surface=n['surface'],disposition='report',directive='script-src',blocked='eval') and n['surface'] in ('list','project','reports') for n in report['policyReports']), 'notices')
    require(len(report['blind']) == 6 and all(isinstance(v,str) and 25<=len(v)<=700 for v in report['blind']), 'limits')
    require(db['workspaces'] == [dict(id=w,name='Reports '+label+' crash fixture',slug='report-crash-'+label)] and
            db['members'] == [dict(workspace_id=w,user_id=old['actor'],role='owner')], 'F owner scope')
    require(len(db['projects']) == len(db['cycles']) == len(db['links']) == 4 and len(db['ingests']) == 22 and
            len(db['crashes']) == 8 and db['parties'] == db['reports'] == db['decisions'] == 0, 'cardinality')
    expected_variants = []
    for kind in CASES:
        name='Synthetic crash '+label+' '+kind+' project'
        projects=[p for p in db['projects'] if p['name']==name]
        require(len(projects)==1, 'project identity')
        p=projects[0]
        require(re.fullmatch(UUID,p['id']) and p == dict(id=p['id'],workspace_id=w,name=name,
                summary='Disposable synthetic crash fixture. No agency or scientific claim.',created_by=old['actor']), 'project scope')
        cycles=[c for c in db['cycles'] if c['title']=='Synthetic crash '+label+' '+kind+' plan']
        require(len(cycles)==1, 'cycle identity')
        c=cycles[0]
        require(re.fullmatch(UUID,c['id']) and c == dict(id=c['id'],workspace_id=w,title='Synthetic crash '+label+' '+kind+' plan',
                status='draft',geography_label='Synthetic crash geography',horizon_start_year=2030,horizon_end_year=2050,created_by=old['actor']), 'cycle scope')
        links=[l for l in db['links'] if l['project_id']==p['id']]
        require(len(links)==1, 'link identity')
        link=links[0]
        require(re.fullmatch(UUID,link['id']) and link == dict(id=link['id'],workspace_id=w,project_id=p['id'],rtp_cycle_id=c['id'],
                portfolio_role='candidate',priority_rationale='Synthetic saved planner rating; crash evidence does not set the score.',
                priority_scores={'safety':2},created_by=old['actor'],evidence_model_run_id=None,estimated_cost=None,cost_basis_year=None,horizon_band_id=None), 'saved partial score')
        rows=sorted((i for i in db['ingests'] if i['project_id']==p['id']),key=lambda i:(i['created_at'],i['id']))
        older=kind.startswith('older-')
        statuses=(['ready']+(['pending'] if kind=='older-pending' else ['failed'])*9) if older else ['ready' if kind=='completed-zero' else 'failed']
        require([i['status'] for i in rows] == statuses, 'request chronology')
        ready=None
        for index,(row,status) in enumerate(zip(rows,statuses)):
            nonzero=older and index==0
            require(re.fullmatch(UUID,row['id']) and row['workspace_id']==w and row['project_id']==p['id'] and
                    row['requested_by']==old['actor'] and row['source_id']=='ccrs-ca' and
                    row['source_label']=='Synthetic '+('completed' if status=='ready' else 'newer')+' '+kind+' '+label and
                    row['attribution']=='Synthetic isolated fixture; no source agency observation.' and
                    row['coverage_state']=='ccrs_ca_statewide' and row['severity_completeness']=='fatal_injury_only' and
                    row['years_requested']==[2024,2025] and row['party_completeness']=='not_retrieved' and row['party_count'] is None and
                    row['dimension_coverage']=={} and row['published_through'] is None and row['published_through_provenance'] is None and
                    row['min_lon']==-121.1 and row['max_lon']==-121 and row['min_lat']==39.1 and row['max_lat']==39.2 and
                    row['truncated'] is False, 'acquisition source')
            require(row['crash_count']==(5 if nonzero else 0) and row['geocoded_count']==(4 if nonzero else 0) and
                    row['stored_count']==(4 if nonzero else 0 if status=='ready' else None) and
                    row['fetch_error']==('Synthetic failed acquisition; no network request.' if status=='failed' else None), 'acquisition counts')
            require(row['created_at']==f'2026-01-{index+1:02d}T00:00:00+00:00', 'acquisition timestamp')
            # Statement trigger increments once for the nonempty INSERT statement.
            require(row['evidence_revision']==(2 if nonzero else 1), 'revision fence')
            if status=='ready':
                ready=row['id']
            crashes=sorted((x for x in db['crashes'] if x['ingest_id']==row['id']),key=lambda x:x['external_id'])
            require(len(crashes)==(4 if nonzero else 0), 'stored rows')
            for idx,x in enumerate(crashes):
                sev,killed,injured=[('fatal',1,0),('injury',0,1),('injury',0,1),('unknown',None,None)][idx]
                require(re.fullmatch(UUID,x['id']) and x == dict(id=x['id'],workspace_id=w,ingest_id=row['id'],source_id='ccrs-ca',
                        external_id='synthetic-'+kind+'-'+str(idx),collision_date='2025-01-01',collision_year=2025,severity=sev,
                        killed_count=killed,injured_count=injured,latitude=39.15,longitude=-121.05), 'stored collision')
        expected_variants.append(dict(case=kind,projectSha256=text_hash(p['id']),cycleSha256=text_hash(c['id']),linkSha256=text_hash(link['id']),
                                      readySha256=text_hash(ready) if ready else None,requests=len(rows)))
    require(report['fixture']['variants']==expected_variants, 'fixture hashes')
    require([(v['width'],v['case']) for v in report['visits']]==[(width,kind) for width in (1440,390) for kind in CASES], 'matrix')
    for v in report['visits']:
        for flag in FLAGS:
            require(v.get(flag) is True, 'visit '+flag)
        require(v.get('disclosureControls') is True, 'accessible suffix')
        require(v.get('controls')==len(FLAGS)+1 and v.get('semanticControls') is True and type(v.get('keyTexts')) is int and 8<=v['keyTexts']<=100, 'runtime controls')
    wanted={f'screens/report-crash-{width}-{kind}-{phase}.png':(width,kind+'-'+phase) for width in (1440,390) for kind in CASES for phase in PHASES}
    require(len(report['images'])==24 and set(images)=={v['file'] for v in report['images']}==set(wanted), 'image matrix')
    for v in report['images']:
        data=images[v['file']]
        require(24<=len(data)<=4*1024*1024 and digest(data)==v['sha256'], 'image custody')
        width,phase=wanted[v['file']]
        require(data[:8]==b'\x89PNG\r\n\x1a\n' and data[12:16]==b'IHDR' and
                int.from_bytes(data[16:20],'big')==v['width'] and int.from_bytes(data[20:24],'big')==v['height'] and
                v['viewportWidth']==width and v['phase']==phase and 100<=v['width']<=width and 80<=v['height']<=(900 if width==390 else 1000), 'image geometry')
    require(result.get('completed') is True and result.get('acceptanceClaim') is False and
            all(result[k]==[] for k in ('blockedRequests','httpErrors','findings')) and
            not any(c['kind'] in ('error','pageerror') for c in result['console']), 'browser findings')
    steps=collections.Counter(v['step'] for v in result['steps'] if v['status']=='passed')
    require(all(steps[k]==1 for k in ['report-crash-seed','health-end','health-crash-end']+['report-crash-'+kind+'-'+str(width) for width in (1440,390) for kind in CASES]), 'steps')
    return dict(ownerVisits=8,variants=4,requests=22,storedCollisions=8,images=24,selectorWrites=16,
                originalRecordsPreserved=True,acceptanceClaim=False,executionClaim=False)


def verify(folder, result, app, operator, build, label, read, verified_region):
    """Call after exercise with F retained and the lead's isolated stack still alive."""
    home=Path(__file__).resolve().parent
    folder=Path(folder).resolve()
    require(home.name=='report' and home.parent.name=='checks' and
            folder in (home/'runs'/label, home.parent.parent/'evidence/report'), 'layout')
    require(os.name=='posix' and os.environ.get('CI')=='true' and os.environ.get('GITHUB_ACTIONS')=='true' and
            os.environ.get('RUNNER_OS')=='Linux' and os.environ.get('SCOPE')=='overview461' and
            os.environ.get('PIN')==app and os.environ.get('GITHUB_SHA')==operator and
            label=='ci'+os.environ['GITHUB_RUN_ID']+'a'+os.environ['GITHUB_RUN_ATTEMPT'] and
            re.fullmatch('[a-f0-9]{40}',app) and re.fullmatch('[a-f0-9]{40}',operator) and app!=operator and
            re.fullmatch('[A-Za-z0-9_-]{1,150}',build) and re.fullmatch('ci[1-9][0-9]+a1',label) and callable(read), 'caller pins')
    pin=regular(home/'review-pin.cjs',500).decode('utf-8')
    match=re.fullmatch(r"\s*'use strict';\s*module\.exports = '([a-f0-9]{40})';\s*",pin)
    require(match is not None and match[1]==app, 'review pin')
    env=result['environment']
    require(env['commit']==app and env['buildId']==build and env['buildTree']==str(home.parent.parent/'application') and
            env['actualMigrationCount']==461 and env['actualMigrationLatest']=='20261215000200' and
            env['appOrigin']=='http://localhost:3590' and env['stackApiOrigin']=='http://127.0.0.1:58591' and
            env['mailpitOrigin']=='http://127.0.0.1:58594' and env['stackProjectId']=='award1212' and env['productionMode']=='next-start', 'environment')
    for name in ('report-browser.cjs','report-steps.cjs','safeguards.cjs','review-pin.cjs',
                 'review-nav.cjs','review-history.cjs','report-workspaces.cjs','report-viewer.cjs',
                 'report-viewer.py','report-region.cjs','report-region.py','report-notices.cjs',
                 'report-crash.cjs','report-crash.py'):
        data=regular(home/name,256000)
        require(data==regular(home.parent.parent/'operator/qa-harness/isolated-rehearsal/report'/name,256000) and
                result['sourcePins'].get(str(home/name))==digest(data), 'operator source')
    def select(sql):
        require(sql.lstrip().lower().startswith('select ') and ';' not in sql, 'SELECT callback')
        return read(sql)
    proof=gather(home,folder,result,app,build,label,select)
    proof['verified_region']=verified_region
    require(load(folder/'pages/report-region.json',48000)['pins']['operator']==operator, 'regional operator')
    report=load(folder/'pages/report-crash.json')
    source=regular(home/'report-crash.cjs',256000)
    images={f'screens/report-crash-{width}-{kind}-{phase}.png':regular(folder/f'screens/report-crash-{width}-{kind}-{phase}.png',4*1024*1024)
            for width in (1440,390) for kind in CASES for phase in PHASES}
    def validate(value, evidence=proof):
        return check(value,evidence,result,images,source,app,operator,build,label)
    observed=validate(report)
    harmless=copy.deepcopy(report)
    harmless['annotation']='Harmless supplemental note.'
    require(validate(harmless)==observed, 'harmless annotation')
    harmless_proof=copy.deepcopy(proof)
    harmless_proof['annotation']='Harmless database-proof annotation.'
    require(validate(report,harmless_proof)==observed, 'harmless database annotation')
    mutations=[('pins',lambda v:v['pins'].update(actorSha256='0'*64)),
               ('completion',lambda v:v.update(status='failed')),
               ('source digest',lambda v:v.update(sourceSha256='0'*64)),
               ('regional custody',lambda v:v.update(regionSha256='0'*64)),
               ('preservation',lambda v:v.update(existingSha256='0'*64)),
               ('schema preservation',lambda v:v.update(schemaSha256='0'*64)),
               ('restoration',lambda v:v.update(selectionPosts=15)),
               ('restoration',lambda v:v.update(activeCookieWrites=17)),
               ('restoration',lambda v:v.update(restored=False)),
               ('restoration',lambda v:v.update(unexpectedWrites=1)),
               ('image requests',lambda v:v.update(nonWeb=[{}])),
               ('image requests',lambda v:v['imageControls'].update(rejected=0)),
               ('accessible suffix',lambda v:v['visits'][0].update(disclosureControls=False)),
               ('notices',lambda v:v.update(refused=[{}])),
               ('fixture hashes',lambda v:v['fixture']['variants'][0].update(requests=0)),
               ('matrix',lambda v:v['visits'].pop()),
               ('runtime controls',lambda v:v['visits'][0].update(semanticControls=False)),
               ('limits',lambda v:v.update(blind=[])),
               ('image matrix',lambda v:v['images'].pop()),
               ('image custody',lambda v:v['images'][0].update(sha256='0'*64)),
               ('image geometry',lambda v:v['images'][0].update(width=1))]
    for index in range(8):
        for flag in FLAGS:
            mutations.append(('visit '+flag,lambda v,i=index,k=flag:v['visits'][i].update({k:False})))
    def rejected(reason, value, evidence=proof):
        try:
            validate(value,evidence)
        except ValueError as exc:
            require(str(exc)=='crash '+reason, 'targeted reason')
        else:
            raise ValueError('crash missed targeted mutation')
    for reason, mutation in mutations:
        value=copy.deepcopy(report)
        mutation(value)
        rejected(reason,value)
    db_mutations=[('F owner scope',lambda e:e['db']['members'][0].update(role='viewer')),
                  ('cardinality',lambda e:e['db']['crashes'].pop()),
                  ('project scope',lambda e:e['db']['projects'][0].update(workspace_id=e['old']['w'])),
                  ('saved partial score',lambda e:e['db']['links'][0].update(priority_scores={'safety':3})),
                  ('request chronology',lambda e:e['db']['ingests'][0].update(status='fetching')),
                  ('acquisition source',lambda e:e['db']['ingests'][0].update(source_label='Another source')),
                  ('acquisition counts',lambda e:e['db']['ingests'][0].update(crash_count=999)),
                  ('revision fence',lambda e:e['db']['ingests'][0].update(evidence_revision=999)),
                  ('stored collision',lambda e:e['db']['crashes'][0].update(killed_count=99)),
                  ('schema preservation',lambda e:e.update(schema='0'*64))]
    for reason,mutation in db_mutations:
        evidence=copy.deepcopy(proof)
        mutation(evidence)
        rejected(reason,report,evidence)
    return dict(observed,independentControls=2+len(mutations)+len(db_mutations),databaseControlPairs=3)
