"""Fourth future pure step: custody, restoration and bounded-window controls."""
import hashlib
import json
import os
from pathlib import Path

import controls
import window

HERE=Path(__file__).resolve().parent
ROOT=window.ROOT


def check(value,name):
    if not value:raise AssertionError(name)


def pin(path):
    info=path.lstat();check(path.is_file() and not path.is_symlink(),'final-file-custody')
    return {'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'bytes':info.st_size,
        'mode':info.st_mode&0o777,'uid':info.st_uid,'gid':info.st_gid}


def main():
    os.umask(0o077);window.verify_prepared()
    frozen=json.loads((ROOT/'frozen-design-pins.json').read_bytes())['files']
    for name,expected in frozen.items():
        for path in [HERE/name,ROOT/'frozen-design'/name]:
            check(hashlib.sha256(path.read_bytes()).hexdigest()==expected['sha256'] and path.stat().st_size==expected['bytes'],'frozen-seven-unchanged')
    for name,expected in json.loads((ROOT/'selected-before.json').read_bytes()).items():check(pin(Path(name))==expected,'external-retained-custody')
    for name in controls.NAMES:check((ROOT/'runtime'/name).read_bytes()==(HERE/'runtime'/name).read_bytes(),'runtime-finally-exact-source')
    check(not (ROOT/'catalogue-admission.json').exists() and not (ROOT/'catalogue-attempt').exists(),'no-native-authority-or-attempt')
    source_files=[HERE/name for name in ['prepare.py','controls.py','window.py','final_checks.py']]+[HERE/'runtime'/name for name in controls.NAMES]
    for path in source_files:compile(path.read_bytes(),str(path),'exec')
    for name,anchor,_,_,_ in controls.MUTANTS:check((HERE/'runtime'/name).read_text().count(anchor)==1,'final-unique-mutation-anchor')
    args=window.argv()
    check(args.count('--unshare-net')==1 and args.count('--dev-bind')==1,'isolated-pure-window')
    index=args.index('--dev-bind');check(args[index:index+4]==['--dev-bind','/dev/null','/dev/null','--'],'devnull-final-bind-before-env')
    for value in ['MemoryMax=512M','MemorySwapMax=0','CPUQuota=50%','TasksMax=64','RuntimeMaxSec=180']:check(args.count(value)==1,'finite-unit-limit')
    check(args[-4:]==['/usr/bin/python3','-B',str(HERE/'window.py'),'--inner'],'exact-inner-argv')
    good={'memory.max':'536870912','memory.swap.max':'0','cpu.max':'50000 100000','pids.max':'64'}
    source=(HERE/'window.py').read_text();anchor="raise ValueError('test-resource-refusal')"
    check(source.count(anchor)==1,'resource-anchor-unique')
    variants=[('harmless',source+'\n# harmless preparation note\n',False),('missing-resource-guard',source.replace(anchor,'pass # deliberate omitted resource guard'),True)]
    resource_results=[]
    for name,text,mutant in variants:
        namespace={'__name__':'pure_window_control','__file__':str(HERE/'window.py')};exec(compile(text,str(HERE/'window.py'),'exec'),namespace)
        namespace['check_resources'](good);bad=dict(good);bad['memory.swap.max']='1'
        actual=controls.failure(lambda:controls.refuses(lambda:namespace['check_resources'](bad),'test-resource-refusal','resource-refusal'))
        check(controls.killed(actual,'resource-refusal') if mutant else actual is None,'resource-control-exact-outcome')
        resource_results.append({'name':name,'outcome':'KILLED' if mutant else 'SURVIVED','failure':actual})
    window.check_resources(good)
    results=json.loads((ROOT/'pure-controls/results.json').read_bytes())
    check(results['nativeDispatches']==0 and results['cases'][0]['outcome']=='SURVIVED','inert-control-receipt')
    check(all(x['outcome']=='KILLED' and x['exactFailure'].startswith('AssertionError:') for x in results['cases'] if 'mutant' in x['name']),'named-control-receipts')
    check(not list((ROOT/'runtime').glob('__pycache__')),'no-bytecode')
    window.emit(ROOT/'final-checks.json',{'status':'pure-checks-complete','nativeDispatches':0,'resourceControls':resource_results,
        'restoration':{name:pin(ROOT/'runtime'/name) for name in controls.NAMES},
        'sourceClosureComplete':False,'fixtureLaunchable':False,'nativeCatalogue':'UNPROVED','priorPhysicalKindOrOIDEquivalence':'UNPROVED'})
    print(json.dumps({'finalChecks':'pure-only','nativeDispatches':0,'fixturesHeld':True}))


if __name__=='__main__':main()
