"""Private regional supplement. SELECT-only verification, called before teardown.

The lead's runner proves its Linux/local-Docker/build boundary first. This file
opens no connections. The existing callback is the sole database read interface.
"""
from pathlib import Path
import collections
import copy
import hashlib
import json
import re
import runpy

APP = 'f133a32f5eabed17820bdad202d07b480af1aab9'
SOURCE_SHA256 = 'e3c473d11ac0e707c11277dd208092ab24ed93aba457254630487ca17fd7ddeb'
HEX = r'[a-f0-9]{64}'
UUID = r'[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}'
FLAGS = ('realNavigation', 'counts', 'cycleIdentity', 'otherCycleExcluded',
         'singleReport', 'queueLink', 'actionLink', 'recordLink', 'roleExplanations', 'noPluralClaims', 'noFalseCurrent', 'textFits',
         'domControls', 'cookieStable', 'shellStable', 'noSelectionWrite',
         'noUnexpectedWrite')
PHASES = ('regional-heading', 'regional-counts', 'linked-cycle',
          'report-heading', 'report-next', 'report-record', 'report-queue', 'report-action', 'report-title')


def need(value, reason):
    if not value:
        raise ValueError('region ' + reason)


def sha(value):
    return hashlib.sha256(value).hexdigest()


def text_hash(value):
    return sha(value.encode('utf-8'))


def quote(value):
    return "'" + str(value).replace("'", "''") + "'"


def regular(file, limit):
    need(file.is_file() and not file.is_symlink() and file.resolve() == file and
         0 < file.stat().st_size <= limit, 'bounded regular file')
    return file.read_bytes()


def load(file, limit=48000):
    return json.loads(regular(file, limit))


def gather(home, folder, result, app, build, label, read, viewer):
    """Recover identities through the existing proof, then observe D/E directly."""
    old = viewer['gather'](home, folder, result, app, build, label, read)
    actor = old['actor']
    find = ("select id from public.workspaces where slug={} and name={}")
    w = read(find.format(quote('report-region-'+label), quote('Reports '+label+' regional fixture')))
    e = read(find.format(quote('report-region-excluded-'+label), quote('Reports '+label+' regional exclusion fixture')))
    need(all(re.fullmatch(UUID, v) for v in (w, e)) and
         len({w, e, old['w'], old['b'], old['qw'], old['c']}) == 6, 'D E workspace identity')
    ids = quote(w) + ',' + quote(e)
    def rows(table, fields, predicate, order='id'):
        pairs = ','.join(quote(k)+','+k for k in fields)
        return (f"(select coalesce(jsonb_agg(jsonb_build_object({pairs}) order by {order}), '[]'::jsonb) "
                f'from public.{table} where {predicate})')
    pred = f'workspace_id in ({ids})'
    data = [
        ('workspaces', rows('workspaces', ('id', 'name', 'slug'), f'id in ({ids})')),
        ('members', rows('workspace_members', ('workspace_id', 'user_id', 'role'), pred, 'workspace_id,user_id')),
        ('projects', rows('projects', ('id', 'workspace_id', 'created_by', 'name', 'summary'), pred)),
        ('reports', rows('reports', ('id', 'workspace_id', 'project_id', 'created_by', 'title', 'report_type', 'status',
                                    'generated_at', 'latest_artifact_url', 'latest_artifact_kind', 'metadata_json'), pred)),
        ('cycles', rows('rtp_cycles', ('id', 'workspace_id', 'created_by', 'title', 'status', 'geography_label',
                                     'horizon_start_year', 'horizon_end_year'), pred)),
        ('links', rows('project_rtp_cycle_links', ('id', 'workspace_id', 'project_id', 'rtp_cycle_id', 'created_by',
                                                'portfolio_role', 'priority_rationale'), pred)),
    ]
    for table in ('report_artifacts', 'report_sections', 'report_runs'):
        data.append((table, f'(select count(*) from public.{table} where report_id in '
                            f'(select id from public.reports where {pred}))'))
    data.append(('decisions', f'(select count(*) from public.stage_gate_decisions where {pred})'))
    db = json.loads(read('select jsonb_build_object(' + ','.join(quote(k)+','+v for k,v in data) + ')::text'))
    existing = [old[k] for k in ('w', 'b', 'qw', 'c')]
    need(read('select id from public.workspaces order by id') == '\n'.join(sorted(existing+[w,e])), 'workspace roster')
    actor_sql = (f'select user_id from public.workspace_members where workspace_id={quote(w)} '
                 f"and user_id={quote(actor)} and role='owner'")
    need(read(actor_sql) == actor and read(actor_sql+' and true') == actor and
         read(actor_sql.replace("role='owner'", "role='viewer'")) == '', 'D owner controls')
    protected_sql = viewer['signature'](old['tables'], existing, [actor, old['second']])
    preserved = read(protected_sql)
    need(re.fullmatch(HEX, preserved) and read(protected_sql+' where true') == preserved and
         read(protected_sql.replace("'hex'", "'base64'")) != preserved, 'signature controls')
    immutable = read(viewer['signature'](old['tables'], [w,e], [actor,old['second']]))
    need(re.fullmatch(HEX, immutable), 'fixture signature')
    need(read('select count(*) from public.rtp_cycles') == '3' and
         read('select count(*) from public.project_rtp_cycle_links') == '2', 'regional global scope')
    return dict(old=old, w=w, e=e, db=db, preserved=preserved, immutable=immutable)


def check(report, proof, result, images, source, app, operator, build, label):
    old, db = proof['old'], proof['db']
    expected_pins = dict(app=app, operator=operator, buildId=build, label=label,
                         projectSha256=text_hash(old['p']), workspaceSha256=text_hash(old['w']),
                         actorSha256=text_hash(old['actor']))
    need(report['pins'] == expected_pins, 'pins')
    need(report['schema'] == 'private.report-region.v1' and report['acceptanceClaim'] is False and
         report['status'] == 'observations-recorded' and report['stage'] == 'checked', 'completion')
    need(report['sourceSha256'] == SOURCE_SHA256 == sha(source.decode('utf-8').replace('\r\n','\n').replace('\r','\n').encode()), 'source digest')
    need(report['viewerSha256'] == proof['viewer_sha'], 'viewer custody')
    need(report['existingSha256'] == proof['preserved'] and report['fixture']['immutableSha256'] == proof['immutable'], 'preservation')
    need(report['fixtureChoice'] == 'fresh-D-and-E-preserves-viewer-B-signature', 'fixture choice')
    need(report['restored'] is True and report['preserved'] is True and report['switches'] == 4 and
         report['selectionPosts'] == report['activeCookieWrites'] == 4 and
         all(type(report[k]) is int and report[k] == 0 for k in ('unexpectedWrites','consoleErrors','httpErrors','requestFailures')),
         'restoration')
    need(report['noticeControls'] == dict(allowed=5,rejected=21) and 'refused' not in report and
         isinstance(report['policyReports'],list) and len(report['policyReports'])<=48 and
         all(n == dict(surface=n['surface'], disposition='report', directive='script-src', blocked='eval') and
             n['surface'] in ('project','list','reports') for n in report['policyReports']), 'notices')
    need(len(report['blind']) == 5 and all(isinstance(v,str) and 25 <= len(v) <= 700 for v in report['blind']), 'limits')
    w,e,actor = proof['w'],proof['e'],old['actor']
    need(len(db['workspaces']) == len(db['members']) == len(db['cycles']) == 2 and
         len(db['projects']) == len(db['reports']) == len(db['links']) == 1 and
         all(db[k] == 0 for k in ('report_artifacts','report_sections','report_runs','decisions')), 'fixture cardinality')
    need(sorted(db['workspaces'],key=lambda v:v['id']) == sorted([
        dict(id=w,name='Reports '+label+' regional fixture',slug='report-region-'+label),
        dict(id=e,name='Reports '+label+' regional exclusion fixture',slug='report-region-excluded-'+label)],key=lambda v:v['id']), 'workspace names')
    need(db['members'] == sorted([dict(workspace_id=i,user_id=actor,role='owner') for i in (w,e)],key=lambda v:v['workspace_id']), 'owner membership')
    project,row,link = db['projects'][0],db['reports'][0],db['links'][0]
    name='Synthetic regional '+label+' project'
    need(re.fullmatch(UUID,project['id']) and project == dict(id=project['id'],workspace_id=w,created_by=actor,name=name,
          summary='Disposable regional fixture. No agency, funding or scientific claim.'), 'project scope')
    need(re.fullmatch(UUID,row['id']) and row == dict(id=row['id'],workspace_id=w,project_id=project['id'],created_by=actor,
         title=name+' report',report_type='project_status',status='draft',generated_at=None,latest_artifact_url=None,
         latest_artifact_kind=None,metadata_json={'syntheticReportRegion':label}), 'missing packet report')
    cycles={v['workspace_id']:v for v in db['cycles']}
    need(set(cycles) == {w,e}, 'cycle scope')
    for key,title,geog,start,end in ((w,'Synthetic regional '+label+' linked cycle','Synthetic regional geography',2030,2050),
                                     (e,'Synthetic regional '+label+' other workspace cycle','Synthetic exclusion geography',2031,2051)):
        c=cycles[key]
        need(re.fullmatch(UUID,c['id']) and c == dict(id=c['id'],workspace_id=key,created_by=actor,title=title,status='draft',
             geography_label=geog,horizon_start_year=start,horizon_end_year=end), 'cycle identity')
    need(re.fullmatch(UUID,link['id']) and link == dict(id=link['id'],workspace_id=w,project_id=project['id'],rtp_cycle_id=cycles[w]['id'],
         created_by=actor,portfolio_role='candidate',priority_rationale='Synthetic candidate for regional review.'), 'link scope')
    fixture_ids=dict(w=w,p=project['id'],r=row['id'],c=cycles[w]['id'],l=link['id'],e=e,ec=cycles[e]['id'])
    need(report['fixture'] == dict({k+'Sha256':text_hash(v) for k,v in fixture_ids.items()},immutableSha256=proof['immutable']) and
         len(set(fixture_ids.values())) == 7, 'fixture hashes')
    need([v['width'] for v in report['visits']] == [1440,390], 'matrix')
    for visit in report['visits']:
        for flag in FLAGS:
            need(visit.get(flag) is True, 'visit '+flag)
        need(visit.get('controls') == len(FLAGS)+1 and type(visit.get('keyTexts')) is int and 10 <= visit['keyTexts'] <= 200, 'visit controls')
    wanted={f'screens/report-region-{width}-{phase}.png':(width,phase) for width in (1440,390) for phase in PHASES}
    need(len(report['images']) == 18 and set(images) == {v['file'] for v in report['images']} == set(wanted), 'images')
    for image in report['images']:
        data=images[image['file']]
        need(24 <= len(data) <= 4*1024*1024 and sha(data) == image['sha256'], 'image custody')
        width,phase=wanted[image['file']]
        need(data[:8] == b'\x89PNG\r\n\x1a\n' and data[12:16] == b'IHDR' and
             int.from_bytes(data[16:20],'big') == image['width'] and int.from_bytes(data[20:24],'big') == image['height'] and
             image['viewportWidth'] == width and image['phase'] == phase and 100 <= image['width'] <= width and
             80 <= image['height'] <= (900 if width == 390 else 1000), 'image geometry')
    need(result.get('completed') is True and result.get('acceptanceClaim') is False and
         all(result[k] == [] for k in ('blockedRequests','httpErrors','findings')) and
         not any(c['kind'] in ('error','pageerror') for c in result['console']), 'browser findings')
    steps=collections.Counter(v['step'] for v in result['steps'] if v['status']=='passed')
    need(all(steps[k] == 1 for k in ('report-region-seed','report-region-1440','report-region-390','health-end')), 'steps')
    return dict(ownerVisits=2,linkedCycles=1,candidate=1,constrained=0,illustrative=0,images=18,
                originalRecordsPreserved=True,acceptedHosted=False,acceptanceClaim=False)


def verify(folder, result, app, operator, build, label, read):
    """Run after the retained owner/viewer verifiers, with the disposable stack alive."""
    home=Path(__file__).resolve().parent
    folder=Path(folder).resolve()
    need(home.name=='report' and home.parent.name=='checks' and
         folder in (home/'runs'/label,home.parent.parent/'evidence/report'), 'layout')
    need(app==APP and re.fullmatch('[a-f0-9]{40}',operator) and operator!=app and
         re.fullmatch('[A-Za-z0-9_-]{1,150}',build) and re.fullmatch('ci[1-9][0-9]+a1',label) and callable(read), 'caller pins')
    pin=(home/'review-pin.cjs').read_text(encoding='utf-8')
    match=re.fullmatch(r"\s*'use strict';\s*module\.exports = '([a-f0-9]{40})';\s*",pin)
    need(match is not None and match[1]==app, 'review pin')
    env=result['environment']
    need(env['commit']==app and env['buildId']==build and env['actualMigrationCount']==461 and
         env['actualMigrationLatest']=='20261215000200' and env['appOrigin']=='http://localhost:3590' and
         env['stackApiOrigin']=='http://127.0.0.1:58591' and env['stackProjectId']=='award1212', 'environment')
    for name in ('report-region.cjs','report-region.py'):
        payload=regular(home/name,256000)
        need(payload==regular(home.parent.parent/'operator/qa-harness/isolated-rehearsal/report'/name,256000) and
             result['sourcePins'].get(str(home/name))==sha(payload), 'operator source')
    # Preserve every existing viewer assertion. This also checks queue, owner, build and caller identity.
    viewer=runpy.run_path(str(home/'report-viewer.py'))
    viewer['verify'](folder,result,app,operator,build,label,read)
    def select(sql):
        need(sql.lstrip().lower().startswith('select ') and ';' not in sql, 'SELECT callback')
        return read(sql)
    proof=gather(home,folder,result,app,build,label,select,viewer)
    proof['viewer_sha']=sha(regular(folder/'pages/report-viewer.json',48000))
    report=load(folder/'pages/report-region.json')
    images={}
    for width in (1440,390):
        for phase in PHASES:
            name=f'screens/report-region-{width}-{phase}.png'
            images[name]=regular(folder/name,4*1024*1024)
    source=regular(home/'report-region.cjs',256000)
    validate=lambda value,evidence=proof: check(value,evidence,result,images,source,app,operator,build,label)
    observed=validate(report)
    harmless=copy.deepcopy(report)
    harmless['annotation']='Harmless annotation.'
    need(validate(harmless)==observed, 'harmless control')
    mutations=[('pins',lambda v:v['pins'].update(actorSha256='0'*64)),
               ('completion',lambda v:v.update(status='failed')),
               ('source digest',lambda v:v.update(sourceSha256='0'*64)),
               ('viewer custody',lambda v:v.update(viewerSha256='0'*64)),
               ('preservation',lambda v:v.update(existingSha256='0'*64)),
               ('restoration',lambda v:v.update(unexpectedWrites=1)),
               ('restoration',lambda v:v.update(restored=False)),
               ('notices',lambda v:v.update(refused=[{}])),
               ('fixture hashes',lambda v:v['fixture'].update(cSha256='0'*64)),
               ('matrix',lambda v:v['visits'].pop()),
               ('image custody',lambda v:v['images'][0].update(sha256='0'*64)),
               ('image geometry',lambda v:v['images'][0].update(width=1))]
    for i in (0,1):
        for flag in FLAGS:
            mutations.append(('visit '+flag,lambda v,i=i,k=flag:v['visits'][i].update({k:False})))
    def rejected(reason,value,evidence=proof):
        try:
            validate(value,evidence)
        except ValueError as exc:
            need(str(exc)=='region '+reason, 'targeted reason')
        else:
            raise ValueError('region missed targeted mutation')
    for reason,mutate in mutations:
        value=copy.deepcopy(report)
        mutate(value)
        rejected(reason,value)
    db_mutations=[('owner membership',lambda e:e['db']['members'][0].update(role='viewer')),
                  ('project scope',lambda e:e['db']['projects'][0].update(workspace_id=e['e'])),
                  ('missing packet report',lambda e:e['db']['reports'][0].update(generated_at='2030-01-01')),
                  ('cycle identity',lambda e:e['db']['cycles'][0].update(title='Wrong cycle')),
                  ('link scope',lambda e:e['db']['links'][0].update(portfolio_role='constrained'))]
    for reason,mutate in db_mutations:
        evidence=copy.deepcopy(proof)
        mutate(evidence)
        rejected(reason,report,evidence)
    return dict(observed,independentControls=1+len(mutations)+len(db_mutations),databaseControlPairs=2,
                executionClaim=False)
