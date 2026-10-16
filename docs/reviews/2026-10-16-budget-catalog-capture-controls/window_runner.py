#!/usr/bin/python3
"""One separately granted pure unit. No retry or automatic native successor."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import time

ROOT = Path('/home/nathaniel/.local/state/openplan/budget-catalog-capture-controls-20261016')
UNIT = 'openplan-budget-catalog-controls-20261016'


def check(value, reason):
    if not value:
        raise AssertionError(reason)


def pin(path):
    info = path.lstat()
    return {'sha256': hashlib.sha256(path.read_bytes()).hexdigest(), 'bytes': info.st_size,
            'mode': info.st_mode & 0o777, 'uid': info.st_uid}


def record(path, row):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'wb') as stream:
        stream.write((json.dumps(row, sort_keys=True, separators=(',', ':'))+'\n').encode())
        stream.flush()
        os.fsync(stream.fileno())
    fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def main():
    os.umask(0o077)
    check(sys.argv[1:] == ['--run-once'], 'one-fixed-pure-entry')
    check(ROOT.stat().st_mode & 0o777 == 0o700 and ROOT.stat().st_uid == os.getuid(), 'pure-private-root')
    request = json.loads((ROOT/'pure-window-request.json').read_bytes())
    grant_path = ROOT/'pure-grant.json'
    check(pin(grant_path)['mode'] == 0o600 and pin(grant_path)['uid'] == os.getuid(), 'actual-private-pure-grant')
    grant = json.loads(grant_path.read_bytes())
    for key, expected in {'requestSHA256': pin(ROOT/'pure-window-request.json')['sha256'],
                          'pureOperationGranted': True, 'nativeOperationGranted': False,
                          'exclusive': True, 'unitName': UNIT, 'uid': os.getuid()}.items():
        check(type(grant.get(key)) is type(expected) and grant.get(key) == expected, 'pure-grant-'+key)
    now = int(time.time())
    check(type(grant.get('notBefore')) is int and type(grant.get('notAfter')) is int and
          grant['notBefore'] <= now < grant['notAfter'] and
          0 < grant['notAfter']-grant['notBefore'] <= 600, 'pure-grant-window')
    for name, expected in request['inputs'].items():
        path = ROOT/name
        check(not path.is_symlink() and pin(path) == expected, 'exact-pure-input:'+name)
    for name, expected in request['preserved'].items():
        check(pin(Path(name)) == expected, 'preserved-before:'+name)
    invocation = os.environ.get('INVOCATION_ID', '')
    check(re.fullmatch('[a-f0-9]{32}', invocation) is not None, 'actual-pure-invocation')
    attempt = ROOT/'pure-attempt'
    attempt.mkdir(mode=0o700)
    record(attempt/'intent.json', {'requestSHA256': pin(ROOT/'pure-window-request.json')['sha256'],
           'grantSHA256': pin(grant_path)['sha256'], 'invocation': invocation,
           'uid': os.getuid(), 'pid': os.getpid(), 'retry': 'FORBIDDEN',
           'scope': 'pure adapter controls only; supplied native identities'})
    # The first subject import occurs here, inside the separately granted unit.
    import controls
    c = controls.load('capture_catalog', ROOT/'work/capture_catalog.py')
    c.SUBJECT = ROOT/'subject'
    _, policy, _ = c.reuse()
    row = {'resources': c.resources(policy), 'network': str(Path('/proc/self/ns/net').readlink()),
           'hostNetwork': (ROOT/'host-netns.txt').read_text().strip(), 'invocation': invocation}
    mounts = [line.split() for line in Path('/proc/self/mountinfo').read_text().splitlines()]
    old = '/home/nathaniel/.local/state/openplan/budget-native-observe-preparation-20261016'
    repo = '/home/nathaniel/.t3/worktrees/openplan/t3-e4106cfb'
    row['namedMounts'] = {path: [parts[5] for parts in mounts if parts[4] == path]
                         for path in ('/', str(ROOT), old, repo, '/dev/null')}
    check(row['network'] != row['hostNetwork'], 'pure-network-unshared')
    check(any('ro' in value.split(',') for value in row['namedMounts']['/']), 'named-host-root-ro')
    check(all(any('ro' in value.split(',') for value in row['namedMounts'][path])
              for path in (old, repo)), 'named-old-private-and-repo-ro')
    check(any('rw' in value.split(',') for value in row['namedMounts'][str(ROOT)]), 'named-new-private-rw')
    check(bool(row['namedMounts']['/dev/null']), 'devnull-bind-present')
    record(attempt/'resources-before.json', row)
    try:
        result = controls.run()
        check(result['status'] == 'PASS_SELECTED_INERT_CONTROLS', 'actual-controls-status')
    finally:
        checks = {name: pin(Path(name)) == expected for name, expected in request['preserved'].items()}
        checks.update({name: pin(ROOT/name) == expected for name, expected in request['inputs'].items()})
        record(attempt/'post-custody.json', {'exactInputsAndPreserved': checks,
               'resourcesAfter': c.resources(policy), 'allExact': all(checks.values())})
        check(all(checks.values()), 'post-pure-exact-source-mode-owner-bytes')
    record(attempt/'complete.json', {'status': 'pure-controls-complete', 'invocation': invocation,
           'requestSHA256': pin(ROOT/'pure-window-request.json')['sha256'],
           'controlsSHA256': pin(attempt/'controls.json')['sha256'],
           'nativeOperationGranted': False, 'successorGranted': False})


if __name__ == '__main__':
    try:
        main()
    except BaseException as error:
        print('PURE STOP: '+type(error).__name__+': '+str(error), file=sys.stderr)
        raise SystemExit(1)
