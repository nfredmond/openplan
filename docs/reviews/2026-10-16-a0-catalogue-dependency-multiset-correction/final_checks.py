"""Future final pure step. No subject import or native entrypoint."""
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
    # These two source-pattern controls construct no catalogue/controller.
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
        if label=='pure-readonly-preserves-other-errno':actual=controls.failure(lambda:wrong_errno_refuses(namespace['readonly_probe']))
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
        check(path.read_bytes()==(HERE/'runtime'/name).read_bytes(),'final-runtime-restored')
        check(path.stat().st_mode&0o777==0o600,'final-runtime-mode');restored[name]=pin(path)
    for name in ['catalogue-admission.json','catalogue-attempt','root-preflight.json','root-operation-intent.json','outer.py']:
        check(not os.path.lexists(ROOT/name),'final-no-native-authority')
    plan=json.loads((HERE/'mutation-plan.json').read_bytes());parent=ROOT/'dependency-controls'
    result=json.loads((parent/'results.json').read_bytes());cases=result['cases']
    check(len(cases)==50 and cases[0]=={'name':'harmless','outcome':'SURVIVED'},'final-first-harmless')
    check(sum(x['outcome']=='ACCEPTED_SUPPLIED' for x in cases)==3,'final-supplied-acceptance-count')
    check(sum(x['outcome']=='REFUSED_EXACT' for x in cases)==24,'final-intact-refusal-count')
    killed=[x for x in cases if x['outcome']=='KILLED']
    check(len(plan)==len(killed)==22,'final-exact-named-kill-count')
    for item,row in zip(plan,killed):
        check(row['name']==item['name'] and row['failure']=='AssertionError:'+item['expected'],'final-exact-named-kill')
        outcome=json.loads((parent/item['name']/'outcome.json').read_bytes())
        check(outcome=={'actual':row['failure'],'expected':row['failure']},'final-outcome-receipt')
    label='dependency-reader-exact'
    expected_readers=[{'actual':actual,'accepted':accepted} for actual,accepted in [
        (None,False),('AssertionError:'+label,True),('AssertionError:'+label+':wrong-refusal:OTHER',False),
        ('ValueError:'+label,False),('IndexError:'+label,False),('JSONDecodeError:'+label,False)]]
    check(result['readers']==expected_readers,'final-exact-readers')
    check(result['nativeDispatches']==0 and result['oldCampaignReplayed'] is False,'final-inert-tier')
    constructions=sorted(parent.glob('*/capture'))
    check(len(constructions)==51,'final-construction-count')
    requests=0
    for attempt in constructions:
        rows=sorted(attempt.glob('request-*'));check(1<=len(rows)<=7,'final-request-count')
        for index,folder in enumerate(rows,1):
            check(folder.name=='request-'+str(index).zfill(3),'final-request-sequence')
            intent=json.loads((folder/'intent.json').read_bytes());terminal=json.loads((folder/'terminal.json').read_bytes())
            returned=json.loads((folder/'returned-process.json').read_bytes())
            check(type(returned['pid']) is int and returned['pid']>0,'final-supplied-pid')
            check(intent['retry']=='FORBIDDEN' and intent['uid']==os.getuid(),'final-request-custody')
            check(intent['inputSHA256']==window.sha(folder/'input.bin'),'final-input-bytehash')
            for label in ['stdout','stderr']:
                raw=(folder/(label+'.bin')).read_bytes()
                check(terminal[label+'SHA256']==hashlib.sha256(raw).hexdigest() and terminal[label+'Bytes']==len(raw),'final-stream-custody')
            requests+=1
    for folder in [parent/'harmless']+[parent/x['name'] for x in plan]:
        check(json.loads((folder/'restoration.json').read_bytes())==result['restored'],'final-per-fault-restoration')
    check(json.loads((parent/'final-restoration.json').read_bytes())==result['restored'],'final-finally-restoration')
    restored_capture=parent/'restored/capture'
    check((restored_capture/'complete.json').is_file() and len(list(restored_capture.glob('request-*')))==7,'final-restored-seven-requests')
    args=window.argv();index=args.index('--dev-bind')
    check(args[index:index+4]==['--dev-bind','/dev/null','/dev/null','--'] and args.count('--dev-bind')==1,'final-devnull-only-bind')
    check(args.count('--unshare-net')==1,'final-network-argv')
    for field in ['RuntimeMaxSec=180','MemoryMax=512M','MemorySwapMax=0','CPUQuota=50%','TasksMax=64']:check(args.count(field)==1,'final-resource-argv')
    check(not list((ROOT/'runtime').glob('__pycache__')),'final-no-runtime-bytecode')
    wrapper=wrapper_controls();window.verify_prepared()
    window.emit(ROOT/'final-checks.json',{'status':'PURE_ONLY','restored':restored,'wrapperControls':wrapper,
        'constructions':len(constructions),'suppliedRequests':requests,'nativeDispatches':0,'oldCampaignReplayed':False,
        'sourceClosureComplete':False,'fixtureLaunchable':False,
        'limits':['supplied process and real FD only; no PostgreSQL parser/evaluator proof','prior physical and sequence equivalence unproved',
            'old failed native AFTER and backend death unassessed','named mount/net/resource observations only; inherited submounts unassessed']})
    print(json.dumps({'finalChecks':'PURE_ONLY','namedMutants':22,'wrapperMutants':2,'nativeDispatches':0}))


if __name__=='__main__':main()
