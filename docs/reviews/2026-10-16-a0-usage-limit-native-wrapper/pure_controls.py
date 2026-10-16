#!/usr/bin/python3
"""No-transport counterfactuals. Native SQL remains unparsed and unexecuted."""
import copy
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import sys
import types

import cases
import controller
import fixture
import journal
import policy

HERE=Path(__file__).resolve().parent
ROOT=Path('/home/nathaniel/.local/state/openplan/a0-usage-limit-native-wrapper-20261016')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def scenarios(p):
    result=[]
    def add(name, good, bad, reason):
        result.append((name,good,bad,reason))
    def fields(prefix, good, function, changes):
        for key,value in changes.items():
            bad=copy.deepcopy(good);bad[key]=value
            reason=None
            try: function(bad)
            except ValueError as error: reason=str(error)
            if reason is None: raise AssertionError('Fault not refused: '+prefix+key)
            add(prefix+key,lambda g=good: function(copy.deepcopy(g)),lambda b=bad: function(copy.deepcopy(b)),reason)
    target='openplan_a0_limit_'+'a'*24
    add('target-name',lambda:p.target(target,[]),lambda:p.target('postgres',[]),'target-name')
    add('target-protected',lambda:p.target(target,[]),lambda:p.target(target,[target]),'target-protected')
    descriptor={'Id':p.CONTAINER,'Image':p.IMAGE,'Name':'/supabase_db_'+p.PROJECT,'Project':p.PROJECT,
        'NetworkID':p.NETWORK_ID,'Running':True,'Paused':False,'Restarting':False,'note':'harmless observation'}
    fields('container-',descriptor,p.container,{'Id':'b'*64,'Image':'sha256:'+'c'*64,'Name':'/other','Project':'other','NetworkID':'d'*64,'Running':False,'Paused':True,'Restarting':True})
    native={'database':target,'sessionRole':'supabase_admin','currentRole':'supabase_admin','adminSuperuser':True,
        'postgresSuperuser':False,'serviceBypassRLS':True,'oid':12345,'systemIdentifier':'12345678901234567','pid':123,'applicationName':'a0-limit-wrapper'}
    fields('native-',native,lambda x:p.native(x,target),{'database':'postgres','sessionRole':'postgres','currentRole':'postgres',
        'adminSuperuser':False,'postgresSuperuser':True,'serviceBypassRLS':False,'oid':False,'systemIdentifier':'caller-label','pid':False,'applicationName':'other'})
    add('system-pin',lambda:p.native(native,target,native['systemIdentifier']),lambda:p.native(native,target,'99999999999'),'native-system-pin')
    add('oid-pin',lambda:p.native(native,target,oid=12345),lambda:p.native(native,target,oid=54321),'native-oid-pin')
    history={'versions':['16','17'],'count':2,'latest':'17'}
    fields('history-',history,lambda x:p.history(x,['16','17']),{'versions':['17','16'],'count':True,'latest':'16'})
    row={'sha256':'a'*64,'owner':'postgres','definer':True,'volatility':'v','config':[p.PATH],'acl':[{'grantee':0,'privilege':'none'}]}
    definitions={'finish':row}
    add('definition-set',lambda:p.installed(definitions,definitions),lambda:p.installed(dict(definitions,unexpected=row),definitions),'definition-set')
    for key,value in {'sha256':'b'*64,'owner':'service_role','definer':False,'volatility':'i','config':[],'acl':[]}.items():
        broken=copy.deepcopy(definitions);broken['finish'][key]=value
        reason={'sha256':'sha','owner':'owner','definer':'security','volatility':'volatility','config':'config','acl':'acl'}[key]
        add('definition-'+key,lambda:p.installed(definitions,definitions),lambda b=broken:p.installed(b,definitions),'definition-'+reason+'-finish')
    admission={'stage':'observe','packageSHA256':'a'*64,'planSHA256':'b'*64,'predecessorSHA256':None,
        'sourceCommit':p.SOURCE,'appTree':p.TREE,'memoryBytes':1073741824,'swapBytes':0,'cpuPercent':50,'independentReviewSHA256':'c'*64}
    fields('admission-',admission,lambda x:p.admission(x,'observe','a'*64,'b'*64,None),
        {k:None if k!='predecessorSHA256' else 'unacknowledged' for k in admission})
    fields('predecessor-',{'stage':'fixture','status':'complete'},lambda x:p.predecessor(x,'fixture'),{'stage':'apply18','status':'failed'})
    fields('resource-',{'memoryMax':1073741824,'swapMax':0,'cpuMax':'50000 100000'},p.resource,{'memoryMax':2147483648,'swapMax':1,'cpuMax':'max 100000'})
    fields('private-',{'symlink':False,'mode':0o600,'owned':True},p.private,{'symlink':True,'mode':0o644,'owned':False})
    add('directory-private',lambda:p.private({'symlink':False,'mode':0o700,'owned':True},True),lambda:p.private({'symlink':False,'mode':0o755,'owned':True},True),'private-mode')
    add('case-result',lambda:p.case_result('limited','limited'),lambda:p.case_result('limited','failed'),'case-result')
    add('session-distinct',lambda:p.blocking(10,20,[10]),lambda:p.blocking(10,10,[10]),'race-distinct-sessions')
    add('production-blocker',lambda:p.blocking(10,20,[10]),lambda:p.blocking(10,20,[]),'race-production-blocker')
    add('rollback',lambda:p.unchanged({'owned':'same'},{'owned':'same'}),lambda:p.unchanged({'owned':'before'},{'owned':'after'}),'rollback-state')
    sql=['/usr/bin/docker','exec','-i',p.CONTAINER,'psql','-XqAt','-h','/var/run/postgresql','-p','5432','-w','-U','supabase_admin','-d',target,'-v','ON_ERROR_STOP=1']
    wrong=sql.copy();wrong[3]='b'*64
    add('command-container',lambda:p.command(sql,target),lambda:p.command(wrong,target),'command-container')
    wrong_sql=sql.copy();wrong_sql[14]='postgres'
    add('command-sql',lambda:p.command(sql,target),lambda:p.command(wrong_sql,target),'command-sql')
    restore=sql[:4]+['pg_restore','-h','/var/run/postgresql','-p','5432','-w','-U','supabase_admin','-d',target,'--jobs=1','--exit-on-error','--single-transaction']
    add('command-restore',lambda:p.command(restore,target),lambda:p.command(restore+['--clean'],target),'command-restore')
    create=sql[:4]+['createdb','-h','/var/run/postgresql','-p','5432','-w','-U','supabase_admin','-T','template0','--owner','postgres','--encoding','UTF8','--lc-collate','en_US.UTF-8','--lc-ctype','en_US.UTF-8','--locale-provider','icu','--icu-locale','en-US',target]
    add('command-create',lambda:p.command(create,target,True),lambda:p.command(create+['--maintenance-db=old'],target,True),'command-create')
    return result


def suite(p, selected=None):
    rows=[]
    for name,good,bad,reason in scenarios(policy):
        if selected and reason!=selected: continue
        # Rebind function globals to the candidate policy without native imports.
        original_require=policy.require
        policy.require=p.require
        try:
            good()
            observed=None
            try: bad()
            except ValueError as error: observed=str(error)
            if observed!=reason: raise AssertionError('Guard failed to refuse '+name+': '+str(observed))
            rows.append({'case':name,'refusal':reason})
        finally:
            policy.require=original_require
    if not rows: raise AssertionError('Empty selected control')
    return rows


def load(path):
    module=types.ModuleType('mutated_policy')
    exec(compile(path.read_bytes(),str(path),'exec'),module.__dict__)
    return module


def journal_controls(root):
    root.mkdir(mode=0o700)
    events=[]
    original=journal.subprocess
    original_fsync=os.fsync
    synced=[]
    def observe_fsync(fd):
        synced.append(str(Path('/proc/self/fd',str(fd)).resolve()))
        return original_fsync(fd)
    class Fake:
        def __init__(self,argv,stdin,stdout,stderr,env):
            path=root/f'request-{len(events)+1:03}'
            if not (path/'intent.json').is_file() or not (path/'input.bin').is_file():
                raise AssertionError('Dispatch preceded durable intent/input')
            if str(path/'intent.json') not in synced or str(path/'input.bin') not in synced or str(root) not in synced:
                raise AssertionError('Dispatch preceded fsync')
            events.append('dispatch')
            self.pid=123456;self.stdin=io.BytesIO();self.code=1 if argv==['inert-fail-control'] else 0
            stdout.write(b'owned synthetic stream\n')
        def wait(self,timeout): return self.code
    journal.subprocess=types.SimpleNamespace(Popen=Fake,PIPE=-1)
    os.fsync=observe_fsync
    try:
        t=journal.Transport(root)
        output=t.run(['inert-control-only'],b'owned-input')
        assert output==b'owned synthetic stream\n'
        first=root/'request-001'
        assert json.loads((first/'exit.json').read_text())['returncode']==0
        assert (first/'returned-process.json').is_file(), 'Returned identity missing'
        assert json.loads((first/'returned-process.json').read_text())['pid']==123456
        assert str(first/'stdout.bin') in synced and str(first/'stderr.bin') in synced, 'Streams not fsynced'
        refused=False
        try: t.run(['inert-fail-control'],b'owned failing input')
        except ValueError as error: refused=str(error).startswith('transport-exit;')
        assert refused, 'Nonzero transport was accepted'
        assert json.loads((root/'request-002'/'exit.json').read_text())['returncode']==1
        # An incomplete intent is a permanent fence for that operation name.
        fence=journal.begin(root,'lost-ack',{'status':'unknown'})
        refused=False
        try: journal.begin(root,'lost-ack',{'status':'retry'})
        except FileExistsError: refused=True
        assert refused and not (fence/'result.json').exists()
        partial=root/'partial-intent';partial.mkdir(mode=0o700)
        refused=False
        try: journal.begin(root,'partial-intent',{'status':'retry'})
        except FileExistsError: refused=True
        assert refused, 'Partial intent was retried'
        refused=False
        try: journal.record(first/'exit.json',{'returncode':99})
        except FileExistsError: refused=True
        assert refused
        for file in root.rglob('*'):
            if file.is_file(): assert file.stat().st_mode&0o777==0o600
        return {'dispatches':len(events),'nativeTransports':0,'exclusiveRetryRefused':True,'overwriteRefused':True}
    finally:
        journal.subprocess=original
        os.fsync=original_fsync


def main():
    os.umask(0o077)
    controller.cgroup()
    trial_name=sys.argv[1] if len(sys.argv)==2 else 'trial-01'
    if not re.fullmatch(r'trial-[0-9]{2}',trial_name): raise ValueError('pure-trial-name')
    out=ROOT/('pure-controls-'+trial_name)
    out.mkdir(mode=0o700)
    source=(HERE/'policy.py').read_bytes(); subject=out/'subject.py'
    journal.write(subject,source)
    before=digest(source)
    rows=[]
    baseline=suite(policy)
    # A harmless comment must survive the full suite before fault scores count.
    subject.write_bytes(source+b'\n# Harmless private observation note.\n')
    survivor=suite(load(subject))
    rows.append({'mutation':'harmless-comment','outcome':'SURVIVED','cases':len(survivor)})
    subject.write_bytes(source)
    reasons=sorted({x['refusal'] for x in baseline})
    for index,reason in enumerate(reasons):
        trial=out/f'trial-{index:03}';trial.mkdir(mode=0o700)
        mutant=source.decode().replace('if not value:', 'if not value and reason != '+repr(reason)+':',1).encode()
        assert mutant!=source
        journal.write(trial/'mutant.py',mutant)
        subject.write_bytes(mutant)
        outcome=None
        try:
            suite(load(subject),reason)
            outcome='SURVIVED'
        except AssertionError as error:
            assert str(error).startswith('Guard failed to refuse ')
            outcome='KILLED'
            journal.record(trial/'failure.json',{'assertion':str(error)})
        finally:
            subject.write_bytes(source)
            assert digest(subject.read_bytes())==before
        row={'mutation':'omit-'+reason,'outcome':outcome,'restoredSHA256':digest(subject.read_bytes())}
        journal.record(trial/'result.json',row);rows.append(row)
        assert outcome=='KILLED',reason
    restored=suite(load(subject))
    assert len(restored)==len(baseline) and (HERE/'policy.py').read_bytes()==source
    # Generate every case and mutation without invoking any process or SQL tool.
    plan=json.loads((ROOT/'plan.json').read_text())
    generated={name:digest(cases.body(name,plan).encode()) for name in cases.CASES}
    sql18=(controller.REPO/controller.SQL18).read_text()
    mutations={name:digest(cases.mutation_sql(name,sql18).encode()) for name in cases.MUTATIONS}
    journal.record(out/'prepared-sql-builders.json',{'cases':generated,'mutations':mutations,'parsedByPostgres':False,'executed':False})
    # Missing root admission must refuse before launch dispatch. Import does not
    # construct any transport. An injected trap would catch a launch attempt.
    trap=journal.Transport
    class Forbidden:
        def __init__(self,*args,**kwargs): raise AssertionError('External transport reached')
    journal.Transport=Forbidden
    try:
        refused=False
        try: controller.launch('observe')
        except ValueError as error: refused=str(error)=='MISSING_ROOT_ADMISSION:observe'
        assert refused
        assert not (ROOT/'stages').exists()
    finally:
        journal.Transport=trap
    # Simulate a lost manager acknowledgement without constructing a subprocess.
    # The pure fixture is outside the real stage tree and carries no native proof.
    launch_root=out/'inert-launch-fixture';launch_root.mkdir(mode=0o700)
    (launch_root/'admissions').mkdir(mode=0o700)
    journal.record(launch_root/'plan.json',plan)
    inert_admission={'stage':'observe','packageSHA256':'a'*64,'planSHA256':journal.sha(launch_root/'plan.json'),
        'predecessorSHA256':None,'sourceCommit':policy.SOURCE,'appTree':policy.TREE,
        'memoryBytes':1073741824,'swapBytes':0,'cpuPercent':50,'independentReviewSHA256':'b'*64}
    journal.record(launch_root/'admissions/observe.json',inert_admission)
    saved_root=controller.ROOT;saved_sources=controller.sources;attempts=[]
    class LostAcknowledgement:
        def __init__(self,*args):
            attempts.append('inert-request')
            raise AssertionError('Simulated lost manager acknowledgement')
    controller.ROOT=launch_root;controller.sources=lambda:'a'*64;journal.Transport=LostAcknowledgement
    try:
        try: controller.launch('observe')
        except AssertionError as error: assert str(error)=='Simulated lost manager acknowledgement'
        else: raise AssertionError('Inert request did not stop')
        try: controller.launch('observe')
        except FileExistsError: pass
        else: raise AssertionError('Lost acknowledgement stage was retried')
        assert len(attempts)==1 and (launch_root/'stages/observe/intent.json').is_file()
        assert not (launch_root/'stages/observe/manager-terminal.json').exists()
    finally:
        controller.ROOT=saved_root;controller.sources=saved_sources;journal.Transport=trap
    journal_result=journal_controls(out/'journal-fixture')
    journal_source=(HERE/'journal.py').read_bytes()
    journal_subject=out/'journal-subject.py'
    journal.write(journal_subject,journal_source)
    journal_mutations={
        'exclusive-record':('os.O_EXCL | os.O_NOFOLLOW','0 | os.O_NOFOLLOW'),
        'partial-intent-fence':('path.mkdir(mode=0o700)','path.mkdir(mode=0o700, exist_ok=True)'),
        'intent-file-fsync':('os.fsync(stream.fileno())','pass'),
        'reservation-directory-fsync':('sync(parent)','pass'),
        'stdout-fsync':('os.fsync(out.fileno())','pass'),
        'stderr-fsync':('os.fsync(err.fileno())','pass'),
        'returned-identity':("record(path/'returned-process.json', {'pid': proc.pid})",'pass'),
        'nonzero-exit':('if code:','if False:')}
    original_journal=journal
    journal_rows=[]
    journal_subject.write_bytes(journal_source+b'\n# Harmless journal comment.\n')
    globals()['journal']=load(journal_subject)
    try:
        journal_controls(out/'journal-harmless')
    finally:
        globals()['journal']=original_journal
        journal_subject.write_bytes(journal_source)
    journal_rows.append({'mutation':'harmless-journal-comment','outcome':'SURVIVED','restoredSHA256':digest(journal_subject.read_bytes())})
    for index,(name,(old,new)) in enumerate(journal_mutations.items()):
        assert journal_source.decode().count(old)==1
        trial=out/('journal-trial-'+str(index));trial.mkdir(mode=0o700)
        mutant=journal_source.decode().replace(old,new,1).encode()
        journal.write(trial/'mutant.py',mutant)
        journal_subject.write_bytes(mutant)
        globals()['journal']=load(journal_subject)
        killed=False
        try:
            journal_controls(trial/'fixture')
        except (AssertionError,FileNotFoundError) as error:
            killed=True
            original_journal.record(trial/'failure.json',{'type':type(error).__name__,'assertion':str(error)})
        finally:
            globals()['journal']=original_journal
            journal_subject.write_bytes(journal_source)
            assert digest(journal_subject.read_bytes())==digest(journal_source)
        assert killed,name
        row={'mutation':name,'outcome':'KILLED','restoredSHA256':digest(journal_subject.read_bytes()),'originalJournalSHA256':digest(journal_source)}
        original_journal.record(trial/'result.json',row);journal_rows.append(row)
    result={'baselineCases':len(baseline),'restoredCases':len(restored),'harmlessSurvivors':2,
        'targetedGuardMutations':len(reasons),'controls':rows,'refusals':baseline,
        'journal':journal_result,'journalMutations':journal_rows,'missingAdmissionBeforeTransport':True,
        'lostAcknowledgementStageRetryRefused':True,'sourceRestoredSHA256':before,
        'blind':'Pure observations and inert journal transport only. No native identity authenticity, SQL parsing, RLS, concurrency, route, UI, provider, fsync power-loss or hostile-local-owner proof.'}
    journal.record(out/'result.json',result)
    journal.record(HERE/('controls-'+trial_name+'.json'),result)
    print(json.dumps({k:result[k] for k in ['baselineCases','restoredCases','harmlessSurvivors','targetedGuardMutations','missingAdmissionBeforeTransport']}))


if __name__=='__main__':
    main()
