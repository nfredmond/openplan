"""Cross-check private test records against the live synthetic database.

read(sql) must already be restricted to the pinned disposable Docker database.
This module neither opens a connection nor starts a process. No main entry point.
"""
from pathlib import Path
import collections
import copy
import hashlib
import json
import re

APP = '3edf2deee4751ae0ea17a1bf01a789357e999208'
SOURCE_SHA256 = '952579b5576c083d0366cc8b33bba186621cc6bbbbf20772f5c1b8e8bbed9845'
UUID = r'[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}'
FLAGS = ('projectLink', 'scope', 'onlyTarget', 'unrelatedAbsent', 'ownerCreator',
         'selectedProject', 'onlyProjectOption', 'cookieStable', 'shellStable',
         'noSelectionWrite', 'noUnexpectedWrite', 'noOverflow', 'fullName', 'described', 'nameFits', 'nameControls')


def require(value, reason):
    if not value:
        raise ValueError('workspaces ' + reason)


def sha(value):
    return hashlib.sha256(value).hexdigest()


def literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def original_sql(project, workspace, actor):
    """Independently assemble the original-state signature, without raw row output."""
    def rows(table, where, order):
        return (f"(select coalesce(jsonb_agg(to_jsonb(t) order by {order}), '[]'::jsonb) "
                f"from {table} t where {where})")
    reports = f'select id from public.reports where workspace_id={literal(workspace)}'
    parts = [
        ('workspace', rows('public.workspaces', f'id={literal(workspace)}', 'id')),
        ('members', rows('public.workspace_members', f'workspace_id={literal(workspace)}', 'user_id')),
        ('project', rows('public.projects', f'id={literal(project)}', 'id')),
        ('decisions', rows('public.stage_gate_decisions', f'workspace_id={literal(workspace)}', 'id')),
        ('reports', rows('public.reports', f'workspace_id={literal(workspace)}', 'id')),
    ]
    for table in ('report_artifacts', 'report_sections', 'report_runs'):
        parts.append((table, rows('public.' + table, f'report_id in ({reports})', 'id')))
    parts.append(('actor', "(select jsonb_build_object('id',id,'email',email,'confirmed',email_confirmed_at,"
                  f"'created',created_at,'updated',updated_at) from auth.users where id={literal(actor)})"))
    content = ','.join(literal(key) + ',' + value for key, value in parts)
    return "select encode(sha256(convert_to(jsonb_build_object(" + content + ")::text,'UTF8')),'hex')"


def gather(folder, result, label, read):
    """Live SQL reads only. The caller owns Linux/Docker/source/build preflight."""
    p, w, r = (result['synthetic'][key] for key in ('projectId', 'workspaceId', 'reportId'))
    require(all(re.fullmatch(UUID, item) for item in (p, w, r)) and len({p, w, r}) == 3, 'original identifiers')
    hist = json.loads((folder / 'pages/review-history.json').read_bytes())
    require(hist.get('complete') is True and hist.get('stage') == 'checked' and
            hist.get('db', {}).get('count') == 201 and hist.get('db', {}).get('verifiedOwner') is True, 'history prerequisite')
    gate = hist['db']['gate']
    require(gate in ('G02_AGREEMENTS_PROCUREMENT_CIVIL_RIGHTS', 'agreement-pe-authorization'), 'gate')
    project_name = 'Synthetic report standing ' + label + ' demonstration project'
    workspace_name = 'Reports ' + label + ' synthetic demonstration workspace'
    title = 'Synthetic report standing ' + label
    identity = f"""select u.id from auth.users u
      join public.workspace_members m on m.user_id=u.id and m.workspace_id={literal(w)}
      join public.workspaces w on w.id=m.workspace_id
      join public.projects p on p.workspace_id=w.id and p.created_by=u.id
      join public.reports r on r.project_id=p.id and r.workspace_id=w.id and r.created_by=u.id
      join public.stage_gate_decisions d on d.project_id=p.id and d.workspace_id=w.id and d.decided_by=u.id
      where p.id={literal(p)} and r.id={literal(r)} and m.role='owner'
      and p.name={literal(project_name)} and w.name={literal(workspace_name)} and r.title={literal(title)}
      and u.email_confirmed_at is not null and u.email ~ '^report-[a-f0-9]{{24}}@openplan[.]test$'
      and d.gate_id={literal(gate)} and d.decision='HOLD' and d.rationale='Traffic count source needs review.'
      and d.template_id=w.stage_gate_template_id
      and encode(sha256(convert_to(d.id::text,'UTF8')),'hex')={literal(hist['db']['holdSha256'])}
      and encode(sha256(convert_to(u.id::text,'UTF8')),'hex')={literal(hist['db']['actorSha256'])}
      and (select count(*) from public.projects where workspace_id=w.id)=1
      and (select count(*) from public.reports where workspace_id=w.id)=1
      and (select count(*) from public.workspace_members where workspace_id=w.id)=1
      and (select count(*) from public.stage_gate_decisions where workspace_id=w.id and project_id=p.id)=201"""
    actor = read(identity)
    require(re.fullmatch(UUID, actor) and sha(actor.encode()) == hist['db']['actorSha256'], 'original owner')
    require(read(identity + ' and true') == actor and
            read(identity.replace("m.role='owner'", "m.role='viewer'")) == '', 'database identity controls')
    slug = 'report-workspaces-' + label
    name = 'Reports ' + label + ' cross-workspace fixture'
    ws = f'select id from public.workspaces where slug={literal(slug)} or name={literal(name)}'
    project_ids = f'select id from public.projects where workspace_id in ({ws})'
    report_ids = f'select id from public.reports where workspace_id in ({ws})'
    def table(name, fields, predicate, order='id'):
        return ("(select coalesce(jsonb_agg(jsonb_build_object(" +
                ','.join(literal(k) + ',' + k for k in fields) + f") order by {order}), '[]'::jsonb) "
                f'from public.{name} where {predicate})')
    data = [
        ('workspaces', table('workspaces', ('id', 'name', 'slug'), f'id in ({ws})')),
        ('members', table('workspace_members', ('workspace_id', 'user_id', 'role'), f'workspace_id in ({ws})', 'user_id')),
        ('projects', table('projects', ('id', 'workspace_id', 'name', 'created_by'), f'id in ({project_ids})')),
        ('reports', table('reports', ('id', 'workspace_id', 'project_id', 'created_by', 'title', 'report_type',
                                    'status', 'generated_at', 'latest_artifact_url', 'latest_artifact_kind', 'metadata_json'), f'id in ({report_ids})')),
        ('older', f'(select bool_and(f.created_at<o.created_at) from public.workspaces f cross join public.workspaces o where f.id in ({ws}) and o.id={literal(w)})'),
    ]
    for child in ('report_artifacts', 'report_sections', 'report_runs'):
        data.append((child, f'(select count(*) from public.{child} where report_id in ({report_ids}))'))
    sql = 'select jsonb_build_object(' + ','.join(literal(k) + ',' + v for k, v in data) + ')::text'
    db = json.loads(read(sql))
    signature = read(original_sql(p, w, actor))
    require(re.fullmatch('[a-f0-9]{64}', signature), 'original signature')
    require(read(original_sql(p, w, actor) + ' where true') == signature and
            read(original_sql(p, w, actor).replace("'hex'", "'base64'")) != signature, 'database signature controls')
    return dict(p=p, w=w, r=r, actor=actor, db=db, originalSha256=signature,
                workspaceName=name, slug=slug, actorSha256=hist['db']['actorSha256'])


def check(folder, result, app, operator, build, label, report, evidence, image_bytes, source):
    require(app == APP and re.fullmatch('[a-f0-9]{40}', operator) and operator != app and
            re.fullmatch('[A-Za-z0-9_-]{1,150}', build) and re.fullmatch('ci[1-9][0-9]+a1', label), 'run pins')
    env = result['environment']
    require(env['commit'] == app and env['buildId'] == build and env['appOrigin'] == 'http://localhost:3590' and
            env['stackApiOrigin'] == 'http://127.0.0.1:58591' and env['mailpitOrigin'] == 'http://127.0.0.1:58594' and
            env['stackProjectId'] == 'award1212' and env['actualMigrationCount'] == 461 and
            env['actualMigrationLatest'] == '20261215000200' and env['productionMode'] == 'next-start', 'environment')
    e = evidence
    pins = dict(app=app, operator=operator, buildId=build, label=label, projectSha256=sha(e['p'].encode()),
                workspaceSha256=sha(e['w'].encode()), actorSha256=e['actorSha256'])
    require(report['pins'] == pins, 'source pins')
    require(report['schema'] == 'private.report-workspaces.v1' and report['acceptanceClaim'] is False and
            report['status'] == 'observations-recorded' and report['stage'] == 'checked' and result.get('completed') is True, 'completion')
    notices = report['policyReports']
    require(isinstance(notices, list) and len(notices)<=48 and 'refused' not in report and
            report['noticeControls']==dict(allowed=5,rejected=21) and
            all(isinstance(n,dict) and n.get('surface') in ('project','list','reports') and
                n==dict(surface=n['surface'],disposition='report',directive='script-src',blocked='eval') for n in notices), 'policy notices')
    require(report['restored'] is True and report['originalPreserved'] is True and report['unexpectedWrites'] == 0 and
            type(report['initialExplicitSelection']) is bool and type(report['switches']) is int and
            report['switches'] == 6 and
            report['selectionPosts'] == report['activeCookieWrites'] == report['switches'], 'restoration')
    require(report['originalSha256'] == e['originalSha256'], 'original preserved')
    normalized = source.decode('utf-8').replace('\r\n', '\n').replace('\r', '\n').encode('utf-8')
    source_path = str(folder.parent.parent / 'report-workspaces.cjs')
    require(report['sourceSha256'] == SOURCE_SHA256 == sha(normalized) and
            result['sourcePins'].get(source_path) == sha(source), 'supplement source')
    passed = collections.Counter(s['step'] for s in result['steps'] if s['status'] == 'passed')
    steps = ['report-workspaces-seed', 'review-print-hold', 'health-end'] + [
        f'report-workspaces-{kind}-{width}' for kind in ('original', 'fixture') for width in (1440, 390)]
    require(all(passed[s] == 1 for s in steps), 'steps')
    require(result['blockedRequests'] == [] and result['httpErrors'] == [] and
            not any(c['kind'] in ('error', 'pageerror') for c in result['console']), 'browser findings')
    db = e['db']
    require(len(db['workspaces']) == len(db['members']) == 1 and len(db['projects']) == len(db['reports']) == 2 and
            db['older'] is True and all(db[t] == 0 for t in ('report_artifacts', 'report_sections', 'report_runs')), 'fixture rows')
    workspace, member = db['workspaces'][0], db['members'][0]
    fw = workspace['id']
    require(re.fullmatch(UUID, fw) and fw != e['w'] and workspace['name'] == e['workspaceName'] and
            workspace['slug'] == e['slug'] and member == dict(workspace_id=fw, user_id=e['actor'], role='owner'), 'fixture role')
    names = {'Synthetic scoped ' + label + ' ' + suffix: suffix for suffix in ('target', 'unrelated')}
    require({p['name'] for p in db['projects']} == set(names) and all(
        p['workspace_id'] == fw and p['created_by'] == e['actor'] and re.fullmatch(UUID, p['id']) for p in db['projects']), 'fixture projects')
    projects = {names[p['name']]: p for p in db['projects']}
    reports = {}
    for kind, project in projects.items():
        matches = [r for r in db['reports'] if r['project_id'] == project['id']]
        require(len(matches) == 1, 'fixture report project')
        row = matches[0]
        require(row['workspace_id'] == fw and row['created_by'] == e['actor'] and re.fullmatch(UUID, row['id']) and
                row['title'] == project['name'] + ' report' and row['report_type'] == 'project_status' and row['status'] == 'draft' and
                all(row[k] is None for k in ('generated_at', 'latest_artifact_url', 'latest_artifact_kind')) and
                row['metadata_json'] == {'syntheticReportWorkspaces': label}, 'fixture report')
        reports[kind] = row
    identifiers = [e['p'], e['w'], e['r'], e['actor'], fw, projects['target']['id'], projects['unrelated']['id'], reports['target']['id'], reports['unrelated']['id']]
    require(len(set(identifiers)) == 9, 'distinct fixture')
    expected_fixture = dict(workspaceSha256=sha(fw.encode()), projectSha256=sha(projects['target']['id'].encode()),
        unrelatedProjectSha256=sha(projects['unrelated']['id'].encode()), reportSha256=sha(reports['target']['id'].encode()),
        unrelatedReportSha256=sha(reports['unrelated']['id'].encode()), workspaces=1, projects=2, reports=2, role='owner')
    require(report['fixture'] == expected_fixture, 'fixture identity')
    require(report['skipped'] == ['viewer-in-target-owner-in-active', 'revoked-membership'] and
            len(report['blind']) == 5 and all(isinstance(t, str) and 20 <= len(t) <= 700 for t in report['blind']), 'blind categories')
    visits = report['visits']
    require([(v['case'], v['width']) for v in visits] == [(k, w) for k in ('original', 'fixture') for w in (1440, 390)], 'matrix')
    for key in FLAGS:
        require(all(v.get(key) is True for v in visits), 'visit ' + key)
    for v in visits:
        facts=v['nameRead']
        require(all(facts[k] is True for k in ('fullName','described','nameFits','harmless','partial','untagged','clip','restored'))
                and 1<=facts['fragments']<=8 and (v['width']!=390 or v['case']!='original' or facts['fragments']>=2), 'selected name')
    require(all(v['controls'] == len(FLAGS) + 1 for v in visits), 'runtime controls')
    wanted = {f'screens/report-workspaces-{kind}-{width}-{phase}.png': (kind, width, phase)
              for kind in ('original', 'fixture') for width in (1440, 390) for phase in ('project', 'registry', 'creator')}
    images = report['images']
    require(len(images) == 12 and {i['file'] for i in images} == set(wanted) and set(image_bytes) == set(wanted), 'images')
    for row in images:
        data = image_bytes[row['file']]
        require(24 <= len(data) <= 4 * 1024 * 1024 and sha(data) == row['sha256'], 'image custody')
        require(data[:8] == b'\x89PNG\r\n\x1a\n' and data[12:16] == b'IHDR' and
                int.from_bytes(data[16:20], 'big') == row['width'] and int.from_bytes(data[20:24], 'big') == row['height'] and
                100 <= row['width'] <= row['viewportWidth'] and 80 <= row['height'] <= (900 if row['viewportWidth'] == 390 else 1000) and
                (row['case'], row['viewportWidth'], row['phase']) == wanted[row['file']], 'image viewport')
    return dict(visits=4, images=12, runtimeControls=4 * (len(FLAGS) + 1), nameControls=16,
                viewerProved=False, revocationProved=False, acceptedHosted=False, acceptanceClaim=False)


def verify(folder, result, app, operator, build, label, read):
    """Invoke after existing validation, while this same disposable stack survives."""
    folder = Path(folder).resolve()
    require(re.fullmatch('ci[1-9][0-9]+a1', label) and folder.name == label and folder.parent.name == 'runs' and
            folder.parent.parent.name == 'report', 'folder')
    file = folder / 'pages/report-workspaces.json'
    require(0 < file.stat().st_size <= 48000, 'report bytes')
    report = json.loads(file.read_bytes())
    # Check path catalog before reading files; never follow paths from evidence.
    wanted = [f'screens/report-workspaces-{k}-{w}-{phase}.png' for k in ('original', 'fixture')
              for w in (1440, 390) for phase in ('project', 'registry', 'creator')]
    images = {}
    for name in wanted:
        p = folder / name
        require(p.resolve().parent == (folder / 'screens').resolve() and p.is_file() and
                24 <= p.stat().st_size <= 4 * 1024 * 1024, 'bounded image file')
        images[name] = p.read_bytes()
    source = (folder.parent.parent / 'report-workspaces.cjs').read_bytes()
    evidence = gather(folder, result, label, read)
    def validate(value, proof=evidence, payload=images):
        return check(folder, result, app, operator, build, label, value, proof, payload, source)
    observed = validate(report)
    harmless = copy.deepcopy(report)
    harmless['annotation'] = 'Unrelated reviewer annotation.'
    require(validate(harmless) == observed, 'harmless control')
    mutations = [
        ('policy notices', lambda a: a.update(policyReports=[dict(surface='list',disposition='enforce',directive='script-src',blocked='eval')])),
        ('policy notices', lambda a: a.update(policyReports=[dict(surface='another',disposition='report',directive='script-src',blocked='eval')])),
        ('policy notices', lambda a: a.update(refused=[{}])),
        ('policy notices', lambda a: a['noticeControls'].update(rejected=0)),
        ('source pins', lambda a: a['pins'].update(buildId='different-build')),
        ('restoration', lambda a: a.update(restored=False)),
        ('original preserved', lambda a: a.update(originalSha256='0' * 64)),
        ('supplement source', lambda a: a.update(sourceSha256='0' * 64)),
        ('fixture identity', lambda a: a['fixture'].update(role='viewer')),
        ('matrix', lambda a: a['visits'].pop()),
        ('selected name', lambda a: a['visits'][0]['nameRead'].update(fragments=0)),
        ('selected name', lambda a: a['visits'][1]['nameRead'].update(fragments=1)),
        ('selected name', lambda a: a['visits'][2]['nameRead'].update(described=False)),
        ('selected name', lambda a: a['visits'][3]['nameRead'].update(clip=False)),
        ('runtime controls', lambda a: a['visits'][0].update(controls=0)),
        ('image custody', lambda a: a['images'][0].update(sha256='0' * 64)),
        ('image viewport', lambda a: a['images'][0].update(width=1)),
    ]
    for key in FLAGS:
        mutations.append(('visit ' + key, lambda a, key=key: a['visits'][0].update({key: False})))
    def rejected(name, value, proof=evidence):
        try:
            validate(value, proof)
        except ValueError as exc:
            require(str(exc) == 'workspaces ' + name, 'targeted control reason')
        else:
            raise ValueError('workspaces missed mutation')
    for name, mutate in mutations:
        changed = copy.deepcopy(report)
        mutate(changed)
        rejected(name, changed)
    changed_evidence = copy.deepcopy(evidence)
    changed_evidence['db']['members'][0]['role'] = 'viewer'
    rejected('fixture role', report, changed_evidence)
    changed_evidence = copy.deepcopy(evidence)
    changed_evidence['db']['reports'][0]['project_id'] = evidence['p']
    rejected('fixture report project', report, changed_evidence)
    return dict(observed, independentControls=1 + len(mutations) + 2, databaseControlPairs=2)
