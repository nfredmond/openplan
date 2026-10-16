"""Focused independent constructor checks. No native fixture operation."""
import ast, hashlib, json, os, selectors, signal, subprocess, time
from pathlib import Path
from types import SimpleNamespace

ROOT=Path(__file__).resolve().parent
PACKET=Path('/home/nathaniel/.t3/worktrees/openplan/t3-e52fa824/docs/reviews/2026-10-16-pr330-418-keeper-custody-correction')
os.umask(0o077)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(value):return (json.dumps(value,sort_keys=True,indent=2)+'\n').encode()
def write(path,raw):
    with path.open('xb') as stream:
        stream.write(raw.encode() if isinstance(raw,str) else raw);stream.flush();os.fsync(stream.fileno())
def require(ok,message):
    if not ok:raise AssertionError(message)
def fsync_dir(path):
    fd=os.open(path,os.O_DIRECTORY)
    try:os.fsync(fd)
    finally:os.close(fd)

source=(PACKET/'r4_services.py').read_bytes()
assert sha(source)=='06b1f14035400d05bb1408bf68bc539a600fb10a9a6a32b603b991081df5d22b'
tree=ast.parse(source)
keeper=next(node for node in tree.body if isinstance(node,ast.ClassDef) and node.name=='Keeper')
constructor=next(node for node in keeper.body if isinstance(node,ast.FunctionDef) and node.name=='__init__')
text='\n'.join(source.decode().splitlines()[keeper.lineno-1:constructor.end_lineno])+'\n'
controller=ast.parse((PACKET/'r4_controller.py').read_bytes())
run=next(node for node in controller.body if isinstance(node,ast.ClassDef) and node.name=='Run')
run.body=[node for node in run.body if isinstance(node,ast.FunctionDef) and node.name in ['event','reserve_native','release_native']]
scope=dict(os=os,json=json,time=time,require=require,fsync_dir=fsync_dir)
exec(compile(ast.Module(body=[run],type_ignores=[]),'<exact Run methods>','exec'),scope)
Run=scope['Run']
results=[]
def observe(name,code,mode='exited',registration=False):
    folder=ROOT/name;folder.mkdir(mode=0o700)
    r=object.__new__(Run);r.root=folder;r.stage='storage-migrations';r.journal=folder/'journal.jsonl'
    r.admission={'expiresEpoch':time.time()+30};r.psql_active=0;r.psql_total=0
    child=folder/'child.py';ready=folder/'ready'
    write(child,"import sys,time,pathlib\nprint('R4 independent stdout',flush=True)\nprint('R4 independent stderr',file=sys.stderr,flush=True)\npathlib.Path(sys.argv[1]).write_text('ready')\n"+('sys.exit(7)\n' if mode=='exited' else 'time.sleep(5)\n'))
    fault=OSError('independent named selector failure');state={'p':None,'writes':[],'selectorClosed':False,'syncs':[]}
    class Input:
        def __init__(self,p):self.p=p
        def write(self,data):state['writes'].append(data);return self.p.write(data)
        def __getattr__(self,n):return getattr(self.p,n)
    def launch(*args,**kw):
        try:p=subprocess.Popen(*args,**kw)
        except OSError as e:state['error']=e;raise
        state['p']=p;p.stdin=Input(p.stdin)
        if mode=='exited':assert p.wait(timeout=2)==7
        else:
            end=time.monotonic()+2
            while not ready.exists() and time.monotonic()<end:time.sleep(.005)
            assert ready.exists() and p.poll() is None,'child readiness failed'
        return p
    def selector_failure():raise fault
    class PartialSelector:
        def __init__(self):self.actual=selectors.DefaultSelector();self.count=0
        def register(self,*args):
            self.count+=1
            if self.count==2:raise fault
            return self.actual.register(*args)
        def close(self):self.actual.close();state['selectorClosed']=True
    def sync(fd):state['syncs'].append(os.readlink('/proc/self/fd/'+str(fd)));os.fsync(fd)
    os_proxy=SimpleNamespace(**{n:getattr(os,n) for n in ['chmod','killpg','set_blocking','read']},fsync=sync)
    s=dict(os=os_proxy,time=time,signal=signal,PRIVATE=ROOT,canonical=canonical,sha=sha,write=write,require=require,
        subprocess=SimpleNamespace(Popen=launch,PIPE=subprocess.PIPE,TimeoutExpired=subprocess.TimeoutExpired),
        selectors=SimpleNamespace(DefaultSelector=PartialSelector if registration else selector_failure,EVENT_READ=selectors.EVENT_READ))
    exec(compile(code,'<exact independent constructor>','exec'),s)
    obj=object.__new__(s['Keeper']);caught=None
    try:
        argv=[str(folder/'absent-executable')] if mode=='no-pid' else ['/usr/bin/python3','-B',str(child),str(ready)]
        try:obj.__init__(r,argv,{'PATH':'/usr/bin:/bin','PYTHONDONTWRITEBYTECODE':'1'})
        except OSError as e:caught=e
        assert caught is (state['error'] if mode=='no-pid' else fault),'original exception identity lost'
        events=[json.loads(line) for line in r.journal.read_text().splitlines()]
        record={'case':name,'mode':mode,'registration':registration,'events':events,'slots':r.psql_active,
            'stdout':obj.out.read_text(),'stderr':obj.err.read_text(),'destinationsClosed':all(x.closed for x in obj.streams),
            'syncedDestinations':all(str(p) in state['syncs'] for p in [obj.out,obj.err]),
            'originalExceptionPreserved':True,'stdinWrites':state['writes'],'selectorClosed':state['selectorClosed']}
        p=state['p']
        if p is not None:
            record.update(pid=p.pid,exit=p.returncode,pipesClosed=all(getattr(p,n).closed for n in ['stdin','stdout','stderr']))
            try:os.waitpid(p.pid,os.WNOHANG)
            except ChildProcessError:record['reaped']=True
            else:record['reaped']=False
        write(folder/'observation.json',canonical(record))
        return record
    finally:
        p=state['p']
        if p is not None:
            if p.poll() is None:p.terminate();p.wait(timeout=3)
            for n in ['stdin','stdout','stderr']:
                pipe=getattr(p,n)
                if not pipe.closed:pipe.close()
        assert (PACKET/'r4_services.py').read_bytes()==source

def complete(r):
    events=[e for e in r['events'] if e['event']=='keeper-startup-terminal-failure']
    assert len(events)==1,'terminal missing'
    e=events[0]
    expected={'classification':'startup-failure','errorType':'FileNotFoundError' if r['mode']=='no-pid' else 'OSError',
        'startupPhase':'no-pid' if r['mode']=='no-pid' else 'postspawn-setup','externalRequestOutcome':'UNKNOWN',
        'replayAllowed':False,'backendCancellationProved':False,'transactionOutcomeProved':False}
    for k,v in expected.items():assert e[k]==v,'terminal field differs: '+k
    for n in ['stdout','stderr']:
        raw=r[n].encode();want=b'' if r['mode']=='no-pid' else ('R4 independent '+n+'\n').encode()
        assert raw==want,'diagnostic lost: '+n
        assert e[n+'Sha256']==sha(raw),'hash differs: '+n
    assert r['slots']==0 and r['destinationsClosed'] and r['syncedDestinations'],'slot/stream/fsync custody differs'
    assert not r['stdinWrites'] and all('request' not in e['event'] for e in r['events']),'follow-on request'
    if r['registration']:assert r['selectorClosed'],'selector not closed'
    if r['mode']=='no-pid':assert all(e[n] is None for n in ['pid','exit','signal']) and e['reaped'] is False,'no-PID identity differs'
    else:
        assert e['pid']==r['pid'] and e['exit']==r['exit']==(7 if r['mode']=='exited' else -15),'identity/exit differs'
        assert e['signal']==(None if r['mode']=='exited' else 15) and e['reaped'] is True and r['reaped'] and r['pipesClosed'],'reap/signal/pipe custody differs'
    return e

try:
    complete(observe('harmless','# independent harmless comment\n'+text));results.append({'case':'harmless','result':'SURVIVED'})
    for name,mode,registration in [('exited7','exited',False),('running','running',False),('partial-registration','running',True),('no-pid','no-pid',False)]:
        complete(observe(name,text,mode,registration));results.append({'case':name,'result':'MATCH'})
    for name,old,new,reason in [
        ('drain-removed','for pipe,sink in zip([self.process.stdout,self.process.stderr],self.streams):','for pipe,sink in []:','diagnostic lost: stdout'),
        ('hash-corrupted','stdoutSha256=sha(self.out.read_bytes())',"stdoutSha256='0'*64",'hash differs: stdout'),
        ('terminal-removed',"run.event('keeper-startup-terminal-failure'","run.event('removed-terminal'",'terminal missing')]:
        assert old in text
        observed=observe(name,text.replace(old,new))
        try:complete(observed)
        except AssertionError as error:
            assert str(error)==reason,(name,str(error));results.append({'case':name,'result':'NAMED_ASSERTION_FAILURE','reason':reason})
        else:raise AssertionError('named mutation survived: '+name)
finally:assert (PACKET/'r4_services.py').read_bytes()==source
complete(observe('restored',text));results.append({'case':'restored','result':'MATCH','sourceSha256':sha(source)})
direction=subprocess.run(['/usr/bin/npm','run','product:direction:check'],cwd='/home/nathaniel/.t3/worktrees/openplan/t3-e52fa824/openplan',capture_output=True,timeout=45)
write(ROOT/'direction.stdout',direction.stdout);write(ROOT/'direction.stderr',direction.stderr)
write(ROOT/'direction-terminal.json',canonical({'exit':direction.returncode,'stdoutSha256':sha(direction.stdout),'stderrSha256':sha(direction.stderr)}))
assert direction.returncode==0,'direction check failed'
write(ROOT/'complete.json',canonical({'results':results,'directionExit':direction.returncode,'nativeOperation':False,'nativeAdmission':False,
    'blind':'Selected local constructor failures only. No native SQL/backend, cleanup failure, disk failure, host loss or SIGKILL acceptance.'}))
print(json.dumps({'observations':len(results),'directionExit':direction.returncode,'nativeOperation':False}))
