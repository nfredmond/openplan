#!/usr/bin/python3
"""One future granted inert window only; no native allocation entry."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import time

ROOT = Path('/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016')
UNIT = 'openplan-budget-allocation-pure-20261016-01'


def require(value,reason):
    if not value:
        raise ValueError(reason)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def record(path,row):
    data=(json.dumps(row,sort_keys=True,separators=(',',':'))+'\n').encode()
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
    fd=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:os.fsync(fd)
    finally:os.close(fd)


def pins(rows):
    for name,pin in rows.items():
        path=Path(name);st=path.lstat()
        require(path.is_file() and not path.is_symlink(),'pure-regular:'+name)
        actual={'sha256':sha(path),'bytes':st.st_size,'mode':st.st_mode&0o777,'uid':st.st_uid,'gid':st.st_gid}
        for key,value in pin.items():require(actual[key]==value,'pure-input-pin:'+name+':'+key)


def resources():
    groups=[line[3:] for line in Path('/proc/self/cgroup').read_text().splitlines() if line.startswith('0::')]
    require(len(groups)==1,'pure-unified-cgroup')
    base=Path('/sys/fs/cgroup')/groups[0].lstrip('/')
    actual={'memoryMax':int((base/'memory.max').read_text()),'swapMax':int((base/'memory.swap.max').read_text()),
        'cpuMax':(base/'cpu.max').read_text().strip(),'tasksMax':int((base/'pids.max').read_text())}
    require(actual=={'memoryMax':536870912,'swapMax':0,'cpuMax':'50000 100000','tasksMax':64},'pure-actual-caps')
    return actual


def kernel_custody(attempt, intent, invocation, caps):
    # Retain observations for root's later mount/net comparison, not acceptance.
    files = {}
    for name, source in (('mountinfo.bin','/proc/self/mountinfo'),
                         ('cgroup.bin','/proc/self/cgroup'),
                         ('process-stat.bin','/proc/self/stat')):
        data = Path(source).read_bytes()
        path = attempt/name
        fd = os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
        with os.fdopen(fd,'wb') as stream:
            stream.write(data);stream.flush();os.fsync(stream.fileno())
        directory = os.open(attempt,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        try:os.fsync(directory)
        finally:os.close(directory)
        files[name] = {'source':source,'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()}
    record(attempt/'kernel-custody.json',{'schema':1,'phase':'BEFORE_FIRST_CONTROLS_SUBJECT_IMPORT',
        'pid':os.getpid(),'uid':os.getuid(),'invocation':invocation,'resources':caps,
        'currentNetworkNamespace':os.readlink('/proc/self/ns/net'),
        'rootSuppliedHostNetworkNamespace':intent['hostNetworkNamespace'],
        'rootOuterIntentSHA256':sha(ROOT/'root-outer-intent.json'),'rawFiles':files,
        'assessment':'OBSERVATIONS_ONLY_ROOT_COMPARES_MOUNTS_AND_NETWORK',
        'nativeOperationGranted':False})


def main():
    os.umask(0o077)
    require(sys.argv[1:]==['--pure-once'],'pure-fixed-entry')
    request=json.loads((ROOT/'pure-request.json').read_bytes())
    grant_path=ROOT/'pure-grant.json';grant=json.loads(grant_path.read_bytes())
    for path in (ROOT,grant_path,ROOT/'root-outer-intent.json'):
        st=path.lstat();require(not path.is_symlink() and st.st_uid==os.getuid() and
            st.st_mode&0o777==(0o700 if path.is_dir() else 0o600),'pure-private-custody')
    for key,value in {'schema':1,'purpose':'INERT_ALLOCATION_SOURCE_CONTROLS_ONLY',
        'requestSHA256':sha(ROOT/'pure-request.json'),'unitName':UNIT,'exclusive':True,
        'nativeOperationGranted':False,'uid':os.getuid()}.items():require(grant.get(key)==value,'pure-root-grant:'+key)
    now=int(time.time())
    require(type(grant.get('notBefore')) is int and type(grant.get('notAfter')) is int and
        grant['notBefore']<=now<grant['notAfter'] and 0<grant['notAfter']-grant['notBefore']<=600,'pure-grant-time')
    intent=json.loads((ROOT/'root-outer-intent.json').read_bytes())
    require(intent.get('requestSHA256')==sha(ROOT/'pure-request.json') and
        intent.get('grantSHA256')==sha(grant_path) and intent.get('argv')==request['outerArgv'] and
        intent.get('purpose')=='INERT_ALLOCATION_SOURCE_CONTROLS_ONLY' and
        intent.get('nativeOperationGranted') is False,'pure-root-outer-join')
    pins(request['inputs'])
    preserved=json.loads((ROOT/'preserved-inputs.json').read_bytes())['files']
    pins(preserved)
    for name in request['mustRemainAbsent']:require(not Path(name).exists() and not Path(name).is_symlink(),'pure-operating-path-present')
    invocation=os.environ.get('INVOCATION_ID','')
    require(re.fullmatch('[a-f0-9]{32}',invocation) is not None,'pure-actual-invocation')
    caps=resources()
    attempt=ROOT/'pure-attempt';attempt.mkdir(mode=0o700)
    record(attempt/'intent.json',{'requestSHA256':sha(ROOT/'pure-request.json'),'grantSHA256':sha(grant_path),
        'rootOuterIntentSHA256':sha(ROOT/'root-outer-intent.json'),'pid':os.getpid(),'uid':os.getuid(),
        'invocation':invocation,'resources':caps,'retry':'FORBIDDEN','nativeOperationGranted':False})
    kernel_custody(attempt,intent,invocation,caps)
    work=attempt/'work';work.mkdir(mode=0o700)
    for name in ('controller.py','policy.py','sql.py','journal.py'):
        path=work/name;fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        with os.fdopen(fd,'wb') as f:f.write((ROOT/'runtime-allocation-v1'/name).read_bytes())
    try:
        spec=importlib.util.spec_from_file_location('allocation_inert_controls',ROOT/'controls.py')
        controls=importlib.util.module_from_spec(spec);spec.loader.exec_module(controls)
        controls.run(work,attempt/'cases',json.loads((ROOT/'mutations.json').read_bytes()))
        pins(request['inputs']);pins(preserved)
        for name in request['mustRemainAbsent']:require(not Path(name).exists() and not Path(name).is_symlink(),'pure-final-operating-path-present')
        record(attempt/'complete.json',{'status':'PURE_SOURCE_CONTROLS_ONLY','invocation':invocation,
            'entryPID':os.getpid(),'resources':caps,'sourceExact':True,'nativeOperationGranted':False,
            'controlsSHA256':sha(attempt/'cases/complete.json'),'successorGranted':False})
    except BaseException as error:
        record(attempt/'failure.json',{'status':'FAILED_NO_REPLAY','errorType':type(error).__name__,
            'nativeOperationGranted':False,'successorGranted':False})
        raise


if __name__=='__main__':main()
