"""One nonblocking compiler lock, one owned pure review unit."""
import fcntl, hashlib, json, os, subprocess, time
from pathlib import Path

ROOT=Path(__file__).resolve().parent
os.umask(0o077)
def save(name,value):
    with (ROOT/name).open('x') as out:
        json.dump(value,out,indent=2,sort_keys=True);out.write('\n');out.flush();os.fsync(out.fileno())
    fd=os.open(ROOT,os.O_DIRECTORY)
    try:os.fsync(fd)
    finally:os.close(fd)

group=Path('/sys/fs/cgroup')/Path('/proc/self/cgroup').read_text().split(':')[-1].strip().lstrip('/')
limits={name:(group/name).read_text().strip() for name in ['memory.max','memory.swap.max','cpu.max','pids.max']}
assert limits=={'memory.max':'1073741824','memory.swap.max':'0','cpu.max':'50000 100000','pids.max':'128'},limits
command=['/usr/bin/bwrap','--die-with-parent','--new-session','--unshare-net','--unshare-pid','--unshare-ipc','--unshare-uts',
 '--ro-bind','/','/','--bind',str(ROOT),str(ROOT),
 '--dev','/dev','--proc','/proc','--clearenv','--setenv','PATH','/usr/bin:/bin',
 '--setenv','HOME',str(ROOT/'home'),'--setenv','TMPDIR',str(ROOT/'tmp'),'--setenv','PYTHONDONTWRITEBYTECODE','1',
 '--setenv','NPM_CONFIG_USERCONFIG',str(ROOT/'empty-user-npmrc'),'--setenv','NPM_CONFIG_GLOBALCONFIG',str(ROOT/'empty-global-npmrc'),
 '--setenv','NPM_CONFIG_CACHE',str(ROOT/'npm-cache'),'--chdir',str(ROOT),'/usr/bin/python3','-B',str(ROOT/'review_job.py')]
save('unit-intent.json',{'command':command,'limits':limits,'cgroup':str(group),'at':time.time(),'nativeOperation':False})
with (ROOT.parent/'compiler-repair-checks-20261015.lock').open('a') as lock:
    try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except BlockingIOError:
        save('lock-refusal.json',{'dispatched':False,'oneAttempt':True});raise SystemExit(75)
    with (ROOT/'unit.stdout').open('xb') as out,(ROOT/'unit.stderr').open('xb') as err:
        process=subprocess.Popen(command,env={'PATH':'/usr/bin:/bin'},stdout=out,stderr=err)
        save('unit-child.json',{'pid':process.pid})
        try:code=process.wait(timeout=120)
        except BaseException:
            process.kill();process.wait();raise
        out.flush();err.flush();os.fsync(out.fileno());os.fsync(err.fileno())
save('unit-terminal.json',{'pid':process.pid,'exit':code,'at':time.time(),
 'stdoutSha256':hashlib.sha256((ROOT/'unit.stdout').read_bytes()).hexdigest(),
 'stderrSha256':hashlib.sha256((ROOT/'unit.stderr').read_bytes()).hexdigest(),
 'cgroup':{name:(group/name).read_text().strip() for name in [*limits,'memory.peak','memory.events']},'nativeOperation':False})
raise SystemExit(code)
