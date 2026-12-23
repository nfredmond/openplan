"""Held supplied full-entry adapter. No main, launcher, approval or native process."""
import builtins
import hashlib
import json
import math
import os
from pathlib import Path as RealPath
import selectors
import stat
import sys
import types

from m1_harness_finalization import finish_owned

TIER = 'SUPPLIED_FULL_ENTRY_AND_OWNED_REAL_FDS_ONLY'
SOURCE = '/m1/source'
OUT = SOURCE + '/extraction-output-01'
CANDIDATE = '/m1/metadata/candidate-runtime.json'
AUTH_NAMES = ('source-set','source-review','request','config','op-review','grant','entry-receipt')
MODULES = ('operation_entry','history_core','archive_checks','history_stream_capture','operation_caller')
PINS = {'operation_entry':(46513,'138ce201777be6ea253dfb588b6b3047a298d053c94a8ce9b9c9632c203952ec'),
    'history_core':(7777,'f030a173c7bddcb7ed2bb0ec1d57e2adb09cd7e9118137552f7b611c04fad26d'),
    'archive_checks':(2724,'43e1d48440a8b59dd7735577c2be88a10d41e9956d70a8ce6a6f5f6fc5ff748b'),
    'history_stream_capture':(6674,'9d15d5edd87eb3cd578ed80fb8e21660262bbbef0e134572f4dfbd889992f53f'),
    'operation_caller':(8108,'26e630898ccf12a5bf95eed13cee2c41cf359740cfd3302e1b5f3242dae0b971')}
SELECTION = '/home/nathaniel/.local/state/openplan/land-use-context-native-preparation-20261016/history-consumer-source-preparation-r1/reviewed-history.list'
TOC = '/home/nathaniel/.local/state/openplan/land-use-context-native-preparation-20261016/empty-root-toc-consumer-preparation-r2/output-01/toc.stdout.bin'
ARCHIVE = '/home/nathaniel/.local/state/openplan/gtfs-managed-ingestion-proof-20261009/project-geography-preview-final-20261015/source-private.dump'
TOOL = '/home/nathaniel/.local/state/openplan/m1-artifact-tool-acquisition-20261016/trial02/pg_restore'
ARGV = ('/lib64/ld-linux-x86-64.so.2','--inhibit-cache','--library-path',
    '/home/nathaniel/.local/state/openplan/land-use-context-native-preparation-20261016/artifact-request-r1/libraries',
    TOOL,'--use-list='+SELECTION,'--file=-','--restrict-key=OpenPlanM1HistoryInspection20261016',ARCHIVE)
ENV = dict(PATH='/usr/bin',HOME='/tmp/home',TMPDIR='/tmp',PWD=OUT,LANG='C',LC_ALL='C',PYTHONDONTWRITEBYTECODE='1')
RESOURCE_NAMES = ('memory.max','memory.swap.max','cpu.max','pids.max','memory.peak','memory.events','pids.current','pids.peak','pids.events')
RAW_PATHS = tuple('/proc/self/'+v for v in ('mountinfo','status','uid_map','gid_map','cgroup')) + tuple('/m1/cgroup/'+v for v in RESOURCE_NAMES)
RECORDS = ('entry.intent.json','entry.raw.initial.json','entry.subject-import-intent.json',
    'source.initial.json','entry.raw.preopen.json','archive.preparse.json','source.before-tool.json',
    'entry.raw.before-tool.json','history.intent.json','history.returned.json','history.terminal.json',
    'history.assessment.json','archive.postparse.json','source.final.json','entry.raw.final.json',
    'operation.terminal.json','entry.terminal.json')
PAYLOAD = b'M1FULL01'
REAL_IMPORT = builtins.__import__
REAL_EXEC = builtins.exec
REAL_COMPILE = builtins.compile
REAL_CLOSE = os.close
REAL_FSTAT = os.fstat


class FullPositiveRefusal(RuntimeError):
    pass


def require(value, reason):
    if not value:
        raise FullPositiveRefusal(reason)  # ORIGIN:adapter-refusal


class Owner:
    """Own a particular real FD and close delegate; uncertain calls are never retried."""
    def __init__(self, model, fd, label, delegate, defer=False):
        self.model,self.fd,self.label,self.delegate = model,fd,label,delegate
        self.state,self.identity = 'UNPROBED',None
        self.attempts = 0
        model.owners.append(self)
        require(fd not in model.active,'full-positive:fd-already-owned')
        model.active[fd] = self
        model.peak=max(model.peak,len(model.active))
        if not defer:
            self.identify()

    def identify(self):
        require(self.state=='UNPROBED','full-positive:identify-state')
        try:
            s=REAL_FSTAT(self.fd)
            self.identity=(s.st_dev,s.st_ino,stat.S_IFMT(s.st_mode))
            self.state='UNATTEMPTED'
        except BaseException:
            self.state='UNKNOWN'
            raise

    def close(self):
        require(self.state=='UNATTEMPTED' and self.model.active.get(self.fd) is self,
                'full-positive:close-ownership')
        try:
            s=REAL_FSTAT(self.fd)
            require((s.st_dev,s.st_ino,stat.S_IFMT(s.st_mode))==self.identity,'full-positive:fd-identity')
        except BaseException:
            self.state='UNKNOWN'
            raise
        self.state='ATTEMPTED'
        self.attempts+=1
        try:
            self.delegate()
        except BaseException:
            self.state='UNKNOWN'
            raise
        self.state='CLOSED_RETURNED'
        del self.model.active[self.fd]

    def finish(self):
        if self.state=='UNPROBED':
            self.identify()
        if self.state=='UNATTEMPTED':
            self.close()
        else:
            require(self.state=='CLOSED_RETURNED','full-positive:unknown-close-no-retry')


class Stream:
    def __init__(self, model, real, label, output=False):
        self.real,self.output=real,output
        self.owner=Owner(model,real.fileno(),label,real.close)

    def fileno(self):
        return self.real.fileno()

    def write(self, raw):
        require(self.output and type(raw) is bytes,'full-positive:stream-write-scope')
        return self.real.write(raw)

    def flush(self):
        return self.real.flush()

    def close(self):
        self.owner.close()

    def read(self, *unused):
        raise FullPositiveRefusal('full-positive:captured-body-read-forbidden')

    def seek(self, *unused):
        raise FullPositiveRefusal('full-positive:captured-body-seek-forbidden')


class SuppliedProcess:
    def __init__(self, model):
        self.pid,self.returncode,self.waits=4242,None,[]
        self.stdout=self.stderr=None
        for label,payload in (('stdout',PAYLOAD),('stderr',b'')):
            r,w=os.pipe2(os.O_CLOEXEC)
            # Both raw FDs are owned before converting the reader to a real file object.
            reader=Owner(model,r,label+'.pipe',lambda fd=r:REAL_CLOSE(fd),defer=True)
            writer=Owner(model,w,label+'.writer',lambda fd=w:REAL_CLOSE(fd),defer=True)
            reader.identify()
            writer.identify()
            raw=os.fdopen(r,'rb',buffering=0)
            reader.delegate=raw.close
            stream=object.__new__(Stream)
            stream.real,stream.output,stream.owner=raw,False,reader
            setattr(self,label,stream)
            offset=0
            while offset<len(payload):
                wrote=os.write(w,payload[offset:])
                require(wrote>0,'full-positive:pipe-short-write')
                offset+=wrote
            writer.close()
        model.processes.append(self)

    def wait(self, timeout):
        require(type(timeout) in (float,int) and math.isfinite(timeout) and timeout>0,
                'full-positive:supplied-wait-timeout')
        self.waits.append(timeout)
        self.returncode=0
        return 0


class Selector:
    def __init__(self, model):
        self.real=selectors.DefaultSelector()
        self.owner=Owner(model,self.real.fileno(),'selector',self.real.close)

    def register(self, *args):
        return self.real.register(*args)

    def unregister(self, *args):
        return self.real.unregister(*args)

    def get_map(self):
        return self.real.get_map()

    def select(self, timeout):
        return self.real.select(timeout)

    def close(self):
        self.owner.close()


class LocalOS:
    def __init__(self, model):
        self.model=model
        self.environ=os.environ
        self.path=os.path
        for name in ('O_RDONLY','O_WRONLY','O_DIRECTORY','O_CREAT','O_EXCL','O_CLOEXEC','O_NOFOLLOW','O_NONBLOCK','ST_RDONLY','SEEK_SET'):
            setattr(self,name,getattr(os,name))

    def open(self, path, flags, mode=0o777, *, dir_fd=None):
        logical=os.fspath(path)
        if dir_fd is not None:
            require(dir_fd in self.model.active and self.model.active[dir_fd].label==OUT
                and logical in {n+'.partial' for n in RECORDS},'full-positive:dir-open-scope')
            physical=logical
        elif logical in RAW_PATHS:
            require(flags & os.O_ACCMODE == os.O_RDONLY,'full-positive:raw-read-only')
            physical=self.model.raw_routes[logical]
        else:
            require(logical in self.model.readonly or logical==OUT,'full-positive:open-path-scope')
            probe=logical in (SOURCE+'/operation_entry.py','/m1/authority/config.json') and flags & os.O_ACCMODE==os.O_WRONLY
            require(flags & os.O_ACCMODE==os.O_RDONLY or probe,'full-positive:data-read-only')
            physical=logical
        fd=os.open(physical,flags,mode,dir_fd=dir_fd)
        owner=Owner(self.model,fd,logical,lambda fd=fd:REAL_CLOSE(fd))
        self.model.opens.append(dict(path=logical,flags=flags,fd=fd))
        return fd

    def fstat(self, fd):
        require(fd in self.model.active,'full-positive:fstat-unowned')
        return REAL_FSTAT(fd)

    def read(self, fd, count):
        owner=self.model.active.get(fd)
        require(owner is not None and not owner.label.startswith('history.'),'full-positive:read-scope')
        raw=os.read(fd,count)
        self.model.bytes_read[owner.label]=self.model.bytes_read.get(owner.label,0)+len(raw)
        return raw

    def write(self, fd, raw):
        require(fd in self.model.active,'full-positive:write-unowned')
        return os.write(fd,raw)

    def fsync(self, fd):
        require(fd in self.model.active,'full-positive:fsync-unowned')
        return os.fsync(fd)

    def close(self, fd):
        require(fd in self.model.active,'full-positive:close-unowned')
        self.model.active[fd].close()

    def lseek(self, fd, offset, whence):
        require(fd in self.model.active and self.model.active[fd].label==ARCHIVE,'full-positive:seek-scope')
        return os.lseek(fd,offset,whence)

    def link(self, source, target, *, src_dir_fd, dst_dir_fd, follow_symlinks):
        require(src_dir_fd==dst_dir_fd and src_dir_fd in self.model.active
            and self.model.active[src_dir_fd].label==OUT and source==target+'.partial'
            and target in RECORDS and follow_symlinks is False,'full-positive:record-link-scope')
        return os.link(source,target,src_dir_fd=src_dir_fd,dst_dir_fd=dst_dir_fd,follow_symlinks=False)

    def unlink(self, path, *, dir_fd):
        require(dir_fd in self.model.active and self.model.active[dir_fd].label==OUT
            and path in {n+'.partial' for n in RECORDS},'full-positive:record-unlink-scope')
        return os.unlink(path,dir_fd=dir_fd)

    def readlink(self, path):
        if path.startswith('/proc/self/ns/'):
            name=path.rsplit('/',1)[-1]
            require(name in self.model.namespace_links,'full-positive:namespace-key')
            return self.model.namespace_links[name]
        return os.readlink(path)

    def killpg(self, *unused):
        raise FullPositiveRefusal('full-positive:kernel-signal-forbidden')

    lstat=staticmethod(os.lstat)
    listdir=staticmethod(os.listdir)
    statvfs=staticmethod(os.statvfs)
    getresuid=staticmethod(os.getresuid)
    getresgid=staticmethod(os.getresgid)
    getpid=staticmethod(os.getpid)
    getcwd=staticmethod(os.getcwd)
    chdir=staticmethod(os.chdir)
    major=staticmethod(os.major)
    minor=staticmethod(os.minor)
    set_blocking=staticmethod(os.set_blocking)


def path_type(model):
    class LocalPath:
        def __init__(self, value):
            self.real=RealPath(os.fspath(value))
        def __fspath__(self):
            return str(self.real)
        def __str__(self):
            return str(self.real)
        def __truediv__(self, value):
            return LocalPath(self.real/value)
        def __eq__(self, other):
            return self.real==RealPath(os.fspath(other))
        @property
        def name(self):
            return self.real.name
        @property
        def parent(self):
            return LocalPath(self.real.parent)
        def lstat(self):
            return self.real.lstat()
        def stat(self):
            return self.real.stat()
        def resolve(self, strict=False):
            return LocalPath(self.real.resolve(strict=strict))
        def iterdir(self):
            return (LocalPath(p) for p in self.real.iterdir())
        def open(self, mode):
            require(str(self.real) in (OUT+'/history.stdout.bin',OUT+'/history.stderr.bin')
                and mode=='xb','full-positive:output-open-only')
            return Stream(model,self.real.open(mode),self.real.name,True)
    return LocalPath


class ProcessProtocol:
    def __init__(self):
        self.owners,self.active,self.opens,self.bytes_read,self.processes=[],{},[],{},[]
        self.peak=0

    def popen(self, argv, **kwargs):
        require(type(argv) in (list,tuple) and tuple(argv)==ARGV,'full-positive:popen-argv')  # FENCE:literal-popen-argv
        require(set(kwargs)=={'stdin','stdout','stderr','cwd','env','start_new_session','close_fds'}
            and type(kwargs['stdin']) is int and kwargs['stdin']==-3
            and type(kwargs['stdout']) is int and kwargs['stdout']==-1
            and type(kwargs['stderr']) is int and kwargs['stderr']==-1
            and os.fspath(kwargs['cwd'])==OUT and type(kwargs['env']) is dict and kwargs['env']==ENV
            and kwargs['start_new_session'] is True and kwargs['close_fds'] is True,'full-positive:popen-protocol')
        if type(self) is Model:
            self.verify_context()
        return SuppliedProcess(self)

    def finish_protocol(self, primary, saved):
        actions=[('protocol.close:'+owner.label,owner.finish) for owner in self.owners]
        actions.append(('protocol.final-state',lambda:require(not self.active and all(o.state=='CLOSED_RETURNED' for o in self.owners),
            'full-positive:protocol-restoration-incomplete')))
        finish_owned(primary,saved,actions)


class Model(ProcessProtocol):
    """Inputs are future TEST fixtures, not a grant; caller must have kernel execution denial."""
    def __init__(self, source_buffers, candidate_raw, bindings, raw_routes, namespace_links, announce):
        require(type(source_buffers) is dict and set(source_buffers)==set(MODULES),'full-positive:source-set')
        for name,raw in source_buffers.items():
            require(type(raw) is bytes and (len(raw),hashlib.sha256(raw).hexdigest())==PINS[name],
                    'full-positive:source-bytes')
        require(type(candidate_raw) is bytes and len(candidate_raw)==310591
            and hashlib.sha256(candidate_raw).hexdigest()=='5b91089c6cf99876e45592ab127a701fc6af624e09d1108e5326be43d4d1bcc2',
            'full-positive:candidate-bytes')
        candidate=json.loads(candidate_raw)
        require(type(candidate) is dict and len(candidate['files'])==1261 and len(candidate['aliases'])==51
            and sum(p['bytes'] for p in candidate['files'].values())==96262681,'full-positive:full-candidate')
        require(type(bindings) is tuple and len(bindings)==7 and all(type(v) is str and len(v)==64
            and set(v)<=set('0123456789abcdef') for v in bindings),'full-positive:fixture-binding-digests')
        require(type(raw_routes) is dict and set(raw_routes)==set(RAW_PATHS)
            and all(type(raw_routes[k]) is str and raw_routes[k]=='/tmp/m1-full-positive-fixtures/raw-'+str(i)+'.bin'
                for i,k in enumerate(RAW_PATHS)),'full-positive:raw-fixture-routes')
        require(type(namespace_links) is dict and set(namespace_links)=={'net','pid','mnt','user'},
                'full-positive:namespace-fixtures')
        require(all(n not in sys.modules for n in MODULES),'full-positive:module-collision')
        self.source_buffers=dict(source_buffers)
        self.candidate,self.bindings,self.raw_routes,self.namespace_links=candidate,bindings,dict(raw_routes),dict(namespace_links)
        self.announce=announce
        super().__init__()
        self.owned_modules=[]
        self.saved_cwd=os.getcwd()
        self.readonly=set(candidate['files'])|{SOURCE+'/'+n+'.py' for n in MODULES}|{CANDIDATE,SELECTION,TOC,ARCHIVE}|{'/m1/authority/'+n+'.json' for n in AUTH_NAMES}
        self.local_os=LocalOS(self)
        self.Path=path_type(self)
        self.local_sys=types.SimpleNamespace(modules=sys.modules,argv=[SOURCE+'/operation_entry.py']+list(bindings))
        self.private_builtins=dict(vars(builtins))
        self.private_importer=self.import_local
        self.private_builtins['__import__']=self.private_importer
        self.module_order=[]
        self.protected={}
        self.methods={}

    def import_local(self, name, globals=None, locals=None, fromlist=(), level=0):
        require(level==0 and type(globals) is dict and globals.get('__name__') in MODULES,
                'full-positive:import-origin')
        key=globals['__name__'];module=sys.modules.get(key)
        require(type(module) is types.ModuleType and vars(module) is globals
            and module.__file__==SOURCE+'/'+key+'.py'
            and globals.get('__builtins__') is self.private_builtins,'full-positive:private-import-context')
        if not any(n==key for n,m in self.owned_modules):
            self.owned_modules.append((key,module));self.module_order.append(key)
        if name=='os':return self.local_os
        if name=='pathlib':return types.SimpleNamespace(Path=self.Path)
        if name=='sys':return self.local_sys
        if name=='subprocess':return types.SimpleNamespace(DEVNULL=-3,PIPE=-1,Popen=self.popen)
        if name=='selectors':return types.SimpleNamespace(EVENT_READ=selectors.EVENT_READ,DefaultSelector=lambda:Selector(self))
        if name=='operation_entry':
            return sys.modules['operation_entry']
        require(name in {'dataclasses','errno','hashlib','json','re','stat','time','traceback','types','signal'},
                'full-positive:import-outside-fixed-stdlib')
        return REAL_IMPORT(name,globals,locals,fromlist,level)

    def construct(self):
        self.announce(dict(event='BEFORE_FULL_ENTRY_DEFINITION',tier=TIER,operatingAuthority=False))
        entry=types.ModuleType('operation_entry');entry.__file__=SOURCE+'/operation_entry.py'
        entry.__dict__['__builtins__']=self.private_builtins
        self.owned_modules.append(('operation_entry',entry));self.module_order.append('operation_entry')
        sys.modules['operation_entry']=entry
        REAL_EXEC(REAL_COMPILE(self.source_buffers['operation_entry'],entry.__file__,'exec'),vars(entry))
        self.protected={name:getattr(entry,name) for name in ('run_operation','consume_entry_state','_run_bound_entry','load_chain','read_file','validate_result','output_audit')}
        self.methods={('Boundary',n):getattr(entry.Boundary,n) for n in ('snapshot','verify_modules','deadline','record',
            'verify_initial_admission','verify_before_tool','final_source_readback','final_mount_security_readback')}
        self.methods[('RecordStore','record')]=entry.RecordStore.record
        closure=dict(zip(entry.run_operation.__code__.co_freevars,entry.run_operation.__closure__))
        require(closure['runner'].cell_contents is entry._run_bound_entry,'full-positive:published-runner')
        return entry

    def verify_context(self):
        require(self.module_order==list(MODULES),'full-positive:actual-module-order')
        require(self.private_builtins['exec'] is REAL_EXEC and self.private_builtins['compile'] is REAL_COMPILE
            and self.private_builtins['__import__'] is self.private_importer,
                'full-positive:original-exec-compile')
        for name,module in self.owned_modules:
            require(sys.modules.get(name) is module and module.__dict__['__builtins__'] is self.private_builtins,
                    'full-positive:final-module-context')
        entry=sys.modules['operation_entry']
        for name,value in self.protected.items():
            require(getattr(entry,name) is value and type(value) is types.FunctionType
                and value.__globals__ is vars(entry) and value.__builtins__ is self.private_builtins,
                'full-positive:protected-original-function')
        for (cls,name),function in self.methods.items():
            require(getattr(getattr(entry,cls),name) is function and function.__globals__ is vars(entry)
                and function.__builtins__ is self.private_builtins,'full-positive:original-boundary-method')
        for name,fn in (('history_core','assess_production'),('archive_checks','binary_readback'),
                        ('history_stream_capture','capture_once'),('operation_caller','capture_after_separate_root_admission')):
            module=sys.modules[name];function=getattr(module,fn)
            require(type(function) is types.FunctionType and function.__globals__ is vars(module)
                and function.__builtins__ is self.private_builtins,'full-positive:actual-function-globals')
        require(sys.modules['operation_caller'].consume_entry_state is entry.consume_entry_state
            and sys.modules['operation_caller'].OPERATION_SOURCE_APPROVAL is None
            and sys.modules['history_core'].PRODUCTION_ORACLE_APPROVAL is None,'full-positive:original-none-and-consume')

    def finish(self, primary, saved):
        actions=[]
        for owner in self.owners:
            actions.append(('owned.close:'+owner.label,owner.finish))
        for name,module in reversed(self.owned_modules):
            def remove(name=name,module=module):
                require(sys.modules.get(name) is module,'full-positive:foreign-module-on-cleanup')
                del sys.modules[name]
            actions.append(('owned.module:'+name,remove))
        actions.append(('owned.cwd',lambda:os.chdir(self.saved_cwd)))
        actions.append(('source.buffer-readback',lambda:require(all((len(raw),hashlib.sha256(raw).hexdigest())==PINS[n]
            for n,raw in self.source_buffers.items()),'full-positive:source-buffer-restoration')))
        actions.append(('owned.final-state',lambda:require(not self.active and all(o.state=='CLOSED_RETURNED' for o in self.owners) and all(n not in sys.modules for n in MODULES),
            'full-positive:owned-restoration-incomplete')))
        finish_owned(primary,saved,actions)
