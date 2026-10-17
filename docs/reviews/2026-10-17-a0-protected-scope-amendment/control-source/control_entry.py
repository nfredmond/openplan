"""Held entry source. No main, command dispatch, grant reader or outer runner."""
import importlib
import json
import os
from pathlib import Path
import sys
import time

HERE = Path(__file__).resolve().parent
SCRATCH = Path('/home/nathaniel/.local/state/openplan/a0-catalogue-protected-scope-amendment-20261017/control-tests/TEST-01/scratch')
MODULES = ('controls','inert_fixture','inert_io','pipe_surface','readers')
MISSING = object()


def entry_record(path, value):
    # This definition is independent of controls so the first durable entry
    # precedes that import. Partial files remain evidence on any write failure.
    raw = (json.dumps(value,sort_keys=True,separators=(',',':'))+'\n').encode('ascii')
    if len(raw)>65536: raise ValueError('control-entry-record-bound')
    fd = directory = None
    primary = None
    issues = []
    try:
        fd = os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
        pending = memoryview(raw)
        while pending:
            count = os.write(fd,pending)
            if count<=0: raise OSError('entry-zero-write')
            pending = pending[count:]
        os.fsync(fd)
        directory = os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        os.fsync(directory)
    except BaseException as error:
        primary = (error,error.__traceback__)
    finally:
        for item in (directory,fd):
            if item is not None:
                try: os.close(item)
                except BaseException as error: issues.append(error)
    if primary is not None:
        for error in issues: primary[0].add_note('entry-owned-close:'+repr(error))
        raise primary[0].with_traceback(primary[1])
    if issues: raise RuntimeError('entry-cleanup-refusal') from issues[0]


def run(scratch):
    scratch = Path(scratch)
    if (scratch != SCRATCH or scratch.exists() or scratch.is_symlink()
            or not sys.dont_write_bytecode or os.getuid()!=1000
            or os.getpid() in range(710000,710200)
            or os.environ.get('INVOCATION_ID')=='31415926535897932384626433832795'):
        raise RuntimeError('control-entry-held-path-identity')
    scratch.mkdir(mode=0o700)
    entry_record(scratch/'control-entry.json',{'pid':os.getpid(),'uid':os.getuid(),
        'importNext':'controls','selection':18,'native':0,'tier':'FUTURE_GRANTED_PURE_ONLY'})
    saved_path = list(sys.path)
    saved_modules = {name:sys.modules.get(name,MISSING) for name in MODULES}
    primary = None
    result = None
    issues = []
    try:
        sys.path.insert(0,str(HERE))
        for name in MODULES: sys.modules.pop(name,None)
        controls = importlib.import_module('controls')
        result = controls.run(scratch,time.monotonic()+160)
    except BaseException as error:
        primary = (error,error.__traceback__)
    finally:
        for name,value in saved_modules.items():
            if value is MISSING: sys.modules.pop(name,None)
            else: sys.modules[name] = value
        sys.path[:] = saved_path
        try:
            entry_record(scratch/'control-entry-terminal.json',{'pid':os.getpid(),
                'primaryType':None if primary is None else type(primary[0]).__name__,
                'primaryMessage':None if primary is None else str(primary[0]),
                'result':result,'moduleSlotsRestored':all(
                    sys.modules.get(name,MISSING) is value for name,value in saved_modules.items()),
                'pathRestored':sys.path==saved_path,'native':0})
        except BaseException as error: issues.append(error)
    if primary is not None:
        for error in issues: primary[0].add_note('entry-terminal-record:'+repr(error))
        raise primary[0].with_traceback(primary[1])
    if issues: raise RuntimeError('entry-terminal-record-refusal') from issues[0]
    return result
