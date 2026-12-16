"""Independent private-output verifier. No execution entry point or connection.

The lead supplies run.py's existing scalar read(sql) callback after its pinned
Linux, Docker, source and build checks. Only SELECT statements are supplied.
"""
from pathlib import Path
import collections
import copy
import hashlib
import json
import re

SOURCE_SHA256 = '442246c2dfa3cc4e7d534d684e78dd3aba7d2b52c66b5da878b31e53f5506669'
UUID = r'[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}'
HEX = r'[a-f0-9]{64}'
VIEW = ('regionalIdentity', 'savedRating', 'savedCost', 'readOnly', 'readControls', 'readableEvidence', 'keyboardEvidence',
        'projectLink', 'scope', 'onlyTarget', 'otherDataAbsent', 'noCreator',
        'figuresScoped', 'cookieStable', 'shellStable', 'noSelectionWrite',
        'noUnexpectedWrite', 'noOverflow')
DETAIL = ('cardIdentity', 'cardVisible', 'cardKeyboard', 'loadedRoute', 'loadedTitle', 'savedMetadata', 'savedEvidence', 'tabs', 'packetEvidence', 'compositionEvidence', 'historyEvidence', 'detailsAcrossTabs', 'noEditAcrossTabs', 'readableEvidence', 'noOverflow', 'cookieStable', 'shellStable', 'noSelectionWrite', 'noUnexpectedWrite', 'registryRestored', 'roleStable', 'detailControls')
DETAIL_TAB = ('title', 'metadata', 'evidence', 'tabStructure', 'content', 'noEdits', 'otherDataAbsent',
              'visiblePanel', 'visibleDetails', 'visibleEvidence', 'domControls', 'noOverflow',
              'readable', 'cookieStable', 'shellStable', 'noSelectionWrite', 'noUnexpectedWrite')
DENIED = ('freshServer', 'denied', 'noRecords', 'noCounters', 'noCreator',
          'otherDataAbsent', 'cookieStable', 'shellStable', 'noSelectionWrite',
          'noUnexpectedWrite', 'noOverflow')


def require(value, reason):
    if not value:
        raise ValueError('viewer ' + reason)


def digest(value):
    return hashlib.sha256(value).hexdigest()


def text_hash(value):
    return digest(value.encode('utf-8'))


def literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def load(file, limit):
    require(not file.is_symlink() and file.resolve() == file and file.is_file() and 0 < file.stat().st_size <= limit,
            'bounded regular file')
    return json.loads(file.read_bytes())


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


def gather(home, folder, result, app, build, label, read):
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


def check(result, report, evidence, images, source, home, app, operator, build, label):
    e, db = evidence, evidence['db']
    require(re.fullmatch('[a-f0-9]{40}', app) and re.fullmatch('[a-f0-9]{40}', operator) and app != operator and
            re.fullmatch('[A-Za-z0-9_-]{1,150}', build) and re.fullmatch('ci[1-9][0-9]+a1', label), 'pins')
    env = result['environment']
    require(env['commit'] == app and env['buildId'] == build and env['buildTree'] == str(home.parent.parent / 'application') and
            env['appOrigin'] == 'http://localhost:3590' and env['stackApiOrigin'] == 'http://127.0.0.1:58591' and
            env['mailpitOrigin'] == 'http://127.0.0.1:58594' and env['stackProjectId'] == 'award1212' and
            env['actualMigrationCount'] == 461 and env['actualMigrationLatest'] == '20261215000200' and env['productionMode'] == 'next-start', 'environment')
    pins = dict(app=app, operator=operator, buildId=build, label=label, projectSha256=text_hash(e['p']),
                workspaceSha256=text_hash(e['w']), actorSha256=text_hash(e['actor']), secondOwnerSha256=text_hash(e['second']))
    require(report['pins'] == pins, 'pins')
    require(result.get('completed') is True and result.get('acceptanceClaim') is False and
            report['schema'] == 'private.report-viewer.v1' and report['status'] == 'observations-recorded' and
            report['stage'] == 'checked' and report['acceptanceClaim'] is False, 'completion')
    notices = report['policyReports']
    require(isinstance(notices, list) and len(notices)<=48 and 'refused' not in report and
            report['noticeControls']==dict(allowed=5,rejected=21) and
            all(isinstance(n,dict) and n.get('surface') in ('project','list','reports') and
                n==dict(surface=n['surface'],disposition='report',directive='script-src',blocked='eval') for n in notices), 'policy notices')
    require(report['restored'] is True and report['protectedPreserved'] is True and report['fixturePreserved'] is True and
            report['ownerRetained'] is True and report['removedMemberships'] == 1 and
            type(report['switches']) is int and report['switches'] == 6 and
            report['selectionPosts'] == report['activeCookieWrites'] == 6 and report['unexpectedWrites'] == 0, 'restoration')
    require(report['protectedSha256'] == e['protected'] and report['protectedTablesSha256'] == text_hash('\n'.join(e['tables'])) and
            report['fixtureImmutableSha256'] == e['immutable'], 'preservation')
    normalized = source.decode('utf-8').replace('\r\n', '\n').replace('\r', '\n').encode('utf-8')
    require(report['sourceSha256'] == SOURCE_SHA256 == digest(normalized) and
            result['sourcePins'].get(str(home / 'report-viewer.cjs')) == digest(source) and
            result['sourcePins'].get(str(home / 'report-viewer.py')) == digest((home / 'report-viewer.py').read_bytes()), 'source custody')
    require(report['queueObservationsSha256'] == e['queue_sha'], 'queue custody')
    queue = e['queue']
    expected_queue = ['health-start', 'sign-up', 'confirm-email', 'create-project', 'queue-setup', 'queue-desktop', 'queue-phone', 'health-end']
    # Parse ISO dates independently from the JavaScript runtime comparison.
    from datetime import datetime
    date = lambda v: datetime.fromisoformat(v.replace('Z', '+00:00'))
    require(queue['schema'] == 'private.queue-browser.observations.v1' and queue['completed'] is True and queue['acceptanceClaim'] is False and
            queue['environment'] == dict(commit=app, buildId=build, catalog=461) and queue['queueWidths'] == [1440, 390] and
            [s['step'] for s in queue['steps']] == expected_queue and all(s['status'] == 'passed' for s in queue['steps']) and
            all(queue[k] == [] for k in ('blockedRequests', 'httpErrors', 'findings', 'console')) and
            queue['synthetic']['projectName'] == 'Synthetic queue standing ' + label + ' demonstration project' and
            queue['synthetic']['issueCount'] == 7 and date(queue['startedAt']) < date(queue['endedAt']) <= date(result['startedAt']) and
            all(queue['sourcePins'].get(f) == h for f, h in e['queue_sources'].items()), 'queue prerequisite')
    owner = e['owner']
    owner_pins = {k: pins[k] for k in ('app', 'operator', 'buildId', 'label', 'projectSha256', 'workspaceSha256', 'actorSha256')}
    owner_flags = ('projectLink', 'scope', 'onlyTarget', 'unrelatedAbsent', 'ownerCreator', 'selectedProject', 'onlyProjectOption',
                   'cookieStable', 'shellStable', 'noSelectionWrite', 'noUnexpectedWrite', 'noOverflow')
    require(owner['pins'] == owner_pins and owner['status'] == 'observations-recorded' and owner['stage'] == 'checked' and
            owner['acceptanceClaim'] is False and owner['restored'] is True and owner['originalPreserved'] is True and owner['unexpectedWrites'] == 0 and
            [(v['case'], v['width']) for v in owner['visits']] == [(k, w) for k in ('original', 'fixture') for w in (1440, 390)] and
            all(v[k] is True for v in owner['visits'] for k in owner_flags), 'owner prerequisite')
    require(all(result[k] == [] for k in ('blockedRequests', 'httpErrors', 'findings')) and
            not any(c['kind'] in ('error', 'pageerror') for c in result['console']), 'browser findings')
    steps = collections.Counter(s['step'] for s in result['steps'] if s['status'] == 'passed')
    required_steps = ['report-viewer-seed', 'report-viewer-1440', 'report-viewer-390', 'report-viewer-revoke',
                      'report-viewer-revoked-1440', 'report-viewer-revoked-390', 'health-end']
    require(all(steps[k] == 1 for k in required_steps), 'steps')
    require(len(db['workspaces']) == len(db['members']) == len(db['projects']) == len(db['reports']) == 1 and
            db['older'] is True and all(db[k] == 0 for k in ('report_artifacts', 'report_sections', 'report_runs')), 'C rows')
    c, member, project, row = (db[k][0] for k in ('workspaces', 'members', 'projects', 'reports'))
    require(c == dict(id=e['c'], name='Reports '+label+' viewer fixture', slug='report-viewer-'+label) and
            member == dict(workspace_id=e['c'], user_id=e['second'], role='owner'), 'C owner and revoked viewer')
    require(re.fullmatch(UUID, project['id']) and project['workspace_id'] == e['c'] and project['created_by'] == e['second'] and
            project['name'] == 'Synthetic viewer '+label+' project' and
            project['summary'] == 'Disposable viewer fixture. No agency, funding or scientific claim.', 'C project')
    require(re.fullmatch(UUID, row['id']) and row['project_id'] == project['id'] and row['workspace_id'] == e['c'] and
            row['created_by'] == e['second'] and row['title'] == project['name']+' report' and
            row['report_type'] == 'project_status' and row['status'] == 'draft' and
            all(row[k] is None for k in ('generated_at', 'latest_artifact_url', 'latest_artifact_kind')) and
            row['metadata_json'] == {'syntheticReportViewer': label}, 'C report')
    require(len(db['cycles']) == len(db['links']) == 1, 'C plan count')
    cycle,link = db['cycles'][0],db['links'][0]
    require(re.fullmatch(UUID,cycle['id']) and cycle == dict(id=cycle['id'], workspace_id=e['c'], title='Transit district regional plan '+label,
            status='draft', created_by=e['second'], geography_label='Synthetic transit district', horizon_start_year=2026, horizon_end_year=2050), 'C cycle')
    require(re.fullmatch(UUID,link['id']) and link == dict(id=link['id'], workspace_id=e['c'], project_id=project['id'],rtp_cycle_id=cycle['id'],
            portfolio_role='illustrative', priority_rationale='Review a proposed crossing at the transit stop.', priority_scores={'safety':2},
            estimated_cost=1200000, cost_basis_year=2026, created_by=e['second'], horizon_band_id=None, evidence_model_run_id=None), 'C plan link')
    ids = [e[k] for k in ('p', 'w', 'r', 'b', 'qp', 'qw', 'c', 'actor', 'second')] + [project['id'], row['id']]
    require(len(set(ids + [cycle['id'], link['id']])) == 13, 'fresh identifiers')
    fixture = dict(workspaceSha256=text_hash(e['c']), projectSha256=text_hash(project['id']), reportSha256=text_hash(row['id']),
                   ownerSha256=text_hash(e['second']), viewerSha256=text_hash(e['actor']), workspaces=1, projects=1, reports=1,
                   cycleSha256=text_hash(cycle['id']),linkSha256=text_hash(link['id']),cycles=1,links=1)
    require(report['fixture'] == fixture, 'fixture identity')
    require(report['excludedTitles'] == ['Synthetic report standing '+label, 'Synthetic scoped '+label+' target report',
                                       'Synthetic scoped '+label+' unrelated report', 'Synthetic queue standing '+label+' demonstration project'] and
            len(report['blind']) == 6 and all(isinstance(v, str) and 25 <= len(v) <= 700 for v in report['blind']), 'limits')
    visits = report['visits']
    require([(v['case'], v['width']) for v in visits] == [(k, w) for k in ('viewer', 'revoked') for w in (1440, 390)], 'matrix')
    for visit in visits:
        keys = VIEW if visit['case'] == 'viewer' else DENIED
        for key in keys:
            require(visit.get(key) is True, 'visit '+key)
        require(visit.get('controls') == len(keys)+1, 'runtime controls')
    require(visits[2]['navigation'] == 'retained real project Reports link, fresh reload' and
            visits[3]['navigation'] == 'real Open projects link, browser Back, fresh reload', 'denial navigation')
    for visit in visits[:2]:
        detail = visit['detail']
        require(all(detail.get(k) is True for k in DETAIL), 'detail flags')
        require(type(detail.get('controls')) is int and detail['controls'] == len(DETAIL)+1, 'detail runtime controls')
        require(detail['entry'] == dict(pathSha256=text_hash('/reports/'+row['id']), projectSha256=text_hash(project['id']),
                                       fragment='#report-controls', activation='Enter'), 'detail entry')
        require(detail['returnNavigation'] == 'real Packet link, Open project link, scoped Reports link', 'detail return')
        tabs = detail['tabsObserved']
        require(isinstance(tabs, list) and [t['key'] for t in tabs] == ['packet', 'evidence', 'history'], 'detail tabs')
        for tab in tabs:
            require(all(tab.get(k) is True for k in DETAIL_TAB), 'detail tab flags')
            require(tab['pathSha256'] == text_hash('/reports/'+row['id']) and
                    tab['projectSha256'] == text_hash(project['id']), 'detail tab identity')
            require(type(tab['domControlCount']) is int and tab['domControlCount'] == 11, 'detail dom controls')
            require(type(tab['readableCount']) is int and 1 <= tab['readableCount'] <= 100, 'detail readable count')
            if tab['key'] == 'packet':
                require(type(tab['savedReadableCount']) is int and 1 <= tab['savedReadableCount'] <= 100, 'detail saved readable count')
    wanted = {f'screens/report-viewer-{kind}-{width}-{phase}.png': (kind, width, phase)
              for kind, phases in (('viewer', ('project', 'registry', 'cycle', 'rating', 'cost', 'detail-title', 'detail-metadata', 'detail-saved-evidence', 'detail-saved-agreement', 'detail-saved-crash', 'detail-packet', 'detail-evidence', 'detail-history')), ('revoked', ('denied',)))
              for width in (1440, 390) for phase in phases}
    require(len(report['images']) == 28 and set(images) == set(wanted) and {v['file'] for v in report['images']} == set(wanted), 'images')
    for image in report['images']:
        data = images[image['file']]
        require(24 <= len(data) <= 4*1024*1024 and digest(data) == image['sha256'], 'image custody')
        require(data[:8] == b'\x89PNG\r\n\x1a\n' and data[12:16] == b'IHDR' and
                int.from_bytes(data[16:20], 'big') == image['width'] and int.from_bytes(data[20:24], 'big') == image['height'] and
                100 <= image['width'] <= image['viewportWidth'] and 80 <= image['height'] <= (900 if image['viewportWidth'] == 390 else 1000) and
                (image['case'], image['viewportWidth'], image['phase']) == wanted[image['file']], 'image geometry')
    return dict(viewerVisits=2, revokedVisits=2, images=28, detailVisits=2, detailTabVisits=6, detailRuntimeControls=2*(len(DETAIL)+1), regionalViews=2, illustrative=1, safety=2, dollars2026=1200000, ownerRetained=True, removedMemberships=1,
                runtimeControls=2*(len(VIEW)+len(DENIED)+2), writeAuthorizationProved=False,
                acceptedHosted=False, acceptanceClaim=False)


def verify(folder, result, app, operator, build, label, read):
    """Use the existing runner callback while the same disposable stack survives."""
    home = Path(__file__).resolve().parent
    folder = Path(folder).resolve()
    require(home.name == 'report' and home.parent.name == 'checks' and re.fullmatch('ci[1-9][0-9]+a1', label), 'layout')
    require(folder in (home/'runs'/label, home.parent.parent/'evidence/report'), 'output path')
    pin = (home/'review-pin.cjs').read_text(encoding='utf-8')
    match = re.fullmatch(r"\s*'use strict';\s*module\.exports = '([a-f0-9]{40})';\s*", pin)
    require(match is not None and match[1] == app == 'f19a07b21d86687a0f82835f6e3ca79e3583d919', 'review pin')
    report = load(folder/'pages/report-viewer.json', 48000)
    source = (home/'report-viewer.cjs').read_bytes()
    require(source == (home.parent.parent/'operator/qa-harness/isolated-rehearsal/report/report-viewer.cjs').read_bytes() and
            (home/'report-viewer.py').read_bytes() == (home.parent.parent/'operator/qa-harness/isolated-rehearsal/report/report-viewer.py').read_bytes(), 'operator source')
    evidence = gather(home, folder, result, app, build, label, read)
    images = {}
    for kind, phases in (('viewer', ('project', 'registry', 'cycle', 'rating', 'cost', 'detail-title', 'detail-metadata', 'detail-saved-evidence', 'detail-saved-agreement', 'detail-saved-crash', 'detail-packet', 'detail-evidence', 'detail-history')), ('revoked', ('denied',))):
        for width in (1440, 390):
            for phase in phases:
                name = f'screens/report-viewer-{kind}-{width}-{phase}.png'
                file = folder/name
                require(not file.is_symlink() and file.resolve() == file and file.resolve().parent == (folder/'screens').resolve() and
                        file.is_file() and 24 <= file.stat().st_size <= 4*1024*1024, 'image file')
                images[name] = file.read_bytes()
    def validate(value, proof=evidence):
        return check(result, value, proof, images, source, home, app, operator, build, label)
    observed = validate(report)
    harmless = copy.deepcopy(report)
    harmless['annotation'] = 'Unrelated annotation.'
    harmless['visits'][0]['detail']['annotation'] = 'Unrelated detail annotation.'
    harmless['visits'][1]['detail']['tabsObserved'][2]['annotation'] = 'Unrelated tab annotation.'
    require(validate(harmless) == observed, 'harmless control')
    mutations = [
        ('policy notices', lambda a: a.update(policyReports=[dict(surface='list',disposition='enforce',directive='script-src',blocked='eval')])),
        ('policy notices', lambda a: a.update(policyReports=[dict(surface='another',disposition='report',directive='script-src',blocked='eval')])),
        ('policy notices', lambda a: a.update(refused=[{}])),
        ('policy notices', lambda a: a['noticeControls'].update(rejected=0)),
        ('pins', lambda v: v['pins'].update(secondOwnerSha256='0'*64)),
        ('restoration', lambda v: v.update(restored=False)),
        ('restoration', lambda v: v.update(removedMemberships=2)),
        ('preservation', lambda v: v.update(protectedSha256='0'*64)),
        ('source custody', lambda v: v.update(sourceSha256='0'*64)),
        ('queue custody', lambda v: v.update(queueObservationsSha256='0'*64)),
        ('fixture identity', lambda v: v['fixture'].update(ownerSha256='0'*64)),
        ('matrix', lambda v: v['visits'].pop()),
        ('runtime controls', lambda v: v['visits'][0].update(controls=0)),
        ('denial navigation', lambda v: v['visits'][3].update(navigation='direct URL')),
        ('image custody', lambda v: v['images'][0].update(sha256='0'*64)),
        ('image geometry', lambda v: v['images'][0].update(width=1)),
    ]
    for index, keys in ((0, VIEW), (2, DENIED)):
        for key in keys:
            mutations.append(('visit '+key, lambda v, i=index, k=key: v['visits'][i].update({k: False})))
    for visit_index in (0, 1):
        for key in DETAIL:
            mutations.append(('detail flags', lambda v, i=visit_index, k=key: v['visits'][i]['detail'].update({k: False})))
        for reason, patch in (
            ('detail runtime controls', lambda d: d.update(controls=0)),
            ('detail entry', lambda d: d['entry'].update(pathSha256='0'*64)),
            ('detail entry', lambda d: d['entry'].update(projectSha256='0'*64)),
            ('detail entry', lambda d: d['entry'].update(fragment='')),
            ('detail entry', lambda d: d['entry'].update(activation='direct URL')),
            ('detail return', lambda d: d.update(returnNavigation='bare catalog breadcrumb')),
            ('detail tabs', lambda d: d['tabsObserved'].reverse()),
        ):
            mutations.append((reason, lambda v, i=visit_index, patch=patch: patch(v['visits'][i]['detail'])))
        mutations.append(('detail saved readable count', lambda v, i=visit_index: v['visits'][i]['detail']['tabsObserved'][0].update(savedReadableCount=0)))
        for tab_index in range(3):
            for key in DETAIL_TAB:
                mutations.append(('detail tab flags', lambda v, i=visit_index, t=tab_index, k=key: v['visits'][i]['detail']['tabsObserved'][t].update({k: False})))
            for reason, patch in (
                ('detail tab identity', lambda t: t.update(pathSha256='0'*64)),
                ('detail tab identity', lambda t: t.update(projectSha256='0'*64)),
                ('detail dom controls', lambda t: t.update(domControlCount=0)),
                ('detail readable count', lambda t: t.update(readableCount=0)),
            ):
                mutations.append((reason, lambda v, i=visit_index, t=tab_index, patch=patch: patch(v['visits'][i]['detail']['tabsObserved'][t])))
    # New screenshot receipts have dedicated custody controls; original image controls remain.
    mutations.extend([
        ('images', lambda v: v['images'].pop()),
        ('image custody', lambda v: next(x for x in v['images'] if x['phase']=='detail-evidence').update(sha256='0'*64)),
        ('image geometry', lambda v: next(x for x in v['images'] if x['phase']=='detail-history').update(width=1)),
    ])
    def rejected(reason, value, proof=evidence):
        try:
            validate(value, proof)
        except ValueError as exc:
            require(str(exc) == 'viewer '+reason, 'targeted control reason')
        else:
            raise ValueError('viewer missed targeted mutation')
    for reason, mutation in mutations:
        changed = copy.deepcopy(report)
        mutation(changed)
        rejected(reason, changed)
    for reason, mutate in (
        ('C owner and revoked viewer', lambda e: e['db']['members'][0].update(role='viewer')),
        ('C owner and revoked viewer', lambda e: e['db']['members'][0].update(user_id=e['actor'])),
        ('C cycle', lambda e: e['db']['cycles'][0].update(workspace_id=e['w'])),
        ('C plan link', lambda e: e['db']['links'][0].update(portfolio_role='constrained')),
        ('C plan link', lambda e: e['db']['links'][0].update(priority_scores={'safety':3})),
        ('C plan link', lambda e: e['db']['links'][0].update(estimated_cost=0)),
        ('C plan link', lambda e: e['db']['links'][0].update(cost_basis_year=2030)),
        ('C plan link', lambda e: e['db']['links'][0].update(project_id=e['p'])),
        ('C report', lambda e: e['db']['reports'][0].update(created_by=e['actor'])),
        ('queue prerequisite', lambda e: e['queue'].update(completed=False)),
        ('owner prerequisite', lambda e: e['owner'].update(restored=False)),
    ):
        changed = copy.deepcopy(evidence)
        mutate(changed)
        rejected(reason, report, changed)
    return dict(observed, independentControls=1+len(mutations)+11, databaseControlPairs=3)
