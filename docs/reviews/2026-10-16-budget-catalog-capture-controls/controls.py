"""Prepared inert controls. Import and execution require the separate pure grant."""
import importlib.util
import json
import os
from pathlib import Path
import sys
import time

ROOT = Path('/home/nathaniel/.local/state/openplan/budget-catalog-capture-controls-20261016')
SOURCES = ROOT/'sources'
WORK = ROOT/'work'
SUBJECT = ROOT/'subject'
INVOCATION = '11111111111111111111111111111111'  # SUPPLIED, never a real unit.
SERIAL = 0


def check(value, reason):
    if not value:
        raise AssertionError(reason)


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def write(path, data):
    with path.open('xb') as stream:
        stream.write(data)
    path.chmod(0o600)


def record(path, value):
    write(path, (json.dumps(value, sort_keys=True, separators=(',', ':'))+'\n').encode())


def replace_record(path, value):
    # Only disposable fixtures in the new private controls root are mutable.
    check(path.is_relative_to(ROOT/'cases'), 'fixture-write-scope')
    path.write_bytes((json.dumps(value, sort_keys=True, separators=(',', ':'))+'\n').encode())


def deny_contact(event, args):
    if event.startswith(('subprocess.', 'socket.', 'ctypes.dlopen', 'os.exec',
                         'os.spawn', 'os.posix_spawn', 'os.fork', 'os.system')):
        raise AssertionError('FORBIDDEN_NATIVE_CONTACT:'+event)


class ResourcePath:
    """Supply resource-file metadata only; never replace resources() or policy."""
    def __init__(self, name, bad=False):
        self.name, self.bad = str(name), bad

    def __truediv__(self, name):
        return ResourcePath(self.name+'/'+str(name), self.bad)

    def read_text(self):
        rows = {'/proc/self/cgroup': '0::/SUPPLIED_INERT_CGROUP\n',
                '/sys/fs/cgroup/SUPPLIED_INERT_CGROUP/memory.max': str(536870913 if self.bad else 536870912),
                '/sys/fs/cgroup/SUPPLIED_INERT_CGROUP/memory.swap.max': '0',
                '/sys/fs/cgroup/SUPPLIED_INERT_CGROUP/cpu.max': '50000 100000',
                '/sys/fs/cgroup/SUPPLIED_INERT_CGROUP/pids.max': '64'}
        check(self.name in rows, 'resource-surface-exact-path')
        return rows[self.name]


def refuse(call, expected, label):
    try:
        call()
    except ValueError as error:
        check(str(error) == expected, 'unexpected-refusal:'+label+':'+str(error))
        return
    raise AssertionError(label)


def capture(mode='ok'):
    global SERIAL
    SERIAL += 1
    case = ROOT/'cases'/f'case-{SERIAL:03}-{mode}'
    case.mkdir(mode=0o700)
    c = load('capture_catalog', WORK/'capture_catalog.py')
    c.ROOT, c.SUBJECT = case, SUBJECT
    j, p, s = c.reuse()
    golden_query = (SOURCES/'catalog-capture.sql').read_bytes()
    check(c.query(s).startswith(b'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n'),
          'query-read-only-intent')
    check(c.query(s) == golden_query, 'query-fixed-bytes-intent')
    for name in json.loads((SOURCES/'catalog-capture-request.json').read_bytes())['inputs']:
        origin = WORK/name if name in ('capture_catalog.py', 'build_observe_proposal.py') else SOURCES/name
        write(case/name, origin.read_bytes())
    request = json.loads((SOURCES/'catalog-capture-request.json').read_bytes())
    request['fixture'] = 'SUPPLIED_INERT_NOT_AUTHORITY'
    for name, pin in request['inputs'].items():
        pin.update(sha256=c.sha(case/name), bytes=(case/name).stat().st_size)
    if mode == 'pin':
        request['inputs']['observe-input.json']['sha256'] = '0'*64
    record(case/'catalog-capture-request.json', request)
    record(case/'capture-review.md', {'fixture': 'SUPPLIED_INERT_NOT_A_ROOT_REVIEW'})
    now = int(time.time())
    window = {'stage': 'catalog-capture', 'exclusive': True,
              'nativeOperationGranted': True, 'notBefore': now-10, 'notAfter': now+300,
              'requestSHA256': c.sha(case/'catalog-capture-request.json')}
    if mode == 'time':
        window.update(notBefore=now-1000, notAfter=now-900)
    if mode == 'request':
        window['requestSHA256'] = '0'*64
    if mode == 'grant':
        window['nativeOperationGranted'] = False
    grant = dict(window, fixture='SUPPLIED_INERT_NOT_A_GRANT', unitName=c.UNIT, uid=os.getuid(),
                 reviewSHA256=c.sha(case/'capture-review.md'))
    record(case/'capture-window.json', window)
    grant['windowSHA256'] = c.sha(case/'capture-window.json')
    record(case/'capture-grant.json', grant)
    native = {'database': 'postgres', 'oid': 101, 'pid': 102,
              'systemIdentifier': '7777777777777777777', 'sessionOid': 103,
              'currentOid': 103, 'postgresOid': 104,
              'sessionRole': 'supabase_admin', 'currentRole': 'supabase_admin',
              'adminSuperuser': True, 'postgresSuperuser': False,
              'applicationName': 'budget-target-history', 'version': '170006'}
    scope = {'databases': [{'name': 'postgres', 'oid': 101, 'owner': 104,
                           'acl': None, 'settings': None}],
             'roles': 'a'*32, 'memberships': 'b'*32, 'globalSettings': 'c'*32}
    if mode == 'scope':
        scope['unexpected'] = 'SUPPLIED_EXTRA_SCOPE_FIELD'
    envelope = {'catalogIdentity': native, 'originalScope': scope,
                'readOnly': 'off' if mode == 'readonly' else 'on'}
    container = {'Id': p.CONTAINER, 'Image': p.IMAGE,
                 'Name': '/supabase_db_'+p.PROJECT, 'Project': p.PROJECT,
                 'NetworkID': p.NETWORK_ID, 'Running': True,
                 'Paused': False, 'Restarting': False}
    requests = []

    def inert(transport, argv, data=b'', *, timeout=30, limit=16777216, input_file=None):
        index = len(requests)
        check(index < 3 and input_file is None, 'inert-request-count')
        check(argv == request['nativeArgv'][index],
              'capture-maintenance-argv' if index == 1 else 'capture-fixed-inspect-argv')
        check(timeout == (30 if index == 1 else 10), 'inert-fixed-timeout')
        check(limit == (1048576 if index == 1 else 65536), 'inert-fixed-stream-bound')
        check(data == (golden_query if index == 1 else b''), 'query-fixed-transport-bytes')
        raw = p.canonical(envelope if index == 1 else container)
        if index == 1 and mode == 'envelope':
            raw += p.canonical(envelope)
        requests.append({'argv': argv, 'inputSHA256': p.digest(data),
                         'supplied': True, 'nativeDispatch': False})
        # Preserve supplied request receipts separately from real journal.Transport.
        folder = j.begin(transport.root, f'inert-request-{index+1:03}', requests[-1])
        j.write(folder/'supplied-output.json', raw)
        return raw

    old_run, old_argv, old_path = j.Transport.run, sys.argv, c.Path
    old_invocation = os.environ.get('INVOCATION_ID')
    j.Transport.run = inert
    c.Path = lambda name: ResourcePath(name, mode == 'resource')
    sys.argv = ['capture_catalog.py', '--capture-once']
    os.environ['INVOCATION_ID'] = INVOCATION
    refusals = {'request': ('exact-parent-grant', 'capture-request-refusal'),
                'grant': ('parent-grant-nativeOperationGranted', 'capture-grant-refusal'),
                'time': ('parent-window', 'capture-time-refusal'),
                'pin': ('capture-input-sha:observe-input.json', 'capture-pin-refusal'),
                'resource': ('resource-memoryMax', 'capture-resource-refusal'),
                'readonly': ('actual-read-only', 'capture-read-only-refusal'),
                'envelope': ('capture-single-envelope', 'capture-envelope-refusal'),
                'scope': ('actual-scope', 'capture-scope-refusal')}
    try:
        if mode in refusals:
            refuse(c.main, *refusals[mode])
            check(not (case/'capture-attempt/complete.json').exists(), 'refused-capture-no-complete')
            check(len(requests) == (2 if mode in ('readonly', 'envelope', 'scope') else 0),
                  'refused-capture-dispatch-boundary')
        else:
            c.main()
            complete = j.read(case/'capture-attempt/complete.json')
            check(len(requests) == 3 and complete['status'] == 'capture-complete', 'capture-success-envelope')
            check(complete['catalogSHA256'] == c.sha(case/'capture-attempt/catalog.json') and
                  complete['scopeSHA256'] == c.sha(case/'capture-attempt/original-scope.json'),
                  'capture-output-hashes')
    finally:
        j.Transport.run, sys.argv, c.Path = old_run, old_argv, old_path
        if old_invocation is None:
            os.environ.pop('INVOCATION_ID', None)
        else:
            os.environ['INVOCATION_ID'] = old_invocation
    return c, j, p, s, case


def proposal(mode='ok'):
    c, j, p, s, case = capture()
    b = load('build_observe_proposal', WORK/'build_observe_proposal.py')
    complete = j.read(case/'capture-attempt/complete.json')
    for name in ('capture-manager-terminal.json', 'capture-outer-terminal.json'):
        record(case/name, {'status': 'terminal-success', 'invocation': INVOCATION,
               'unitName': c.UNIT, 'requestSHA256': complete['requestSHA256'],
               'returncode': 0, 'fixture': 'SUPPLIED_INERT_NO_PROCESS_OR_MANAGER'})
    record(case/'observe-review.md', {'fixture': 'SUPPLIED_INERT_NOT_A_REVIEW'})
    common = {'stage': 'observe', 'source': p.SOURCE, 'app': p.APP, 'target': p.TARGET,
              'exclusive': False, 'nativeOperationGranted': False,
              'inputSHA256': c.sha(case/'observe-input.json'),
              'notBefore': int(time.time())+60, 'notAfter': int(time.time())+180}
    record(case/'observe-window.json', common)
    record(case/'observe-publication.json', common)
    if mode in ('manager', 'outer'):
        path = case/('capture-'+mode+'-terminal.json')
        row = j.read(path)
        row['invocation'] = '22222222222222222222222222222222'
        replace_record(path, row)
    if mode in ('nativeflag', 'exclusiveflag'):
        path = case/('observe-window.json' if mode == 'nativeflag' else 'observe-publication.json')
        row = j.read(path)
        row['nativeOperationGranted' if mode == 'nativeflag' else 'exclusive'] = True
        replace_record(path, row)
    files = {'catalogSHA256': case/'capture-attempt/catalog.json',
             'scopeSHA256': case/'capture-attempt/original-scope.json',
             'captureCompleteSHA256': case/'capture-attempt/complete.json',
             'captureManagerTerminalSHA256': case/'capture-manager-terminal.json',
             'captureOuterTerminalSHA256': case/'capture-outer-terminal.json',
             'reviewSHA256': case/'observe-review.md', 'windowSHA256': case/'observe-window.json',
             'publicationSHA256': case/'observe-publication.json',
             'inputSHA256': case/'observe-input.json',
             'packageSHA256': SUBJECT/'source-pins.json', 'planSHA256': SUBJECT/'plan.json'}
    bindings = {key: c.sha(path) for key, path in files.items()}
    bindings.update(independentReviewCommit=b.REVIEW, metadataResponseCommit=b.RESPONSE)
    record(case/'observe-bindings.actual.json', bindings)
    if mode in ('managerhash', 'outerhash'):
        path = case/('capture-'+mode[:-4]+'-terminal.json')
        row = j.read(path)
        row['unboundAnnotation'] = 'SUPPLIED_TAMPER_AFTER_HASH_BINDING'
        replace_record(path, row)
    refusals = {'manager': ('capture-parent-invocation', 'proposal-manager-correlation-refusal'),
                'outer': ('capture-parent-invocation', 'proposal-outer-correlation-refusal'),
                'managerhash': ('actual-file-captureManagerTerminalSHA256', 'proposal-manager-hash-refusal'),
                'outerhash': ('actual-file-captureOuterTerminalSHA256', 'proposal-outer-hash-refusal'),
                'nativeflag': ('observe-proposal-record-nativeOperationGranted', 'proposal-native-flag-refusal'),
                'exclusiveflag': ('observe-proposal-record-exclusive', 'proposal-exclusive-flag-refusal')}
    old_argv = sys.argv
    sys.argv = ['build_observe_proposal.py', '--prepare-only']
    try:
        if mode in refusals:
            refuse(b.main, *refusals[mode])
            check(not (case/'observe-proposal.json').exists(), 'refused-proposal-no-output')
        else:
            b.main()
            output = j.read(case/'observe-proposal.json')
            admission = output['admissionProposal']
            check(output['status'] == 'PREPARED_NOT_ADMITTED' and
                  admission['nativeOperationGranted'] is False and admission['exclusive'] is False,
                  'proposal-output-not-authority')
            check(admission['catalogIdentity']['sessionOid'] == 103 and
                  admission['originalScope'] == j.read(case/'capture-attempt/original-scope.json') and
                  output['bindings'] == bindings, 'proposal-captured-bindings')
    finally:
        sys.argv = old_argv


def baseline():
    capture()
    for mode in ('request', 'grant', 'time', 'pin', 'resource', 'readonly', 'envelope', 'scope'):
        capture(mode)
    proposal()
    for mode in ('manager', 'outer', 'managerhash', 'outerhash', 'nativeflag', 'exclusiveflag'):
        proposal(mode)


# Unique exact source anchors. Mutation descriptors are metadata-readable JSON.
def run():
    os.umask(0o077)
    sys.addaudithook(deny_contact)
    originals = {name: (SOURCES/name).read_bytes() for name in
                 ('capture_catalog.py', 'build_observe_proposal.py')}
    modes = {name: (SOURCES/name).stat().st_mode & 0o777 for name in originals}
    result = {'status': 'RUNNING', 'identities': 'SUPPLIED_INERT_NOT_ACTUAL', 'faults': []}
    output = ROOT/'pure-attempt/controls.json'
    try:
        baseline()
        result['baseline'] = 'PASS'
        harmless = originals['capture_catalog.py']+b'\n# Harmless inert-control annotation.\n'
        (WORK/'capture_catalog.py').write_bytes(harmless)
        baseline()
        result['harmless'] = 'SURVIVED'
        (WORK/'capture_catalog.py').write_bytes(originals['capture_catalog.py'])
        for fault in json.loads((ROOT/'mutations.json').read_bytes()):
            name = fault['file']
            before = originals[name].decode()
            check(before.count(fault['old']) == 1, 'mutation-unique-anchor:'+fault['name'])
            (WORK/name).write_text(before.replace(fault['old'], fault['new'], 1))
            observations = []
            try:
                for test in fault['tests']:
                    try:
                        (capture if test['kind'] == 'capture' else proposal)(test['mode'])
                    except AssertionError as error:
                        check(str(error) == test['reason'], 'unexpected-mutant-assertion:'+fault['name']+':'+str(error))
                        observations.append({'test': test, 'assertion': str(error), 'result': 'KILLED'})
                    else:
                        raise AssertionError('mutation-survived:'+fault['name'])
            finally:
                (WORK/name).write_bytes(originals[name])
                (WORK/name).chmod(modes[name])
            result['faults'].append({'name': fault['name'], 'observations': observations})
        baseline()
        result.update(restoredBaseline='PASS', status='PASS_SELECTED_INERT_CONTROLS')
    finally:
        for name, data in originals.items():
            (WORK/name).write_bytes(data)
            (WORK/name).chmod(modes[name])
        result['restoredExact'] = all((WORK/name).read_bytes() == data and
             (WORK/name).stat().st_mode & 0o777 == modes[name] for name, data in originals.items())
        # Existing sources and old private roots are read-only in the granted unit.
        result['sourceExact'] = all((SOURCES/name).read_bytes() == data and
             (SOURCES/name).stat().st_mode & 0o777 == modes[name] for name, data in originals.items())
        sys.modules['journal'].record(output, result)
    check(result['restoredExact'] and result['sourceExact'], 'exact-restoration')
    return result
