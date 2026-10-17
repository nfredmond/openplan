"""Future fourth pure step. Custody, exact restoration and finite resource oracle."""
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
    info=path.lstat();check(path.is_file() and not path.is_symlink(),'final-file-kind')
    return {'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'bytes':info.st_size,'mode':info.st_mode&0o777,'uid':info.st_uid,'gid':info.st_gid}


def main():
    os.umask(0o077);window.verify_prepared()
    inherited=json.loads((ROOT/'inherited-evidence-pins.json').read_bytes())
    for name,expected in inherited['files'].items():check(pin(Path(name))==expected,'original-evidence-unchanged')
    for name,expected in json.loads((ROOT/'selected-before.json').read_bytes()).items():check(pin(Path(name))==expected,'external-authority-custody')
    for name in controls.NAMES:check((ROOT/'runtime'/name).read_bytes()==(HERE/'runtime'/name).read_bytes(),'namespace-runtime-restored')
    check(not (ROOT/'catalogue-admission.json').exists() and not (ROOT/'catalogue-attempt').exists(),'no-native-catalogue')
    for name in ['prepare.py','controls.py','window.py','final_checks.py']:
        path=HERE/name;compile(path.read_bytes(),str(path),'exec')
    for name in controls.NAMES:
        path=HERE/'runtime'/name;compile(path.read_bytes(),str(path),'exec')
    args=window.argv();index=args.index('--dev-bind')
    check(args[index:index+4]==['--dev-bind','/dev/null','/dev/null','--'],'namespace-devnull-only')
    check(args.count('--unshare-net')==1,'namespace-network-unshared')
    for value in ['MemoryMax=512M','MemorySwapMax=0','CPUQuota=50%','TasksMax=64','RuntimeMaxSec=180']:check(args.count(value)==1,'namespace-finite-cap')
    source=(HERE/'window.py').read_text();anchor="raise ValueError('test-resource-refusal')"
    check(source.count(anchor)==1,'namespace-resource-anchor')
    good={'memory.max':'536870912','memory.swap.max':'0','cpu.max':'50000 100000','pids.max':'64'}
    outcomes=[]
    for name,text,mutant in [('harmless',source+'\n# harmless namespace resource note\n',False),('missing-guard',source.replace(anchor,'pass # deliberate missing resource refusal'),True)]:
        namespace={'__name__':'namespace_resource_control','__file__':str(HERE/'window.py')};exec(compile(text,str(HERE/'window.py'),'exec'),namespace)
        namespace['check_resources'](good);bad=dict(good);bad['memory.swap.max']='1'
        actual=controls.failure(lambda:controls.refuses(lambda:namespace['check_resources'](bad),'test-resource-refusal','namespace-resource-refusal'))
        check(controls.killed(actual,'namespace-resource-refusal') if mutant else actual is None,'namespace-resource-outcome')
        outcomes.append({'name':name,'outcome':'KILLED' if mutant else 'SURVIVED','failure':actual})
    window.check_resources(good)
    result=json.loads((ROOT/'namespace-controls/results.json').read_bytes())
    check(result['nativeDispatches']==0 and result['inheritedCampaignReplayed'] is False,'namespace-inert-tier')
    check(result['cases'][0]['outcome']=='SURVIVED' and sum(x['outcome']=='KILLED' for x in result['cases'])==9,'namespace-focused-count')
    check(not list((ROOT/'runtime').glob('__pycache__')),'namespace-no-bytecode')
    window.emit(ROOT/'final-checks.json',{'status':'pure-only','nativeDispatches':0,'sourceClosureComplete':False,'fixtureLaunchable':False,
        'restored':{name:pin(ROOT/'runtime'/name) for name in controls.NAMES},'resourceControls':outcomes,
        'nativeRenderingParity':'UNPROVED','priorPhysicalKindOrOIDEquivalence':'UNPROVED','oldCampaignReplayed':False})
    print(json.dumps({'finalChecks':'namespace-pure-only','nativeDispatches':0,'oldCampaignReplayed':False}))


if __name__=='__main__':main()
