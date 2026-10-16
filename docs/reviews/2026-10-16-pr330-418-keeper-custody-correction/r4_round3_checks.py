"""Round-three source emission and actual inert child custody controls."""
import copy
import json
import os
from pathlib import Path
import re
import subprocess
import time
from types import SimpleNamespace
import r4_core as core
import r4_controller as controller
import r4_prepare as prepare
import r4_services as services
import pure_manager


def namespace(module, text):
    scope = {'__name__':'round3_source_copy','__file__':module.__file__}
    exec(compile(text,'<round3 source copy>','exec'),scope)
    return scope


def emission(files):
    for name,count in [('initialized-pg',2),('platform',2),('preflight',1)]:
        text = files['sql/'+name+'.sql'].decode()
        projections = re.findall(r"'(?:oid|template1Oid)',\(SELECT ([^)]*)\)",text)
        assert len(projections) == count,'identity projection missing: '+name
        assert all(p.startswith('oid::pg_catalog.int8 FROM pg_database WHERE ') for p in projections), 'uncast emitted identity: '+name
    assert "= :'expected_oid'::oid" in files['sql/preflight.sql'].decode(),'OID target guard changed'
    assert "column_name='jurisdiction_context'" in files['sql/preflight.sql'].decode()


def oid_controls(root, profile, files, results, fail, reject):
    emission(files)
    source = Path(prepare.__file__).read_text()
    harmless = namespace(prepare,'# harmless round3 annotation\n'+source)
    _,generated = harmless['derived_inputs']()
    assert generated == files
    results.append({'control':'round3 harmless actual emitter comment','result':'SURVIVED'})
    # Mutate each actual generator, then rederive all inputs. These fail against
    # consumed file bytes, including platform/preflight formerly inherited.
    for name,start,end in [('initialized-pg','def initial_pg_sql():','def derived_inputs():'),
                           ('platform','PLATFORM =',"if __name__ == '__main__': prepare()"),
                           ('preflight','def preflight_sql(','def initial_pg_sql():')]:
        lo,hi = source.index(start),source.index(end,source.index(start))
        segment = source[lo:hi]
        assert 'oid::pg_catalog.int8' in segment
        altered = namespace(prepare,source[:lo]+segment.replace('oid::pg_catalog.int8','oid')+source[hi:])
        _,bad = altered['derived_inputs']()
        fail('actual emitted '+name+' loses numeric cast',lambda bad=bad:emission(bad),'uncast emitted identity: '+name)
    folder = root/'oid-stage-fixture';folder.mkdir(mode=0o700)
    sqlroot = folder/'inputs/sql';sqlroot.mkdir(mode=0o700,parents=True)
    os.chmod(sqlroot.parent,0o700)
    for name in ['initialized-pg','platform','preflight']:
        core.write(sqlroot/(name+'.sql'),files['sql/'+name+'.sql'])
    initialized = {'database':'postgres','oid':5,'template1Oid':1,'systemIdentifier':'1234567890',
      'version':'170006','authShape':True,'authVersions':sorted(profile['auth']['initialStaticPGVersions']),
      'storageHistory':None,'applicationHistory':None}
    platform = initialized|{'serverVersionNum':'170006','authHistory':[{'version':v} for v in profile['authVersions']],
      'storageHistory':[{'id':v} for v in profile['storageVersions']],
      'roles':[{'name':'supabase_admin','super':True},{'name':'postgres','super':False},
               {'name':'authenticator','super':False},{'name':'authenticated','bypass':False}],
      'emptyUserCounts':{'users':0,'buckets':0,'objects':0},'relations':[],
      'memberships':[],'extensions':[],'history':[]}
    target = 'openplan_pr330_pending_schema_'+'a'*24
    saved_private = controller.PRIVATE
    calls=[]
    def branch(stage, payload, run_class=None):
        run = object.__new__(controller.Run if run_class is None else run_class)
        run.stage=stage;run.profile=profile;run.target={'database':target}
        run.admission={'excludedOids':core.OIDS};run.root=folder/(stage+'-'+str(len(calls)))
        run.root.mkdir(mode=0o700)
        run.network_check=lambda:None
        run.previous=lambda stage:{'native':{'systemIdentifier':'1234567890'}}
        def sql(name,body,**kwargs):
            file = 'initialized-pg' if name == 'initialized-pg' else 'preflight' if name == '418-preflight' else 'platform'
            if name != 'create-fresh-application':
                expected = files['sql/'+file+'.sql'].decode()
                assert body == (prepare.IDENTITY if name=='complete-platform-inventory' else '')+expected,'stage consumed wrong SQL'
            output=run.root/(name+'.synthetic-json')
            core.write(output,core.canonical(payload));calls.append({'stage':stage,'name':name,'sqlSha256':core.sha(body.encode())})
            return output
        run.sql=sql
        return run.execute()
    try:
        controller.PRIVATE=folder
        for stage,payload,reason,template_reason in [
          ('postgres-initial-check',initialized,'initialized PG target differs','initialized template1 identity differs'),
          ('platform-check',platform,'bootstrap identity differs','platform template1 identity differs')]:
            assert branch(stage,payload)['native']['oid']==5
            for value in ['5',0,-1,True,core.OIDS[0]]:
                reject(stage+' OID '+repr(value),lambda value=value:branch(stage,payload|{'oid':value}),reason)
            for value in ['1',0,True,core.OIDS[0]]:
                reject(stage+' template1 '+repr(value),lambda value=value:branch(stage,payload|{'template1Oid':value}),template_reason)
            reject(stage+' wrong current database',lambda:branch(stage,payload|{'database':'source417'}),reason)
            assert branch(stage,payload)['native']['oid']==5
        subject = Path(controller.__file__).read_text()
        for name,old,new,stage,payload,reason in [
          ('removed positive current OID',"native['oid'] > 0 and ",'','postgres-initial-check',initialized|{'oid':0},'initialized PG target differs'),
          ('removed strict current OID type',"type(native['oid']) is int and ",'','postgres-initial-check',initialized|{'oid':True},'initialized PG target differs'),
          ('removed strict template1 guard',"type(native['template1Oid']) is int and native['template1Oid'] > 0 and native['template1Oid'] not in self.admission['excludedOids']",'True','platform-check',platform|{'template1Oid':'1'},'platform template1 identity differs')]:
            assert old in subject
            changed=namespace(controller,subject.replace(old,new));changed['PRIVATE']=folder
            altered=changed['Run']
            fail(name,lambda altered=altered,stage=stage,payload=payload,reason=reason:reject('mutant identity guard',lambda:branch(stage,payload,altered),reason),'named fault survived')
        application=platform|{'database':target,'oid':12345}
        branch('database-create',application)
        for field,value in [('oid','12345'),('oid',0),('oid',core.OIDS[0]),('database','source417'),('systemIdentifier','wrong')]:
            reject('database-create '+field+' '+repr(value),lambda field=field,value=value:branch('database-create',application|{field:value}),'new database identity differs')
        branch('baseline-check',application)
    finally:controller.PRIVATE=saved_private
    assert controller.PRIVATE==saved_private
    results.append({'control':'actual stage emission consumption and strict OID restoration','result':'MATCH','calls':calls,
      'blind':'synthetic JSON supplied at SQL boundary; no PostgreSQL serialization/execution'})
    # Exercise actual Run.sql argument selection without running its transport.
    for database,key,value in [('postgres','oid',5),('template1','template1Oid',1),(target,'oid',12345)]:
        run=object.__new__(controller.Run);run.root=folder;run.sequence=len(calls);run.target={'database':target,'pgPort':54321}
        run.admission={'excludedOids':core.OIDS};run.inspect=lambda *a:None;run.event=lambda *a,**kw:None
        native={'oid':5,'template1Oid':1,'systemIdentifier':'1234567890'}
        app={'oid':12345}
        run.previous=lambda stage:{'native':app if stage=='database-create' else native}
        def command(name,argv,env,mutator):
            assert 'expected_oid='+str(value) in argv
            return argv
        run.command=command
        run.sql('valid-'+database,'SELECT 1;',database=database)
        recipient=app if database==target else native
        for bad in [str(value),0,-1,True,core.OIDS[0]]:
            recipient[key]=bad
            # SQL source files are exclusively named; each probe has its own root.
            run.root=folder/('guard-'+str(len(calls)));run.root.mkdir(mode=0o700);calls.append({})
            reason='protected OID refused before SQL' if database=='postgres' and bad==core.OIDS[0] else 'protected OID refused'
            reject('Run.sql '+database+' OID '+repr(bad),lambda:run.sql('probe','SELECT 1;',database=database),reason)
        recipient[key]=value
        run.root=folder/('restore-'+database);run.root.mkdir(mode=0o700)
        run.sql('restored','SELECT 1;',database=database)
    results.append({'control':'Run.sql postgres/template1/application strict OIDs restored','result':'MATCH'})


def child_run(root, run_class, case, script, timeout=2, missing=False):
    folder=root/case;folder.mkdir(mode=0o700)
    run=object.__new__(run_class);run.root=folder;run.stage='inert-pure-control'
    run.sequence=0;run.journal=folder/'journal.jsonl';run.admission={'expiresEpoch':time.time()+10}
    child=folder/'owned-inert-child.py'
    core.write(child,script)
    argv=[str(folder/'missing-owned-executable')] if missing else ['/usr/bin/python3','-B',str(child)]
    failure=None
    try:run._command('owned-child',argv,timeout=timeout)
    except (RuntimeError,subprocess.TimeoutExpired,OSError,KeyboardInterrupt) as error:failure=type(error).__name__
    events=[json.loads(line) for line in run.journal.read_text().splitlines()]
    return folder,events,failure


def terminal(folder,events,expected,exceptional=True):
    event_name='client-exceptional-terminal' if exceptional else 'command-returned'
    records=[e for e in events if e['event']==event_name]
    assert len(records)==1,'terminal custody missing'
    record=records[0]
    assert record['classification']==expected,'terminal classification differs'
    for stream in ['stdout','stderr']:
        assert record[stream+'Sha256']==core.sha((folder/('0001-owned-child.'+stream)).read_bytes()),'terminal output hash differs'
    assert record['replayAllowed'] is False and record['backendCancellationProved'] is False and record['transactionOutcomeProved'] is False
    if record['pid'] is None:
        assert expected=='startup-failure'
        assert record['pid'] is None and record['exit'] is None and record['signal'] is None and record['reaped'] is False
    else:
        pid=[e['pid'] for e in events if e['event']=='client-pid-returned']
        assert pid==[record['pid']] and type(record['pid']) is int and record['reaped'] is True,'terminal PID custody differs'
        try:os.waitpid(record['pid'],os.WNOHANG)
        except ChildProcessError:pass
        else:raise AssertionError('owned child not reaped')
        assert record['signal']==(-record['exit'] if record['exit']<0 else None)
    if exceptional:
        assert record['externalRequestOutcome']=='UNKNOWN'
        assert events[-1]['event']=='lost-ack-or-client-failure-no-replay'
        assert events.index(record)<len(events)-1
    return record


def custody_controls(root,results,fail):
    folder=root/'actual-owned-children';folder.mkdir(mode=0o700)
    script="import sys,time\nprint('owned stdout',flush=True)\nprint('owned stderr',file=sys.stderr,flush=True)\ntime.sleep(5)\n"
    path,events,error=child_run(folder,controller.Run,'timeout',script,0.2)
    record=terminal(path,events,'timeout')
    assert error=='TimeoutExpired' and record['exit']==-15
    results.append({'control':'actual 0.2s owned-child timeout durable exit/hash/PID with UNKNOWN outcome','result':'MATCH','terminal':record})
    path,events,error=child_run(folder,controller.Run,'harmless','# harmless child annotation\n'+script,0.2)
    assert terminal(path,events,'timeout')['exit']==-15 and error=='TimeoutExpired'
    results.append({'control':'actual child harmless annotation','result':'SURVIVED'})
    for case,body,expected,exceptional in [
      ('startup','pass\n','startup-failure',True),
      ('nonzero',"import sys\nprint('nonzero stdout',flush=True)\nprint('nonzero stderr',file=sys.stderr,flush=True)\nsys.exit(7)\n",'normal-nonzero',False),
      ('success',"print('success stdout',flush=True)\n",'success',False),
      ('interruption',"import os,signal,time\nprint('interrupt stdout',flush=True)\nos.kill(os.getppid(),signal.SIGINT)\ntime.sleep(5)\n",'interruption',True)]:
        path,events,error=child_run(folder,controller.Run,case,body,missing=case=='startup')
        receipt=terminal(path,events,expected,exceptional)
        assert error=={'startup':'FileNotFoundError','nonzero':'RuntimeError','success':None,'interruption':'KeyboardInterrupt'}[case]
        if case=='nonzero':assert receipt['exit']==7 and receipt['externalRequestOutcome']=='UNKNOWN'
        results.append({'control':'actual owned child '+case+' custody','result':'MATCH','terminal':receipt})
    source=Path(controller.__file__).read_text()
    startup=namespace(controller,source)
    def failed_selector():raise OSError('named inert postspawn setup failure')
    startup['selectors']=SimpleNamespace(DefaultSelector=failed_selector)
    path,events,error=child_run(folder,startup['Run'],'postspawn-startup',script)
    receipt=terminal(path,events,'startup-failure')
    assert error=='OSError' and receipt['reaped'] and receipt['exit']==-15
    results.append({'control':'actual owned child postspawn startup failure custody','result':'MATCH','terminal':receipt})
    # Mutate behavior in copied subjects, never the immutable implementation.
    for case,old,new,fragment in [
      ('missing-terminal',"self.event('client-exceptional-terminal',name=name,","self.event('deliberately-removed-terminal',name=name,",'terminal custody missing'),
      ('wrong-hash','stdoutSha256=sha(stdout.read_bytes()),stderrSha256=sha(stderr.read_bytes()),',"stdoutSha256='0'*64,stderrSha256=sha(stderr.read_bytes()),",'terminal output hash differs'),
      ('wrong-pid','pid=None if process is None else process.pid,exit=code,','pid=None if process is None else process.pid+1,exit=code,','terminal PID custody differs'),
      ('wrong-classification',"'timeout' if isinstance(error,subprocess.TimeoutExpired)","'client-failure' if isinstance(error,subprocess.TimeoutExpired)",'terminal classification differs')]:
        assert old in source
        altered=namespace(controller,source.replace(old,new))['Run']
        path,events,error=child_run(folder,altered,case,script,0.2)
        assert error=='TimeoutExpired'
        fail('custody source fault '+case,lambda:terminal(path,events,'timeout'),fragment)
    restored=namespace(controller,source)['Run']
    path,events,error=child_run(folder,restored,'exact-restoration',script,0.2)
    assert terminal(path,events,'timeout')['exit']==-15 and error=='TimeoutExpired'
    results.append({'control':'exact command source restored after custody faults','result':'MATCH','sha256':core.sha(source.encode())})
    # The retained keeper protocol exercises missing ACK with a real inert
    # child, then verifies the terminal PID/exit and both output hashes.
    path=folder/'keeper-lost-ack';path.mkdir(mode=0o700)
    run=object.__new__(controller.Run);run.root=path;run.stage='storage-migrations'
    run.journal=path/'journal.jsonl';run.admission={'expiresEpoch':time.time()+10}
    run.psql_total=0;run.psql_active=0
    keeper=services.Keeper(run,['/usr/bin/python3','-B',str(core.PACKET/'fake_keeper_child.py')],{'PATH':'/usr/bin:/bin'})
    try:
        try:keeper.request('owned-lost-ack','-- FAKE_LOST_ACK',1)
        except RuntimeError as error:assert str(error)=='keeper failure/lost ACK; no replay'
        else:raise AssertionError('owned keeper lost ACK survived')
    finally:code=keeper.close()
    events=[json.loads(line) for line in run.journal.read_text().splitlines()]
    record=events[-1]
    assert record['event']=='keeper-terminal' and code==record['exit']==7
    assert record['pid']==events[1]['pid'] and run.psql_active==0
    for stream in ['stdout','stderr']:
        assert record[stream+'Sha256']==core.sha((path/('keeper.'+stream)).read_bytes())
    assert len([e for e in events if e['event']=='keeper-request-intent'])==1
    assert not any(e['event']=='keeper-request-returned' for e in events)
    results.append({'control':'actual keeper lost ACK terminal hash/PID custody with no further request','result':'MATCH',
      'terminal':record,'externalRequestOutcome':'UNKNOWN','backendCancellationProved':False,'transactionOutcomeProved':False})


def run(root,profile,files,results,fail,reject):
    oid_controls(root,profile,files,results,fail,reject)
    custody_controls(root,results,fail)
    source=Path(pure_manager.__file__).read_text()
    class Group:
        def __init__(self,name,changes=None):self.name=name;self.changes=changes or {}
        def __str__(self):return self.name
        def __truediv__(self,key):
            class Value:
                def read_text(inner):return self.changes.get(key,(pure_manager.CGROUP/key).read_text())
            return Value()
    actual=pure_manager.verify_test_limits(pure_manager.CGROUP)
    harmless=namespace(pure_manager,'# harmless TEST unit comment\n'+source)
    assert harmless['verify_test_limits'](pure_manager.CGROUP)==actual
    results.append({'control':'actual TEST cgroup limits harmless annotation','result':'SURVIVED','limits':actual})
    wrong=Group('unowned-test-unit')
    reject('unowned TEST unit refuses',lambda:pure_manager.verify_test_limits(wrong),'requires owned bounded TEST unit')
    for key in actual:
        bad=Group(str(pure_manager.CGROUP),{key:'wrong'})
        reject('TEST limit '+key,lambda bad=bad:pure_manager.verify_test_limits(bad),'pure cgroup limit differs: '+key)
    altered=namespace(pure_manager,source.replace("if 'openplan-pr330-bootstrap-r4-pure-20261016-' not in str(group):",'if False:'))
    fail('removed owned TEST unit guard',lambda:reject('mutant TEST unit',lambda:altered['verify_test_limits'](wrong),'requires owned bounded TEST unit'),'named fault survived')
    altered=namespace(pure_manager,source.replace('if (group/name).read_text().strip() != value:', 'if False:'))
    bad=Group(str(pure_manager.CGROUP),{'cpu.max':'wrong'})
    fail('removed TEST limit guard',lambda:reject('mutant TEST limit',lambda:altered['verify_test_limits'](bad),'pure cgroup limit differs: cpu.max'),'named fault survived')
    assert namespace(pure_manager,source)['verify_test_limits'](pure_manager.CGROUP)==actual
    results.append({'control':'exact TEST manager limits restored','result':'MATCH','sha256':core.sha(source.encode())})
