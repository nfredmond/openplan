"""First future pure step: pin custody and new metadata bindings, no native authority."""
import hashlib
import json
import os
from pathlib import Path

HERE=Path(__file__).resolve().parent
ROOT=Path('/home/nathaniel/.local/state/openplan/a0-catalogue-trigger-completeness-correction-20261016')
OLD=ROOT.with_name('a0-post18-catalogue-namespace-correction-20261016')
NAMES=('catalogue.py','catalogue_policy.py','catalogue_transport.py')


def pin(path):
    s=path.lstat()
    if path.is_symlink() or not path.is_file():raise ValueError('prepared-file-kind')
    return {'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'bytes':s.st_size,'mode':s.st_mode&0o777,'uid':s.st_uid,'gid':s.st_gid}


def emit(path,value):
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as out:
        json.dump(value,out,indent=2,sort_keys=True);out.write('\n');out.flush();os.fsync(out.fileno())
    fd=os.open(path.parent,os.O_DIRECTORY);os.fsync(fd);os.close(fd)


def main():
    os.umask(0o077)
    manifest=json.loads((ROOT/'prepared-window-pins.json').read_bytes())
    for name,expected in {**manifest['source'],**manifest['inputs']}.items():
        if pin(Path(name))!=expected:raise ValueError('prepared-exact-custody')
    for name in ['catalogue-admission.json','catalogue-attempt']:
        if os.path.lexists(ROOT/name):raise ValueError('unexpected-new-native-path')
    for name in NAMES:
        if (ROOT/'runtime'/name).read_bytes()!=(HERE/'runtime'/name).read_bytes():raise ValueError('new-runtime-source-match')
    inherited=json.loads((ROOT/'inherited-evidence-pins.json').read_bytes())
    bindings=json.loads((OLD/'catalogue-bindings.json').read_bytes())
    bindings['external'].update(inherited['files'])
    bindings['runtime']={name:pin(ROOT/'runtime'/name)['sha256'] for name in NAMES}
    bindings['scopeQueryPin']=pin(OLD/'protected-scope-query-design.json')
    bindings['correction']={'delta':'bounded complete trigger wire protocol only plus mechanical root/unit/scope-reference',
        'originalBindings':pin(OLD/'catalogue-bindings.json'),'rootSelection':pin(ROOT.with_name('a0-trigger-protocol-root-selection-20261016')/'decision.json'),
        'newRoot':str(ROOT),'newUnit':'openplan-a0-catalogue-trigger-completeness-20261016',
        'originalFailedAttempt':'EXTERNAL_FENCED_NO_REPLAY','sourceClosureComplete':False,'fixtureLaunchable':False}
    emit(ROOT/'catalogue-bindings.json',bindings)
    emit(ROOT/'selected-before.json',{name:pin(Path(name)) for name in bindings['external']})
    print(json.dumps({'runtimeCopies':3,'externalDescriptors':len(bindings['external']),'nativeAdmission':False}))


if __name__=='__main__':main()
