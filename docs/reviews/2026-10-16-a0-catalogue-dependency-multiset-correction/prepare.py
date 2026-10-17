"""Future pure preparation, metadata readers only. No subject import."""
import hashlib
import json
import os
from pathlib import Path

HERE=Path(__file__).resolve().parent
ROOT=Path('/home/nathaniel/.local/state/openplan/a0-catalogue-dependency-multiset-correction-20261016')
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
    os.umask(0o077);manifest=json.loads((ROOT/'prepared-window-pins.json').read_bytes())
    for name,expected in {**manifest['source'],**manifest['inputs']}.items():
        if pin(Path(name))!=expected:raise ValueError('prepared-exact-custody')
    for name in ['catalogue-admission.json','catalogue-attempt','root-preflight.json','root-operation-intent.json',
        'outer.py','dependency-controls','subject-import-intent.json','pure-control-entry.json']:
        if os.path.lexists(ROOT/name):raise ValueError('unexpected-new-operating-or-control-path')
    for name in NAMES:
        if (ROOT/'runtime'/name).read_bytes()!=(HERE/'runtime'/name).read_bytes():raise ValueError('new-runtime-source-match')
    emit(ROOT/'selected-before.json',{name:pin(Path(name)) for name in manifest['inputs']})
    print(json.dumps({'runtimeCopies':3,'sourceOnlyBeforeThisWindow':True,'nativeAdmission':False,'oldCampaignReplayed':False}))


if __name__=='__main__':main()
