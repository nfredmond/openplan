"""Future final pure step. Exact restoration, custody and small wrapper controls."""
import errno
import hashlib
import json
import os
from pathlib import Path
import controls
import window

HERE=Path(__file__).resolve().parent
ROOT=window.ROOT


def check(value,label):
    if not value:raise AssertionError(label)


def pin(path):
    s=path.lstat();check(path.is_file() and not path.is_symlink(),'final-file-kind')
    return {'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'bytes':s.st_size,'mode':s.st_mode&0o777,'uid':s.st_uid,'gid':s.st_gid}


def wrong_errno_refuses(call):
    original=os.open
    def missing(*args,**kwargs):raise FileNotFoundError(errno.ENOENT,'INERT_MISSING_LABEL')
    os.open=missing
    try:
        try:call(Path('/INERT_PATH_NOT_OPENED'))
        except OSError as error:check(error.errno==errno.ENOENT,'pure-readonly-exact-errno');return
        check(False,'pure-readonly-preserves-other-errno')
    finally:os.open=original


def wrapper_controls():
    text=(HERE/'window.py').read_text();good={'memory.max':'536870912','memory.swap.max':'0','cpu.max':'50000 100000','pids.max':'64'}
    bad=dict(good);bad['memory.swap.max']='1'
    anchors=[("raise ValueError('pure-resource-refusal')",'pass # supplied missing resource guard','pure-resource-refusal-control'),
        ('if error.errno!=errno.EROFS:raise','if False:raise','pure-readonly-preserves-other-errno')]
    result=[]
    for name,source,label in [('harmless',text+'\n# harmless wrapper note\n',None)]+[(label,text.replace(anchor,replacement),label) for anchor,replacement,label in anchors]:
        for anchor,_,_ in anchors:check(text.count(anchor)==1,'pure-wrapper-unique-anchor')
        namespace={'__name__':'inert_wrapper_control','__file__':str(HERE/'window.py')}
        exec(compile(source,str(HERE/'window.py'),'exec'),namespace)
        namespace['check_resources'](good)
        if label=='pure-readonly-preserves-other-errno':
            actual=controls.failure(lambda:wrong_errno_refuses(namespace['readonly_probe']))
        else:
            actual=controls.failure(lambda:controls.refuses(lambda:namespace['check_resources'](bad),'pure-resource-refusal','pure-resource-refusal-control'))
            if label is None:wrong_errno_refuses(namespace['readonly_probe'])
        check(actual is None if label is None else controls.killed(actual,label),'pure-wrapper-exact-outcome')
        result.append({'name':name,'outcome':'SURVIVED' if label is None else 'KILLED','failure':actual})
    return result


def main():
    os.umask(0o077);window.verify_prepared()
    for name,expected in json.loads((ROOT/'selected-before.json').read_bytes()).items():check(pin(Path(name))==expected,'final-external-custody')
    restored={}
    for name in controls.NAMES:
        path=ROOT/'runtime'/name
        check(path.read_bytes()==(HERE.parent/'runtime'/name).read_bytes(),'final-runtime-restored')
        check(path.stat().st_mode&0o777==0o600,'final-runtime-mode');restored[name]=pin(path)
    for name in ['catalogue-admission.json','catalogue-attempt']:check(not os.path.lexists(ROOT/name),'final-no-native-authority')
    plan=json.loads((HERE/'mutation-plan.json').read_bytes());result=json.loads((ROOT/'trigger-controls/results.json').read_bytes())
    check(result['combinedPrefix']['acceptedHarmless']['outcome']=='SURVIVED','final-harmless-survived')
    check(sum(row['outcome']=='KILLED' for row in result['cases'])==len(plan[15:20]),'final-exact-named-kills')
    check(result['combinedPrefix']['finiteIntactObservationAcceptedByRoot'] is True and len(result['readers'])==6,'final-focused-controls-count')
    check(result['nativeDispatches']==0 and result['oldCampaignReplayed'] is False,'final-inert-tier')
    for name in ['prepare.py','controls.py','window.py','final_checks.py']:
        path=HERE/name;compile(path.read_bytes(),str(path),'exec')
    for name in controls.NAMES:
        path=HERE.parent/'runtime'/name;compile(path.read_bytes(),str(path),'exec')
    args=window.argv();index=args.index('--dev-bind')
    check(args[index:index+4]==['--dev-bind','/dev/null','/dev/null','--'],'final-devnull-only-bind')
    check(args.count('--unshare-net')==1,'final-network-unshared')
    for field in ['RuntimeMaxSec=180','MemoryMax=512M','MemorySwapMax=0','CPUQuota=50%','TasksMax=64']:check(args.count(field)==1,'final-resource-argv')
    check(not list((ROOT/'runtime').glob('__pycache__')),'final-no-runtime-bytecode')
    wrapper=wrapper_controls();window.verify_prepared()
    window.emit(ROOT/'final-checks.json',{'status':'PURE_ONLY','restored':restored,'wrapperControls':wrapper,
        'nativeDispatches':0,'oldCampaignReplayed':False,'sourceClosureComplete':False,'fixtureLaunchable':False,
        'limits':['supplied process model, no PostgreSQL parser/evaluator proof','prior physical kind/OID unproved','old failed final target after-comparison unassessed']})
    print(json.dumps({'finalChecks':'PURE_ONLY','namedMutants':len(plan[15:20]),'wrapperMutants':2,'nativeDispatches':0}))


if __name__=='__main__':main()
