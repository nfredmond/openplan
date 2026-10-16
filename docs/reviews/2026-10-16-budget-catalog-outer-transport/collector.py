#!/usr/bin/python3
"""Prepared parent collector for one separately granted original catalog wrapper."""
import hashlib
import json
import os
from pathlib import Path
import re
import selectors
import subprocess
import sys
import time

ROOT = Path('/home/nathaniel/.local/state/openplan/budget-catalog-outer-transport-20261016')
CAPTURE = Path('/home/nathaniel/.local/state/openplan/budget-native-observe-preparation-20261016')
RUNTIME = Path('/home/nathaniel/.t3/worktrees/openplan/t3-fab3cf74/docs/reviews/2026-10-16-project-budget-native-target-controller/runtime')
REQUEST = 'c4bcc4882f50543da4fec0f542ad730069c76b606a75ddff462e72d5d8e5a4e6'
ARGV = ['/bin/bash', str(CAPTURE/'run-capture-window.sh')]
UNIT = 'openplan-budget-catalog-capture-20261016'
DEADLINE = 115
BOUNDS = {'stdout': 1048576, 'stderr': 65536}
RUNTIME_PINS = {
    'controller.py': 'd19ac7a2840aecde45f6623b744c48c183f8ed7d2c4beb25153ca162285caf60',
    'journal.py': '4309e4d05c5d86f44ab0832fe4932681a54e00cd5070b7da2827fb8118d0201c',
    'policy.py': '142f4bf84a88631aac1e96e4d9c0801e92fa8133fb9212b41cd4e6059377e597',
    'sql.py': 'd2bd48d5f3583e064a0160b6a6c1988f8261d33ef28f7da5377d5151349a13e3',
}


def need(value, reason):
    if not value:
        raise ValueError(reason)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def private(path, directory=False):
    info = path.lstat()
    need(not path.is_symlink() and info.st_uid == os.getuid() and
         info.st_mode & 0o777 == (0o700 if directory else 0o600) and
         (path.is_dir() if directory else path.is_file()), 'private-path')


def sync(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def record(path, row):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'wb') as stream:
        stream.write((json.dumps(row, sort_keys=True, separators=(',', ':'))+'\n').encode())
        stream.flush()
        os.fsync(stream.fileno())
    sync(path.parent)


def read(path):
    private(path)
    need(0 < path.stat().st_size <= 1048576, 'record-size')
    return json.loads(path.read_bytes())


def manager_env():
    uid = os.getuid()
    need(type(uid) is int and uid > 0, 'manager-user-uid')
    return {'PATH': '/usr/bin:/bin', 'HOME': '/home/nathaniel', 'LANG': 'C.UTF-8',
            'XDG_RUNTIME_DIR': f'/run/user/{uid}',
            'DBUS_SESSION_BUS_ADDRESS': f'unix:path=/run/user/{uid}/bus'}


def source_pins():
    private(CAPTURE, True)
    need(sha(CAPTURE/'catalog-capture-request.json') == REQUEST, 'exact-original-request')
    request = read(CAPTURE/'catalog-capture-request.json')
    need(request['outerArgv'] == ARGV, 'exact-original-wrapper-argv')
    for name, pin in request['inputs'].items():
        path = CAPTURE/name
        private(path)
        need(sha(path) == pin['sha256'] and path.stat().st_size == pin['bytes'], 'original-input:'+name)
    for name, expected in RUNTIME_PINS.items():
        path = RUNTIME/name
        need(not path.is_symlink() and sha(path) == expected, 'original-runtime:'+name)
    return request


def ready():
    private(ROOT, True)
    private(Path(__file__))
    source_pins()
    grant = read(CAPTURE/'capture-grant.json')
    window = read(CAPTURE/'capture-window.json')
    private(CAPTURE/'capture-review.md')
    need((CAPTURE/'capture-review.md').stat().st_size > 0, 'nonempty-root-capture-review')
    facts = {'requestSHA256': REQUEST, 'stage': 'catalog-capture',
             'exclusive': True, 'nativeOperationGranted': True}
    for row in (grant, window):
        for key, expected in facts.items():
            need(type(row.get(key)) is type(expected) and row.get(key) == expected, 'capture-authority:'+key)
    need(grant.get('uid') == os.getuid() and type(grant.get('uid')) is int and
         grant.get('unitName') == UNIT, 'capture-user-unit')
    now = int(time.time())
    need(type(grant.get('notBefore')) is int and type(grant.get('notAfter')) is int and
         grant['notBefore'] <= now < grant['notAfter'] and
         0 < grant['notAfter']-grant['notBefore'] <= 600, 'fresh-root-capture-window')
    for key in ('notBefore', 'notAfter'):
        need(grant[key] == window.get(key), 'same-root-capture-window')
    files = {'captureGrantSHA256': sha(CAPTURE/'capture-grant.json'),
             'captureReviewSHA256': sha(CAPTURE/'capture-review.md'),
             'captureWindowSHA256': sha(CAPTURE/'capture-window.json')}
    need(grant.get('reviewSHA256') == files['captureReviewSHA256'] and
         grant.get('windowSHA256') == files['captureWindowSHA256'], 'capture-record-hashes')
    authorization = read(ROOT/'collector-authorization.json')
    for key, expected in dict(files, requestSHA256=REQUEST, collectorSHA256=sha(Path(__file__)),
                              nativeOperationGranted=True, exclusive=True, uid=os.getuid()).items():
        need(type(authorization.get(key)) is type(expected) and authorization.get(key) == expected,
             'root-collector-authorization:'+key)
    need(authorization.get('notBefore') == grant['notBefore'] and
         authorization.get('notAfter') == grant['notAfter'], 'collector-same-capture-window')
    return dict(files, requestSHA256=REQUEST, collectorSHA256=sha(Path(__file__)), runtimePins=RUNTIME_PINS,
                collectorAuthorizationSHA256=sha(ROOT/'collector-authorization.json'))


def remaining(start):
    left = DEADLINE-(time.monotonic()-start)
    if left <= 0:
        raise TimeoutError('collector-deadline')
    return left


def collect(folder):
    # The caller durably reserves the namespace and exact intent before this call.
    outputs = {label: open(folder/(label+'.bin'), 'xb', buffering=0) for label in BOUNDS}
    for stream in outputs.values():
        os.fchmod(stream.fileno(), 0o600)
    proc, code, failure = None, None, None
    counts = dict.fromkeys(BOUNDS, 0)
    start = time.monotonic()
    try:
        proc = subprocess.Popen(ARGV, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.PIPE, env=manager_env(), close_fds=True)
        need(type(proc.pid) is int and proc.pid > 0, 'returned-wrapper-pid')
        record(folder/'returned-process.json', {'parentPID': os.getpid(),
               'wrapperPID': proc.pid, 'ack': 'process-returned-only'})
        with selectors.DefaultSelector() as selector:
            for label, pipe in (('stdout', proc.stdout), ('stderr', proc.stderr)):
                os.set_blocking(pipe.fileno(), False)
                selector.register(pipe, selectors.EVENT_READ, label)
            while selector.get_map():
                left = remaining(start)
                for key, _ in selector.select(min(0.1, left)):
                    label, bound = key.data, BOUNDS[key.data]
                    chunk = os.read(key.fd, min(65536, bound-counts[label]+1))
                    if not chunk:
                        selector.unregister(key.fileobj)
                        key.fileobj.close()
                        continue
                    counts[label] += len(chunk)
                    outputs[label].write(chunk[:len(chunk)-max(0, counts[label]-bound)])
                    if counts[label] > bound:
                        raise RuntimeError('collector-overflow:'+label)
            code = proc.wait(timeout=remaining(start))
            remaining(start)
    except BaseException as error:
        failure = {'type': type(error).__name__, 'reason': str(error)}
        # Close only collector descriptors. Never kill, replay or infer backend death.
        if proc:
            for pipe in (proc.stdout, proc.stderr):
                if pipe and not pipe.closed:
                    pipe.close()
    finally:
        for stream in outputs.values():
            os.fsync(stream.fileno())
            stream.close()
        sync(folder)
        terminal = {'parentPID': os.getpid(), 'wrapperPID': proc.pid if proc else None,
            'returncode': code, 'failure': failure,
            'classification': ('UNKNOWN_NO_REPLAY' if failure or code is None else
                               'terminal-zero' if code == 0 else 'terminal-nonzero'),
            'elapsedSeconds': time.monotonic()-start, 'deadlineSeconds': DEADLINE,
            'backendDeath': 'UNASSESSED', 'streams': {label: {
                'observedBytes': counts[label], 'retainedBytes': (folder/(label+'.bin')).stat().st_size,
                'sha256': sha(folder/(label+'.bin')), 'limit': BOUNDS[label]} for label in BOUNDS}}
        record(folder/'terminal.json', terminal)
    return terminal


def correlate(folder, facts):
    raw = (folder/'stderr.bin').read_text()
    matches = re.findall(r'Running as unit: '+re.escape(UNIT)+r'\.service; invocation ID: ([a-f0-9]{32})', raw)
    need(len(matches) == 1, 'one-actual-manager-invocation')
    invocation = matches[0]
    need('Finished with result: success' in raw and
         'Main processes terminated with: code=exited, status=0/SUCCESS' in raw,
         'manager-wait-reported-success')
    intent = read(CAPTURE/'capture-attempt/intent.json')
    complete = read(CAPTURE/'capture-attempt/complete.json')
    need(complete.get('status') == 'capture-complete', 'actual-capture-complete')
    for row in (intent, complete):
        need(row.get('invocation') == invocation, 'capture-manager-invocation')
        need(row.get('unitName') == UNIT, 'capture-manager-unit')
        need(row.get('requestSHA256') == REQUEST and
             row.get('grantSHA256') == facts['captureGrantSHA256'], 'capture-intent-complete-binding')
        need(row.get('inputSHA256') == sha(CAPTURE/'catalog-capture.sql'), 'capture-exact-query')
    for key, name in (('catalogSHA256', 'catalog.json'), ('scopeSHA256', 'original-scope.json')):
        path = CAPTURE/'capture-attempt'/name
        private(path)
        need(path.stat().st_size > 0 and complete.get(key) == sha(path), 'capture-output:'+key)
    for key, name in (('captureGrantSHA256', 'capture-grant.json'),
                      ('captureReviewSHA256', 'capture-review.md'),
                      ('captureWindowSHA256', 'capture-window.json')):
        need(facts[key] == sha(CAPTURE/name), 'root-record-unchanged:'+key)
    source_pins()
    need(facts['collectorSHA256'] == sha(Path(__file__)) and
         facts['collectorAuthorizationSHA256'] == sha(ROOT/'collector-authorization.json'),
         'collector-source-authorization-unchanged')
    return {'invocation': invocation, 'managerWait': 'reported-success',
            'postShow': 'RAW_RETAINED_UNBOUND_FOR_IDENTITY_AND_LIMITS',
            'captureIntentSHA256': sha(CAPTURE/'capture-attempt/intent.json'),
            'captureCompleteSHA256': sha(CAPTURE/'capture-attempt/complete.json'),
            'backendDeath': 'UNASSESSED', 'successorGranted': False}


def main():
    os.umask(0o077)
    need(sys.argv[1:] == ['--collect-once'], 'one-fixed-collector-entry')
    facts = ready()
    folder = ROOT/'native-capture-parent'
    folder.mkdir(mode=0o700)  # Permanent O_EXCL namespace; no retry or cleanup.
    sync(ROOT)
    record(folder/'intent.json', dict(facts, argv=ARGV, environment=manager_env(),
           stdoutLimit=BOUNDS['stdout'], stderrLimit=BOUNDS['stderr'], deadlineSeconds=DEADLINE,
           parentPID=os.getpid(), inputPins=read(CAPTURE/'catalog-capture-request.json')['inputs'],
           retry='FORBIDDEN'))
    terminal = collect(folder)
    need(terminal['returncode'] == 0 and terminal['failure'] is None, 'collector-transport-refused')
    correlation = correlate(folder, facts)
    record(folder/'complete.json', dict(correlation, status='collected-correlated-capture',
           terminalSHA256=sha(folder/'terminal.json'), **facts))


if __name__ == '__main__':
    try:
        main()
    except BaseException:
        print('COLLECTOR STOP: retain namespace/streams; no replay or successor', file=sys.stderr)
        raise SystemExit(1)
