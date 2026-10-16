"""Focused amendment controls, zero native clients, SQL execution or sockets."""
import ast
import copy
import json
import os
from pathlib import Path
import subprocess
import sys
import time
from types import SimpleNamespace
import r4_core as core
import r4_sources as sources
import r4_services as services
import r4_controller as controller
from r4_prepare import derived_inputs, migration_sql
from pure_manager import child_transport
import pure_manager

RESULTS = []


def rejected(name, fn, reason):
    try: fn()
    except RuntimeError as error:
        assert str(error) == reason,(name,str(error),reason)
        RESULTS.append({'control':name,'result':'REFUSED','reason':reason})
    else: raise AssertionError('named fault survived: '+name)


def mutant(module, old, new):
    text = Path(module.__file__).read_text()
    assert old in text
    namespace = {'__name__':'pure_amendment_mutant','__file__':module.__file__}
    exec(compile(text.replace(old,new),'<amendment mutation>','exec'),namespace)
    return namespace


def expect_failure(name, fn, fragment):
    try: fn()
    except AssertionError as error:
        assert fragment in str(error),(name,str(error))
        RESULTS.append({'control':name,'result':'NAMED_ASSERTION_FAILURE','failure':str(error)})
    else: raise AssertionError('test failed to detect mutation: '+name)


def source_controls(profile,files):
    core.source_gate(profile)
    harmless = profile|{'comment':'harmless source-binding annotation'}
    core.source_gate(harmless)
    RESULTS.append({'control':'harmless binding annotation','result':'SURVIVED'})
    for key in ['completeOfficialTree','authStorageIncluded','defaultEntrypointBootstrapsAll']:
        rejected('completeness flag '+key,lambda key=key:core.source_gate(profile|{key:True}),
                 'completeness boolean is not a source seal')
    rejected('HTTP r1 or wrong r2',lambda:core.source_gate(profile|{'httpR2':{}}),'corrected HTTP r2 binding differs')
    rejected('wrong fixture claim',lambda:core.source_gate(profile|{'construction':'official-binary-parity'}),'custom reference fixture declaration absent')
    rejected('dropped source seal',lambda:core.source_gate(profile|{'files':{}}),'mechanical source hash set differs')
    bad = copy.deepcopy(profile);bad['auth']['migrations'].pop()
    rejected('missing Auth source',lambda:core.source_gate(bad),'service source count differs')
    assert len(profile['auth']['migrations']) == 70 and len(profile['storage']) == 61
    assert len(profile['popModule']['moduleH1']) and profile['popRevision']==sources.POP_REV
    row = profile['auth']['migrations'][0]
    raw = files['auth/original/'+row['file']]
    assert core.sha(sources.render(raw)) == row['renderedSha256']
    namespace = {'__name__':'harmless_source_copy','__file__':sources.__file__}
    exec(compile('# harmless Python comment\n'+Path(sources.__file__).read_text(),'<harmless source>','exec'),namespace)
    assert namespace['render'](raw) == sources.render(raw)
    RESULTS.append({'control':'harmless implementation comment','result':'SURVIVED'})
    altered = mutant(sources,"ACTION.sub('auth',raw.decode())","ACTION.sub('public',raw.decode())")
    def check_render(): assert core.sha(altered['render'](raw)) == row['renderedSha256'],'rendered Auth hash differs'
    expect_failure('wrong Namespace implementation',check_render,'rendered Auth hash differs')
    altered = mutant(sources,"not in effective","not in text")
    marked = b'-- postgres-migrations ignore\n-- postgres-migrations disable-transaction\nSELECT 42;'
    assert sources.storage_effective(marked) == ('SELECT 1;',True,True)
    def check_ignore(): assert altered['storage_effective'](marked) == ('SELECT 1;',True,True),'ignore must precede transaction marker'
    expect_failure('original marker used before ignore',check_ignore,'ignore must precede transaction marker')
    altered = mutant(core,"require(not any(k in profile for k in ['completeOfficialTree','authStorageIncluded','defaultEntrypointBootstrapsAll']),",
                     "require(True,")
    expect_failure('removed completeness-bool refusal',lambda:rejected('mutant completeness',
        lambda:altered['source_gate'](profile|{'defaultEntrypointBootstrapsAll':True}),
        'completeness boolean is not a source seal'),'named fault survived')


def history_controls(profile):
    initial = sorted(profile['auth']['initialStaticPGVersions'])
    all_versions = profile['auth']['expectedInstalledVersionsConditionalOnSuccess']
    services.auth_history(initial,profile)
    services.auth_history(all_versions,profile,True)
    assert '00' in services.auth_history(all_versions,profile)
    rejected('integer zero loses exact Auth version',lambda:services.auth_history([0,*initial],profile),'Auth versions must remain strings')
    rejected('string zero normalization',lambda:services.auth_history(sorted(['0',*initial]),profile),'Auth seven seeds or allowed exact versions differ')
    rejected('lost PG seed',lambda:services.auth_history(initial[:-1],profile),'Auth seven seeds or allowed exact versions differ')
    rejected('premature conditional77',lambda:services.auth_history(initial,profile,True),'conditional Auth77 native success absent')
    rejected('max-version shortcut is not all rows',lambda:services.auth_history([all_versions[-1]],profile),'Auth seven seeds or allowed exact versions differ')
    # Exact existing version membership, not a latest-version comparison.
    existing = services.auth_history(sorted([*initial,profile['auth']['migrations'][-1]['version']]),profile)
    assert profile['auth']['migrations'][0]['version'] not in existing
    assert profile['auth']['migrations'][-1]['version'] in existing
    rows = [{'id':r['id'],'name':r['name'],'hash':r['hash'],'executed_at':'synthetic-control'} for r in profile['storage']]
    services.storage_history(rows,profile,True)
    broken=copy.deepcopy(rows);broken[10]['hash']='0'*40
    rejected('Storage hash refresh forbidden',lambda:services.storage_history(broken,profile),'Storage hash/name differs; refresh refused')
    rejected('Storage numeric order',lambda:services.storage_history([rows[0],rows[10],rows[1]],profile),'Storage history must be an exact current prefix')
    rejected('Storage history hole',lambda:services.storage_history(rows[:2]+rows[3:],profile),'Storage history must be an exact current prefix')
    rejected('premature Storage61',lambda:services.storage_history(rows[:3],profile,True),'Storage61 native success absent')
    assert 'atttypmod=259' in services.AUTH_SHAPE and 'auth.schema_migrations' in services.AUTH_SHAPE
    for kind,role in services.ROLES.items():
        header=services.role_setup(kind)
        assert f'SET ROLE {role}' in header and 'pg_settings' in header and 'search_path' in header
    assert "name='" not in services.AUTH_HISTORY  # no invented Auth history columns
    assert '43200000ms' in services.role_setup('storage')
    assert "storage.install_roles','false'" in services.role_setup('storage')
    RESULTS.append({'control':'SQL shape/role/GUC generation','result':'MATCH','blind':'text only; native table/role/settings remain unproved'})


class FixtureRun:
    def __init__(self, root, profile):
        self.root,self.profile = root,profile
        self.admission={'expiresEpoch':time.time()+30}
        self.events=[]
        self.slots=0
    def reserve_native(self):self.slots+=1
    def release_native(self):self.slots-=1
    def event(self,event,**details):
        self.events.append({'event':event,**details})
        with (self.root/'events.jsonl').open('a') as f:
            f.write(json.dumps(self.events[-1],sort_keys=True)+'\n');f.flush();os.fsync(f.fileno())
    def previous(self,stage):return {'native':{'oid':12345,'systemIdentifier':'1234567890'}}
    def env_for_native(self,database):return {'PATH':'/usr/bin:/bin'}
    def command(self,name,argv,env,mutator=False,timeout=150):
        self.argv=argv
        execution={'r2Receipt':'execution','role':self.expected_role,'sessionUser':'supabase_admin','pid':99,'settings':self.settings}
        payload=[execution,self.history]
        out=self.root/(name+'.synthetic-output')
        core.write(out,'\n'.join(json.dumps(v) for v in payload)+'\n')
        return out


def worker_controls(root,profile,files):
    folder=root/'worker';folder.mkdir(mode=0o700)
    run=FixtureRun(folder,profile)
    run.expected_role=services.ROLES['auth'];run.settings=services.SETTINGS['auth']
    row=profile['auth']['migrations'][0];body=files['auth/rendered/'+row['file']].decode()
    run.history={'r2Receipt':'auth-history','versions':sorted([*profile['auth']['initialStaticPGVersions'],'00'])}
    services.worker(run,'auth',row,body)
    assert run.argv.count(body)==1 and run.argv[run.argv.index(body)-1]=='-c'
    assert run.argv.index('BEGIN;')<run.argv.index(body)<next(i for i,a in enumerate(run.argv) if a.startswith('INSERT INTO auth.'))<run.argv.index('COMMIT;')
    run.settings=services.SETTINGS['auth']|{'search_path':'public'}
    rejected('SET ROLE did not apply required search_path',lambda:services.worker(run,'auth',dict(row,version='synthetic-wrong-settings'),body),
             'native service role/settings receipt differs')
    run.expected_role=services.ROLES['storage'];run.settings=services.SETTINGS['storage']
    row=next(r for r in profile['storage'] if not r['transaction'])
    body=files['storage/sql/'+row['fileName']].decode()
    run.history={'r2Receipt':'storage-history','rows':[]}
    services.worker(run,'storage',row,body)
    assert body in run.argv and 'BEGIN;' not in run.argv and 'COMMIT;' not in run.argv
    RESULTS.append({'control':'whole -c body, per-file transaction and service role checks','result':'MATCH','blind':'synthetic argv/receipt instrument only'})


def transport_controls(root,profile):
    for name,failed in [('keeper-good',False),('keeper-lost',True)]:
        folder=root/name;folder.mkdir(mode=0o700)
        run=FixtureRun(folder,profile)
        keeper=services.Keeper(run,['/usr/bin/python3','-B',str(core.PACKET/'fake_keeper_child.py')],{'PATH':'/usr/bin:/bin'})
        try:
            sql='-- FAKE_LOST_ACK' if failed else '-- FAKE_REPLY {"r2Receipt":"probe","value":"ack"}'
            if failed:
                rejected('keeper lost ACK stops',lambda:keeper.request('fake-lost',sql,1),'keeper failure/lost ACK; no replay')
            else:
                assert services.parse_receipt(keeper.request('fake-good',sql),'probe')['value']=='ack'
        finally: code=keeper.close()
        assert code == (7 if failed else 0)
        assert run.slots==0
        assert (folder/'keeper.stderr').read_bytes().endswith(b'diagnostic\n')
        assert run.events[0]['event']=='keeper-connect-intent' and run.events[1]['event']=='keeper-client-id-returned'
        assert run.events[-1]['event']=='keeper-terminal'
    # Exercise the exact manager transport constructor and child imports, under
    # the same kernel RO root/RW-owned-root mapping, not an alternate namespace.
    command=child_transport(['/usr/bin/python3','-B',str(core.PACKET/'transport_probe.py')],core.PRIVATE)
    completed=subprocess.run(command,env={'PATH':'/usr/bin:/bin'},capture_output=True,timeout=30)
    core.write(root/'transport-child.stdout',completed.stdout);core.write(root/'transport-child.stderr',completed.stderr)
    assert completed.returncode==0,completed.stderr.decode()
    result=json.loads(completed.stdout)
    def correct_namespace(value):
        assert value['core']==str(core.PACKET/'r4_core.py') and value['controller']==str(core.PACKET/'r4_controller.py'),'manager child loaded wrong module namespace'
        assert value['loadedCommon'] is False and value['auth']==70 and value['storage']==61
    correct_namespace(result)
    RESULTS.append({'control':'actual manager transport and child namespace composition','result':'MATCH','child':result})
    copy_path=root/'namespace-probe.py'
    original=(core.PACKET/'transport_probe.py').read_bytes()
    prefix=('import sys\nsys.path.insert(0,'+repr(str(core.PACKET))+')\n').encode()
    core.write(copy_path,prefix+b'# harmless transport comment\n'+original)
    saved=copy_path.read_bytes()
    def launch():
        command=child_transport(['/usr/bin/python3','-B',str(copy_path)],core.PRIVATE)
        outcome=subprocess.run(command,env={'PATH':'/usr/bin:/bin'},capture_output=True,timeout=30)
        assert outcome.returncode==0,outcome.stderr.decode()
        return json.loads(outcome.stdout)
    correct_namespace(launch())
    RESULTS.append({'control':'actual transport harmless child comment','result':'SURVIVED'})
    try:
        copy_path.write_bytes(saved.replace(b'import r4_core\n',b'import r4_sources as r4_core\n'))
        expect_failure('actual transport wrong child namespace',lambda:correct_namespace(launch()),'manager child loaded wrong module namespace')
    finally:copy_path.write_bytes(saved)
    assert copy_path.read_bytes()==saved
    correct_namespace(launch())
    RESULTS.append({'control':'actual child bytes and namespace restored','result':'MATCH','sha256':core.sha(saved)})
    rejected('inherited transport wrong writable root',lambda:child_transport(['/usr/bin/true'],core.PRIVATE.parent),
             'inherited pure child requires only owned RW working root')
    fake_os=SimpleNamespace(statvfs=lambda path:SimpleNamespace(f_flag=0),ST_RDONLY=os.ST_RDONLY)
    source=Path(pure_manager.__file__).read_text()
    scope={'__name__':'pure_transport_guard','__file__':pure_manager.__file__}
    exec(compile(source,'<transport guard control>','exec'),scope);scope['os']=fake_os
    rejected('inherited transport unconfined host',lambda:scope['child_transport'](['/usr/bin/true'],core.PRIVATE),
             'inherited pure child requires kernel RO host and packet')
    removed=mutant(pure_manager,"if not (os.statvfs('/').f_flag & os.ST_RDONLY) or not (os.statvfs(PACKET).f_flag & os.ST_RDONLY):",'if False:')
    removed['os']=fake_os
    expect_failure('removed inherited kernel RO guard',lambda:rejected('mutant inherited RO',
        lambda:removed['child_transport'](['/usr/bin/true'],core.PRIVATE),
        'inherited pure child requires kernel RO host and packet'),'named fault survived')


def admission_controls():
    a={'schema':'openplan.418-bootstrap-admission.v2','parentAuthorized':True,
      'construction':'declared-custom-psql-reference-fixture','customDifferencesReviewed':True,
      'stage':'auth-migrations','expiresEpoch':200,'manifestSha256':'1'*64,'planSha256':'2'*64,
      'independentReviewCommit':'3'*40,'capacity':core.CAPACITY,
      'runnerBoundary':{'memoryBytes':1073741824,'swapBytes':0},'targetExclusionsReviewed':True,
      'excludedOids':core.OIDS,'excludedContainerIds':[core.PROTECTED],
      'excludedServices':['source417','native419','hosted','demo','old215','V6','frozenf0'],
      'freshInventorySha256':'4'*64,'sourceBindingsSha256':'5'*64,'expectedPriorReceiptSha256':'0'*64,
      'nonce':'6'*64,'sourceCommit':core.SOURCE,'appTree':core.APP_TREE,'baselineCommit':core.BASE}
    check=lambda value:core.validate_admission(value,'auth-migrations','1'*64,'2'*64,100)
    check(a)
    for key,value,reason in [('schema','openplan.418-bootstrap-admission.v1','admission schema differs'),
      ('customDifferencesReviewed',False,'custom differences review absent'),
      ('construction','official-cached-platform-plus-418','custom differences review absent'),
      ('parentAuthorized',False,'parent runtime authorization absent'),
      ('stage','platform-check','one explicit stage required'),('sourceBindingsSha256','','admission digest absent: sourceBindingsSha256')]:
        rejected('synthetic admission '+key,lambda key=key,value=value:check(a|{key:value}),reason)
    assert core.STAGES.index('postgres-initial-check')<core.STAGES.index('auth-migrations')<core.STAGES.index('storage-migrations')<core.STAGES.index('platform-check')<core.STAGES.index('database-create')
    RESULTS.append({'control':'separate service stages precede platform/template','result':'MATCH'})
    run=object.__new__(controller.Run);run.stage='auth-migrations';run.psql_total=0;run.psql_active=0
    run.reserve_native();run.release_native()
    run.psql_total=71
    rejected('Auth psql total budget',run.reserve_native,'native client process/connection budget exceeded')
    run.stage='storage-migrations';run.psql_total=0;run.psql_active=2
    rejected('Storage concurrent client budget',run.reserve_native,'native client process/connection budget exceeded')


def main():
    os.umask(0o077)
    parent=core.PRIVATE/'controls';parent.mkdir(mode=0o700,exist_ok=True)
    i=1
    while (parent/f'trial-{i:02d}').exists():i+=1
    root=parent/f'trial-{i:02d}';root.mkdir(mode=0o700)
    originals={p.name:core.sha(p.read_bytes()) for p in core.PACKET.glob('*.py')}
    try:
        profile,files=derived_inputs()
        source_controls(profile,files);history_controls(profile);admission_controls();worker_controls(root,profile,files);transport_controls(root,profile)
        for p in core.PACKET.glob('*.py'):ast.parse(p.read_text())
        assert originals=={p.name:core.sha(p.read_bytes()) for p in core.PACKET.glob('*.py')}
        assert not (core.PRIVATE/'admission.json').exists()
        RESULTS.append({'control':'exact original implementation bytes after in-memory mutations','result':'MATCH','hashes':originals})
        old_count = len(RESULTS)
        assert old_count == 42,'preceding control protocol count differs'
        from r4_round3_checks import run as round3
        round3(root,profile,files,RESULTS,expect_failure,rejected)
        copied_r3_count=len(RESULTS)
        assert copied_r3_count==113,'preceding R3 protocol count differs'
        from r4_keeper_checks import run as keeper_startup
        keeper_startup(root,RESULTS,expect_failure,profile,files)
        direction=subprocess.run(['/usr/bin/npm','run','product:direction:check'],cwd=core.REPO/'openplan',
          capture_output=True,timeout=30)
        core.write(root/'direction.stdout',direction.stdout);core.write(root/'direction.stderr',direction.stderr)
        assert direction.returncode==0,'nested direction check failed'
        RESULTS.append({'control':'actual nested offline direction check','result':'MATCH',
          'stdoutSha256':core.sha(direction.stdout),'stderrSha256':core.sha(direction.stderr)})
        assert originals=={p.name:core.sha(p.read_bytes()) for p in core.PACKET.glob('*.py')}
        record={'controls':RESULTS,'precedingControlCount':old_count,'copiedR3ControlCount':copied_r3_count,'runtimeExecuted':False,'nativeAcceptance':False,
          'blinds':['native SQL syntax/execution and settings','histories, ownership and commit/rollback',
                    'Docker image/startup/kernel target behavior','Auth/Storage/CLI binary parity and clean install',
                    'HTTP r2 route/artifact acceptance','hosted/protected/browser/recovery/scientific/human acceptance']}
        core.write(root/'result.json',core.canonical(record))
        print(json.dumps({'controls':len(RESULTS),'sha256':core.sha(core.canonical(record)),'trial':i,'runtimeExecuted':False}))
    except BaseException as error:
        core.write(root/'failure.json',core.canonical({'failureType':type(error).__name__,'reason':str(error),'controls':RESULTS}))
        raise


if __name__=='__main__':main()
