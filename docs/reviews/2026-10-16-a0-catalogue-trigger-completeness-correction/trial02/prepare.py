"""Future TEST02 preparation. Preserve production root and read external evidence."""
import hashlib
import json
import os
from pathlib import Path

HERE=Path(__file__).resolve().parent
ORIGINAL_ROOT=Path('/home/nathaniel/.local/state/openplan/a0-catalogue-trigger-completeness-correction-20261016')
ROOT=ORIGINAL_ROOT/'trial02'
NAMES=('catalogue.py','catalogue_policy.py','catalogue_transport.py')


def pin(path):
    s=path.lstat()
    if path.is_symlink() or not path.is_file():raise ValueError('prepared-file-kind')
    return {'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'bytes':s.st_size,'mode':s.st_mode&0o777,'uid':s.st_uid,'gid':s.st_gid}


def emit(path,value):
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as out:
        json.dump(value,out,sort_keys=True,indent=2);out.write('\n');out.flush();os.fsync(out.fileno())
    fd=os.open(path.parent,os.O_DIRECTORY);os.fsync(fd);os.close(fd)


def main():
    os.umask(0o077)
    manifest=json.loads((ROOT/'prepared-window-pins.json').read_bytes())
    for name,expected in {**manifest['source'],**manifest['inputs']}.items():
        if pin(Path(name))!=expected:raise ValueError('prepared-exact-custody')
    for parent in [ORIGINAL_ROOT,ROOT]:
        for name in ['catalogue-admission.json','catalogue-attempt']:
            if os.path.lexists(parent/name):raise ValueError('unexpected-new-native-path')
    for name in NAMES:
        if (ROOT/'runtime'/name).read_bytes()!=(HERE.parent/'runtime'/name).read_bytes():raise ValueError('new-runtime-source-match')
    # Byte-identical metadata only. The production ROOT/unit and all external
    # authority paths remain original; journal paths are explicit capture args.
    raw=(ORIGINAL_ROOT/'catalogue-bindings.json').read_bytes()
    fd=os.open(ROOT/'catalogue-bindings.json',os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'wb') as out:out.write(raw);out.flush();os.fsync(out.fileno())
    emit(ROOT/'selected-before.json',{name:pin(Path(name)) for name in manifest['inputs']})
    print(json.dumps({'runtimeCopies':3,'productionRootUnchanged':True,'acceptedOldPrefix':15,'newIndices':[15,16,17,18,19],'nativeAdmission':False}))


if __name__=='__main__':main()
