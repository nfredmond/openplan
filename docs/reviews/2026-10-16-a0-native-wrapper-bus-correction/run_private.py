#!/usr/bin/python3
"""Run only private Python preparation checks inside a root-provided bounded parent."""
import fcntl
import json
import os
from pathlib import Path
import subprocess
import sys

import prepare


def require_limits(values):
    if values!={'memory.max':'1073741824','memory.swap.max':'0','cpu.max':'50000 100000'}:
        raise SystemExit('MISSING_BOUNDED_PARENT: require existing 1GiB/zero-swap/CPU50 cgroup; no manager contact attempted')
    return values


def limits():
    relative=next(x.split(':',2)[2] for x in Path('/proc/self/cgroup').read_text().splitlines() if x.startswith('0::'))
    root=Path('/sys/fs/cgroup')/relative.lstrip('/')
    return require_limits({name:(root/name).read_text().strip() if (root/name).is_file() else 'MISSING'
                           for name in ['memory.max','memory.swap.max','cpu.max']})


def main():
    os.umask(0o077)
    # No bus/manager/cgroup mutation. Root supplies this parent independently.
    resource=limits()
    mode=sys.argv[1] if len(sys.argv)==2 else ''
    scripts={'prepare':'prepare.py','controls':'run_controls.py','final':'final_checks.py'}
    if mode not in scripts:raise SystemExit('Expected prepare, controls or final')
    lock=Path('/home/nathaniel/.local/state/openplan/compiler-repair-checks-20261015.lock')
    with lock.open('a') as stream:
        fcntl.flock(stream,fcntl.LOCK_EX)
        prepare.write(prepare.ROOT/(mode+'-parent.json'),{'limits':resource,'serialLock':str(lock),
                      'managerContact':False,'script':scripts[mode],
                      'invocationID':os.environ.get('INVOCATION_ID'),
                      'cgroup':Path('/proc/self/cgroup').read_text().strip()})
        with (prepare.ROOT/(mode+'.stdout.log')).open('xb') as out,(prepare.ROOT/(mode+'.stderr.log')).open('xb') as err:
            process=subprocess.run([sys.executable,'-B',str(Path(__file__).parent/scripts[mode])],stdout=out,stderr=err,
                 timeout=300,env={'PATH':'/usr/bin:/bin','HOME':'/home/nathaniel','LANG':'C.UTF-8','PYTHONDONTWRITEBYTECODE':'1'})
        prepare.write(prepare.ROOT/(mode+'-exit.json'),{'exitCode':process.returncode,
                      'stdoutSHA256':prepare.sha(prepare.ROOT/(mode+'.stdout.log')),
                      'stderrSHA256':prepare.sha(prepare.ROOT/(mode+'.stderr.log'))})
        raise SystemExit(process.returncode)


if __name__=='__main__':main()
