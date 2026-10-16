#!/usr/bin/env python3
"""Bounded preparation checks only. No runtime, SQL, Vitest or network entrypoint."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import resource
import signal
import subprocess
import sys

CORRECTION = Path(__file__).resolve().parent
PACKET = CORRECTION.parent/'2026-10-16-pr330-pending-schema-native-transport'
ROOT = Path('/home/nathaniel/.local/state/openplan/pr330-pending-schema-native-harness-20261016-r2')
OLD = ROOT.parent/'pr330-pending-schema-native-harness-20261016'
LOCK = ROOT.parent/'compiler-repair-checks-20261015.lock'
sha = lambda raw:hashlib.sha256(raw).hexdigest()


def inventory():
    records = {}
    for p in [OLD,*sorted(OLD.rglob('*'))]:
        name = '.' if p == OLD else str(p.relative_to(OLD))
        records[name] = {'mode':oct(p.lstat().st_mode&0o777),
          'kind':'symlink' if p.is_symlink() else 'directory' if p.is_dir() else 'file'}
        if p.is_symlink(): records[name]['target'] = os.readlink(p)
        elif p.is_file(): records[name]['sha256'] = sha(p.read_bytes())
    assert not (OLD/'admission.json').exists() and not list((OLD/'runs').iterdir())
    assert records == json.loads((ROOT/'old-private-before.json').read_text()),'Old private packet changed'
    return records


def run(label):
    os.umask(0o077)
    inventory()
    number = 1
    while (ROOT/'checks'/f'{label}-{number:02d}.private.log').exists(): number += 1
    cache = ROOT/'cache'/f'{label}-{number:02d}'
    cache.mkdir(mode=0o700)
    for name in ['home','tmp','npm','xdg','node']:(cache/name).mkdir(mode=0o700)
    check_output = ROOT/'checks'/f'{label}-{number:02d}'
    check_output.mkdir(mode=0o700)
    env = {'PATH':'/usr/bin:/bin','HOME':str(cache/'home'),'TMPDIR':str(cache/'tmp'),
      'XDG_CACHE_HOME':str(cache/'xdg'),'npm_config_cache':str(cache/'npm'),
      'NODE_COMPILE_CACHE':str(cache/'node'),'NODE_DISABLE_COMPILE_CACHE':'1',
      'NATIVE_CHECK_OUTPUT':str(check_output),
      'NODE_OPTIONS':'--jitless --max-old-space-size=128','PYTHONDONTWRITEBYTECODE':'1'}
    commands = {'prepare':['/usr/bin/python3','-B',str(PACKET/'prepare.py')],
      'sdk':['/usr/bin/node',str(CORRECTION/'check-sdk.mjs')],
      'pure':['/usr/bin/python3','-B',str(PACKET/'check_prepared.py')],
      'adapter':['/usr/bin/node',str(PACKET/'check-adapter.mjs')],
      'seal':['/usr/bin/python3','-B',str(CORRECTION/'seal.py')]}
    output = ROOT/'checks'/f'{label}-{number:02d}.private.log'
    with output.open('xb') as stream:
        process = subprocess.Popen(commands[label],env=env,stdout=stream,stderr=subprocess.STDOUT,
          cwd=PACKET.parents[2],start_new_session=True)
        try: code = process.wait(timeout=45)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid,signal.SIGKILL)
            process.wait()
            code = 124
    unchanged = inventory()
    record = {'check':label,'exit':code,'output':output.name,'outputSha256':sha(output.read_bytes()),
      'oldPrivateInventorySha256':sha((ROOT/'old-private-before.json').read_bytes()),
      'oldEntriesUnchanged':len(unchanged),'runtimeExecuted':False,'networkCalls':0,
      'privateCache':str(cache.relative_to(ROOT)),'addressSpaceBytes':1073741824}
    record['checkOutputs'] = str(check_output.relative_to(ROOT))
    receipt = output.with_suffix('.receipt.json')
    receipt.write_text(json.dumps(record,indent=2,sort_keys=True)+'\n')
    print(json.dumps(record))
    return code


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('check',choices=['prepare','sdk','pure','adapter','seal'])
    args = parser.parse_args()
    with LOCK.open('a') as lock:
        try: fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:
            print(json.dumps({'refused':'shared lock occupied','checkStarted':False}))
            sys.exit(75)
        resource.setrlimit(resource.RLIMIT_AS,(1073741824,1073741824))
        sys.exit(run(args.check))
