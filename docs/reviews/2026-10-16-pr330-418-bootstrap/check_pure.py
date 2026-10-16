#!/usr/bin/env python3
"""Bounded local controls. No Docker, SQL, sockets, services or credential reads."""
import ast
import copy
import csv
import fcntl
import json
import os
from pathlib import Path
import resource
import subprocess
import time
import common
import controller
import prepare
from common import (APP_TREE, BASE, CAPACITY, CAPTURE, LOCK, OIDS, PACKET, PG_IMAGE,
                    PREVIOUS, PRIVATE, PROTECTED, REST_IMAGE, SOURCE, canonical,
                    command_plan, require, sha, source_gate, target_ok,
                    validate_admission, write)

RESULTS = []


def refused(name, operation, reason):
    try: operation()
    except RuntimeError as error:
        assert str(error) == reason,(name,str(error),reason)
        RESULTS.append({'control':name,'result':'REFUSED','reason':reason})
    else: raise AssertionError('guard survived: '+name)


def change(obj, keys, value):
    altered = copy.deepcopy(obj)
    parent = altered
    for key in keys[:-1]: parent = parent[key]
    parent[keys[-1]] = value
    return altered


def source_fixture():
    return {'schema':'openplan.418-official-bootstrap-source-profile.v1','image':PG_IMAGE,
      'completeOfficialTree':True,'authStorageIncluded':True,'postSetupDemotesPostgres':True,
      'applicationRole':'postgres','inventoryRole':'supabase_admin','runnerEvidence':'runner.txt',
      'historyEvidence':'official-history.sql','entrypointEvidence':'entrypoint.txt','authVersion':'synthetic-control',
      'storageVersion':'synthetic-control','defaultEntrypointBootstrapsAll':True,
      'authVersions':[],'storageVersions':[],
      'pgData':'/var/lib/postgresql/data','command':['postgres','-D','/etc/postgresql'],
      'entrypoint':['docker-entrypoint.sh'],'historyDdlFile':'official-history.sql',
      'files':{k:'1'*64 for k in ['runner.txt','official-history.sql','entrypoint.txt']},
      'imageFiles':{'entrypoint.txt':'/usr/local/bin/docker-entrypoint.sh'},'imageModes':{'entrypoint.txt':0o755}}


def pure_guards():
    target = {'database':'openplan_pr330_pending_schema_123456abcdef','network':'op330_net_123456abcdef',
      'postgres':'op330_pg_123456abcdef','postgrest':'op330_rest_123456abcdef','pgPort':39001,'restPort':39002}
    admission = {'schema':'openplan.418-bootstrap-admission.v1','parentAuthorized':True,
      'stage':'network-create','expiresEpoch':1000,'manifestSha256':'1'*64,'planSha256':'2'*64,
      'independentReviewCommit':'3'*40,'capacity':CAPACITY,'runnerBoundary':{'memoryBytes':1073741824,'swapBytes':0},
      'targetExclusionsReviewed':True,'excludedOids':OIDS,'excludedContainerIds':[PROTECTED],
      'excludedServices':['source417','native419','hosted','demo','old215','V6','frozenf0'],
      'freshInventorySha256':'4'*64,'sourceProfileSha256':'5'*64,'expectedPriorReceiptSha256':'0'*64,
      'nonce':'6'*64,'sourceCommit':SOURCE,'appTree':APP_TREE,'baselineCommit':BASE}
    check = lambda a: validate_admission(a,'network-create','1'*64,'2'*64,100)
    check(admission)
    before = canonical(admission)
    check(admission | {'comment':'harmless pure admission comment'})
    RESULTS.append({'control':'harmless admission comment','result':'SURVIVED'})
    faults = [
      ('schema',('schema',),'other','admission schema differs'),
      ('authorization',('parentAuthorized',),False,'parent runtime authorization absent'),
      ('wrong stage',('stage',),'postgres-create','one explicit stage required'),
      ('expired',('expiresEpoch',),99,'admission expiration outside 30 minutes'),
      ('long admission',('expiresEpoch',),2000,'admission expiration outside 30 minutes'),
      ('manifest drift',('manifestSha256',),'2'*64,'input seal differs'),
      ('plan drift',('planSha256',),'1'*64,'input seal differs'),
      ('review absent',('independentReviewCommit',),'','independent review absent'),
      ('memory/swap cap',('capacity',),{},'resource admission differs'),
      ('runner cap',('runnerBoundary',),{},'runner boundary absent'),
      ('exclusion review',('targetExclusionsReviewed',),False,'target exclusion review absent'),
      ('OID exclusions',('excludedOids',),OIDS[:-1],'protected OID exclusions incomplete'),
      ('protected container',('excludedContainerIds',),[],'protected cluster exclusion absent'),
      ('old services',('excludedServices',),[],'protected service exclusions incomplete'),
      ('fresh inventory hash',('freshInventorySha256',),'','admission digest absent: freshInventorySha256'),
      ('source hash',('sourceProfileSha256',),'','admission digest absent: sourceProfileSha256'),
      ('prior receipt',('expectedPriorReceiptSha256',),'','admission digest absent: expectedPriorReceiptSha256'),
      ('nonce',('nonce',),'','admission digest absent: nonce'),
      ('app tree',('appTree',),'0'*40,'source binding differs'),
    ]
    for name,keys,value,reason in faults:
        refused(name,lambda keys=keys,value=value:check(change(admission,keys,value)),reason)
    assert canonical(admission) == before
    target_ok(target)
    for keys,value,reason in [
      (('database',),'postgres','owned database prefix differs'),
      (('network',),'supabase_default','unique resource name differs: network'),
      (('postgres',),'protected','unique resource name differs: postgres'),
      (('postgrest',),'old','unique resource name differs: postgrest'),
      (('pgPort',),543,'fresh port invalid'),
      (('restPort',),39001,'listener collision'),
      (('restPort',),29944,'old helper port refused')]:
        refused('target '+reason,lambda keys=keys,value=value:target_ok(change(target,keys,value)),reason)
    profile = source_fixture()
    source_gate(profile)
    for keys,value,reason in [
      (('schema',),'bad','source profile absent'),(('image',),REST_IMAGE,'source profile image differs'),
      (('completeOfficialTree',),False,'incomplete official source tree'),
      (('authStorageIncluded',),False,'Auth/Storage bootstrap ingredients missing'),
      (('postSetupDemotesPostgres',),False,'postgres demotion source missing'),
      (('applicationRole',),'supabase_admin','application role must be postgres'),
      (('inventoryRole',),'postgres','inventory role differs'),
      (('runnerEvidence',),'','official runner/history/entrypoint source references missing'),
      (('authVersion',),'','platform version pins missing'),
      (('defaultEntrypointBootstrapsAll',),False,'default entrypoint bootstrap is unproved'),
      (('pgData',),'/etc/postgresql','reviewed data directory differs'),
      (('command',),[],'official default command differs'),
      (('entrypoint',),[],'official entrypoint differs'),
      (('historyDdlFile',),'invented','official history DDL source absent'),
      (('files',),{},'static source hashes absent'),
      (('runnerEvidence',),'unsealed','unsealed official source reference'),
      (('imageFiles',),{},'fresh image source comparison absent'),
      (('imageModes',),{},'fresh image mode comparison absent'),
      (('imageFiles',),{'entrypoint.txt':'relative'},'invalid image source path'),
    ]:
        refused('source '+reason,lambda keys=keys,value=value:source_gate(change(profile,keys,value)),reason)
    plan = command_plan(target)
    pg,rest = plan['postgres-create'],plan['postgrest-create']
    assert pg[pg.index('--memory')+1] == '1073741824' and pg[pg.index('--memory-swap')+1] == '1073741824'
    assert rest[rest.index('--memory')+1] == '536870912' and rest[rest.index('--memory-swap')+1] == '536870912'
    assert all(x[x.index('--cpus')+1] == '0.5' and x[x.index('--pids-limit')+1] == '128' for x in [pg,rest])
    assert all('--pull=never' in x and '--publish' in x and '127.0.0.1:' in x[x.index('--publish')+1] for x in [pg,rest])
    assert not any('run' == x for x in pg)
    RESULTS.append({'control':'separate create/start, image pins, caps and loopback commands','result':'MATCH'})
    return target,profile


def container_controls(target,profile):
    info = {'Id':'1'*64,'Name':'/'+target['postgres'],'Image':PG_IMAGE,
      'HostConfig':{'Memory':1073741824,'MemorySwap':1073741824,'NanoCpus':500000000,'PidsLimit':128,
        'PortBindings':{'5432/tcp':[{'HostIp':'127.0.0.1','HostPort':'39001'}]},
        'NetworkMode':target['network'],'Privileged':False,'RestartPolicy':{'Name':'no'}},
      'Labels':{'openplan.pr330.owned':target['database']},
      'Networks':{target['network']:{'NetworkID':'2'*64}},'Running':False,
      'Cmd':profile['command'],'Entrypoint':profile['entrypoint'],
      'Mounts':[{'Type':'bind','Source':str(PRIVATE/'pgdata'),'Destination':'/var/lib/postgresql/data','RW':True}]}
    check = lambda x:controller.check_container(x,target,'postgres','1'*64,'2'*64,profile,False)
    check(info)
    for keys,value,reason in [
      (('Id',),PROTECTED,'container identity differs/protected'),(('Name',),'/demo','container name differs'),
      (('Image',),REST_IMAGE,'container image differs'),
      (('HostConfig','Memory'),536870912,'container caps differ'),
      (('HostConfig','MemorySwap'),2147483648,'container caps differ'),
      (('HostConfig','NanoCpus'),1000000000,'container caps differ'),
      (('HostConfig','PidsLimit'),0,'container caps differ'),
      (('HostConfig','PortBindings'),{},'container listener differs'),
      (('HostConfig','Privileged'),True,'container isolation differs'),
      (('Labels',),{},'container ownership label differs'),(('Networks',),{},'exclusive network identity differs'),
      (('Mounts',),[],'owned data mount differs'),(('Cmd',),[],'official entrypoint/command differs'),
      (('Running',),True,'container running state differs')]:
        refused('container '+str(keys),lambda keys=keys,value=value:check(change(info,keys,value)),reason)
    return info,check


def generator_controls():
    rows = list(csv.DictReader((PREVIOUS/'baseline418-migrations.tsv').read_text().splitlines(),delimiter='\t'))
    restored = {}
    outer_count = 0
    for row in rows:
        raw = prepare.git('show',BASE+':'+row['gitPath'])
        assert sha(raw) == row['sha256'] and len(raw) == int(row['bytes'])
        wrapper,outer = prepare.migration_sql(row,raw.decode())
        outer_count += outer
        assert 'SET LOCAL ROLE postgres;' in wrapper and 'SET LOCAL ROLE supabase_admin' not in wrapper
        assert raw.decode() in wrapper and f"VALUES ('{row['version']}'" in wrapper
        assert wrapper.index('COMMIT;\n\\echo OP330_MIGRATION_RECEIPT') > wrapper.index('INSERT INTO supabase_migrations')
        restored[row['gitPath']] = sha(raw)
    text = "-- harmless\nBEGIN;\nDO $body$ BEGIN RAISE NOTICE 'COMMIT;'; END $body$;\nCOMMIT;\n-- tail\n"
    body,outer = prepare.transaction_body(text)
    assert outer and "RAISE NOTICE 'COMMIT;'" in body
    refused('unpaired transaction',lambda:prepare.transaction_body('BEGIN; SELECT 1;'),'unreviewed top-level transaction command')
    refused('concurrent index',lambda:prepare.transaction_body('CREATE INDEX CONCURRENTLY x ON y(z);'),'nontransactional migration needs review')
    refused('unclosed literal',lambda:prepare.transaction_body("SELECT 'open"),'unterminated SQL quote/comment')
    refused('psql command',lambda:prepare.transaction_body('\\connect postgres'),'psql metacommand in application input')
    refused('invented installed history',lambda:prepare.history_ddl("INSERT INTO supabase_migrations.schema_migrations VALUES ('x');"),
            'official empty history source contains non-DDL operation')
    assert prepare.history_ddl('CREATE SCHEMA supabase_migrations;') == 'CREATE SCHEMA supabase_migrations;'
    route = prepare.git('show',SOURCE+':openplan/src/app/api/reports/[reportId]/generate/route.ts').decode()
    columns = route.split('const PACKET_PROJECT_COLUMNS = "')[1].split('";')[0].split(',')
    preflight = prepare.preflight_sql([r['version'] for r in rows],columns)
    assert "column_name='jurisdiction_context'" in preflight and "column_name IN ('id'" in preflight
    assert "'jurisdiction_context'," not in preflight and "count(*) FROM actual)=418" in preflight
    refused('nonliteral projection',lambda:prepare.preflight_sql(['v1'],['id','*']),
            'candidate projection is not a literal column list')
    RESULTS.append({'control':'independent preflight generation','result':'MATCH',
                    'blind':'generated SQL text only; no native semantics or r2 harness acceptance'})
    assert len(rows) == 418 and rows[-1]['version'] == '20261017000015'
    RESULTS.append({'control':'all exact 418 SQL inputs generated without execution','result':'MATCH',
                    'outerTransactionCount':outer_count,'migrationSetSha256':sha(canonical(restored))})
    binding = json.loads((CAPTURE/'source-bindings.json').read_text())
    for name,item in binding['files'].items():
        raw=(CAPTURE/'sources'/name).read_bytes()
        assert sha(raw)==item['sha256'] and len(raw)==item['bytes']
    sources = [ (CAPTURE/'sources'/name).read_text() for name in binding['files'] if name.endswith('.sql') ]
    assert not any('CREATE TABLE storage.buckets' in s or 'CREATE TABLE storage.objects' in s or 'auth.jwt' in s for s in sources)
    RESULTS.append({'control':'60 source hashes; missing service schema remains visible','result':'MATCH',
                    'bindingSha256':sha((CAPTURE/'source-bindings.json').read_bytes())})


def mutation_controls(target,profile,info,container_check):
    raw = (PACKET/'common.py').read_bytes()
    harmless_scope = {'__file__':str(PACKET/'common.py'),'__name__':'pure_harmless'}
    exec(compile('# harmless source comment\n'+raw.decode(),'<pure-harmless>','exec'),harmless_scope)
    harmless_scope['target_ok'](target)
    harmless_scope['source_gate'](profile)
    RESULTS.append({'control':'harmless source comment','result':'SURVIVED'})
    mutant = raw.decode().replace("require(a.get('parentAuthorized') is True,'parent runtime authorization absent')",'pass # removed authorization guard')
    assert mutant != raw.decode()
    scope = {'__file__':str(PACKET/'common.py'),'__name__':'pure_mutant'}
    exec(compile(mutant,'<pure-authorization-mutant>','exec'),scope)
    # The same rejection probe must fail with the guard removed.
    try:
        refused('mutated authorization',lambda:scope['validate_admission']({
          'schema':'openplan.418-bootstrap-admission.v1','parentAuthorized':False,
          'stage':'network-create'},'network-create','1'*64,'2'*64,100),'parent runtime authorization absent')
    except AssertionError as error:
        assert 'admission expiration outside 30 minutes' in str(error)
        RESULTS.append({'control':'removed authorization guard','result':'NAMED_PROBE_FAILS',
                        'observedFailure':str(error)})
    else: raise AssertionError('authorization rejection probe failed to detect mutant')
    original = (PACKET/'controller.py').read_bytes()
    mutation = original.decode().replace("host['Memory'] == memory and host['MemorySwap'] == memory",'True')
    assert mutation != original.decode()
    scope2 = {'__name__':'pure_mutant_controller'}
    exec(compile(mutation,'<pure-caps-mutant>','exec'),scope2)
    try:
        refused('mutated caps',lambda:scope2['check_container'](change(info,('HostConfig','MemorySwap'),2147483648),
          target,'postgres','1'*64,'2'*64,profile,False),'container caps differ')
    except AssertionError as error:
        assert str(error) == 'guard survived: mutated caps'
        RESULTS.append({'control':'removed memory/swap guard','result':'NAMED_PROBE_FAILS','observedFailure':str(error)})
    else: raise AssertionError('cap rejection probe failed to detect mutant')
    wrapper_source = (PACKET/'prepare.py').read_bytes()
    mutation = wrapper_source.decode().replace('SET LOCAL ROLE postgres;', 'SET LOCAL ROLE supabase_admin;')
    scope3 = {'__name__':'pure_mutant_prepare'}
    exec(compile(mutation,'<pure-role-mutant>','exec'),scope3)
    row = {'gitPath':'x/20260101000001_synthetic.sql','version':'20260101000001'}
    wrapper,_ = scope3['migration_sql'](row,'SELECT 1;')
    try: assert 'SET LOCAL ROLE postgres;' in wrapper,'application runner must be postgres'
    except AssertionError as error:
        assert str(error) == 'application runner must be postgres'
        RESULTS.append({'control':'application runner changed to superuser','result':'NAMED_PROBE_FAILS',
                        'observedFailure':str(error)})
    else: raise AssertionError('role assertion failed to detect mutant')
    assert (PACKET/'common.py').read_bytes() == raw and (PACKET/'controller.py').read_bytes() == original
    assert (PACKET/'prepare.py').read_bytes() == wrapper_source
    RESULTS.append({'control':'original source bytes unchanged after in-memory mutations','result':'MATCH',
                    'hashes':{n:sha((PACKET/n).read_bytes()) for n in ['common.py','controller.py','prepare.py']}})


def journal_controls(root,target,profile):
    # Run only tiny local Python children. This is an instrument control, never
    # a stand-in for a Docker acknowledgement or SQL commit.
    saved = controller.PRIVATE
    controller.PRIVATE = root
    try:
        (root/'runs').mkdir(mode=0o700)
        run = controller.Run('success',{'expiresEpoch':time.time()+30},{'target':target},profile)
        output = run.command('pure-child',['/usr/bin/python3','-B','-c',
            'import os; os.write(1,b"synthetic ack\\n"); os.write(2,b"synthetic diagnostic\\n")'],mutator=True)
        assert output.read_bytes() == b'synthetic ack\n'
        events = [json.loads(line) for line in run.journal.read_text().splitlines()]
        assert [r['event'] for r in events] == ['mutation-intent','client-pid-returned','command-returned']
        assert events[-1]['exit'] == 0
        run2 = controller.Run('failed',{'expiresEpoch':time.time()+30},{'target':target},profile)
        refused('nonzero client stops',lambda:run2.command('failed-child',
          ['/usr/bin/python3','-B','-c','raise SystemExit(7)'],mutator=True),'command failed; no replay: failed-child')
        assert json.loads(run2.journal.read_text().splitlines()[-1])['exit'] == 7
        try: controller.Run('failed',{}, {'target':target},profile)
        except FileExistsError: RESULTS.append({'control':'failed stage replay','result':'REFUSED'})
        else: raise AssertionError('failed stage replayed')
        run3 = controller.Run('lost-ack',{'expiresEpoch':time.time()+30},{'target':target},profile)
        try:
            run3.command('timeout-child',['/usr/bin/python3','-B','-c','while True: pass'],mutator=True,timeout=0.1)
        except subprocess.TimeoutExpired: pass
        else: raise AssertionError('lost ACK did not stop')
        events = [json.loads(line) for line in run3.journal.read_text().splitlines()]
        assert events[-1]['event'] == 'lost-ack-or-client-failure-no-replay'
        assert not (run3.root/'accepted.json').exists()
        RESULTS.append({'control':'stream capture, exit, no replay, lost ACK','result':'MATCH',
                        'blind':'local subprocess instrument only, no Docker or DB acknowledgement'})
        seal = controller.directory_seal(run.root)
        saved_bytes = output.read_bytes()
        try:
            output.write_bytes(saved_bytes+b'pure custody fault\n')
            assert controller.directory_seal(run.root) != seal,'changed stream did not change custody seal'
        finally: output.write_bytes(saved_bytes)
        assert controller.directory_seal(run.root) == seal
        RESULTS.append({'control':'stream custody fault and exact restoration','result':'MATCH',
                        'streamSha256':sha(saved_bytes)})
    finally: controller.PRIVATE = saved


def directory_controls(root):
    nested = root/'private-parent'/'nested'/'leaf'
    common.private_directory(nested)
    common.private_directory(nested)  # harmless existing owned directory survives
    assert all(p.stat().st_mode & 0o777 == 0o700 for p in [nested,nested.parent,nested.parent.parent])
    try:
        os.chmod(nested.parent,0o755)
        refused('intermediate 0755 directory',lambda:common.private_directory(nested),'private directory permissions differ')
    finally: os.chmod(nested.parent,0o700)
    common.private_directory(nested)
    RESULTS.append({'control':'nested 0700 creation, harmless repeat and mode restoration','result':'MATCH'})


def main():
    resource.setrlimit(resource.RLIMIT_AS,(1073741824,1073741824))
    with LOCK.open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        directory = PRIVATE/'controls'; directory.mkdir(mode=0o700,exist_ok=True)
        trial = 1
        while (directory/f'trial-{trial:02d}').exists(): trial += 1
        root = directory/f'trial-{trial:02d}'; root.mkdir(mode=0o700)
        try:
            target,profile = pure_guards()
            info,check = container_controls(target,profile)
            generator_controls()
            mutation_controls(target,profile,info,check)
            journal_controls(root,target,profile)
            directory_controls(root)
            for path in PACKET.glob('*.py'): ast.parse(path.read_text())
            result = {'scope':'pure source/generator/admission/instrument controls only','controls':RESULTS,
              'runtimeExecuted':False,'sharedCompilerFlock':str(LOCK),'memoryLimitBytes':1073741824,
              'blinds':['native SQL syntax, semantics and transactional behavior','Docker/image/bootstrap execution',
                'runtime role/ownership/platform versions','credential login/JWT verification',
                'PostgREST binary/transport','route imports and artifacts','Auth/Storage services',
                'protected target current state','browser/hosted/recovery/scientific/human acceptance']}
            write(root/'result.json',canonical(result))
            print(json.dumps({'pureControls':len(RESULTS),'receiptSha256':sha(canonical(result)),
                              'trial':trial,'runtimeExecuted':False}))
        except BaseException as error:
            write(root/'failure.json',canonical({'failureType':type(error).__name__,'reason':str(error),'controls':RESULTS}))
            raise


if __name__ == '__main__': main()
