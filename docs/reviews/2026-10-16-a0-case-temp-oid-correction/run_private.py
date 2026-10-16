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
    import errno
    protected=[prepare.PRIOR/'STATUS.md', prepare.OLD/'plan.json', prepare.REVIEW/'REVIEW.md', prepare.REPO/'AGENTS.md']
    isolation=[]
    for path in protected:
        try:fd=os.open(path,os.O_WRONLY)
        except OSError as error:
            assert error.errno==errno.EROFS,'old-proof-not-kernel-read-only'
            isolation.append({'path':str(path),'writeOpen':'EROFS'})
        else:
            os.close(fd);raise AssertionError('old-proof-writable')
    mode=sys.argv[1] if len(sys.argv)==2 else ''
    scripts={'prepare':'prepare.py','controls':'run_controls.py','oid':'oid_controls.py','uid':'uid_checks.py','final':'final_checks.py','direction':None,'case':'case_controls.py','case02':'case_controls.py'}
    if mode not in scripts:raise SystemExit('Unknown preparation check')
    lock=Path('/home/nathaniel/.local/state/openplan/compiler-repair-checks-20261015.lock')
    host=json.loads((prepare.ROOT/('test-unit-'+mode)/'intent.json').read_text())['hostNetworkNamespace']
    assert os.readlink('/proc/self/ns/net')!=host,'network-not-unshared'
    with lock.open('a') as stream:
        fcntl.flock(stream,fcntl.LOCK_EX)
        prepare.write(prepare.ROOT/(mode+'-parent.json'),{'limits':resource,'serialLock':str(lock),
                      'subjectManagerContact':False,'script':scripts[mode],
                      'invocationID':os.environ.get('INVOCATION_ID'),
                      'cgroup':Path('/proc/self/cgroup').read_text().strip(),'networkNamespace':os.readlink('/proc/self/ns/net'),'isolation':isolation})
        with (prepare.ROOT/(mode+'.stdout.log')).open('xb') as out,(prepare.ROOT/(mode+'.stderr.log')).open('xb') as err:
            environment={'PATH':'/usr/bin:/bin','HOME':str(prepare.ROOT/'home'),'LANG':'C.UTF-8','PYTHONDONTWRITEBYTECODE':'1',
                'npm_config_update_notifier':'false','npm_config_audit':'false','npm_config_fund':'false',
                'npm_config_cache':str(prepare.ROOT/'npm-cache'),'npm_config_logs_dir':str(prepare.ROOT/'npm-logs')}
            argv=['/usr/bin/npm','run','product:direction:check'] if mode=='direction' else [sys.executable,'-B',str(Path(__file__).parent/scripts[mode])]
            if mode=='case02':argv.append('trial-02')
            process=subprocess.run(argv,stdout=out,stderr=err,timeout=280,env=environment,cwd=prepare.REPO/'openplan')
        prepare.write(prepare.ROOT/(mode+'-exit.json'),{'exitCode':process.returncode,
                      'stdoutSHA256':prepare.sha(prepare.ROOT/(mode+'.stdout.log')),
                      'stderrSHA256':prepare.sha(prepare.ROOT/(mode+'.stderr.log'))})
        raise SystemExit(process.returncode)


if __name__=='__main__':main()
