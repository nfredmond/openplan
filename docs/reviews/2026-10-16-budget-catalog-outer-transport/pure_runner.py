#!/usr/bin/python3
"""One future, separately granted inert collector check. No native successor."""
import hashlib
import json
import os
from pathlib import Path
import re
import time

ROOT = Path('/home/nathaniel/.local/state/openplan/budget-catalog-outer-transport-20261016')
UNIT = 'openplan-budget-outer-transport-pure-20261016'


def check(value, reason):
    if not value:
        raise AssertionError(reason)


def pin(path):
    info = path.lstat()
    return {'sha256': hashlib.sha256(path.read_bytes()).hexdigest(), 'bytes': info.st_size,
            'mode': info.st_mode & 0o777, 'uid': info.st_uid}


def resources():
    relative = next(line.split(':', 2)[2] for line in Path('/proc/self/cgroup').read_text().splitlines()
                    if line.startswith('0::'))
    base = Path('/sys/fs/cgroup')/relative.lstrip('/')
    row = {name: (base/file).read_text().strip() for name, file in
           (('memory', 'memory.max'), ('swap', 'memory.swap.max'),
            ('cpu', 'cpu.max'), ('tasks', 'pids.max'))}
    check(row == {'memory': '536870912', 'swap': '0', 'cpu': '50000 100000', 'tasks': '64'}, 'actual-pure-resources')
    return row


def main():
    os.umask(0o077)
    request = json.loads((ROOT/'pure-window-request.json').read_bytes())
    grant_path = ROOT/'pure-grant.json'
    check(pin(grant_path)['mode'] == 0o600 and pin(grant_path)['uid'] == os.getuid(), 'private-pure-grant')
    grant = json.loads(grant_path.read_bytes())
    for key, value in {'requestSHA256': pin(ROOT/'pure-window-request.json')['sha256'],
                       'pureOperationGranted': True, 'nativeOperationGranted': False,
                       'exclusive': True, 'uid': os.getuid(), 'unitName': UNIT}.items():
        check(type(grant.get(key)) is type(value) and grant.get(key) == value, 'pure-grant:'+key)
    now = int(time.time())
    check(type(grant.get('notBefore')) is int and type(grant.get('notAfter')) is int and
          grant['notBefore'] <= now < grant['notAfter'] and
          0 < grant['notAfter']-grant['notBefore'] <= 600, 'pure-window')
    for name, expected in request['inputs'].items():
        check(pin(ROOT/name) == expected, 'pure-input:'+name)
    for name, expected in request['preserved'].items():
        check(pin(Path(name)) == expected, 'preserved-before:'+name)
    invocation = os.environ.get('INVOCATION_ID', '')
    check(re.fullmatch('[a-f0-9]{32}', invocation) is not None, 'actual-pure-invocation')
    attempt = ROOT/'pure-attempt'
    attempt.mkdir(mode=0o700)
    # Imports start only inside the granted pure unit, after exact pin checks.
    import collector
    import controls
    collector.record(attempt/'intent.json', {'requestSHA256': pin(ROOT/'pure-window-request.json')['sha256'],
                     'grantSHA256': pin(grant_path)['sha256'], 'invocation': invocation,
                     'pid': os.getpid(), 'retry': 'FORBIDDEN', 'nativeOperationGranted': False})
    old = '/home/nathaniel/.local/state/openplan/budget-native-observe-preparation-20261016'
    proof = '/home/nathaniel/.local/state/openplan/budget-catalog-capture-controls-20261016'
    repo = '/home/nathaniel/.t3/worktrees/openplan/t3-e4106cfb'
    mounts = [line.split() for line in Path('/proc/self/mountinfo').read_text().splitlines()]
    named = {path: [parts[5] for parts in mounts if parts[4] == path]
             for path in ('/', str(ROOT), old, proof, repo, '/dev/null')}
    check(all(any('ro' in flags.split(',') for flags in named[path])
              for path in ('/', old, proof, repo)), 'named-protected-ro')
    check(any('rw' in flags.split(',') for flags in named[str(ROOT)]), 'named-new-private-rw')
    check(bool(named['/dev/null']), 'devnull-only-bind-present')
    network = str(Path('/proc/self/ns/net').readlink())
    check(network != (ROOT/'host-netns.txt').read_text().strip(), 'network-unshared')
    collector.record(attempt/'resources-before.json', {'resources': resources(),
                     'network': network, 'namedMounts': named, 'invocation': invocation})
    try:
        controls.run()
    finally:
        exact = {name: pin(ROOT/name) == expected for name, expected in request['inputs'].items()}
        exact.update({name: pin(Path(name)) == expected for name, expected in request['preserved'].items()})
        collector.record(attempt/'post-custody.json', {'exact': exact, 'allExact': all(exact.values()),
                         'resourcesAfter': resources()})
        check(all(exact.values()), 'post-pure-source-mode-bytes')
    collector.record(attempt/'complete.json', {'status': 'pure-collector-controls-complete',
                     'invocation': invocation, 'controlsSHA256': pin(attempt/'controls.json')['sha256'],
                     'nativeOperationGranted': False, 'successorGranted': False})


if __name__ == '__main__':
    main()
