"""Unexecuted focused parent controls. No catalogue subject import or old replay."""
import hashlib
import json
import os
from pathlib import Path
import runpy
import sys
from types import SimpleNamespace

ROOT=Path('/home/nathaniel/.local/state/openplan/a0-namespace-catalogue-operation-proposal-20261016/trial02')
HERE=Path(__file__).resolve().parent
BASE=(HERE/'outer.py').read_bytes()
FIXED_PLAN=json.loads((HERE/'NATIVE_PLAN.json').read_bytes())


def check(value,label):
    if not value:raise AssertionError(label)


def failure(call):
    try:call()
    except BaseException as error:return type(error).__name__+':'+str(error)
    return None


def killed(value,label):return value=='AssertionError:'+label


def raises(error):raise error


def refuses(call,reason,label):
    try:call()
    except ValueError as error:
        check(str(error)==reason,label+':wrong-refusal:'+str(error));return
    check(False,label)


def write(path,value):
    raw=(json.dumps(value,sort_keys=True)+'\n').encode() if type(value) is not bytes else value
    fd=os.open(path,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
    with os.fdopen(fd,'wb') as out:out.write(raw);out.flush();os.fsync(out.fileno())


def pin(path):
    info=path.lstat()
    return {'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'bytes':info.st_size,'mode':info.st_mode&0o777,'uid':info.st_uid,'gid':info.st_gid}


class Selector:
    def __init__(self):self.keys={}
    def __enter__(self):return self
    def __exit__(self,*args):self.keys.clear()
    def register(self,pipe,event,label):self.keys[pipe.fileno()]=SimpleNamespace(fd=pipe.fileno(),fileobj=pipe,data=label)
    def unregister(self,pipe):return self.keys.pop(pipe.fileno())
    def get_map(self):return self.keys
    def select(self,timeout):return [(key,0) for key in self.keys.values()]


class Surface:
    def __init__(self,m,scenario):
        self.m=m;self.scenario=scenario;self.fd=None;self.acquired=False;self.calls=0
        self.ends={};self.pipes=[];self.others=[];self.violations=[]
    def held(self):
        if not self.acquired or self.fd is None:return False
        try:self.original_fstat(self.fd);return True
        except OSError:return False
    def flag(self,condition,label):
        if not condition:self.violations.append(label)
    def popen(self,argv,**kwargs):
        self.calls+=1;self.flag(self.held(),'parent-lock-through-wait')
        self.flag(argv==FIXED_PLAN['managerArgv'] and self.globs['ARGV']==FIXED_PLAN['managerArgv'] and self.globs['DEADLINE']==205
                  and self.globs['BOUNDS']=={'stdout':1048576,'stderr':65536},'parent-collector-contract')
        check(kwargs=={'stdin':-3,'stdout':-1,'stderr':-1,'env':self.namespace['manager_env'](),'close_fds':True},'parent-clean-popen')
        attempt=self.m.SUBJECT/'catalogue-attempt';attempt.mkdir(mode=0o700,exist_ok=True)
        inv='3'*32 if self.scenario=='invocation' else '2'*32
        pid=True if self.scenario=='pid' else 9991
        write(attempt/'manager-ack.json',{'unitName':self.m.UNIT,'entry':{'invocation':inv,'pid':pid},'properties':{'InvocationID':'2'*32,'MainPID':pid}})
        write(attempt/'complete.json',{'stage':'catalogue','status':'capture-complete','source':self.m.SOURCE,'app':self.m.APP,
            'sourceClosureComplete':self.scenario=='closure','fixtureLaunchable':False,'tier':'INERT_SUPPLIED_ONLY'})
        if self.scenario=='final-source':(self.m.ROOT/'sealed.txt').write_bytes(b'inert altered source')
        if self.scenario=='final-admission':
            path=self.m.SUBJECT/'catalogue-admission.json';path.write_bytes(path.read_bytes()+b' ')
        if self.scenario=='final-intent':
            path=self.m.ROOT/'root-operation-intent.json';path.write_bytes(path.read_bytes()+b' ')
        stderr=('Running as unit: '+self.m.UNIT+'.service; invocation ID: '+'2'*32+'\nFinished with result: success\nMain processes terminated with: code=exited, status=0/SUCCESS\n').encode()
        for label,raw in [('stdout',b''),('stderr',stderr)]:
            readfd,writefd=os.pipe();os.set_blocking(readfd,False);os.set_blocking(writefd,False)
            pipe=os.fdopen(readfd,'rb',buffering=0);setattr(self,label,pipe);self.pipes.append(pipe);self.others.append(writefd);self.ends[readfd]=[writefd,raw]
        return SimpleNamespace(pid=9990,stdout=self.stdout,stderr=self.stderr,wait=lambda timeout:5 if self.scenario=='nonzero' else 0)
    def __enter__(self):
        self.old=(os.read,os.fstat,self.m.fcntl.flock);self.original_read,self.original_fstat,self.original_flock=self.old
        def flock(fd,operation):
            self.fd=fd.fileno() if hasattr(fd,'fileno') else fd
            if operation==self.m.fcntl.LOCK_UN:self.acquired=False;return
            check(operation==self.m.fcntl.LOCK_EX|self.m.fcntl.LOCK_NB,'parent-lock-mode')
            if self.scenario=='busy-lock':raise BlockingIOError('INERT_BUSY_LOCK')
            self.acquired=True
        def fstat(fd):
            info=self.original_fstat(fd)
            if self.scenario=='lock-owner' and os.readlink('/proc/self/fd/'+str(fd))==str(self.m.LOCK):
                return SimpleNamespace(st_mode=info.st_mode,st_uid=info.st_uid+1)
            return info
        def read(fd,size):
            if fd not in self.ends:return self.original_read(fd,size)
            self.flag(self.held(),'parent-lock-through-wait');other,raw=self.ends[fd]
            if not raw:return b''
            part=raw[:min(size,4096)];count=os.write(other,part);self.ends[fd][1]=raw[count:]
            return self.original_read(fd,count)
        self.m.fcntl.flock=flock;os.fstat=fstat;os.read=read
        original=self.m.collector
        def load():
            namespace,collect=original();self.namespace=namespace;self.globs=collect.__globals__
            self.old_process=(self.globs['subprocess'].Popen,self.globs['selectors'].DefaultSelector)
            self.globs['subprocess'].Popen=self.popen;self.globs['selectors'].DefaultSelector=Selector
            record=namespace['record']
            def probed(path,value):
                if path.name in ['terminal-custody.json','result.json']:self.flag(self.held(),'parent-lock-through-custody')
                record(path,value)
            namespace['record']=probed
            return namespace,collect
        self.original_collector=original;self.m.collector=load;self.m.main.__globals__['collector']=load;return self
    def __exit__(self,*args):
        self.m.collector=self.original_collector;self.m.main.__globals__['collector']=self.original_collector
        os.read,os.fstat,self.m.fcntl.flock=self.old
        if hasattr(self,'old_process'):
            self.globs['subprocess'].Popen,self.globs['selectors'].DefaultSelector=self.old_process
        for pipe in self.pipes:
            if not pipe.closed:pipe.close()
        for fd in self.others:os.close(fd)


def trial_body(folder,module,scenario,reason,label):
    namespace=runpy.run_path(str(module),run_name='a0_parent_inert_definitions');m=SimpleNamespace(**namespace)
    # Functions retain their real globals. Rebind only supplied inert custody paths.
    globs=m.main.__globals__;root=folder/'operation';root.mkdir(mode=0o700);subject=folder/'subject';subject.mkdir(mode=0o700)
    globs.update(ROOT=root,SUBJECT=subject,LOCK=folder/'compiler.lock');m=SimpleNamespace(**globs)
    write(m.LOCK,b'');write(root/'sealed.txt',b'inert sealed source')
    write(subject/'catalogue-bindings.json',{'tier':'INERT_ONLY'})
    write(subject/'source-review.md',b'INERT_SOURCE_REVIEW');write(subject/'operation-review.md',b'INERT_OPERATION_REVIEW')
    globs['SOURCE_REPORT_SHA']=m.sha(subject/'source-review.md');m.SOURCE_REPORT_SHA=globs['SOURCE_REPORT_SHA']
    if scenario=='source-review':(subject/'source-review.md').write_bytes(b'INERT_WRONG_REVIEW')
    write(root/'operation-source-pins.json',{'files':{str(root/'sealed.txt'):pin(root/'sealed.txt'),str(m.COLLECTOR):pin(m.COLLECTOR)}})
    preflight={key:True for key in ['sourceExact','runtimeExact','externalAuthorityExact','priorScopeAndActual18Exact','singleUsePathsAbsent',
        'capacityAccepted','containerExact','unitAvailable','compilerWindowExclusive','canonicalFencesUnchanged','readOnlyFootprintAccepted','nativeReadOnlyLimitsAccepted']}
    preflight['at']=int(m.time.time())-61 if scenario=='stale-preflight' else int(m.time.time())
    if scenario=='preflight':preflight['capacityAccepted']=False
    write(root/'root-preflight.json',preflight)
    start=int(m.time.time())-400 if scenario=='expired' else int(m.time.time())-1;end=start+300
    admission={'schema':1,'stage':'catalogue','target':m.TARGET,'oid':6227945,'systemIdentifier':'7683856985084612646',
        'source':m.SOURCE,'app':m.APP,'connector':m.CONNECTOR,'unit':m.UNIT,'uid':os.getuid(),
        'nativeOperationGranted':1 if scenario=='native-type' else True,'exclusive':True,'memoryBytes':536870912,'swapBytes':0,
        'cpuPercent':50,'tasksMax':64,'runtimeSeconds':180,'notBefore':start,'notAfter':end,
        'operationProposalPinsSHA256':m.sha(root/'operation-source-pins.json'),'sourceReviewSHA256':m.sha(subject/'source-review.md'),
        'operationReviewSHA256':m.sha(subject/'operation-review.md'),'bindingsSHA256':'0'*64 if scenario=='admission-join' else m.sha(subject/'catalogue-bindings.json'),
        'preflightSHA256':m.sha(root/'root-preflight.json')}
    write(subject/'catalogue-admission.json',admission)
    intent={'admissionSHA256':m.sha(subject/'catalogue-admission.json'),'sourceReviewSHA256':m.sha(subject/'source-review.md'),
        'operationReviewSHA256':m.sha(subject/'operation-review.md'),'bindingsSHA256':m.sha(subject/'catalogue-bindings.json'),
        'preflightSHA256':m.sha(root/'root-preflight.json'),'operationProposalPinsSHA256':m.sha(root/'operation-source-pins.json'),
        'parentSourceSHA256':m.sha(module),'collectorSHA256':m.COLLECTOR_SHA,'argv':['INERT_OTHER_ARGV'] if scenario=='intent-join' else m.ARGV,
        'deadlineSeconds':205,'stdoutLimit':1048576,'stderrLimit':65536,'unit':m.UNIT,'uid':os.getuid(),
        'nativeOperationGranted':True,'exclusive':True,'notBefore':start,'notAfter':end,'retry':'FORBIDDEN'}
    write(root/'root-operation-intent.json',intent)
    if scenario=='source-pin':(root/'sealed.txt').write_bytes(b'inert wrong source')
    if scenario=='replay':(subject/'catalogue-attempt').mkdir(mode=0o700)
    if scenario=='missing-intent':(root/'root-operation-intent.json').unlink()
    if scenario=='missing-admission':(subject/'catalogue-admission.json').unlink()
    old_argv=sys.argv;sys.argv=[str(module),'--record-once']
    try:
        with Surface(m,scenario) as surface:
            if reason:refuses(m.main,reason,label)
            else:
                m.main()
                check(not surface.violations,surface.violations[0] if surface.violations else 'parent-model-contract')
        check(not surface.held(),'parent-lock-released')
    finally:sys.argv=old_argv


def trial(parent,name,source,scenario='baseline',reason=None,label=None):
    folder=parent/name;folder.mkdir(mode=0o700);module=folder/'outer.py';write(module,source)
    try:return trial_body(folder,module,scenario,reason,label)
    finally:
        module.write_bytes(BASE)
        check(module.read_bytes()==BASE,'parent-trial-finally-restored')
        write(folder/'restoration.json',{'executedSourceSHA256':hashlib.sha256(source).hexdigest(),
            'restoredSourceSHA256':hashlib.sha256(module.read_bytes()).hexdigest(),'tier':'INERT_ONLY'})


def main():
    os.umask(0o077);parent=ROOT/'parent-controls';parent.mkdir(mode=0o700)
    reader=[(lambda:None,False),(lambda:raises(AssertionError('named')),True),
        (lambda:refuses(lambda:raises(ValueError('other')),'expected','named'),False),
        (lambda:raises(ValueError('named')),False),(lambda:raises(IndexError('named')),False),
        (lambda:raises(json.JSONDecodeError('named','x',0)),False)]
    for call,wanted in reader:check(killed(failure(call),'named') is wanted,'parent-exact-reader')
    trial(parent,'harmless',BASE+b'\n# harmless parent annotation\n');trial(parent,'baseline',BASE)
    plan=json.loads((ROOT/'mutation-plan.json').read_bytes());results=[]
    for item in plan:
        anchor=item['anchor'].encode();check(BASE.count(anchor)==1,'parent-unique-anchor-'+item['name'])
        if item.get('reason'):
            trial(parent,item['name']+'-refusal',BASE,item['scenario'],item['reason'],item['label'])
        mutated=BASE.replace(anchor,item['replacement'].encode(),1)
        actual=failure(lambda:trial(parent,item['name']+'-mutant',mutated,item['scenario'],item.get('reason'),item['label']))
        check(killed(actual,item['label']),'parent-wrong-mutant-outcome-'+item['name']+':'+str(actual))
        results.append({'name':item['name'],'failure':actual,'outcome':'KILLED'})
    for scenario,reason in [('missing-intent','MISSING_ROOT_OPERATION_INTENT'),('missing-admission','MISSINGROOTADMISSION')]:
        trial(parent,scenario,BASE,scenario,reason,'parent-'+scenario)
    check(failure(lambda:trial(parent,'busy-lock',BASE,'busy-lock'))=='BlockingIOError:INERT_BUSY_LOCK','parent-busy-lock-refusal')
    trial(parent,'restored',BASE)
    check((HERE/'outer.py').read_bytes()==BASE,'parent-original-source-unchanged')
    write(parent/'results.json',{'tier':'INERT_PARENT_ONLY','harmless':'SURVIVED','namedMutants':results,'readerControls':6,
        'restoredSHA256':hashlib.sha256(BASE).hexdigest(),'nativeDispatches':0,'oldCampaignReplayed':False,
        'blind':['actual systemd/INV propagation and native sessions','PostgreSQL parser/rendering/wire behavior','database outside unit cap and blocking filesystem I/O','source closure/fixture/RLS/Auth/provider acceptance']})
    print(json.dumps({'newParentOnlyNamedMutants':len(results),'harmless':'SURVIVED','readerControls':6,'nativeDispatches':0}))


if __name__=='__main__':main()
