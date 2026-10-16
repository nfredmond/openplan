"""Allowlisted, finite user TEST units for offline preparation only."""
import argparse
import json
import os
from pathlib import Path
import subprocess
from r4_core import PRIVATE, PACKET, write, canonical, sha


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('action',choices=['direction','probe','controls','prepare','audit'])
    action=parser.parse_args().action
    os.umask(0o077)
    parent=PRIVATE/'test-units';parent.mkdir(mode=0o700,exist_ok=True)
    i=1
    while (parent/f'{action}-{i:02d}').exists():i+=1
    root=parent/f'{action}-{i:02d}';root.mkdir(mode=0o700)
    unit=f'openplan-pr330-bootstrap-r4-pure-20261016-{action}-{i:02d}'
    argv=['/usr/bin/systemd-run','--user','--wait','--pipe','--collect','--quiet','--unit='+unit,
      '-p','MemoryMax=1073741824','-p','MemorySwapMax=0','-p','CPUQuota=50%',
      '-p','CPUQuotaPeriodSec=100ms','-p','TasksMax=128','-p','RuntimeMaxSec=120',
      '/usr/bin/env','-i','PATH=/usr/bin:/bin','PYTHONDONTWRITEBYTECODE=1',
      '/usr/bin/python3','-B',str(PACKET/'pure_manager.py'),action]
    write(root/'intent.json',canonical({'unit':unit,'argv':argv,'runtimeExecuted':False,
      'packetFiles':{p.name:sha(p.read_bytes()) for p in sorted(PACKET.iterdir()) if p.suffix in ['.py','.sh']}}))
    env={'PATH':'/usr/bin:/bin','XDG_RUNTIME_DIR':'/run/user/1000',
      'DBUS_SESSION_BUS_ADDRESS':'unix:path=/run/user/1000/bus'}
    with (root/'stdout').open('xb') as out,(root/'stderr').open('xb') as err:
        process=subprocess.Popen(argv,env=env,stdout=out,stderr=err)
        write(root/'client-identity.json',canonical({'pid':process.pid,'unit':unit}))
        code=process.wait(timeout=135)
        out.flush();err.flush();os.fsync(out.fileno());os.fsync(err.fileno())
    write(root/'terminal.json',canonical({'unit':unit,'pid':process.pid,'exit':code,
      'stdoutSha256':sha((root/'stdout').read_bytes()),'stderrSha256':sha((root/'stderr').read_bytes()),
      'runtimeExecuted':False}))
    print(json.dumps({'action':action,'exit':code,'unit':unit,'record':str(root/'terminal.json')}))
    raise SystemExit(code)


if __name__=='__main__':main()
