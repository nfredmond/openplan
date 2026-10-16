#!/usr/bin/python3
"""Contact the user manager solely for one named bounded TEST unit."""
import json
import os
from pathlib import Path
import subprocess
import sys

import prepare


def main():
    os.umask(0o077)
    mode=sys.argv[1]
    assert mode in ['direction','prepare','controls','oid','uid','case','case02','final']
    directory=prepare.ROOT/('test-unit-'+mode)
    directory.mkdir(mode=0o700)
    environment={'PATH':'/usr/bin:/bin','HOME':str(prepare.ROOT/'home'),'LANG':'C.UTF-8',
        'XDG_RUNTIME_DIR':'/run/user/'+str(os.getuid()),'PYTHONDONTWRITEBYTECODE':'1'}
    argv=['/usr/bin/systemd-run','--user','--wait','--pipe','--collect',
        '--unit=openplan-a0-r5-preparation-TEST-'+mode+'-20261016',
        '-p','MemoryMax=1G','-p','MemorySwapMax=0','-p','CPUQuota=50%',
        '-p','RuntimeMaxSec=300','-p','UMask=0077',
        '/usr/bin/bwrap','--ro-bind','/','/','--bind',str(prepare.ROOT),str(prepare.ROOT),
        '--bind','/home/nathaniel/.local/state/openplan/compiler-repair-checks-20261015.lock','/home/nathaniel/.local/state/openplan/compiler-repair-checks-20261015.lock',
        '--unshare-net','--proc','/proc','--dev','/dev',
        '/usr/bin/python3','-B',str(Path(__file__).parent/'run_private.py'),mode]
    prepare.write(directory/'intent.json',{'argv':argv,'environment':environment,
        'hostNetworkNamespace':os.readlink('/proc/self/ns/net'),
        'scope':'TEST infrastructure only; kernel read-only host/proofs, R5 writable, network unshared; no wrapper launch or native operation'})
    with (directory/'stdout.log').open('xb') as out,(directory/'stderr.log').open('xb') as err:
        child=subprocess.Popen(argv,stdout=out,stderr=err,env=environment)
        prepare.write(directory/'returned-process.json',{'pid':child.pid})
        code=child.wait(timeout=360)
        out.flush();err.flush();os.fsync(out.fileno());os.fsync(err.fileno())
    prepare.write(directory/'exit.json',{'exitCode':code,'stdoutSHA256':prepare.sha(directory/'stdout.log'),
        'stderrSHA256':prepare.sha(directory/'stderr.log')})
    print(json.dumps({'test':mode,'exitCode':code,'receipts':str(directory)}))
    raise SystemExit(code)


if __name__=='__main__':main()
