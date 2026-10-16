import io,json,os,sys,types,inspect
from pathlib import Path
import prepare
R=prepare.ROOT;source=prepare.SOURCE/'journal.py';original=source.read_bytes();out=R/'uid-campaign';out.mkdir(mode=0o700)
class Pipe(io.BytesIO):
    def close(self):self.data=self.getvalue();super().close()
def probe(module,trial):
    records=[]
    for uid in [0,1000,4242,65534]:
        root=trial/('uid-'+str(uid));root.mkdir(mode=0o700)
        module.os=types.SimpleNamespace(**dict(vars(os),getuid=lambda:uid,geteuid=lambda:9876))
        class Process:
            def __init__(self,argv,stdin,stdout,stderr,env):
                assert argv==['inert-only'];self.stdin=Pipe();self.pid=12345;self.env=env
                records.append(env)
            def wait(self,timeout):return 0
        module.subprocess=types.SimpleNamespace(Popen=Process,PIPE=-1)
        for name in ['start','run']:
            assert inspect.signature(getattr(module.Transport,name)).parameters['manager'].kind==inspect.Parameter.KEYWORD_ONLY,'manager-selector-not-keyword-only'
        transport=module.Transport(root)
        transport.run(['inert-only'],manager=True)
        transport.run(['inert-only'])
        base={'PATH':'/usr/bin:/bin','HOME':'/home/nathaniel','LANG':'C.UTF-8'}
        assert records[-2]==dict(base,XDG_RUNTIME_DIR='/run/user/'+str(uid)),'manager-real-uid-not-derived'
        assert records[-1]==base,'ordinary-uid-location-leaked'
        assert json.loads((root/'request-001/intent.json').read_text())['environment']==records[-2],'uid-intent-not-exact'
    return {'uids':[0,1000,4242,65534],'Popen':'inert-only','OSIdentityActuallyChanged':False}
rows=[]
faults=[('effective-uid',"str(os.getuid())","str(os.geteuid())",'manager-real-uid-not-derived'),('hardcoded-uid',"str(os.getuid())","'1000'",'manager-real-uid-not-derived'),('positional-selector','data=None, *, manager=False','data=None, manager=False','manager-selector-not-keyword-only')]
trials=[('baseline',None),('harmless',None)]+[(f[0],f) for f in faults]+[('restored',None)]
for name,fault in trials:
    trial=out/name;trial.mkdir(mode=0o700);path=trial/'subject.py';path.write_bytes(original);path.chmod(0o600)
    try:
        if name=='harmless':path.write_bytes(original+b'\n# Harmless UID review comment.\n')
        if fault:
            assert original.decode().count(fault[1])==1
            path.write_text(original.decode().replace(fault[1],fault[2],1))
        (trial/'executed-input.py').write_bytes(path.read_bytes())
        module=types.ModuleType('subject_'+name);module.__file__=str(path)
        exec(compile(path.read_text(),str(path),'exec'),module.__dict__)
        try:detail=probe(module,trial)
        except AssertionError as error:
            assert fault and str(error)==fault[3],(name,str(error));outcome='KILLED';detail={'namedAssertion':str(error)}
        else:
            assert not fault;outcome='SURVIVED' if name=='harmless' else 'PASS'
        rows.append({'trial':name,'outcome':outcome,'details':detail,'executedSHA256':prepare.sha(trial/'executed-input.py')})
    finally:path.write_bytes(original)
    assert path.read_bytes()==original and path.stat().st_mode&0o777==0o600,'uid-restoration'
prepare.write(out/'result.json',{'rows':rows,'restoredSourceSHA256':prepare.sha(source),'blind':'Fake os.getuid/geteuid and inert Popen test derivation only. No user identity, runtime directory, socket or authentication is observed.'})
# Actual launch failure with real namespaces and journal. The fake Popen raises before any manager connection.
sys.path.insert(0,str(prepare.SOURCE))
import controller,journal,policy
root=R/'manager-failure';root.mkdir(mode=0o700);(root/'admissions').mkdir(mode=0o700)
plan=json.loads((R/'plan.json').read_text());journal.record(root/'plan.json',plan)
prepare.bindings(root/'bindings',prepare.SOURCE)
admission={'stage':'observe','packageSHA256':prepare.sha(root/'bindings/package-pins.json'),'planSHA256':prepare.sha(root/'plan.json'),'predecessorSHA256':None,'sourceCommit':policy.SOURCE,'appTree':policy.TREE,'memoryBytes':1073741824,'swapBytes':0,'cpuPercent':50,'independentReviewSHA256':'b'*64}
journal.record(root/'admissions/observe.json',admission)
controller.ROOT=root;controller.BINDINGS=root/'bindings';calls=[];old=journal.subprocess
def failed(argv,**kwargs):calls.append({'argv':argv,'env':kwargs['env']});raise OSError('inert-manager-unavailable')
journal.subprocess=types.SimpleNamespace(Popen=failed,PIPE=-1)
try:
    try:controller.launch('observe')
    except OSError as e:assert str(e)=='inert-manager-unavailable'
    else:raise AssertionError('inert-manager-failure-not-propagated')
    stage=root/'stages/observe';request=stage/'manager/request-001'
    assert (request/'failure.json').exists() and not (stage/'complete.json').exists() and not (stage/'manager-terminal.json').exists(),'inert-failure-custody'
    try:controller.launch('observe')
    except FileExistsError:pass
    else:raise AssertionError('inert-failed-launch-retried')
    try:controller.ready('allocate')
    except FileNotFoundError:pass
    else:raise AssertionError('inert-failed-launch-successor')
    assert len(calls)==1,'inert-failed-launch-reached-second-Popen'
finally:journal.subprocess=old
prepare.write(root/'result.json',{'PopenCalls':len(calls),'failure':'synthetic OSError at replaced boundary','retry':'exclusive stage refusal','successor':'missing completion refusal','nativeManagerConnected':False})
print(json.dumps({'uidTrials':len(rows),'harmless':1,'namedFaults':len(faults),'failureFence':'retained; retry/successor refused','nativeOperations':0}))
