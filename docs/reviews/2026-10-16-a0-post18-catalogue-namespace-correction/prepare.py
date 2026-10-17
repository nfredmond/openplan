"""Future pure preparation only. Keep original2cbb package and evidence external."""
import hashlib
import json
import os
from pathlib import Path

HERE=Path(__file__).resolve().parent
ROOT=Path('/home/nathaniel/.local/state/openplan/a0-post18-catalogue-namespace-correction-20261016')
OLD=ROOT.with_name('a0-post18-fixture-preparation-20261016')
NAMES=('catalogue.py','catalogue_policy.py','catalogue_transport.py')


def read(path):return json.loads(path.read_bytes())


def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()


def pin(path):
    info=path.lstat()
    if path.is_symlink() or not path.is_file():raise ValueError('pin-file-kind')
    return {'sha256':sha(path),'bytes':info.st_size,'mode':info.st_mode&0o777,'uid':info.st_uid,'gid':info.st_gid}


def emit(path,value):
    fd=os.open(path,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as out:json.dump(value,out,indent=2,sort_keys=True);out.write('\n');out.flush();os.fsync(out.fileno())


def main():
    os.umask(0o077)
    manifest=read(ROOT/'prepared-window-pins.json')
    for name,value in {**manifest['source'],**manifest['inputs']}.items():
        if pin(Path(name))!=value:raise ValueError('prepared-custody')
    inherited=read(ROOT/'inherited-evidence-pins.json')
    for name,value in inherited['files'].items():
        if pin(Path(name))!=value:raise ValueError('original-evidence-custody')
    if (ROOT/'catalogue-admission.json').exists() or (ROOT/'catalogue-attempt').exists():raise ValueError('unexpected-native-authority')
    runtime=ROOT/'runtime';runtime.mkdir(mode=0o700)
    for name in NAMES:
        fd=os.open(runtime/name,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600)
        with os.fdopen(fd,'wb') as out:out.write((HERE/'runtime'/name).read_bytes());out.flush();os.fsync(out.fileno())
    bindings=read(OLD/'catalogue-bindings.json')
    bindings['external'].update(inherited['files'])
    bindings['runtime']={name:sha(runtime/name) for name in NAMES}
    bindings['scopeQueryPin']=pin(ROOT/'protected-scope-query-design.json')
    bindings['correction']={'sourceSubject':'2cbb19d6cb35c56bb9fac2292092d79ae028478f',
        'sourceReview':'d2f98194f9373ed232b2235f442919dadabb31f5','delta':'namespace/helper qualification only',
        'originalBindings':pin(OLD/'catalogue-bindings.json'),'originalSavedPure':pin(OLD/'pure-controls/results.json'),
        'newRoot':str(ROOT),'newUnit':'openplan-a0-post18-catalogue-namespace-20261016',
        'namespace':['pg_catalog','public','pg_temp'],'nativeRenderingParity':'UNPROVED','sourceClosureComplete':False,'fixtureLaunchable':False}
    emit(ROOT/'catalogue-bindings.json',bindings)
    emit(ROOT/'selected-before.json',{name:pin(Path(name)) for name in bindings['external']})
    emit(ROOT/'proposed-catalogue-admission.json',{'schema':1,'stage':'catalogue','bindingsSHA256':sha(ROOT/'catalogue-bindings.json'),
        'nativeOperationGranted':False,'sourceReviewSHA256':None,'operationReviewSHA256':None,
        'sourceClosureComplete':False,'fixtureLaunchable':False,
        'notice':'NEW namespace correction proposal only. Original actual18/R6/map17 remain external; no fixture/RLS selector.'})
    print(json.dumps({'newConsumers':3,'inheritedExternal':len(bindings['external']),'nativeAdmission':False}))


if __name__=='__main__':main()
