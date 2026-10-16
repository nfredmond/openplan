"""Prepared focused collector controls. No subject import until a later pure grant."""
import importlib.util
import json
import os
from pathlib import Path
import sys
import time
from types import SimpleNamespace

ROOT = Path('/home/nathaniel/.local/state/openplan/budget-catalog-outer-transport-20261016')
SERIAL = 0
SUPPLIED_INV = '11111111111111111111111111111111'


def check(value, reason):
    if not value:
        raise AssertionError(reason)


def load():
    spec = importlib.util.spec_from_file_location('collector_under_test', ROOT/'work/collector.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def deny(event, args):
    if event.startswith(('subprocess.', 'socket.', 'os.exec', 'os.spawn',
                         'os.posix_spawn', 'os.fork', 'os.system', 'ctypes.dlopen')):
        raise AssertionError('FORBIDDEN_CONTACT:'+event)


def case(mode='baseline'):
    global SERIAL
    SERIAL += 1
    c = load()
    base = ROOT/'cases'/f'{SERIAL:03}-{mode}'
    base.mkdir(mode=0o700)
    for name in ('capture', 'outer'):
        (base/name).mkdir(mode=0o700)
    c.CAPTURE, c.ROOT = base/'capture', base/'outer'
    for path in (ROOT/'old-inputs').iterdir():
        dest = c.CAPTURE/path.name
        dest.write_bytes(path.read_bytes())
        dest.chmod(0o600)
    now = int(time.time())
    window = {'stage': 'catalog-capture', 'requestSHA256': c.REQUEST,
              'exclusive': True, 'nativeOperationGranted': True,
              'notBefore': now-10, 'notAfter': now+300,
              'fixture': 'SUPPLIED_INERT_NOT_AUTHORITY'}
    c.record(c.CAPTURE/'capture-window.json', window)
    c.record(c.CAPTURE/'capture-review.md', {'fixture': 'SUPPLIED_INERT_NOT_A_REVIEW'})
    grant = dict(window, uid=os.getuid(), unitName=c.UNIT,
                 reviewSHA256=c.sha(c.CAPTURE/'capture-review.md'),
                 windowSHA256=c.sha(c.CAPTURE/'capture-window.json'))
    c.record(c.CAPTURE/'capture-grant.json', grant)
    facts = {'captureGrantSHA256': c.sha(c.CAPTURE/'capture-grant.json'),
             'captureReviewSHA256': c.sha(c.CAPTURE/'capture-review.md'),
             'captureWindowSHA256': c.sha(c.CAPTURE/'capture-window.json')}
    c.record(c.ROOT/'collector-authorization.json', dict(facts, requestSHA256=c.REQUEST,
             collectorSHA256=c.sha(Path(c.__file__)), exclusive=True, nativeOperationGranted=True,
             uid=os.getuid(), notBefore=window['notBefore'], notAfter=window['notAfter'],
             fixture='SUPPLIED_INERT_NOT_A_COLLECTOR_GRANT'))
    child = c.CAPTURE/'capture-attempt'
    child.mkdir(mode=0o700)
    c.record(child/'catalog.json', {'fixture': 'SUPPLIED_NO_NATIVE_CATALOG'})
    c.record(child/'original-scope.json', {'fixture': 'SUPPLIED_NO_NATIVE_SCOPE'})
    common = {'invocation': SUPPLIED_INV, 'unitName': c.UNIT, 'requestSHA256': c.REQUEST,
              'grantSHA256': facts['captureGrantSHA256'],
              'inputSHA256': c.sha(c.CAPTURE/'catalog-capture.sql')}
    c.record(child/'intent.json', common)
    complete = dict(common, status='capture-complete',
                    catalogSHA256=c.sha(child/'catalog.json'),
                    scopeSHA256=c.sha(child/'original-scope.json'))
    if mode == 'correlation':
        complete['invocation'] = '22222222222222222222222222222222'
    c.record(child/'complete.json', complete)
    progress = (f'Running as unit: {c.UNIT}.service; invocation ID: {SUPPLIED_INV}\n'
                'Finished with result: success\n'
                'Main processes terminated with: code=exited, status=0/SUCCESS\n').encode()
    output = {'stdout': b'InvocationID=\nMemoryMax=infinity\n', 'stderr': progress}
    if mode in ('stdout-overflow', 'stderr-overflow'):
        label = mode.split('-')[0]
        output[label] += b'x'*(c.BOUNDS[label]+1-len(output[label]))
    buffers = {801: output['stdout'], 802: output['stderr']}
    state = {'popen': 0, 'clock': 0}

    class Pipe:
        def __init__(self, fd):
            self.fd, self.closed = fd, False
        def fileno(self):
            return self.fd
        def close(self):
            self.closed = True

    class Process:
        pid = 31337  # SUPPLIED, no process starts.
        stdout, stderr = Pipe(801), Pipe(802)
        def wait(self, timeout):
            return 7 if mode == 'nonzero' else 0
        def kill(self):
            raise AssertionError('collector-must-not-kill')
        terminate = kill

    def popen(argv, **options):
        state['popen'] += 1
        check(state['popen'] == 1 and argv == json.loads((ROOT/'old-inputs/catalog-capture-request.json').read_bytes())['outerArgv'], 'one-exact-inert-wrapper')
        check((c.ROOT/'native-capture-parent/intent.json').is_file(), 'intent-before-popen')
        check(options == {'stdin': c.subprocess.DEVNULL, 'stdout': c.subprocess.PIPE,
                          'stderr': c.subprocess.PIPE, 'env': c.manager_env(), 'close_fds': True},
              'exact-manager-only-environment-and-pipes')
        return Process()

    class Selector:
        def __init__(self):
            self.keys = {}
        def __enter__(self):
            return self
        def __exit__(self, *args):
            return False
        def register(self, pipe, events, label):
            self.keys[pipe.fd] = SimpleNamespace(fd=pipe.fd, fileobj=pipe, data=label)
        def unregister(self, pipe):
            del self.keys[pipe.fd]
        def get_map(self):
            return self.keys
        def select(self, timeout):
            return [(key, 1) for key in list(self.keys.values())]

    def read(fd, count):
        check(fd in buffers and count > 0, 'supplied-fd-read')
        data, buffers[fd] = buffers[fd][:count], buffers[fd][count:]
        return data

    def clock():
        state['clock'] += 1
        return 0 if state['clock'] == 1 else 116 if mode == 'timeout' else state['clock']/1000

    old = (c.subprocess.Popen, c.selectors.DefaultSelector, c.os.read, c.os.set_blocking,
           c.time.monotonic, sys.argv)
    c.subprocess.Popen, c.selectors.DefaultSelector = popen, Selector
    c.os.read, c.os.set_blocking = read, lambda fd, value: check(fd in buffers and value is False, 'supplied-fd-blocking')
    c.time.monotonic = clock
    sys.argv = ['collector.py', '--collect-once']
    expected = {'stdout-overflow': 'stdout-overflow-refused', 'stderr-overflow': 'stderr-overflow-refused',
                'timeout': 'timeout-refused', 'nonzero': 'nonzero-refused',
                'correlation': 'terminal-correlation-refused'}
    try:
        try:
            c.main()
        except ValueError as error:
            check(mode in expected and str(error) == ('capture-manager-invocation' if mode == 'correlation'
                  else 'collector-transport-refused'), 'unexpected-collector-refusal:'+str(error))
        else:
            if mode in expected:
                raise AssertionError(expected[mode])
        folder = c.ROOT/'native-capture-parent'
        terminal = json.loads((folder/'terminal.json').read_bytes())
        check(state['popen'] == 1 and terminal['parentPID'] == os.getpid() and
              terminal['wrapperPID'] == 31337 and terminal['backendDeath'] == 'UNASSESSED', 'actual-parent-supplied-wrapper-pid-boundary')
        for label in c.BOUNDS:
            check(terminal['streams'][label]['sha256'] == c.sha(folder/(label+'.bin')), 'retained-stream-hash')
        if mode.endswith('overflow'):
            label = mode.split('-')[0]
            check(terminal['failure']['reason'] == 'collector-overflow:'+label and
                  terminal['streams'][label]['observedBytes'] == c.BOUNDS[label]+1 and
                  terminal['streams'][label]['retainedBytes'] == c.BOUNDS[label], 'overflow-prefix-counts')
        elif mode == 'timeout':
            check(terminal['failure']['reason'] == 'collector-deadline' and terminal['returncode'] is None, 'timeout-unknown-terminal')
        elif mode == 'nonzero':
            check(terminal['returncode'] == 7 and terminal['classification'] == 'terminal-nonzero', 'nonzero-preserved')
        elif mode == 'baseline':
            outcome = json.loads((folder/'complete.json').read_bytes())
            check(terminal['returncode'] == 0 and terminal['streams']['stderr']['retainedBytes'] > 0 and
                  outcome['invocation'] == SUPPLIED_INV and
                  outcome['postShow'] == 'RAW_RETAINED_UNBOUND_FOR_IDENTITY_AND_LIMITS', 'baseline-manager-stderr-and-unbound-show')
        if mode in expected:
            check(not (folder/'complete.json').exists(), 'refused-collector-no-complete')
    finally:
        c.subprocess.Popen, c.selectors.DefaultSelector, c.os.read, c.os.set_blocking, c.time.monotonic, sys.argv = old


def baseline():
    for mode in ('baseline', 'stdout-overflow', 'stderr-overflow', 'timeout', 'nonzero', 'correlation'):
        case(mode)


def run():
    sys.addaudithook(deny)
    source = ROOT/'source/collector.py'
    work = ROOT/'work/collector.py'
    original, mode = source.read_bytes(), source.stat().st_mode & 0o777
    result = {'status': 'RUNNING', 'surface': 'SUPPLIED_PROCESS_FD_CLOCK_ONLY', 'faults': []}
    try:
        baseline()
        result['baseline'] = 'PASS'
        work.write_bytes(original+b'\n# Harmless collector annotation.\n')
        baseline()
        result['harmless'] = 'SURVIVED'
        work.write_bytes(original)
        for fault in json.loads((ROOT/'mutations.json').read_bytes()):
            text = original.decode()
            check(text.count(fault['old']) == 1, 'unique-anchor:'+fault['name'])
            work.write_text(text.replace(fault['old'], fault['new'], 1))
            observations = []
            try:
                for test in fault['tests']:
                    try:
                        case(test['mode'])
                    except AssertionError as error:
                        check(str(error) == test['reason'], 'unexpected-mutant-assertion:'+fault['name']+':'+str(error))
                        observations.append({'reason': str(error), 'result': 'KILLED'})
                    else:
                        raise AssertionError('mutation-survived:'+fault['name'])
            finally:
                work.write_bytes(original)
                work.chmod(mode)
            result['faults'].append({'name': fault['name'], 'observations': observations})
        baseline()
        result.update(restoredBaseline='PASS', status='PASS_SELECTED_INERT_CONTROLS')
    finally:
        work.write_bytes(original)
        work.chmod(mode)
        result['exactRestoration'] = work.read_bytes() == original and work.stat().st_mode & 0o777 == mode
        result['sourceExact'] = source.read_bytes() == original and source.stat().st_mode & 0o777 == mode
        load().record(ROOT/'pure-attempt/controls.json', result)
    check(result['exactRestoration'] and result['sourceExact'], 'collector-exact-restoration')
