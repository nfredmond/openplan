"""Held definition units. This module never grants or launches an operation."""
import builtins
import errno
import hashlib
import json
import os
from pathlib import Path as RealPath
import stat
import sys
import types

TIER = 'SUPPLIED_DEFINITIONS_AND_OWNED_REAL_FDS_ONLY'
ENTRY_SHA = '138ce201777be6ea253dfb588b6b3047a298d053c94a8ce9b9c9632c203952ec'
ENTRY_SOURCE_PATH = '/home/nathaniel/.local/state/openplan/m1-selected-history-operation-design-20261017/source-preparation-r2/operation_entry.py'
SOURCE = '/m1/source'
OUT = SOURCE + '/extraction-output-01'
AUTHORITY = '/m1/authority'
INPUT = '/m1/test/input.bin'
PAYLOAD = b'M1FD0001'
INV = '0123456789abcdef0123456789abcdef'
SOURCE_PINS = {
    'operation_entry.py': (46513, ENTRY_SHA),
    'operation_caller.py': (8108, '26e630898ccf12a5bf95eed13cee2c41cf359740cfd3302e1b5f3242dae0b971'),
    'history_core.py': (7777, 'f030a173c7bddcb7ed2bb0ec1d57e2adb09cd7e9118137552f7b611c04fad26d'),
    'archive_checks.py': (2724, '43e1d48440a8b59dd7735577c2be88a10d41e9956d70a8ce6a6f5f6fc5ff748b'),
    'history_stream_capture.py': (6674, '9d15d5edd87eb3cd578ed80fb8e21660262bbbef0e134572f4dfbd889992f53f'),
}


class FixtureConflict(RuntimeError):
    pass


class SuppliedReadError(RuntimeError):
    pass


def fixture_require(value, reason):
    if not value:
        raise FixtureConflict(reason)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def encode(value):
    return (json.dumps(value, sort_keys=True, separators=(',', ':')) + '\n').encode()


def frozen_source_readback():
    path = RealPath(ENTRY_SOURCE_PATH)
    before = path.lstat()
    raw = path.read_bytes()
    after = path.lstat()
    fields = lambda s: (s.st_dev, s.st_ino, s.st_mode, s.st_size, s.st_uid, s.st_gid,
                         s.st_mtime_ns, s.st_ctime_ns)
    fixture_require(fields(before) == fields(after) and stat.S_ISREG(after.st_mode)
        and stat.S_IMODE(after.st_mode) == 0o600 and after.st_uid == after.st_gid == 1000
        and len(raw) == 46513 and digest(raw) == ENTRY_SHA, 'fixture:frozen-source-readback')
    return fields(after)


class LogicalPath:
    """Logical literals route to declared scratch entries, with actual FD metadata."""
    def __init__(self, fixture, logical):
        self.fixture, self.logical = fixture, str(logical)

    def __str__(self):
        return self.logical

    def __fspath__(self):
        return self.logical

    def __truediv__(self, name):
        return LogicalPath(self.fixture, self.logical.rstrip('/') + '/' + str(name))

    @property
    def name(self):
        return self.logical.rsplit('/', 1)[-1]

    def lstat(self):
        return self.fixture.route(self.logical).lstat()

    def resolve(self, strict=False):
        physical = self.fixture.route(self.logical)
        fixture_require(physical.resolve(strict=strict) == physical, 'fixture:physical-path-alias')
        return self

    def iterdir(self):
        for item in sorted(self.fixture.route(self.logical).iterdir()):
            yield self / item.name


class OwnedOS:
    """No global monkeypatch. All ordinary I/O uses saved real os functions."""
    def __init__(self, fixture):
        self.fixture = fixture
        self.path = os.path
        for name in ('O_RDONLY', 'O_WRONLY', 'O_DIRECTORY', 'O_CREAT', 'O_EXCL',
                     'O_CLOEXEC', 'O_NOFOLLOW', 'O_NONBLOCK', 'ST_RDONLY'):
            setattr(self, name, getattr(os, name))
        self.environ = dict(PATH='/usr/bin', HOME='/tmp/home', TMPDIR='/tmp', PWD=OUT,
                            LANG='C', LC_ALL='C', PYTHONDONTWRITEBYTECODE='1', INVOCATION_ID=INV)
        self.fds = set()
        self.fd_tokens, self.tokens = {}, []
        self.operations = []
        self.close_error = False
        self.file_fsync_error = False
        self.directory_close_error = False
        self.read_error = None
        self.probe_errno = errno.EROFS

    def open(self, path, flags, mode=0o777, *, dir_fd=None):
        logical = str(path)
        if logical == '/m1/test/erofs-probe':
            self.operations.append('probe.open')
            raise OSError(self.probe_errno, 'supplied-open-refusal')  # ORIGIN:probe-open
        if dir_fd is None:
            physical = self.fixture.route(logical)
        else:
            fixture_require(dir_fd in self.fds and '/' not in logical, 'fixture:dir-fd-scope')
            physical = logical
        fd = os.open(physical, flags, mode, dir_fd=dir_fd)
        token = FDToken(fd, 'fixture-fd-' + str(len(self.tokens)))
        self.fd_tokens[fd] = token
        self.tokens.append(token)
        self.fds.add(fd)
        token.capture_identity()
        self.operations.append('open.directory' if stat.S_ISDIR(os.fstat(fd).st_mode) else 'open.file')
        return fd

    def fstat(self, fd):
        fixture_require(fd in self.fds, 'fixture:fstat-unowned')
        return os.fstat(fd)

    def read(self, fd, count):
        fixture_require(fd in self.fds, 'fixture:read-unowned')
        self.operations.append('read')
        if self.read_error is not None:
            raise self.read_error  # ORIGIN:supplied-read-primary
        return os.read(fd, count)

    def write(self, fd, raw):
        fixture_require(fd in self.fds, 'fixture:write-unowned')
        self.operations.append('write')
        return os.write(fd, raw)

    def fsync(self, fd):
        fixture_require(fd in self.fds, 'fixture:fsync-unowned')
        directory = stat.S_ISDIR(os.fstat(fd).st_mode)
        self.operations.append('fsync.directory' if directory else 'fsync.file')
        os.fsync(fd)
        if self.file_fsync_error and not directory:
            self.file_fsync_error = False
            raise OSError('supplied-file-fsync-after-real-fsync')  # ORIGIN:file-fsync

    def close(self, fd):
        fixture_require(fd in self.fds, 'fixture:close-unowned-or-repeated')
        directory = stat.S_ISDIR(os.fstat(fd).st_mode)
        self.operations.append('close.directory' if directory else 'close.file')
        self.fd_tokens[fd].close_once()
        self.fds.remove(fd)
        if self.close_error and not directory:
            self.close_error = False
            error = OSError('supplied-close-after-real-close')
            self.fd_tokens[fd].wrapper_error = error
            raise error  # ORIGIN:read-close
        if self.directory_close_error and directory:
            self.directory_close_error = False
            error = OSError('supplied-directory-close-after-real-close')
            self.fd_tokens[fd].wrapper_error = error
            raise error  # ORIGIN:directory-close

    def link(self, source, target, *, src_dir_fd, dst_dir_fd, follow_symlinks):
        fixture_require(src_dir_fd in self.fds and dst_dir_fd in self.fds, 'fixture:link-unowned')
        self.operations.append('link')
        return os.link(source, target, src_dir_fd=src_dir_fd, dst_dir_fd=dst_dir_fd,
                       follow_symlinks=follow_symlinks)

    def unlink(self, name, *, dir_fd):
        fixture_require(dir_fd in self.fds and '/' not in name, 'fixture:unlink-unowned')
        self.operations.append('unlink.partial')
        return os.unlink(name, dir_fd=dir_fd)

    def getpid(self):
        return 4242

    def getcwd(self):
        return OUT

    def lstat(self, path):
        fixture_require(path == '/dev/null', 'fixture:unexpected-observation-lstat')
        return types.SimpleNamespace(st_mode=stat.S_IFCHR | 0o666, st_rdev=os.makedev(1, 3))

    def listdir(self, path):
        fixture_require(path in ('/dev', '/run', '/var'), 'fixture:unexpected-observation-listdir')
        return ['null'] if path == '/dev' else []

    def statvfs(self, path):
        fixture_require(str(path) in self.fixture.supplied_ro, 'fixture:unexpected-statvfs')
        return types.SimpleNamespace(f_flag=os.ST_RDONLY)

    major = staticmethod(os.major)
    minor = staticmethod(os.minor)


class Fixture:
    def __init__(self, scratch, case_id):
        root = RealPath(scratch)
        fixture_require(root.resolve(strict=True) == root, 'fixture:scratch-alias')
        self.root = root / case_id
        self.root.mkdir(mode=0o700)
        self.files, self.records, self.chain_dir = (self.root / n for n in ('files', 'records', 'chain'))
        for path in (self.files, self.records, self.chain_dir):
            path.mkdir(mode=0o700)
        self.input = self.files / 'input.bin'
        self.create(self.input, PAYLOAD)
        found = self.input.lstat()
        fixture_require(found.st_uid == found.st_gid == 1000, 'fixture:actual-owned-fd-uid-gid-not1000')
        self.os = OwnedOS(self)
        self.clock = types.SimpleNamespace(monotonic_ns=lambda: 2000000000, time_ns=lambda: 1000000000)
        self.sys = types.SimpleNamespace(argv=[], modules=sys.modules)
        self.module = None
        self.module_name = None
        self.supplied_ro = {'/run', '/var', '/dev', INPUT}
        self.inputs = {}
        self.chain = None
        self.store = None
        self.expected_primary = None
        self.before_real = (os.open, os.read, os.write, os.close, os.fsync, dict(os.environ), list(sys.argv))

    def route(self, logical):
        if logical == INPUT:
            return self.input
        if logical == OUT:
            return self.records
        if logical.startswith(OUT + '/') and '/' not in logical[len(OUT) + 1:]:
            return self.records / logical[len(OUT) + 1:]
        if logical.startswith(AUTHORITY + '/') and '/' not in logical[len(AUTHORITY) + 1:]:
            name = logical[len(AUTHORITY) + 1:]
            fixture_require(name in {n + '.json' for n in ('source-set', 'source-review', 'request', 'config',
                                                         'op-review', 'grant', 'entry-receipt')}, 'fixture:authority-name')
            return self.chain_dir / name
        raise FixtureConflict('fixture:unmapped-logical-path:' + logical)

    def path(self, logical):
        return LogicalPath(self, logical)

    @staticmethod
    def create(path, raw):
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        primary = saved = None
        try:
            offset = 0
            while offset < len(raw):
                wrote = os.write(fd, raw[offset:])
                fixture_require(wrote > 0, 'fixture:short-write')
                offset += wrote
        except BaseException as error:
            primary, saved = error, error.__traceback__
        finally:
            try:
                os.close(fd)
            except BaseException as cleanup:
                if primary is not None:
                    primary.add_note('fixture setup close failed: ' + type(cleanup).__name__ + ':' + str(cleanup))
                    raise primary.with_traceback(saved) from cleanup
                raise
        if primary is not None:
            raise primary.with_traceback(saved)

    def save_inputs(self):
        self.inputs = {str(p): (p.read_bytes(), stat.S_IMODE(p.lstat().st_mode))
                       for p in [self.input] + sorted(self.chain_dir.iterdir())}

    def restore_check(self):
        actions = [('fixture.fd-empty-before', lambda: fixture_require(not self.os.fds, 'fixture:owned-fd-leak'))]
        for name, (raw, mode) in self.inputs.items():
            def check(name=name, raw=raw, mode=mode):
                path = RealPath(name)
                fixture_require(path.read_bytes() == raw and stat.S_IMODE(path.lstat().st_mode) == mode,
                                'fixture:input-bytes-or-mode-changed')
            actions.append(('fixture.input:' + name, check))
        actions.append(('fixture.globals', lambda: fixture_require(
            self.before_real == (os.open, os.read, os.write, os.close, os.fsync, dict(os.environ), list(sys.argv)),
            'fixture:global-delegate-changed')))
        for token in tuple(self.os.tokens):
            actions.append(('fixture.close:' + token.label, lambda t=token: self._finish_token(t)))
        actions.append(('fixture.fd-state-after', lambda: fixture_require(not self.os.fds
            and all(t.state == 'CLOSED_RETURNED' for t in self.os.tokens), 'fixture:owned-fd-state-unproved')))
        finish_owned(None, None, actions)
        return {'inputBytesModesExact': True, 'actualOwnedFDsEmpty': True,
                'globalDelegatesEnvironmentArgvExact': True, 'kernelSignals': 0,
                'realToolCalls': 0, 'nativeBodiesRead': False}

    def _finish_token(self, token):
        token.ensure_closed()
        if self.os.fd_tokens.get(token.fd) is token:
            self.os.fds.discard(token.fd)

    def make_chain(self, change=None):
        m = self.module
        raw_by_name, hashes, values = {}, {}, {}
        def add(name, value):
            if callable(change):
                change(name, value)
            raw = encode(value)
            values[name], raw_by_name[name], hashes[name] = value, raw, digest(raw)
        source = {SOURCE + '/' + name: dict(bytes=size, sha256=sha, mode=0o600, uid=1000, gid=1000)
                  for name, (size, sha) in SOURCE_PINS.items()}
        add('source-set', dict(schema='m1-selected-history-source-set-v1', sources=source,
                              candidateRuntimeSHA256=m.CANDIDATE_SHA))
        add('source-review', dict(schema='m1-selected-history-source-review-v1', decision='APPROVED_EXACT_SOURCE_ONLY',
             scope=m.SCOPE, sourceSetSHA256=hashes['source-set'],
             sourceHashes={k: v['sha256'] for k, v in values['source-set']['sources'].items()}))
        add('request', dict(schema='m1-selected-history-request-v1', scope=m.SCOPE,
             sourceSetSHA256=hashes['source-set'], sourceReviewSHA256=hashes['source-review'],
             argv=list(m.FIXED_ARGV), limits=dict(m.LIMITS), candidateRuntimeSHA256=m.CANDIDATE_SHA,
             regularFiles=1261, aliases=51, runtimeBytes=96262681, selectionSHA256=m.SELECTION_SHA,
             tocSHA256=m.TOC_SHA, archiveSHA256=m.ARCHIVE_SHA, historyOracleApproval=None))
        unit = 'openplan-m1-selected-history-supplied-fixture'
        add('config', dict(schema='m1-selected-history-config-v1', scope=m.SCOPE,
             requestSHA256=hashes['request'], sourceSetSHA256=hashes['source-set'],
             sourceReviewSHA256=hashes['source-review'], unitName=unit,
             cgroupRelative='/SUPPLIED_ONLY/' + unit + '.service', userPolicy=dict(m.USER_POLICY),
             environment=dict(m.ENVIRONMENT), outerSourceSHA256='a' * 64,
             supervisorSourceSHA256='b' * 64, compilerLockPolicy=dict(m.LOCK_POLICY)))
        add('op-review', dict(schema='m1-selected-history-op-review-v1', decision='APPROVED_EXACT_READ_ONLY_PROTOCOL',
             scope=m.SCOPE, requestSHA256=hashes['request'], configSHA256=hashes['config'],
             sourceSetSHA256=hashes['source-set'], sourceReviewSHA256=hashes['source-review']))
        add('grant', dict(schema='m1-selected-history-grant-v1', status='GRANTED_ONE_SELECTED_HISTORY_CAPTURE',
             scope=m.SCOPE, requestSHA256=hashes['request'], configSHA256=hashes['config'],
             sourceSetSHA256=hashes['source-set'], sourceReviewSHA256=hashes['source-review'],
             opReviewSHA256=hashes['op-review'], supervisorPID=101, unitName=unit,
             notBeforeEpochNS=0, expiresEpochNS=2000000000, oneUse=True, historyOracleApproval=None))
        add('entry-receipt', dict(schema='m1-selected-history-entry-receipt-v1', scope=m.SCOPE,
             requestSHA256=hashes['request'], configSHA256=hashes['config'],
             sourceSetSHA256=hashes['source-set'], sourceReviewSHA256=hashes['source-review'],
             opReviewSHA256=hashes['op-review'], grantSHA256=hashes['grant'], supervisorPID=101,
             managerClientPID=102, sandboxEntryPID=103, innerPID=4242, INVOCATION_ID=INV,
             parentRealUID=1000, parentRealGID=1000,
             hostNamespaces={n: n + ':[1]' for n in ('net', 'pid', 'mnt', 'user')},
             cgroupRelative=values['config']['cgroupRelative'], unitName=unit,
             outerSourceSHA256='a' * 64, supervisorSourceSHA256='b' * 64, noQuiet=True, postShow=False,
             compilerLock=dict(key=m.LOCK_POLICY['key'], supervisorPID=101, acquiredBeforeManager=True,
                               releaseBoundary=m.LOCK_POLICY['releaseBoundary'])))
        if change == 'whitespace-after-pins':
            raw_by_name['source-set'] += b' '
        for name, raw in raw_by_name.items():
            self.create(self.chain_dir / (name + '.json'), raw)
        self.chain = values
        self.bindings = m.ExternalBindings(*(hashes[n] for n in m.AUTH_NAMES))
        self.sys.argv = [SOURCE + '/operation_entry.py'] + list(self.bindings.digests().values())

    def supplied_raw(self):
        m = self.module
        chain = {'entry-receipt': {'hostNamespaces': {n: n + ':[1]' for n in ('net', 'pid', 'mnt', 'user')},
                                    'INVOCATION_ID': INV}, 'config': {'cgroupRelative': '/SUPPLIED_ONLY/unit.service'}}
        status = 'Uid:\t1000 1000 1000 1000\nGid:\t1000 1000 1000 1000\nNoNewPrivs:\t1\nSeccomp:\t2\nUmask:\t0077\n'
        status += ''.join(k + ':\t0\n' for k in ('CapInh', 'CapPrm', 'CapEff', 'CapBnd', 'CapAmb'))
        points = [('/', 'ro'), ('/proc', 'ro'), ('/m1/cgroup', 'ro'), (INPUT, 'ro'),
                  (OUT, 'rw'), ('/m1/observer', 'rw'), ('/tmp', 'rw'), ('/dev/null', 'rw')]
        mounts = ''.join(f'{i} 0 0:1 / {p} {mode} - tmpfs supplied {mode}\n'
                         for i, (p, mode) in enumerate(points, 1))
        raw = dict(issues=[], status=status, resUID=[1000] * 3, resGID=[1000] * 3,
                   uid_map='1000 1000 1\n', gid_map='1000 1000 1\n',
                   namespaces={n: n + ':[2]' for n in ('net', 'pid', 'mnt', 'user')},
                   cgroup='0::/SUPPLIED_ONLY/unit.service\n', mountinfo=mounts)
        raw.update({'resource.' + k: v for k, v in {'memory.max': '536870912', 'memory.swap.max': '0',
                    'cpu.max': '50000 100000', 'pids.max': '64'}.items()})
        return raw, chain

    def classifier_input(self):
        result = dict(operationStatus='CAPTURED_UNASSESSED', managerExit=0, rawToolReturncode=0,
                      assessment=dict(assessmentExit=2, accepted=False, envelope='UNASSESSED', history='UNASSESSED',
                                      fullClass='history_core.HistoryUnassessed', message='history-oracle-absent'),
                      history='UNASSESSED', finalizationIssues=[], terminalRecordFailure=None)
        return result, types.SimpleNamespace(operation_terminal=result)


def construct(source_bytes, fixture, case_id, announce):
    """Future pure dispatch owns durable intent; this callback precedes every subject definition."""
    name = 'm1_definition_' + case_id.replace('-', '_')
    filename = '/m1-supplied/' + case_id + '/operation_entry.py'
    fixture_require(name not in sys.modules, 'fixture:module-collision')
    module = types.ModuleType(name)
    module.__file__ = filename
    allowed = {'dataclasses', 'errno', 'hashlib', 'json', 're', 'stat', 'traceback', 'types'}
    def local_import(name, globals=None, locals=None, fromlist=(), level=0):
        fixture_require(level == 0, 'fixture:relative-import')
        if name == 'os': return fixture.os
        if name == 'sys': return fixture.sys
        if name == 'time': return fixture.clock
        if name == 'pathlib': return types.SimpleNamespace(Path=fixture.path)
        fixture_require(name in allowed, 'fixture:subject-import-outside-fixed-stdlib')
        return builtins.__import__(name, globals, locals, fromlist, level)
    module.__dict__['__builtins__'] = dict(vars(builtins), __import__=local_import)
    announce(dict(event='BEFORE_ACTUAL_DEFINITION', tier=TIER, case=case_id, module=name,
                  virtualFile=filename, sourceSHA256=digest(source_bytes), operatingAuthority=False))
    sys.modules[name] = module
    fixture.module, fixture.module_name = module, name
    try:
        exec(compile(source_bytes, filename, 'exec'), vars(module))
        return module
    except BaseException as error:
        finish_owned(error, error.__traceback__, [('fixture.load.module:' + name,
            lambda: remove_owned_module(name, module, FixtureConflict('fixture:module-replaced'))),
            ('fixture.load.reference', lambda: _release_reference(fixture, module))])
        raise


def release(fixture, module):
    restored = {}
    actions = []
    if module is not None:
        name = fixture.module_name
        actions.append(('fixture.module:' + name, lambda:
            remove_owned_module(name, module, FixtureConflict('fixture:module-replaced'))))
    actions.append(('fixture.restore', lambda: restored.update(fixture.restore_check())))
    actions.append(('fixture.reference', lambda: _release_reference(fixture, module)))
    finish_owned(None, None, actions)
    return restored


def _release_reference(fixture, module):
    fixture_require(fixture.module is module, 'fixture:module-reference-replaced')
    fixture.module = None
    fixture.module_name = None


from m1_harness_finalization import FDToken, finish_owned, remove_owned_module
