"""Future granted pure step only. Copy three NEW consumers, never an old subject."""
import hashlib
import json
import os
from pathlib import Path

HERE=Path(__file__).resolve().parent
ROOT=Path('/home/nathaniel/.local/state/openplan/a0-post18-fixture-preparation-20261016')
PRIOR=ROOT.with_name('a0-native18-continuation-20261016')
DECISION=ROOT.with_name('a0-native18-root-decision-20261016')
NAMES=('catalogue.py','catalogue_policy.py','catalogue_transport.py')


def sha(raw):return hashlib.sha256(raw).hexdigest()


def read(path):return json.loads(path.read_bytes())


def pin(path):
    info=path.lstat()
    if path.is_symlink() or not path.is_file() or info.st_uid!=os.getuid():raise ValueError('pin-custody')
    return {'sha256':sha(path.read_bytes()),'bytes':info.st_size,'mode':info.st_mode&0o777,'uid':info.st_uid,'gid':info.st_gid}


def write(path,raw):
    fd=os.open(path,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'wb') as out:out.write(raw);out.flush();os.fsync(out.fileno())


def emit(path,value):write(path,(json.dumps(value,indent=2,sort_keys=True)+'\n').encode())


def main():
    os.umask(0o077)
    if (ROOT/'catalogue-admission.json').exists():raise ValueError('unexpected-native-admission')
    manifest=read(ROOT/'prepared-window-pins.json')
    for name,expected in {**manifest['source'],**manifest['inputs']}.items():
        if pin(Path(name))!=expected:raise ValueError('prepared-input-pin')
    frozen=read(ROOT/'frozen-design-pins.json')['files'];frozen_bindings={}
    for name,expected in frozen.items():
        for path in [HERE/name,ROOT/'frozen-design'/name]:
            raw=path.read_bytes()
            if sha(raw)!=expected['sha256'] or len(raw)!=expected['bytes']:raise ValueError('frozen-seven-design')
        frozen_bindings[str(HERE/name)]=expected
    runtime=ROOT/'runtime';runtime.mkdir(mode=0o700)
    for name in NAMES:write(runtime/name,(HERE/'runtime'/name).read_bytes())
    external=read(ROOT/'selected-input-pins.json')['files']
    audit=read(DECISION/'retained-audit-result.json')
    original=[name for name in audit['inputs'] if name.endswith('/20261017000018_assistant_usage_limit_receipts.sql')]
    if len(original)!=1:raise ValueError('one-original-source18')
    for name,expected in audit['inputs'].items():
        if name==original[0]:continue
        actual=pin(Path(name))
        if any(actual[k]!=v for k,v in expected.items()):raise ValueError('audit-retained-input')
        external[name]=actual
    for name,expected in external.items():
        if pin(Path(name))!=expected:raise ValueError('selected-external-input')
    source=Path(original[0]);raw=source.read_bytes();expected=audit['inputs'][original[0]]
    if sha(raw)!=expected['sha256'] or len(raw)!=expected['bytes']:raise ValueError('original-source18-byte-proof')
    copied=ROOT/'original-source18.sql';write(copied,raw)
    external[str(copied)]=pin(copied)
    bindings={'schema':1,'external':external,'frozenDesign':frozen_bindings,
        'runtime':{name:sha((runtime/name).read_bytes()) for name in NAMES},
        'originalSourceSQL18':original[0],'sourceSQL18':str(copied),
        'scopeQueryPin':pin(ROOT/'protected-scope-query-design.json'),
        'sourceClosureComplete':False,'fixtureLaunchable':False,
        'notice':'Original actual18 and R6/map17 remain external executions. No new stage identity is assigned to them.'}
    emit(ROOT/'catalogue-bindings.json',bindings)
    emit(ROOT/'selected-before.json',{name:pin(Path(name)) for name in external})
    emit(ROOT/'proposed-catalogue-admission.json',{'schema':1,'stage':'catalogue',
        'bindingsSHA256':sha((ROOT/'catalogue-bindings.json').read_bytes()),
        'sourceReviewSHA256':None,'operationReviewSHA256':None,'nativeOperationGranted':False,
        'target':'openplan_a0_limit_c730358675ac8bb47ac15fdd','oid':6227945,'systemIdentifier':'7683856985084612646',
        'sourceClosureComplete':False,'fixtureLaunchable':False,
        'notice':'Proposal only. Root owns independent reviews and actual catalogue admission. No fixture/RLS authority.'})
    print(json.dumps({'preparedConsumers':len(NAMES),'externalInputs':len(external),'admitted':False}))


if __name__=='__main__':main()
