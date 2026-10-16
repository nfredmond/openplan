#!/usr/bin/python3
"""Prepared only. One parent-granted catalog capture; no recovery or successor."""
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import time

ROOT = Path('/home/nathaniel/.local/state/openplan/budget-native-observe-preparation-20261016')
SUBJECT = Path('/home/nathaniel/.t3/worktrees/openplan/t3-fab3cf74/docs/reviews/2026-10-16-project-budget-native-target-controller')
RUNTIME = {
    'controller.py': 'd19ac7a2840aecde45f6623b744c48c183f8ed7d2c4beb25153ca162285caf60',
    'journal.py': '4309e4d05c5d86f44ab0832fe4932681a54e00cd5070b7da2827fb8118d0201c',
    'policy.py': '142f4bf84a88631aac1e96e4d9c0801e92fa8133fb9212b41cd4e6059377e597',
    'sql.py': 'd2bd48d5f3583e064a0160b6a6c1988f8261d33ef28f7da5377d5151349a13e3',
}
UNIT = 'openplan-budget-catalog-capture-20261016'


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def reuse():
    # Verify exact source bytes before any subject import. No controller import.
    for name, expected in RUNTIME.items():
        path = SUBJECT/'runtime'/name
        if path.is_symlink() or sha(path) != expected:
            raise ValueError('reviewed-runtime-drift')
    sys.path.insert(0, str(SUBJECT/'runtime'))
    import journal as j
    import policy as p
    import sql as s
    return j, p, s


def query(s):
    # Existing IDENTITY already projects all three actual role OIDs. SCOPE
    # remains byte-for-byte the reviewed expression. No raw password is output.
    # Per-database settings can contain secrets. Refuse all such rows before
    # serializing SCOPE. Global settings and pg_authid leave only their digests.
    return ("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n"
            "SET LOCAL application_name='budget-target-history';\n"
            "SET LOCAL standard_conforming_strings=on;\n"
            "SET LOCAL statement_timeout='15s';\n"
            "SET LOCAL lock_timeout='3s';\n"
            "SET LOCAL idle_in_transaction_session_timeout='10s';\n"
            "SET LOCAL work_mem='16MB';\n"
            "SELECT CASE WHEN EXISTS(SELECT 1 FROM pg_catalog.pg_db_role_setting "
            "WHERE setdatabase<>0) THEN jsonb_build_object('refused',"
            "'per-database-settings-require-separate-source-assessment') ELSE "
            "jsonb_build_object('catalogIdentity',("+s.IDENTITY+"),"
            "'originalScope',("+s.SCOPE+"),'readOnly',"
            "current_setting('transaction_read_only')) END;\nROLLBACK;\n").encode()


def resources(p):
    relative = next(line.split(':', 2)[2] for line in
                    Path('/proc/self/cgroup').read_text().splitlines()
                    if line.startswith('0::'))
    base = Path('/sys/fs/cgroup')/relative.lstrip('/')
    row = {'memoryMax': int((base/'memory.max').read_text()),
           'swapMax': int((base/'memory.swap.max').read_text()),
           'cpuMax': (base/'cpu.max').read_text().strip(),
           'tasksMax': int((base/'pids.max').read_text())}
    p.resource(row)
    return row


def main():
    os.umask(0o077)
    if sys.argv[1:] != ['--capture-once']:
        raise ValueError('fixed-entry-only')
    j, p, s = reuse()
    j.private(ROOT, True)
    request = j.read(ROOT/'catalog-capture-request.json')
    grant = j.read(ROOT/'capture-grant.json')
    for name, pin in request['inputs'].items():
        path = ROOT/name
        j.private(path)
        p.same(pin['sha256'], sha(path), 'capture-input-sha:'+name)
        p.same(pin['bytes'], path.stat().st_size, 'capture-input-size:'+name)
    p.same(sha(ROOT/'catalog-capture-request.json'), grant.get('requestSHA256'), 'exact-parent-grant')
    for key, value in {'stage': 'catalog-capture', 'nativeOperationGranted': True,
                       'exclusive': True, 'unitName': UNIT, 'uid': os.getuid()}.items():
        p.same(value, grant.get(key), 'parent-grant-'+key)
    p.positive(grant.get('uid'), 'parent-local-uid')
    now = int(time.time())
    p.require(type(grant.get('notBefore')) is int and type(grant.get('notAfter')) is int
              and grant['notBefore'] <= now < grant['notAfter']
              and 0 < grant['notAfter']-grant['notBefore'] <= 600, 'parent-window')
    for filename, key in (('capture-review.md', 'reviewSHA256'),
                          ('capture-window.json', 'windowSHA256')):
        j.private(ROOT/filename)
        p.same(sha(ROOT/filename), grant.get(key), 'actual-parent-record-'+key)
    window = j.read(ROOT/'capture-window.json')
    for key in ('stage', 'exclusive', 'nativeOperationGranted', 'notBefore', 'notAfter'):
        p.same(grant[key], window.get(key), 'capture-window-'+key)
    p.same(grant['requestSHA256'], window.get('requestSHA256'), 'window-exact-request')
    invocation = os.environ.get('INVOCATION_ID', '')
    p.require(re.fullmatch('[a-f0-9]{32}', invocation) is not None, 'actual-invocation')
    limits = resources(p)
    data = query(s)
    p.same(data, (ROOT/'catalog-capture.sql').read_bytes(), 'fixed-capture-query')
    # This permanent namespace precedes every Docker/native request. A partial
    # attempt fences the only name. Root's outer journal precedes manager dispatch.
    attempt = j.begin(ROOT, 'capture-attempt', {
        'status': 'intent', 'requestSHA256': sha(ROOT/'catalog-capture-request.json'),
        'grantSHA256': sha(ROOT/'capture-grant.json'), 'invocation': invocation,
        'unitName': UNIT, 'uid': os.getuid(), 'controllerPID': os.getpid(),
        'resources': limits, 'inputSHA256': p.digest(data), 'retry': 'FORBIDDEN'})
    transport = j.Transport(attempt)
    try:
        template = ('{"Id":{{json .Id}},"Image":{{json .Image}},"Name":{{json .Name}},'
                    '"Project":{{json (index .Config.Labels "com.supabase.cli.project")}},'
                    '"NetworkID":{{json (index .NetworkSettings.Networks "'+p.NETWORK+'" ).NetworkID}},'
                    '"Running":{{json .State.Running}},"Paused":{{json .State.Paused}},'
                    '"Restarting":{{json .State.Restarting}}}')
        inspect_argv = ['/usr/bin/docker', 'inspect', '--format', template, p.CONTAINER]
        container = json.loads(transport.run(inspect_argv, timeout=10, limit=65536))
        p.container(container)
        # Clear container environment as well as host environment. No password
        # prompt, credential file, service file, psqlrc, TCP or alternate target.
        argv = p.PREFIX+['/usr/bin/env', '-i', 'PATH=/usr/bin:/bin', 'LANG=C.UTF-8',
            'HOME=/nonexistent', 'PGPASSFILE=/dev/null', 'PGSERVICEFILE=/dev/null',
            'PGCONNECT_TIMEOUT=5', 'psql', '-XqAt', '-h', '/var/run/postgresql',
            '-p', '5432', '-w', '-U', 'supabase_admin', '-d', 'postgres',
            '-v', 'ON_ERROR_STOP=1']
        raw = transport.run(argv, data, timeout=30, limit=1048576)
        rows = [json.loads(line) for line in raw.splitlines() if line.strip()]
        p.same(1, len(rows), 'capture-single-envelope')
        row = rows[0]
        p.same({'catalogIdentity', 'originalScope', 'readOnly'}, set(row), 'capture-envelope-fields')
        p.same('on', row['readOnly'], 'actual-read-only')
        p.native(row['catalogIdentity'], {}, 'postgres')
        scope = row['originalScope']
        p.require(type(scope) is dict and bool(scope) and
                  set(scope) == {'databases', 'roles', 'memberships', 'globalSettings'}, 'actual-scope')
        p.require(type(scope['databases']) is list and bool(scope['databases']), 'actual-database-scope')
        for key in ('roles', 'memberships', 'globalSettings'):
            p.require(type(scope[key]) is str and re.fullmatch('[a-f0-9]{32}', scope[key]), 'actual-scope-digest')
        after = json.loads(transport.run(inspect_argv, timeout=10, limit=65536))
        p.container(after)
        p.same(container, after, 'container-before-after')
        j.record(attempt/'catalog.json', row['catalogIdentity'])
        j.record(attempt/'original-scope.json', scope)
        j.record(attempt/'complete.json', {
            'status': 'capture-complete', 'invocation': invocation, 'unitName': UNIT,
            'requestSHA256': sha(ROOT/'catalog-capture-request.json'),
            'grantSHA256': sha(ROOT/'capture-grant.json'), 'inputSHA256': p.digest(data),
            'catalogSHA256': sha(attempt/'catalog.json'),
            'scopeSHA256': sha(attempt/'original-scope.json'),
            'claim': 'Actual catalog capture only; no target absence or OBSERVE admission.'})
    except BaseException as error:
        j.record(attempt/'failure.json', {'status': 'FENCED_NO_REPLAY',
                 'errorType': type(error).__name__, 'backend': 'UNKNOWN'})
        raise


if __name__ == '__main__':
    try:
        main()
    except BaseException:
        print('REFUSED: preserve attempt and outer custody; no replay', file=sys.stderr)
        raise SystemExit(1)
