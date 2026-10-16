"""Actual inert owned children select Keeper construction-failure branches."""
import json
import os
from pathlib import Path
import selectors
import subprocess
import time
from types import SimpleNamespace
import r4_core as core
import r4_controller as controller
import r4_services as services
import r4_sources as sources

STDOUT=b'known keeper stdout\n'
STDERR=b'known keeper stderr\n'


def subject(text):
    scope={'__name__':'round4_keeper_subject','__file__':services.__file__}
    exec(compile(text,'<round4 keeper subject>','exec'),scope)
    return scope


def observe(root,case,scope,mode='exited',registration=False):
    folder=root/case;folder.mkdir(mode=0o700)
    run=object.__new__(controller.Run)
    run.root=folder;run.stage='storage-migrations';run.journal=folder/'journal.jsonl'
    run.admission={'expiresEpoch':time.time()+15};run.psql_total=0;run.psql_active=0
    child=folder/'owned-inert-child.py';ready=folder/'owned-ready'
    core.write(child,"import pathlib,sys,time\nprint('known keeper stdout',flush=True)\nprint('known keeper stderr',file=sys.stderr,flush=True)\npathlib.Path(sys.argv[1]).write_text('ready')\n"+
      ("sys.exit(7)\n" if mode=='exited' else "time.sleep(5)\n"))
    argv=[str(folder/'missing-owned-executable')] if mode=='no-pid' else ['/usr/bin/python3','-B',str(child),str(ready)]
    state={'process':None,'stdinWrites':[],'selectorClosed':False,'launchError':None}
    fault=OSError('named inert keeper selector setup failure')
    class Input:
        def __init__(self,pipe):self.pipe=pipe
        def write(self,data):state['stdinWrites'].append(data);return self.pipe.write(data)
        def __getattr__(self,name):return getattr(self.pipe,name)
    def launch(*args,**kwargs):
        try:process=subprocess.Popen(*args,**kwargs)
        except OSError as error:state['launchError']=error;raise
        state['process']=process
        process.stdin=Input(process.stdin)
        if mode=='exited':assert process.wait(timeout=2)==7
        else:
            deadline=time.monotonic()+2
            while not ready.exists() and time.monotonic()<deadline:time.sleep(0.005)
            assert ready.exists() and process.poll() is None,'inert running fixture not ready'
        return process
    def failed_selector():raise fault
    class FailedRegistration:
        def __init__(self):self.actual=selectors.DefaultSelector()
        def register(self,*args):raise fault
        def close(self):self.actual.close();state['selectorClosed']=True
    original_subprocess,original_selectors=scope['subprocess'],scope['selectors']
    scope['subprocess']=SimpleNamespace(Popen=launch,TimeoutExpired=subprocess.TimeoutExpired,PIPE=subprocess.PIPE)
    scope['selectors']=SimpleNamespace(DefaultSelector=FailedRegistration if registration else failed_selector,
                                       EVENT_READ=selectors.EVENT_READ)
    caught=None
    try:
        try:scope['Keeper'](run,argv,{'PATH':'/usr/bin:/bin'})
        except (OSError,FileNotFoundError) as error:caught=error
        assert caught is (state['launchError'] if mode=='no-pid' else fault),'constructor did not preserve original error'
        process=state['process']
        if process is not None:
            state['subjectPipesClosed']={name:getattr(process,name).closed for name in ['stdin','stdout','stderr']}
            try:os.waitpid(process.pid,os.WNOHANG)
            except ChildProcessError:state['reapedBySubject']=True
            else:state['reapedBySubject']=False
        events=[json.loads(line) for line in run.journal.read_text().splitlines()]
        return {'folder':folder,'events':events,'state':state,'mode':mode,'registration':registration,
                'slots':run.psql_active,'caughtType':type(caught).__name__}
    finally:
        scope['subprocess'],scope['selectors']=original_subprocess,original_selectors
        assert scope['subprocess'] is original_subprocess and scope['selectors'] is original_selectors
        process=state['process']
        if process is not None:
            # Only a failed control instrument can reach the live-child branch.
            if process.poll() is None:process.terminate();process.wait(timeout=3)
            for name in ['stdin','stdout','stderr']:
                pipe=getattr(process,name)
                if pipe is not None and not pipe.closed:
                    if name!='stdin':
                        os.set_blocking(pipe.fileno(),False)
                        remaining=[]
                        while True:
                            try:chunk=os.read(pipe.fileno(),65536)
                            except BlockingIOError:break
                            if not chunk:break
                            remaining.append(chunk)
                        if remaining:core.write(folder/('instrument-retained-'+name),b''.join(remaining))
                    pipe.close()


def complete(observation):
    folder,events,state=observation['folder'],observation['events'],observation['state']
    matches=[event for event in events if event['event']=='keeper-startup-terminal-failure']
    assert len(matches)==1,'keeper startup terminal missing'
    event=matches[0]
    fields=['pid','exit','signal','reaped','classification','errorType','startupPhase',
      'stdoutSha256','stderrSha256','externalRequestOutcome','replayAllowed',
      'backendCancellationProved','transactionOutcomeProved']
    for field in fields:assert field in event,'terminal field missing: '+field
    assert event['classification']=='startup-failure','keeper classification differs'
    assert event['errorType']==observation['caughtType'],'keeper original errorType differs'
    assert event['externalRequestOutcome']=='UNKNOWN','keeper external outcome differs'
    assert event['replayAllowed'] is False,'keeper replay fence differs'
    assert event['backendCancellationProved'] is False and event['transactionOutcomeProved'] is False,'keeper backend proof falsely asserted'
    assert observation['slots']==0,'keeper slot not released'
    assert not state['stdinWrites'] and not any(e['event'] in ['keeper-request-intent','keeper-request-returned'] for e in events),'keeper constructor sent follow-on request'
    expected=[b'',b''] if observation['mode']=='no-pid' else [STDOUT,STDERR]
    for stream,raw in zip(['stdout','stderr'],expected):
        actual=(folder/('keeper.'+stream)).read_bytes()
        assert actual==raw,'keeper known '+stream+' lost'
        assert event[stream+'Sha256']==core.sha(actual),'keeper '+stream+' hash differs'
    process=state['process']
    if process is None:
        assert event['pid'] is None and event['exit'] is None and event['signal'] is None and event['reaped'] is False,'keeper no-PID custody differs'
        assert event['startupPhase']=='no-pid'
    else:
        returned=[e['pid'] for e in events if e['event']=='keeper-client-id-returned']
        assert returned==[event['pid']]==[process.pid],'keeper terminal PID differs'
        expected_exit=7 if observation['mode']=='exited' else -15
        assert event['exit']==expected_exit==process.returncode and event['reaped'] is True and state['reapedBySubject'],'keeper observed exit/reap differs'
        assert event['signal']==(15 if expected_exit<0 else None),'keeper signal differs'
        assert event['startupPhase']=='postspawn-setup'
        try:os.waitpid(process.pid,os.WNOHANG)
        except ChildProcessError:pass
        else:raise AssertionError('keeper child not reaped')
        assert all(state['subjectPipesClosed'].values()),'keeper did not close its own pipes'
    if observation['registration']:assert state['selectorClosed'],'failed setup selector not closed'
    return event


def continuity(profile,files):
    old=json.loads((sources.R3/'manifest.json').read_text())
    for name,digest in old['files'].items():
        name=name.removeprefix('inputs/')
        assert name in files,'R3 input missing: '+name
        assert core.sha(files[name])==digest,'R3 input changed: '+name
    old_profile=json.loads((sources.R3/'source-bindings.json').read_text())
    semantic=lambda value:{key:item for key,item in value.items() if key not in ['files','sourceFiles','round4']}
    assert semantic(profile)==semantic(old_profile),'semantic source bindings changed'
    return len(old['files']),core.sha(core.canonical(semantic(profile)))


def run(root,results,fail,profile,files,resume_keeper_only=False):
    if not resume_keeper_only:
        count,semantic_hash=continuity(profile,files)
        results.append({'control':'full R3 input and semantic source binding continuity','result':'MATCH',
          'unchangedInputs':count,'semanticBindingsSha256':semantic_hash})
        changed=files.copy();changed['sql/platform.sql']+=b'\n'
        fail('changed R3 consumed SQL detected',lambda:continuity(profile,changed),'R3 input changed: sql/platform.sql')
        missing=files.copy();del missing['sql/platform.sql']
        fail('missing R3 consumed SQL detected',lambda:continuity(profile,missing),'R3 input missing: sql/platform.sql')
        fail('changed custom source contract detected',lambda:continuity(profile|{'construction':'binary-parity'},files),'semantic source bindings changed')
    folder=root/'keeper-startup-custody';folder.mkdir(mode=0o700)
    source=Path(services.__file__).read_bytes()
    code=source.decode()
    try:
        harmless=observe(folder,'harmless-source-comment',subject('# harmless keeper comment\n'+code))
        event=complete(harmless)
        results.append({'control':'keeper startup harmless source comment','result':'SURVIVED','terminal':event})
        for case,mode,registration in [('already-exited-buffered','exited',False),
          ('still-running-setup','running',False),('still-running-registration','running',True),
          ('startup-no-pid','no-pid',False)]:
            observation=observe(folder,case,subject(code),mode,registration)
            event=complete(observation)
            results.append({'control':'actual keeper '+case+' complete terminal custody','result':'MATCH','terminal':event,
              'noFollowOnRequest':True,'originalErrorPreserved':True})
        for name,old,new,fragment in [
          ('lost-drain','for pipe,sink in zip([self.process.stdout,self.process.stderr],self.streams):','for pipe,sink in []:','keeper known stdout lost'),
          ('wrong-hash','stdoutSha256=sha(self.out.read_bytes()),stderrSha256=sha(self.err.read_bytes()),',"stdoutSha256='0'*64,stderrSha256=sha(self.err.read_bytes()),",'keeper stdout hash differs'),
          ('wrong-pid','pid=None if self.process is None else self.process.pid,','pid=None if self.process is None else self.process.pid+1,','keeper terminal PID differs'),
          ('missing-terminal',"run.event('keeper-startup-terminal-failure',","run.event('deliberately-removed-terminal',",'keeper startup terminal missing'),
          ('missing-field','backendCancellationProved=False,transactionOutcomeProved=False)','backendCancellationProved=False)','terminal field missing: transactionOutcomeProved'),
          ('wrong-classification',"classification='startup-failure'","classification='client-failure'",'keeper classification differs'),
          ('wrong-error-type','errorType=type(error).__name__',"errorType='ValueError'",'keeper original errorType differs'),
          ('false-external-ack',"externalRequestOutcome='UNKNOWN'","externalRequestOutcome='COMMITTED'",'keeper external outcome differs'),
          ('replay-enabled','replayAllowed=False','replayAllowed=True','keeper replay fence differs'),
          ('false-backend-proof','backendCancellationProved=False','backendCancellationProved=True','keeper backend proof falsely asserted')]:
            assert old in code,name
            observation=observe(folder,name,subject(code.replace(old,new)))
            fail('keeper startup source fault '+name,lambda observation=observation:complete(observation),fragment)
    finally:
        assert Path(services.__file__).read_bytes()==source,'keeper subject bytes changed'
    restored=observe(folder,'exact-restoration',subject(source.decode()))
    event=complete(restored)
    results.append({'control':'keeper exact source and instrumentation finally restored','result':'MATCH',
      'sha256':core.sha(source),'terminal':event,'blind':'inert client custody only; no native/backend outcome'})
