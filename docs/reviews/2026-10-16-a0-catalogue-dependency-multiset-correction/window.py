"""Prepared finite PURE runner. Entry requires a separate exact root grant."""
import errno
import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time

HERE=Path(__file__).resolve().parent
REPO=HERE.parents[2]
ROOT=Path('/home/nathaniel/.local/state/openplan/a0-catalogue-dependency-multiset-correction-20261016')
STATE=ROOT.parent
LOCK=STATE/'compiler-repair-checks-20261015.lock'
UNIT='openplan-a0-catalogue-dependency-multiset-TEST-01-20261016'
READONLY=[REPO,Path('/home/nathaniel/.t3/worktrees/openplan/t3-ac91cc52')]
READONLY += [STATE/name for name in [
    'a0-catalogue-dependency-multiplicity-preparation-20261016',
    'a0-catalogue-trigger-completeness-correction-20261016',
    'a0-trigger-catalogue-operation-proposal-20261016','a0-trigger-catalogue-root-decision-20261016',
    'a0-post18-catalogue-namespace-correction-20261016','a0-namespace-catalogue-operation-proposal-20261016',
    'a0-namespace-catalogue-root-decision-20261016','a0-catalogue-trigger-overflow-preparation-20261016',
    'a0-trigger-protocol-root-selection-20261016','a0-post18-fixture-preparation-20261016',
    'a0-native18-continuation-20261016','a0-native18-root-decision-20261016','a0-native18-parent-operation-20261016',
    'a0-predecessor-map-correction-20261016','a0-map-apply17-root-decision-20261016','a0-map-apply17-parent-operation-20261016',
    'a0-usage-limit-native-wrapper-20261016-r6','a0-r6-observe-root-decision-20261016',
    'a0-r6-allocate-root-decision-20261016','a0-r6-restore419-root-decision-20261016',
    'a0-migration-history-literal-correction-20261016']]
PROBES=[REPO/'AGENTS.md',READONLY[1]/'AGENTS.md',
    STATE/'a0-post18-catalogue-namespace-correction-20261016/catalogue-attempt/failure.json',
    STATE/'a0-catalogue-trigger-completeness-correction-20261016/catalogue-attempt/failure.json']


def emit(path,value):
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as out:
        json.dump(value,out,sort_keys=True,indent=2);out.write('\n');out.flush();os.fsync(out.fileno())
    fd=os.open(path.parent,os.O_DIRECTORY);os.fsync(fd);os.close(fd)


def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()


def verify_prepared():
    value=json.loads((ROOT/'prepared-window-pins.json').read_bytes())
    for name,expected in {**value['source'],**value['inputs']}.items():
        path=Path(name);s=path.lstat()
        current={'sha256':sha(path),'bytes':s.st_size,'mode':s.st_mode&0o777,'uid':s.st_uid,'gid':s.st_gid}
        if path.is_symlink() or not path.is_file() or current!=expected:raise ValueError('exact-prepared-pin')


def argv():
    args=['/usr/bin/systemd-run','--user','--wait','--pipe','--collect','--unit='+UNIT,
        '-p','RuntimeMaxSec=180','-p','MemoryMax=512M','-p','MemorySwapMax=0','-p','CPUQuota=50%',
        '-p','TasksMax=64','-p','UMask=0077','/usr/bin/bwrap','--ro-bind','/','/']
    for path in READONLY:args+=['--ro-bind',str(path),str(path)]
    args+=['--bind',str(ROOT),str(ROOT),'--bind',str(LOCK),str(LOCK),'--unshare-net','--proc','/proc','--dev','/dev',
        '--dev-bind','/dev/null','/dev/null','--','/usr/bin/env','-i','PATH=/usr/bin:/bin',
        'HOME='+str(ROOT/'home'),'LANG=C.UTF-8','PYTHONDONTWRITEBYTECODE=1','TMPDIR='+str(ROOT/'tmp'),
        '/usr/bin/python3','-B',str(HERE/'window.py'),'--inner']
    return args


def check_resources(value):
    if value!={'memory.max':'536870912','memory.swap.max':'0','cpu.max':'50000 100000','pids.max':'64'}:
        raise ValueError('pure-resource-refusal')


def readonly_probe(path):
    try:fd=os.open(path,os.O_WRONLY)
    except OSError as error:
        if error.errno!=errno.EROFS:raise
        return {'path':str(path),'errno':error.errno}
    else:
        os.close(fd)
        raise ValueError('named-readonly-writeopen-succeeded')


def inner():
    os.umask(0o077);verify_prepared()
    fd=os.open(LOCK,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,'rb') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        relative=next(line.split(':',2)[2] for line in Path('/proc/self/cgroup').read_text().splitlines() if line.startswith('0::'))
        group=Path('/sys/fs/cgroup')/relative.lstrip('/')
        resources={key:(group/key).read_text().strip() for key in ['memory.max','memory.swap.max','cpu.max','pids.max']}
        network=os.readlink('/proc/self/ns/net')
        emit(ROOT/'test-resources.json',{'pid':os.getpid(),'uid':os.getuid(),'cgroup':relative,'actual':resources,
            'networkNamespace':network,'mountinfo':Path('/proc/self/mountinfo').read_text(),
            'namedReadOnly':[str(x) for x in READONLY],'compilerFile':{'device':os.fstat(lock.fileno()).st_dev,'inode':os.fstat(lock.fileno()).st_ino},
            'hostwideConfinementProved':False,'inheritedSubmounts':'UNASSESSED'})
        check_resources(resources)
        host=json.loads((ROOT/'test-unit-01/intent.json').read_bytes())['hostNetworkNamespace']
        if network==host:raise ValueError('pure-network-not-unshared')
        if not relative.endswith('/'+UNIT+'.service'):raise ValueError('pure-unit-cgroup')
        emit(ROOT/'test-readonly-probes.json',[readonly_probe(path) for path in PROBES])
        for name in ['home','tmp']:(ROOT/name).mkdir(mode=0o700)
        start=time.monotonic();results=[]
        try:
            for index,name in enumerate(['prepare.py','controls.py','final_checks.py'],1):
                folder=ROOT/('step-'+str(index));folder.mkdir(mode=0o700)
                command=['/usr/bin/python3','-B',str(HERE/name)]
                emit(folder/'intent.json',{'argv':command,'cwd':str(REPO),'pid':os.getpid(),'uid':os.getuid(),'retry':'FORBIDDEN'})
                if name=='controls.py':
                    emit(ROOT/'pure-control-entry.json',{'unit':UNIT,'controlSHA256':sha(HERE/name),
                        'grantSHA256':sha(ROOT/'root-pure-window-grant.json'),'preparedPinsSHA256':sha(ROOT/'prepared-window-pins.json'),
                        'pid':os.getpid(),'uid':os.getuid(),'resourcesSHA256':sha(ROOT/'test-resources.json'),
                        'probesSHA256':sha(ROOT/'test-readonly-probes.json'),'purpose':'BEFORE_LOADING_CONTROLS','native':False})
                with (folder/'stdout.bin').open('xb') as out,(folder/'stderr.bin').open('xb') as err:
                    proc=subprocess.Popen(command,cwd=REPO,env=dict(os.environ),stdout=out,stderr=err)
                    emit(folder/'returned-process.json',{'pid':proc.pid,'uid':os.getuid()})
                    try:code=proc.wait(timeout=max(0.001,170-(time.monotonic()-start)))
                    except BaseException as error:
                        emit(folder/'failure.json',{'type':type(error).__name__,'status':'UNKNOWN_STOP_ROOT_DECISION','retry':'FORBIDDEN'});raise
                    out.flush();err.flush();os.fsync(out.fileno());os.fsync(err.fileno())
                result={'step':index,'returncode':code,'stdoutSHA256':sha(folder/'stdout.bin'),'stderrSHA256':sha(folder/'stderr.bin'),
                    'stdoutBytes':(folder/'stdout.bin').stat().st_size,'stderrBytes':(folder/'stderr.bin').stat().st_size}
                emit(folder/'exit.json',result);results.append(result)
                if code:raise SystemExit(code)
            emit(ROOT/'pure-window-terminal.json',{'status':'complete','steps':results,'nativeDispatches':0,
                'restorationSHA256':sha(ROOT/'dependency-controls/final-restoration.json'),
                'finalChecksSHA256':sha(ROOT/'final-checks.json'),'lockScope':'held through final custody; release on context exit'})
        except BaseException as error:
            emit(ROOT/'pure-window-failure.json',{'type':type(error).__name__,'completedSteps':results,
                'status':'STOP_ROOT_DECISION_NO_RETRY','nativeClaim':False});raise


def outer():
    os.umask(0o077);verify_prepared()
    grant=ROOT/'root-pure-window-grant.json'
    if not grant.is_file():raise ValueError('MISSING_EXPLICIT_ROOT_PURE_WINDOW_GRANT')
    s=grant.lstat()
    if grant.is_symlink() or s.st_uid!=os.getuid() or s.st_mode&0o777!=0o600:raise ValueError('pure-grant-custody')
    value=json.loads(grant.read_bytes());request=json.loads((ROOT/'pure-window-request.json').read_bytes())
    if value.get('preparedPinsSHA256')!=sha(ROOT/'prepared-window-pins.json') or value.get('requestSHA256')!=sha(ROOT/'pure-window-request.json'):
        raise ValueError('pure-grant-pins')
    if value.get('unit')!=UNIT or value.get('outerArgv')!=request['outerArgv']:raise ValueError('pure-grant-command')
    if request['outerArgv']!=['/usr/bin/python3','-B',str(HERE/'window.py'),'--outer']:raise ValueError('pure-request-command')
    folder=ROOT/'test-unit-01';folder.mkdir(mode=0o700)
    environment={'PATH':'/usr/bin:/bin','HOME':str(ROOT/'home'),'LANG':'C.UTF-8','XDG_RUNTIME_DIR':'/run/user/'+str(os.getuid()),'PYTHONDONTWRITEBYTECODE':'1'}
    emit(folder/'intent.json',{'argv':argv(),'environment':environment,'pid':os.getpid(),'uid':os.getuid(),'grantSHA256':sha(grant),
        'requestSHA256':sha(ROOT/'pure-window-request.json'),'preparedPinsSHA256':sha(ROOT/'prepared-window-pins.json'),
        'hostNetworkNamespace':os.readlink('/proc/self/ns/net'),'retry':'FORBIDDEN'})
    start=time.monotonic()
    with (folder/'stdout.bin').open('xb') as out,(folder/'stderr.bin').open('xb') as err:
        proc=subprocess.Popen(argv(),env=environment,stdout=out,stderr=err);emit(folder/'returned-process.json',{'pid':proc.pid})
        try:code=proc.wait(timeout=195)
        except BaseException as error:
            emit(folder/'failure.json',{'type':type(error).__name__,'status':'UNKNOWN_UNIT_AND_LOCK_STATE','retry':'FORBIDDEN'});raise
        out.flush();err.flush();os.fsync(out.fileno());os.fsync(err.fileno())
    emit(folder/'exit.json',{'returncode':code,'seconds':time.monotonic()-start,'stdoutSHA256':sha(folder/'stdout.bin'),
        'stderrSHA256':sha(folder/'stderr.bin'),'stdoutBytes':(folder/'stdout.bin').stat().st_size,
        'stderrBytes':(folder/'stderr.bin').stat().st_size,'retry':'FORBIDDEN','nativeClaim':False,
        'lockRelease':'inner context exits before manager terminal; ROOT audits actual lock inode after return'})
    print(json.dumps({'pureExit':code,'proof':str(folder)}));raise SystemExit(code)


if __name__=='__main__':
    if sys.argv[1:]==['--outer']:outer()
    elif sys.argv[1:]==['--inner']:inner()
    else:raise ValueError('explicit-window-mode-required')
