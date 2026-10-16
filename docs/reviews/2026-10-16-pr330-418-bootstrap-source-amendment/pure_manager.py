#!/usr/bin/env python3
"""Only offline preparation jobs. Never dispatch a native bootstrap stage."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

PACKET = Path(__file__).resolve().parent
REPO = PACKET.parents[2]
ROOT = Path('/home/nathaniel/.local/state/openplan/pr330-418-bootstrap-20261016-r2')
LOCK = ROOT.parent/'compiler-repair-checks-20261015.lock'
CGROUP = Path('/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/app.slice/openplan-pr330-bootstrap-r2-pure-20261016')


def durable(path, value):
    with path.open('x') as stream:
        os.chmod(path,0o600)
        json.dump(value,stream,indent=2,sort_keys=True);stream.write('\n');stream.flush();os.fsync(stream.fileno())
    fd=os.open(path.parent,os.O_DIRECTORY)
    try:os.fsync(fd)
    finally:os.close(fd)


def transport(argv, cwd):
    return ['/usr/bin/bwrap','--die-with-parent','--new-session','--unshare-net',
      '--unshare-pid','--unshare-ipc','--unshare-uts','--ro-bind','/','/',
      '--bind',str(ROOT),str(ROOT),'--dev','/dev','--proc','/proc','--clearenv',
      '--setenv','PATH','/usr/bin:/bin','--setenv','HOME',str(ROOT/'home'),
      '--setenv','TMPDIR',str(ROOT/'tmp'),'--setenv','PYTHONDONTWRITEBYTECODE','1',
      '--setenv','NPM_CONFIG_USERCONFIG',str(ROOT/'empty-user-npmrc'),
      '--setenv','NPM_CONFIG_GLOBALCONFIG',str(ROOT/'empty-global-npmrc'),
      '--setenv','NPM_CONFIG_CACHE',str(ROOT/'npm-cache'),'--chdir',str(cwd),*argv]


def child_transport(argv, cwd):
    # A child already inside transport() inherits its kernel mounts/network.
    # Do not attempt another namespace. Refuse this path on an unconfined host.
    if not (os.statvfs('/').f_flag & os.ST_RDONLY) or not (os.statvfs(PACKET).f_flag & os.ST_RDONLY):
        raise RuntimeError('inherited pure child requires kernel RO host and packet')
    if os.statvfs(ROOT).f_flag & os.ST_RDONLY or Path(cwd).resolve() != ROOT:
        raise RuntimeError('inherited pure child requires only owned RW working root')
    if 'openplan-pr330-bootstrap-r2-pure-20261016' not in Path('/proc/self/cgroup').read_text():
        raise RuntimeError('inherited pure child cgroup differs')
    return ['/usr/bin/env','-i','PATH=/usr/bin:/bin','HOME='+str(ROOT/'home'),
            'TMPDIR='+str(ROOT/'tmp'),'PYTHONDONTWRITEBYTECODE=1',*argv]


def main():
    os.umask(0o077)
    operation = sys.argv[1]
    for name in ['home','tmp','npm-cache','pure-jobs']:
        (ROOT/name).mkdir(mode=0o700,exist_ok=True)
    for name in ['empty-user-npmrc','empty-global-npmrc']:
        if not (ROOT/name).exists(): (ROOT/name).write_text('')
    limits = {'memory.max':'1073741824','memory.swap.max':'0','cpu.max':'50000 100000','pids.max':'128'}
    if not CGROUP.exists():
        CGROUP.mkdir()
        for name,value in limits.items(): (CGROUP/name).write_text(value)
    for name,value in limits.items():
        if (CGROUP/name).read_text().strip() != value: raise RuntimeError('pure cgroup limit differs: '+name)
    actions = {
      'direction':(['/usr/bin/npm','run','product:direction:check'],REPO/'openplan'),
      'prepare':(['/usr/bin/python3','-B',str(PACKET/'r2_prepare.py')],ROOT),
      'controls':(['/usr/bin/python3','-B',str(PACKET/'r2_checks.py')],ROOT),
      'audit':(['/usr/bin/python3','-B',str(PACKET/'r2_audit.py')],ROOT),
      'probe':(['/usr/bin/python3','-B',str(PACKET/'transport_probe.py')],ROOT),
    }
    argv,cwd = actions[operation]
    count = 1
    while (ROOT/'pure-jobs'/f'{operation}-{count:02d}').exists(): count += 1
    job = ROOT/'pure-jobs'/f'{operation}-{count:02d}'; job.mkdir(mode=0o700)
    command = transport(argv,cwd)
    durable(job/'intent.json',{'operation':operation,'argv':command,'limits':limits})
    with LOCK.open('a') as lock:
        try: fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:
            durable(job/'terminal-refusal.json',{'dispatched':False,'reason':'shared compiler flock busy','retryPerformed':False})
            print(json.dumps({'operation':operation,'refused':'shared compiler flock busy','job':str(job)}))
            raise SystemExit(75)
        def enter(): (CGROUP/'cgroup.procs').write_text(str(os.getpid()))
        with (job/'stdout').open('xb') as out,(job/'stderr').open('xb') as err:
            process = subprocess.Popen(command,env={'PATH':'/usr/bin:/bin'},stdout=out,stderr=err,preexec_fn=enter)
            durable(job/'child-identity.json',{'pid':process.pid,'cgroup':str(CGROUP)})
            try: code = process.wait(timeout=120)
            except BaseException:
                process.kill(); process.wait(); raise
            out.flush();err.flush();os.fsync(out.fileno());os.fsync(err.fileno())
    receipt = {'operation':operation,'exit':code,'argvSha256':hashlib.sha256(json.dumps(command).encode()).hexdigest(),
      'stdoutSha256':hashlib.sha256((job/'stdout').read_bytes()).hexdigest(),
      'stderrSha256':hashlib.sha256((job/'stderr').read_bytes()).hexdigest(),
      'cgroup':{name:(CGROUP/name).read_text().strip() for name in [*limits,'memory.peak','memory.events']},
      'runtimeExecuted':False}
    durable(job/'receipt.json',receipt)
    print(json.dumps({'operation':operation,'exit':code,'receipt':str(job/'receipt.json')}))
    raise SystemExit(code)


if __name__ == '__main__': main()
