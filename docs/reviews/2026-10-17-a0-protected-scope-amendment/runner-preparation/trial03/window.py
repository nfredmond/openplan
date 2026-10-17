"""Held finite pure wrapper source. No native entry or authority is constructed."""
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import selectors
import signal
import stat
import struct
import subprocess
import sys
import time
import traceback

HERE = Path(__file__).resolve().parent
PACKET = HERE.parents[1]
CONTROL = PACKET/'control-source'
PRIVATE = Path('/home/nathaniel/.local/state/openplan/a0-catalogue-protected-scope-amendment-20261017')
ROOT = PRIVATE/'runner-preparation/trial03'
HOST_TEST = ROOT/'test-03'
LOGICAL_TEST = PRIVATE/'control-tests/TEST-01'
HOST_ATTEMPT = HOST_TEST/'wrapper-attempt'
INNER_ATTEMPT = LOGICAL_TEST/'wrapper-attempt'
SCRATCH = LOGICAL_TEST/'scratch'
ATTEMPT = INNER_ATTEMPT if '--inner' in sys.argv else HOST_ATTEMPT
LOCK = PRIVATE.parent/'compiler-repair-checks-20261015.lock'
UNIT = 'openplan-a0-protected-scope-amendment-TEST-03-20261017'
CAPS = {'memory.max':'536870912','memory.swap.max':'0','cpu.max':'50000 100000','pids.max':'64'}
STREAMS = {'stdout':1048576,'stderr':65536}
PARENT_SECONDS = 195
ARTIFACT_MAX = 67108864
FILES_MAX = 8192
FILE_MAX = 8388608
AUTH_MAX = 2097152
MODEL_INV = '31415926535897932384626433832795'
HOST_ENV = {'PATH':'/usr/bin:/bin','LANG':'C','HOME':'/nonexistent',
    'XDG_RUNTIME_DIR':'/run/user/1000','DBUS_SESSION_BUS_ADDRESS':'unix:path=/run/user/1000/bus'}


def need(value, reason):
    if not value: raise RuntimeError(reason)


def same(a, b):
    if type(a) is not type(b): return False
    if type(a) is dict: return a.keys()==b.keys() and all(same(a[k],b[k]) for k in a)
    if type(a) is list: return len(a)==len(b) and all(same(x,y) for x,y in zip(a,b))
    return a==b


def loads(raw):
    def pairs(items):
        result = {}
        for key,value in items:
            need(key not in result,'wrapper-duplicate-json-key'); result[key]=value
        return result
    def constant(_): raise RuntimeError('wrapper-nonfinite-json')
    return json.loads(raw,object_pairs_hook=pairs,parse_constant=constant)


def raw(path, limit=AUTH_MAX):
    before = path.lstat()
    need(stat.S_ISREG(before.st_mode) and not path.is_symlink() and 0<=before.st_size<=limit,
         'wrapper-reader-kind-bound')
    fd=None; primary=trace=None; issues=[]; chunks=[]; size=0
    try:
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW); opened=os.fstat(fd)
        while size<=limit:
            chunk=os.read(fd,min(65536,limit+1-size))
            if not chunk: break
            chunks.append(chunk); size+=len(chunk)
        value=b''.join(chunks); finished=os.fstat(fd)
    except BaseException as error: primary=error; trace=error.__traceback__
    finally:
        if fd is not None: attempt(issues,'reader-owned-fd-close',lambda:os.close(fd))
    propagate(primary,trace,issues)
    after=path.lstat()
    need(all((x.st_dev,x.st_ino,x.st_size,x.st_uid,x.st_gid,x.st_mode)==
        (before.st_dev,before.st_ino,before.st_size,before.st_uid,before.st_gid,before.st_mode)
        for x in [opened,finished,after]) and len(value)==before.st_size,'wrapper-reader-stability')
    return value


def filepin(path):
    value=raw(path,134217728); info=path.lstat()
    return {'bytes':len(value),'sha256':hashlib.sha256(value).hexdigest(),
            'mode':info.st_mode&0o777,'uid':info.st_uid,'gid':info.st_gid}


def digest(path, limit=AUTH_MAX): return hashlib.sha256(raw(path,limit)).hexdigest()


def detail(error):
    value={'fullClass':type(error).__module__+'.'+type(error).__qualname__,
           'message':None,'traceback':None,'diagnosticIssues':[]}
    try: value['message']=str(error)
    except BaseException as secondary:
        value['diagnosticIssues'].append({'operation':'exception-string','class':type(secondary).__name__})
    try: value['traceback']=''.join(traceback.format_exception(type(error),error,error.__traceback__))
    except BaseException as secondary:
        value['diagnosticIssues'].append({'operation':'exception-traceback','class':type(secondary).__name__})
    return value


def attempt(issues, label, action):
    try: return action()
    except BaseException as error:
        issues.append({'operation':label,**detail(error)}); return None


class FinalizationFailure(RuntimeError):
    def __init__(self, evidence):
        super().__init__('wrapper-finalization-refusal-stop-no-retry')
        self.evidence=evidence


def propagate(primary, trace, issues):
    if primary is not None:
        if issues:
            secondary=FinalizationFailure(issues)
            secondary.original_primary_cause=primary.__cause__
            secondary.original_primary_context=primary.__context__
            raise BaseException.with_traceback(primary,trace) from secondary
        raise BaseException.with_traceback(primary,trace)
    if issues: raise FinalizationFailure(issues)


def write(path, value, limit=AUTH_MAX):
    data=(json.dumps(value,sort_keys=True,indent=2,allow_nan=False)+'\n').encode('utf-8')
    need(len(data)<=limit,'wrapper-record-bound')
    fd=directory=None; primary=trace=None; issues=[]
    try:
        fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
        pending=memoryview(data)
        while pending:
            count=os.write(fd,pending); need(type(count) is int and 0<count<=len(pending),'wrapper-record-short-write')
            pending=pending[count:]
        os.fsync(fd)
        directory=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW); os.fsync(directory)
    except BaseException as error: primary=error; trace=error.__traceback__
    finally:
        for label,item in [('record-directory-close',directory),('record-file-close',fd)]:
            if item is not None: attempt(issues,label,lambda item=item:os.close(item))
    propagate(primary,trace,issues)


def symlinks(config, namespace=False):
    rows={}
    for name,pin in config['symlinks'].items():
        path=Path(name); info=path.lstat()
        value={'target':os.readlink(path),'mode':info.st_mode&0o777,'uid':info.st_uid,'gid':info.st_gid}
        need(path.is_symlink(),'wrapper-link-kind')
        keys=['target','mode'] if namespace else list(pin)
        need(same({k:value[k] for k in keys},{k:pin[k] for k in keys}),'wrapper-exact-link')
        rows[name]=value
    return rows


def pins(config, namespace=False):
    expected=dict(config['inputs'])
    runtime=set(config['runtimePaths'])
    if not namespace: expected.update(config['hostTools'])
    rows={}
    for name,pin in expected.items():
        value=filepin(Path(name))
        # UID/GID checks for every user-owned source/data file remain exact.
        # Only host-root runtime ownership is explicitly outside the claim.
        keys=['sha256','bytes','mode'] if namespace and name in runtime else list(pin)
        need(same({k:value[k] for k in keys},{k:pin[k] for k in keys}),'wrapper-input-pin:'+name)
        rows[name]=value
    return rows


def preserve(config):
    rows={name:filepin(Path(name)) for name in config['preserved']}
    need(same(rows,config['preserved']),'wrapper-frozen-preservation')
    return rows


def load(expected, namespace=False):
    need(type(expected) is str and len(expected)==64 and all(x in '0123456789abcdef' for x in expected),
         'wrapper-config-sha-shape')
    if not namespace:
        root_info=ROOT.lstat()
        need(ROOT.is_dir() and not ROOT.is_symlink() and
             (root_info.st_mode&0o777,root_info.st_uid,root_info.st_gid)==(0o700,1000,1000),'wrapper-private-root')
    need(digest(ROOT/'CONFIG.json')==expected,'wrapper-config-sha')
    config=loads(raw(ROOT/'CONFIG.json')); prepared=loads(raw(ROOT/'prepared-window-pins.json'))
    request=loads(raw(ROOT/'REQUEST.json')); grant_path=ROOT/'root-pure-window-grant.json'
    info=grant_path.lstat(); need((info.st_mode&0o777,info.st_uid,info.st_gid)==(0o600,1000,1000),'wrapper-private-grant')
    grant=loads(raw(grant_path)); start=grant.get('notBefore'); end=grant.get('notAfter'); now=int(time.time())
    need(type(start) is int and type(end) is int and start<=now<end and 0<end-start<=300,'wrapper-fresh-grant')
    wanted={'schema':1,'status':'GRANTED_ONE_A0_SCOPE_AMENDMENT_PURE_WINDOW','unit':UNIT,
        'configSHA256':expected,'preparedPinsSHA256':digest(ROOT/'prepared-window-pins.json'),
        'requestSHA256':digest(ROOT/'REQUEST.json'),
        'outerArgv':['/usr/bin/python3','-I','-B','-S',str(HERE/'window.py'),'--outer',expected],
        'innerArgv':['/usr/bin/python3','-I','-B','-S',str(HERE/'window.py'),'--inner',expected],
        'limits':{'runtimeSeconds':180,'memoryBytes':536870912,'swapBytes':0,'cpuPercent':50,'tasksMax':64},
        'notBefore':start,'notAfter':end,'subjectObservations':18,'fakePopen':36,'wrapperControls':4,
        'native':False,'retry':False}
    need(same(grant,wanted),'wrapper-exact-root-grant')
    need(same(request['outerArgv'],wanted['outerArgv']) and request['configSHA256']==expected
        and request['preparedPinsSHA256']==wanted['preparedPinsSHA256'],'wrapper-request-join')
    need(same(prepared['inputs'],config['inputs']) and same(prepared['config'],filepin(ROOT/'CONFIG.json')),
         'wrapper-prepared-join')
    need(config['unit']==UNIT and config['scratch']==str(SCRATCH) and config['hostTest']==str(HOST_TEST)
         and config['logicalTest']==str(LOGICAL_TEST) and config['steps']==['prepare','frozen18','final_checks']
         and config['subjectObservations']==18 and config['fakePopen']==36 and config['wrapperControls']==4,
         'wrapper-fixed-config')
    need(os.getuid()==os.geteuid()==os.getgid()==os.getegid()==1000,'wrapper-real-uid-gid')
    if not namespace:
        need(not any(Path(name).lstat().st_mode&0o7000 for name in config['hostTools']),
             'wrapper-no-special-tool-modes')
        pins(config); symlinks(config); preserve(config)
    return config


def environment(entry):
    return {'PATH':'/usr/bin:/bin','LANG':'C','LC_ALL':'C','TZ':'UTC',
        'HOME':str(LOGICAL_TEST/'home'),'TMPDIR':'/tmp','PWD':str(PRIVATE),
        'PYTHONDONTWRITEBYTECODE':'1','PYTHONHASHSEED':'0','INVOCATION_ID':entry['invocation']}


def sandbox(config, expected):
    inv=os.environ.get('INVOCATION_ID')
    need(type(inv) is str and len(inv)==32 and all(x in '0123456789abcdef' for x in inv)
        and inv not in ['0'*32,MODEL_INV],'wrapper-entry-invocation')
    need(os.getpid() not in range(710000,710200),'wrapper-entry-pid-model-collision')
    entry={'pid':os.getpid(),'uid':os.getuid(),'gid':os.getgid(),'invocation':inv,
        'unit':UNIT,'configSHA256':expected,
        'NSpid':next((x for x in Path('/proc/self/status').read_text().splitlines() if x.startswith('NSpid:')),None)}
    write(HOST_ATTEMPT/'sandbox-entry.json',entry)
    code=[(0x20,0,0,4),(0x15,1,0,0xc000003e),(0x06,0,0,0x80000000),
          (0x20,0,0,0),(0x35,0,1,0x40000000),(0x06,0,0,0x80000000)]
    for number in [41,42,43,44,45,46,47,49,50,51,52,53,54,55,288,299,307,425,426,427]:
        code.extend([(0x15,0,1,number),(0x06,0,0,0x00050001)])
    code.append((0x06,0,0,0x7fff0000))
    data=b''.join(struct.pack('<HBBI',*row) for row in code)
    fd=None; primary=trace=None; issues=[]
    try:
        fd=os.memfd_create('a0-scope-pure-no-sockets',0)
        pending=memoryview(data)
        while pending:
            written=os.write(fd,pending); need(0<written<=len(pending),'wrapper-seccomp-short-write'); pending=pending[written:]
        os.lseek(fd,0,0); os.set_inheritable(fd,True)
        argv=['/usr/bin/bwrap','--die-with-parent','--unshare-user','--uid','1000','--gid','1000',
            '--unshare-net','--unshare-pid','--cap-drop','ALL','--tmpfs','/','--dir','/usr','--tmpfs','/usr']
        for name in config['skeletonDirs']:
            if name not in config['omittedInitialDirs']: argv+=['--dir',name]
        for name in [str(PRIVATE),str(CONTROL),str(HERE)]:
            argv+=['--tmpfs',name]
            for child in config['skeletonDirs']:
                if child.startswith(name+'/'): argv+=['--dir',child]
        for name,pin in config['symlinks'].items(): argv+=['--symlink',pin['target'],name]
        argv+=['--bind',str(HOST_TEST),str(LOGICAL_TEST)]
        for name in config['mountInputs']+config['dynamicRO']: argv+=['--ro-bind',name,name]
        argv+=['--proc','/proc','--remount-ro','/proc','--ro-bind','/sys/fs/cgroup','/sys/fs/cgroup',
            '--bind',str(HOST_TEST/'tmp'),'/tmp','--ro-bind','/dev/null','/dev/null',
            '--remount-ro',str(CONTROL),'--remount-ro',str(HERE),'--remount-ro',str(PRIVATE),
            '--remount-ro','/usr','--remount-ro','/','--seccomp',str(fd),'--chdir',str(PRIVATE),
            '--dev-bind','/dev/null','/dev/null','--clearenv']
        for key,value in environment(entry).items(): argv+=['--setenv',key,value]
        argv+=['--','/usr/bin/python3','-I','-B','-S',str(HERE/'window.py'),'--inner',expected]
        write(HOST_ATTEMPT/'bwrap-intent.json',{'argv':argv,'seccompSHA256':hashlib.sha256(data).hexdigest(),
            'architecture':'AUDIT_ARCH_X86_64_ONLY','uidMapSourceContract':[[1000,1000,1]],
            'native':False},FILE_MAX)
        need(len(argv)-1<=9000,'wrapper-bwrap-cumulative-argument-limit')
        os.execve(argv[0],argv,HOST_ENV)
    except BaseException as error: primary=error; trace=error.__traceback__
    finally:
        if fd is not None: attempt(issues,'seccomp-owned-fd-close',lambda:os.close(fd))
    propagate(primary,trace,issues)


def identity_policy(uid, gid, uid_map, gid_map):
    need(type(uid) is int and type(gid) is int and uid==gid==1000 and same(uid_map,[[1000,1000,1]]) and same(gid_map,[[1000,1000,1]]),'wrapper-uid-gid-map')


def stream_policy(name, observed, retained, actual):
    need(name in STREAMS and all(type(x) is int and x>=0 for x in [observed,retained,actual]) and retained==actual and retained<=observed<=STREAMS[name],'wrapper-parent-stream-accounting')


def artifact_policy(total, files, largest):
    need(all(type(x) is int and x>=0 for x in [total,files,largest]),'wrapper-artifact-types')
    need(total<=ARTIFACT_MAX and files<=FILES_MAX and largest<=FILE_MAX,'wrapper-artifact-bound')


def artifact_inventory(root):
    rows=[]; total=largest=entries=0; stack=[root]
    while stack:
        folder=stack.pop()
        with os.scandir(folder) as children:
            for entry in children:
                entries+=1
                if entries>16384: return {'rows':rows,'total':total,'count':len(rows),'largest':largest,'complete':False}
                info=entry.stat(follow_symlinks=False); path=Path(entry.path)
                need(not entry.is_symlink(),'wrapper-artifact-symlink')
                if stat.S_ISDIR(info.st_mode): stack.append(path); continue
                need(stat.S_ISREG(info.st_mode),'wrapper-artifact-kind')
                total+=info.st_size; largest=max(largest,info.st_size)
                rows.append({'path':str(path),'bytes':info.st_size,
                    'sha256':digest(path,FILE_MAX) if info.st_size<=FILE_MAX else None,'mode':info.st_mode&0o777})
                if len(rows)>FILES_MAX or total>ARTIFACT_MAX or largest>FILE_MAX:
                    return {'rows':rows,'total':total,'count':len(rows),'largest':largest,'complete':False}
    return {'rows':sorted(rows,key=lambda x:x['path']),'total':total,'count':len(rows),'largest':largest,'complete':True}


def observe(config):
    mountinfo=Path('/proc/self/mountinfo').read_text(); mounts=[]
    for line in mountinfo.splitlines():
        left,right=line.split(' - ',1); fields=left.split()
        mounts.append({'path':fields[4],'options':fields[5].split(','),'filesystem':right.split()[0]})
    def cover(path):
        return max((m for m in mounts if path==m['path'] or path.startswith(m['path'].rstrip('/')+'/')),
                   key=lambda m:len(m['path']))
    readonly=['/','/usr','/proc','/sys/fs/cgroup',str(PRIVATE),str(PRIVATE/'runtime'),str(CONTROL),str(HERE)]
    readonly+=config['mountInputs']+config['dynamicRO']
    need(all('ro' in cover(p)['options'] for p in readonly),'wrapper-named-readonly')
    need(all('ro' in m['options'] for m in mounts if m['path'].startswith('/usr/')),'wrapper-usr-submount-ro')
    need(all('ro' in m['options'] for m in mounts if m['path'].startswith('/sys/fs/cgroup/')
             or m['path'].startswith('/proc/')),'wrapper-kernel-submount-ro')
    need(all('rw' in cover(p)['options'] for p in [str(LOGICAL_TEST),'/tmp']),'wrapper-test-subtree-writable')
    probes=[]
    for name in config['writeProbes']:
        fd=None
        try: fd=os.open(name,os.O_WRONLY|os.O_APPEND)
        except OSError as error:
            if error.errno!=30: raise
            probes.append({'path':name,'errno':30})
        else:
            os.close(fd); raise RuntimeError('wrapper-readonly-probe-opened')
    status=dict(x.split(':',1) for x in Path('/proc/self/status').read_text().splitlines() if ':' in x)
    maps={name:Path('/proc/self/'+name+'_map').read_text() for name in ['uid','gid']}
    decoded={name:[[int(n) for n in row.split()] for row in value.splitlines()] for name,value in maps.items()}
    identity_policy(os.getuid(),os.getgid(),decoded['uid'],decoded['gid'])
    need([int(x) for x in status['Uid'].split()]==[1000]*4 and [int(x) for x in status['Gid'].split()]==[1000]*4,
         'wrapper-actual-uid-gid-slots')
    need(status['NoNewPrivs'].strip()=='1' and status['Seccomp'].strip()=='2','wrapper-nnp-seccomp')
    need(all(int(status[n].strip(),16)==0 for n in ['CapEff','CapPrm','CapInh','CapAmb','CapBnd']),'wrapper-zero-caps')
    group=next(x.split(':',2)[2] for x in Path('/proc/self/cgroup').read_text().splitlines() if x.startswith('0::'))
    need(group.startswith('/') and '..' not in group.split('/') and group.endswith('/'+UNIT+'.service'),'wrapper-unit-cgroup')
    cg=Path('/sys/fs/cgroup')/group.lstrip('/'); caps={n:(cg/n).read_text().strip() for n in CAPS}
    need(same(caps,CAPS),'wrapper-actual-resource-limits')
    namespaces={n:os.readlink('/proc/self/ns/'+n) for n in ['net','pid','mnt','user']}
    host=loads(raw(ATTEMPT/'intent.json'))['namespaces']
    need(all(namespaces[n]!=host[n] for n in namespaces),'wrapper-fresh-namespaces')
    entry=loads(raw(ATTEMPT/'sandbox-entry.json'))
    need(same(dict(os.environ),environment(entry)) and entry['invocation']==os.environ['INVOCATION_ID'],
         'wrapper-private-environment')
    need(0<os.getpid()<=8 and os.getpid() not in range(710000,710200),'wrapper-inner-pid')
    need(sorted(p.name for p in Path('/dev').iterdir())==['null'],'wrapper-devnull-only')
    null=Path('/dev/null').stat()
    need(stat.S_ISCHR(null.st_mode) and (os.major(null.st_rdev),os.minor(null.st_rdev))==(1,3),'wrapper-null-device')
    need(not any(Path('/run').iterdir()) and not any(Path('/var').iterdir()),'wrapper-empty-run-var')
    need(not any((LOGICAL_TEST/'home').iterdir()),'wrapper-empty-private-home')
    need(not any(Path(p).exists() for p in config['excludedPaths']),'wrapper-excluded-path-visible')
    return {'pid':os.getpid(),'uid':os.getuid(),'gid':os.getgid(),'entry':entry,'resources':caps,
        'status':status,'uidMap':maps['uid'],'gidMap':maps['gid'],'decodedMaps':decoded,
        'namespaces':namespaces,'mountinfo':mountinfo,'mounts':mounts,'probes':probes,
        'privateEnvironmentExactGuardPassed':True,'rawEnvironmentRetained':False,
        'dataOwnerComparison':'DIRECT_ACTUAL_LSTAT_FSTAT_UNMODIFIED_1000_MAPPING',
        'runtimeOwnerEquivalenceClaimed':False,'hostwideConfinementClaimed':False,
        'samples':{n:(cg/n).read_text() if (cg/n).is_file() else None for n in
                   ['memory.peak','memory.events','pids.current','pids.peak','pids.events']}}


def module(path, name, config):
    need(str(path) in config['inputs'] and same(filepin(path),config['inputs'][str(path)]),
         'wrapper-fixed-module-pin-before-import')
    spec=importlib.util.spec_from_file_location(name,path)
    value=importlib.util.module_from_spec(spec); spec.loader.exec_module(value); return value


def inner(config):
    write(ATTEMPT/'inner-entry.json',{'pid':os.getpid(),'uid':os.getuid(),'gid':os.getgid(),
        'invocation':os.environ['INVOCATION_ID'],'phase':'BEFORE_PREPARE_OR_CONTROL_IMPORT'})
    primary=trace=None; issues=[]; steps=[]
    try:
        write(ATTEMPT/'before.json',observe(config),FILE_MAX)
        write(ATTEMPT/'namespace-inputs.json',{'files':pins(config,True),'links':symlinks(config,True)},FILE_MAX)
        need(not SCRATCH.exists(),'wrapper-scratch-must-be-absent')
        write(ATTEMPT/'wrapper-control-entry.json',{'pid':os.getpid(),'steps':['prepare','frozen18','final_checks'],
            'subjectObservations':18,'wrapperControls':4,'native':False})
        prepare=module(HERE/'prepare.py','a0_scope_pure_prepare',config); prepare.run(config,sys.modules[__name__]); steps.append('prepare')
        write(ATTEMPT/'control-entry-load-intent.json',{'path':str(CONTROL/'control_entry.py'),
            'sha256':digest(CONTROL/'control_entry.py'),'pid':os.getpid(),'native':False})
        entry=module(CONTROL/'control_entry.py','a0_scope_held_control_entry',config); entry.run(SCRATCH); steps.append('frozen18')
        final=module(HERE/'final_checks.py','a0_scope_pure_final',config); final.run(config,sys.modules[__name__]); steps.append('final_checks')
    except BaseException as error: primary=error; trace=error.__traceback__
    finally:
        attempt(issues,'after-observation',lambda:write(ATTEMPT/'after.json',observe(config),FILE_MAX))
        attempt(issues,'namespace-final-pins',lambda:write(ATTEMPT/'final-inputs.json',{'files':pins(config,True),'links':symlinks(config,True)},FILE_MAX))
        def audit():
            value=artifact_inventory(LOGICAL_TEST); write(ATTEMPT/'artifact-inventory.json',value,FILE_MAX)
            need(value['complete'],'wrapper-artifact-partial'); artifact_policy(value['total'],value['count'],value['largest'])
        attempt(issues,'inner-artifact-custody',audit)
    terminal={'primary':detail(primary) if primary else None,'cleanupIssues':issues,
        'stepsCompleted':steps,'native':False,'retry':False}
    attempt(issues,'inner-terminal-record',lambda:write(ATTEMPT/'inner-terminal.json',terminal,FILE_MAX))
    propagate(primary,trace,issues)


def manager_argv(expected):
    return ['/usr/bin/systemd-run','--user','--wait','--pipe','--collect','--unit='+UNIT,
        '-p','RuntimeMaxSec=180','-p','MemoryMax=512M','-p','MemorySwapMax=0',
        '-p','CPUQuota=50%','-p','TasksMax=64','-p','UMask=0077','-p','TimeoutStopSec=1',
        '/usr/bin/python3','-I','-B','-S',str(HERE/'window.py'),'--sandbox',expected]


def identity_join(expected):
    intent=loads(raw(HOST_ATTEMPT/'intent.json')); returned=loads(raw(HOST_ATTEMPT/'returned.json'))
    entry=loads(raw(HOST_ATTEMPT/'sandbox-entry.json')); inside=loads(raw(HOST_ATTEMPT/'inner-entry.json'))
    before=loads(raw(HOST_ATTEMPT/'before.json',FILE_MAX)); after=loads(raw(HOST_ATTEMPT/'after.json',FILE_MAX))
    values=[os.getpid(),returned['pid'],entry['pid'],inside['pid']]
    need(all(type(v) is int and v>0 and v not in range(710000,710200) for v in values)
         and len(set(values))==4,'wrapper-actual-pid-joins')
    need(entry['unit']==UNIT and entry['configSHA256']==expected and entry['invocation']==inside['invocation']
        and same(entry,before['entry']) and same(entry,after['entry']) and inside['pid']==before['pid']==after['pid']
        and same(before['resources'],CAPS) and same(after['resources'],CAPS),'wrapper-entry-resource-joins')
    need(intent['argv']==manager_argv(expected),'wrapper-actual-manager-intent')
    return {'outerPID':values[0],'managerClientPID':values[1],'entryHostPID':values[2],
        'innerNamespacePID':values[3],'innerHostPID':'UNASSESSED_NOT_FABRICATED',
        'invocation':entry['invocation'],'unit':UNIT,'resources':before['resources'],
        'postshowUsed':False,'native':False}


def outer(config, expected):
    lock=None; locked=False; setup=False; process=None; selected=None
    primary=trace=None; issues=[]; streams={}; observed={n:0 for n in STREAMS}; retained=dict(observed)
    start=time.monotonic(); custody_terminal=None
    try:
        lock=os.open(LOCK,os.O_RDWR|os.O_NOFOLLOW)
        info=os.fstat(lock)
        need(stat.S_ISREG(info.st_mode) and same({'device':info.st_dev,'inode':info.st_ino,'mode':info.st_mode&0o777,
             'uid':info.st_uid,'gid':info.st_gid},{'device':66308,'inode':133604183,'mode':0o664,'uid':1000,'gid':1000}),
             'wrapper-compiler-file-identity')
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        locked=True
        need(not HOST_TEST.exists(),'wrapper-no-retry')
        HOST_TEST.mkdir(mode=0o700); setup=True; HOST_ATTEMPT.mkdir(mode=0o700)
        for name in ['home','tmp']: (HOST_TEST/name).mkdir(mode=0o700)
        write(HOST_ATTEMPT/'intent.json',{'argv':manager_argv(expected),'environment':HOST_ENV,
            'outerPID':os.getpid(),'configSHA256':expected,'requestSHA256':digest(ROOT/'REQUEST.json'),
            'grantSHA256':digest(ROOT/'root-pure-window-grant.json'),'retry':False,'native':False,
            'namespaces':{n:os.readlink('/proc/self/ns/'+n) for n in ['net','pid','mnt','user']}})
        for name in STREAMS: streams[name]=(HOST_ATTEMPT/(name+'.bin')).open('xb',buffering=0)
        selected=selectors.DefaultSelector()
        start=time.monotonic()
        process=subprocess.Popen(manager_argv(expected),stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,env=HOST_ENV,start_new_session=True,close_fds=True)
        need(type(process.pid) is int and process.pid>0 and process.pid not in range(710000,710200),
             'wrapper-manager-client-pid')
        write(HOST_ATTEMPT/'returned.json',{'pid':process.pid,'meaning':'ACTUAL_RESOURCE_MANAGER_CLIENT_ONLY'})
        for name,pipe in [('stdout',process.stdout),('stderr',process.stderr)]:
            os.set_blocking(pipe.fileno(),False); selected.register(pipe,selectors.EVENT_READ,name)
        while selected.get_map():
            need(time.monotonic()-start<PARENT_SECONDS,'wrapper-parent-deadline')
            for key,_ in selected.select(.05):
                name=key.data; room=STREAMS[name]-retained[name]; data=os.read(key.fd,min(65536,room+1))
                if not data: selected.unregister(key.fileobj); continue
                observed[name]+=len(data); pending=memoryview(data[:room])
                while pending:
                    need(time.monotonic()-start<PARENT_SECONDS,'wrapper-parent-write-deadline')
                    count=streams[name].write(pending)
                    need(type(count) is int and 0<count<=len(pending),'wrapper-parent-short-write')
                    retained[name]+=count; pending=pending[count:]
                if len(data)>room:
                    write(HOST_ATTEMPT/(name+'-overflow-sentinel.json'),{'byteHex':data[room:].hex(),
                        'unobservedRemainder':'UNASSESSED','rawPrefixRetained':retained[name]})
                stream_policy(name,observed[name],retained[name],streams[name].tell())
        process.wait(timeout=max(.001,PARENT_SECONDS-(time.monotonic()-start)))
        need(time.monotonic()-start<PARENT_SECONDS,'wrapper-parent-late-terminal')
        need(process.returncode==0,'wrapper-test-returned-nonzero-stop-no-retry')
        inner_terminal=loads(raw(HOST_ATTEMPT/'inner-terminal.json',FILE_MAX))
        need(same(inner_terminal,{'primary':None,'cleanupIssues':[],
            'stepsCompleted':['prepare','frozen18','final_checks'],'native':False,'retry':False}),
            'wrapper-three-step-terminal')
        write(HOST_ATTEMPT/'identity-join.json',identity_join(expected))
        final=module(HERE/'final_checks.py','a0_scope_host_custody',config)
        final.audit(config,sys.modules[__name__],HOST_TEST/'scratch',HOST_ATTEMPT,False)
    except BaseException as error: primary=error; trace=error.__traceback__
    finally:
        if primary is not None and process is not None:
            def kill_owned_client():
                if process.poll() is None:
                    try: os.killpg(process.pid,signal.SIGKILL)
                    except ProcessLookupError: pass
            attempt(issues,'owned-manager-client-kill-only',kill_owned_client)
            attempt(issues,'owned-manager-client-wait',lambda:process.wait(timeout=2))
        if selected is not None: attempt(issues,'selector-close',selected.close)
        for name,stream in streams.items():
            attempt(issues,name+'-fsync',lambda stream=stream:os.fsync(stream.fileno()))
            attempt(issues,name+'-close',stream.close)
        if process is not None:
            for name,pipe in [('stdout',process.stdout),('stderr',process.stderr)]:
                if pipe is not None: attempt(issues,name+'-pipe-close',pipe.close)
        stream_files={}
        if setup:
            for name in STREAMS:
                stream_files[name]=attempt(issues,name+'-actual-stream-pin',lambda name=name:filepin(HOST_ATTEMPT/(name+'.bin')))
                if stream_files[name] is not None:
                    attempt(issues,name+'-retained-byte-join',lambda name=name:need(
                        stream_files[name]['bytes']==retained[name],'wrapper-retained-byte-disagreement'))
            attempt(issues,'host-final-inputs',lambda:write(HOST_ATTEMPT/'host-final-inputs.json',
                {'files':pins(config),'links':symlinks(config),'preserved':preserve(config)},FILE_MAX))
            def artifacts():
                value=artifact_inventory(HOST_TEST); write(HOST_ATTEMPT/'host-artifact-inventory.json',value,FILE_MAX)
                need(value['complete'],'wrapper-host-artifact-partial'); artifact_policy(value['total'],value['count'],value['largest'])
            attempt(issues,'host-artifact-custody',artifacts)
            custody_terminal={'returncode':process.returncode if process else None,
                'primary':detail(primary) if primary else None,'cleanupIssues':list(issues),
                'seconds':time.monotonic()-start,'observedBytes':observed,'retainedBytes':retained,
                'streamFiles':stream_files,'lockHeldThroughWaitAndCustody':locked,
                'lockReleaseOutcome':'NEXT_INDEPENDENT_CLOSE_ATTEMPT','native':False,'retry':False,
                'serviceCancellationClaimed':False,'backendDeathClaimed':False}
            attempt(issues,'custody-terminal-record',lambda:write(HOST_ATTEMPT/'terminal.json',custody_terminal,FILE_MAX))
        # Every manager/raw/source/output custody attempt above precedes release.
        # Release bookkeeping is separate and cannot create a successful result.
        release_ok=False
        if lock is not None:
            before_issues=len(issues); attempt(issues,'compiler-owned-fd-close',lambda:os.close(lock))
            release_ok=len(issues)==before_issues
        if setup:
            release_dir=HOST_ATTEMPT if HOST_ATTEMPT.is_dir() else HOST_TEST
            attempt(issues,'release-terminal-record',lambda:write(release_dir/'release-terminal.json',{
                'primary':detail(primary) if primary else None,'cleanupIssues':list(issues),
                'lockCloseReturned':release_ok,'acquiredOnce':locked,
                'partialSetupUnknown':not HOST_ATTEMPT.is_dir(),
                'custodyTerminalSHA256':digest(HOST_ATTEMPT/'terminal.json',FILE_MAX) if (HOST_ATTEMPT/'terminal.json').is_file() else None,
                'phase':'POST_LOCK_RELEASE_BOOKKEEPING_ONLY','native':False,'retry':False},FILE_MAX))
    propagate(primary,trace,issues)


if __name__=='__main__':
    os.umask(0o077)
    need(len(sys.argv)==3 and sys.argv[1] in ['--outer','--sandbox','--inner'],'wrapper-fixed-entry')
    mode,expected=sys.argv[1:]; config=load(expected,mode=='--inner')
    if mode=='--outer': outer(config,expected)
    elif mode=='--sandbox': sandbox(config,expected)
    else: inner(config)
