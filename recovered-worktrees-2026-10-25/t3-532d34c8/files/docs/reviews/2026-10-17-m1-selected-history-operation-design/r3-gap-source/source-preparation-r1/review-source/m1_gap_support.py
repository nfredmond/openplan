"""Held supplied gap constructions. No operating entry or launcher."""
import builtins
import copy
import hashlib
import json
import os
from pathlib import Path as RealPath
import stat
import sys
import types

TIER = 'SUPPLIED_GAP_MODELS_AND_OWNED_REAL_FDS_ONLY'
SOURCE = '/m1/source'
OUT = SOURCE + '/extraction-output-01'
AUTHORITY = '/m1/authority'
RUNTIME = '/m1/test/files/runtime.bin'
DATA = '/m1/test/files/data.bin'
LINK = '/m1/test/links/runtime-link'
INV = '0123456789abcdef0123456789abcdef'
ORIGINAL = RealPath('/home/nathaniel/.local/state/openplan/m1-selected-history-operation-design-20261017/source-preparation-r2')
PINS = {
    'operation_entry': (46513, '138ce201777be6ea253dfb588b6b3047a298d053c94a8ce9b9c9632c203952ec'),
    'history_core': (7777, 'f030a173c7bddcb7ed2bb0ec1d57e2adb09cd7e9118137552f7b611c04fad26d'),
    'archive_checks': (2724, '43e1d48440a8b59dd7735577c2be88a10d41e9956d70a8ce6a6f5f6fc5ff748b'),
    'history_stream_capture': (6674, '9d15d5edd87eb3cd578ed80fb8e21660262bbbef0e134572f4dfbd889992f53f'),
    'operation_caller': (8108, '26e630898ccf12a5bf95eed13cee2c41cf359740cfd3302e1b5f3242dae0b971'),
}
NAMES = tuple(PINS)


class ModelConflict(RuntimeError):
    pass


class SuppliedDriverError(RuntimeError):
    pass


class QuarantineRecordError(RuntimeError):
    pass


class RestorationError(RuntimeError):
    def __init__(self, issues):
        super().__init__('gap:restoration-failed')
        self.issues = issues


def require(value, reason):
    if not value:
        raise ModelConflict(reason)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def encode(value):
    return (json.dumps(value, sort_keys=True, separators=(',', ':')) + '\n').encode()


def source_buffers():
    """Only the five declared source files, never native or captured data."""
    result = {}
    for name, (size, sha) in PINS.items():
        path = ORIGINAL / (name + '.py')
        before = path.lstat()
        require(stat.S_ISREG(before.st_mode) and not path.is_symlink()
            and path.resolve(strict=True) == path and stat.S_IMODE(before.st_mode) == 0o600
            and before.st_uid == before.st_gid == 1000, 'gap:source-alias-metadata')
        require(os.statvfs(path).f_flag & os.ST_RDONLY, 'gap:source-alias-not-ro')
        raw = path.read_bytes()
        after = path.lstat()
        fields = lambda s: (s.st_dev, s.st_ino, s.st_mode, s.st_size, s.st_uid, s.st_gid,
                             s.st_mtime_ns, s.st_ctime_ns)
        require(fields(before) == fields(after) and len(raw) == size and digest(raw) == sha,
                'gap:source-alias-bytes-identity')
        result[name] = raw
    return result


def finish(primary, saved, actions):
    """Attempt every owned restoration independently; unknown cleanup stays failure."""
    issues = []
    for name, action in actions:
        try:
            action()
        except BaseException as error:
            frames, cursor = [], error.__traceback__
            while cursor is not None:
                code = cursor.tb_frame.f_code
                frames.append(dict(file=code.co_filename, function=code.co_name, line=cursor.tb_lineno))
                cursor = cursor.tb_next
            issue = dict(operation=name, fullClass=type(error).__module__ + '.' + type(error).__qualname__,
                         message=str(error), frames=frames)
            if type(error) is RestorationError:
                issue['nestedIssues'] = error.issues
            issues.append(issue)
    if issues:
        secondary = RestorationError(issues)
        if primary is not None:
            secondary.original_primary_cause = primary.__cause__
            secondary.original_primary_context = primary.__context__
            raise primary.with_traceback(saved) from secondary
        raise secondary


class LogicalPath:
    def __init__(self, model, path):
        self.model, self.value = model, str(path)

    def __str__(self): return self.value
    def __fspath__(self): return self.value
    def __truediv__(self, name): return LogicalPath(self.model, self.value.rstrip('/') + '/' + str(name))
    def __eq__(self, other): return type(other) is LogicalPath and self.model is other.model and self.value == other.value
    def __hash__(self): return hash((id(self.model), self.value))

    @property
    def name(self): return self.value.rsplit('/', 1)[-1]

    @property
    def parent(self): return LogicalPath(self.model, self.value.rsplit('/', 1)[0])

    def lstat(self): return self.model.route(self.value).lstat()

    def resolve(self, strict=False):
        physical = self.model.route(self.value).resolve(strict=strict)
        return LogicalPath(self.model, self.model.reverse(physical))

    def iterdir(self):
        for path in sorted(self.model.route(self.value).iterdir()):
            yield self / path.name


class OwnedIO:
    def __init__(self, model):
        self.model = model
        self.path = os.path
        self.pid = 4242
        self.environ = dict(PATH='/usr/bin', HOME='/tmp/home', TMPDIR='/tmp', PWD=OUT,
                            LANG='C', LC_ALL='C', PYTHONDONTWRITEBYTECODE='1', INVOCATION_ID=INV)
        self.owned = {}
        self.reads = []
        self.events = []
        self.peak = 0
        self.fail_terminal_fsync = False
        for name in ('O_RDONLY', 'O_WRONLY', 'O_RDWR', 'O_DIRECTORY', 'O_CREAT', 'O_EXCL',
                     'O_TRUNC', 'O_CLOEXEC', 'O_NOFOLLOW', 'O_NONBLOCK', 'ST_RDONLY'):
            setattr(self, name, getattr(os, name))

    def open(self, logical, flags, mode=0o777, *, dir_fd=None):
        name = str(logical)
        if dir_fd is not None:
            require(dir_fd in self.owned and self.owned[dir_fd]['directory']
                    and '/' not in name, 'gap:unowned-dirfd')
            label = self.owned[dir_fd]['label'] + '/' + name
            physical = name
        else:
            label = name
            physical = self.model.route(name)
        if label.startswith(SOURCE + '/') and not label.startswith(OUT + '/'):
            require(not flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC), 'gap:source-write-refused')
        fd = os.open(physical, flags, mode, dir_fd=dir_fd)
        event = dict(label=label, directory=None, bytesRead=0, closed=False)
        self.owned[fd] = event
        self.events.append('open:' + label)
        directory = stat.S_ISDIR(os.fstat(fd).st_mode)
        event['directory'] = directory
        if not directory and flags & 3 == os.O_RDONLY:
            self.reads.append(event)
        self.peak = max(self.peak, len(self.owned))
        return fd

    def fstat(self, fd):
        require(fd in self.owned, 'gap:fstat-unowned')
        return os.fstat(fd)

    def read(self, fd, count):
        require(fd in self.owned, 'gap:read-unowned')
        raw = os.read(fd, count)
        self.owned[fd]['bytesRead'] += len(raw)
        return raw

    def write(self, fd, raw):
        require(fd in self.owned, 'gap:write-unowned')
        self.events.append('write:' + self.owned[fd]['label'])
        return os.write(fd, raw)

    def fsync(self, fd):
        require(fd in self.owned, 'gap:fsync-unowned')
        label = self.owned[fd]['label']
        self.events.append('fsync:' + label)
        os.fsync(fd)
        if self.fail_terminal_fsync and label == OUT + '/entry.terminal.json.partial':
            self.fail_terminal_fsync = False
            raise OSError('gap:terminal-fsync-after-real-fsync')  # ORIGIN:terminal-fsync

    def close(self, fd):
        require(fd in self.owned, 'gap:close-unowned-or-repeated')
        found = self.owned[fd]
        os.close(fd)
        found['closed'] = True
        self.events.append('close:' + found['label'])
        del self.owned[fd]

    def link(self, source, target, *, src_dir_fd, dst_dir_fd, follow_symlinks):
        require(src_dir_fd in self.owned and dst_dir_fd in self.owned, 'gap:link-unowned')
        self.events.append('link:' + source + '->' + target)
        return os.link(source, target, src_dir_fd=src_dir_fd, dst_dir_fd=dst_dir_fd,
                       follow_symlinks=follow_symlinks)

    def unlink(self, name, *, dir_fd):
        require(dir_fd in self.owned and '/' not in name, 'gap:unlink-unowned')
        self.events.append('unlink:' + name)
        return os.unlink(name, dir_fd=dir_fd)

    def getpid(self): return self.pid
    def readlink(self, logical): return os.readlink(self.model.route(str(logical)))
    def getcwd(self): return OUT
    def chdir(self, logical):
        require(str(logical) == OUT and self.model.records.is_dir(), 'gap:chdir-route')


class QuarantineStore:
    def __init__(self, model, fragment=False, fail=False):
        self.model, self.fragment, self.fail = model, fragment, fail
        self.raw = []
        self.committed = ({name: {'tier': TIER, 'durable': False}
                           for name in model.entry.RECORD_NAMES - {'entry.terminal.json'}} if fragment else {})

    def record(self, name, value):
        self.raw.append(dict(name=name, preAcknowledgmentCopy=copy.deepcopy(value), tier=TIER,
                            nativeOrSourceCustodyEligible=False))
        if self.fail:
            raise QuarantineRecordError('gap:quarantine-record-refused:' + name)  # ORIGIN:quarantine-refusal
        ack = dict(name=name, tier=TIER, durable=False)
        self.committed[name] = ack
        return ack


class Model:
    def __init__(self, scratch, case, buffers, anchors, announce):
        require(all(name not in sys.modules for name in NAMES), 'gap:module-collision')
        self.case, self.buffers, self.announce = case, buffers, announce
        self.root = RealPath(scratch) / case
        self.root.mkdir(mode=0o700)
        self.records = self.root / 'records'
        self.records.mkdir(mode=0o700)
        for name in ('test', 'test/files', 'test/links', 'chain'):
            (self.root / name).mkdir(mode=0o700)
        self.os = OwnedIO(self)
        self.clock = types.SimpleNamespace(monotonic_ns=lambda: 2000000000, time_ns=lambda: 1000000000)
        self.sys = types.SimpleNamespace(argv=[], modules=sys.modules)
        self.modules, self.changed = {}, []
        self.inputs = {}
        self.post_error = None
        self.driver_primary_same = None
        self.driver_error = SuppliedDriverError('gap:driver-after-issue')
        self.before_real = (os.open, os.read, os.write, os.close, os.fsync, dict(os.environ), list(sys.argv))
        self.variant = buffers['operation_entry']
        match = next((a for a in anchors if a['case'] == case), None)
        if match is not None:
            old, new = match['old'].encode(), match['new'].encode()
            require(self.variant.count(old) == 1 and old.count(b'\n') == new.count(b'\n'), 'gap:mutation-anchor')
            self.variant = self.variant.replace(old, new, 1)
        prefix = b''.join(self.variant.splitlines(keepends=True)[:801])
        if case == 'G00-harmless-first': prefix += b'\n# Harmless supplied-model annotation.\n'
        primary = saved = None
        try:
            self.entry = self.define('operation_entry', prefix)
            actual_runner = self.entry._run_bound_entry
            try:
                self.entry._run_bound_entry = self.finite_runner
                pair = self.entry.private_entry_pair()
            finally:
                self.entry._run_bound_entry = actual_runner
            self.entry.run_operation, self.entry.consume_entry_state = pair
            for name in NAMES[1:]: self.define(name, buffers[name])
            self.create(RUNTIME, b'M1FD0001')
            self.create(DATA, b'M1DATA01')
            os.symlink('../files/runtime.bin', self.route(LINK))
            self.make_chain()
            self.boundary = self.entry.Boundary(self.bindings, self.chain, {}, None, 0, self.entry.consume_entry_state)
            self.boundary.modules = {name: self.modules[name] for name in NAMES[1:]}
            self.boundary.core, self.boundary.archive, self.boundary.capture, self.boundary.caller = (
                self.modules[name] for name in NAMES[1:])
            self.boundary.verify_modules()
            self.boundary.deadline()
            self.save_inputs()
        except BaseException as error:
            primary, saved = error, error.__traceback__
            finish(primary, saved, self.cleanup_actions())
            raise

    def route(self, logical):
        name = str(logical)
        if name in {SOURCE + '/' + n + '.py' for n in NAMES}:
            return ORIGINAL / name.rsplit('/', 1)[-1]
        if name == OUT: return self.records
        if name.startswith(OUT + '/') and '/' not in name[len(OUT) + 1:]:
            return self.records / name[len(OUT) + 1:]
        if name.startswith('/m1/test/'):
            suffix = name[len('/m1/'):]
            require('..' not in suffix.split('/'), 'gap:fixture-route-traversal')
            return self.root / suffix
        if name.startswith(AUTHORITY + '/'):
            filename = name[len(AUTHORITY) + 1:]
            require(filename in {n + '.json' for n in self.entry.AUTH_NAMES}, 'gap:authority-route')
            return self.root / 'chain' / filename
        raise ModelConflict('gap:unmapped-route:' + name)

    def reverse(self, physical):
        for name in NAMES:
            if physical == ORIGINAL / (name + '.py'): return SOURCE + '/' + name + '.py'
        if physical == self.records: return OUT
        require(physical.is_relative_to(self.root), 'gap:resolve-outside-owned-fixture')
        relative = physical.relative_to(self.root).as_posix()
        if relative.startswith('test/'): return '/m1/' + relative
        if relative.startswith('records/'): return OUT + '/' + relative[len('records/'):]
        if relative.startswith('chain/'): return AUTHORITY + '/' + relative[len('chain/'):]
        raise ModelConflict('gap:resolve-unmapped-fixture')

    def path(self, logical): return LogicalPath(self, logical)

    def create(self, logical, raw):
        path = self.route(logical)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        primary = saved = None
        try:
            offset = 0
            while offset < len(raw):
                used = os.write(fd, raw[offset:])
                require(used > 0, 'gap:fixture-short-write')
                offset += used
        except BaseException as error:
            primary, saved = error, error.__traceback__
        finally:
            finish(primary, saved, [('fixture.create.close', lambda: os.close(fd))])
        if primary is not None: raise primary.with_traceback(saved)
        found = path.lstat()
        require(found.st_uid == found.st_gid == 1000 and stat.S_IMODE(found.st_mode) == 0o600,
                'gap:actual-fixture-owner-mode')

    def define(self, name, raw):
        require(name not in sys.modules, 'gap:module-collision')
        module = types.ModuleType(name)
        module.__file__ = SOURCE + '/' + name + '.py'
        allowed = {'dataclasses', 'errno', 'hashlib', 'json', 're', 'stat', 'traceback', 'types',
                   'selectors', 'signal', 'subprocess'}
        def local_import(wanted, globals=None, locals=None, fromlist=(), level=0):
            require(level == 0, 'gap:relative-import')
            if wanted == 'os': return self.os
            if wanted == 'sys': return self.sys
            if wanted == 'time': return self.clock
            if wanted == 'pathlib': return types.SimpleNamespace(Path=self.path)
            if wanted == 'operation_entry': return self.modules['operation_entry']
            require(wanted in allowed, 'gap:unselected-subject-import')
            return builtins.__import__(wanted, globals, locals, fromlist, level)
        module.__dict__['__builtins__'] = dict(vars(builtins), __import__=local_import)
        self.announce(dict(event='BEFORE_GAP_DEFINITION', case=self.case, module=name,
            sourceSHA256=digest(raw), operatingAuthority=False))
        sys.modules[name] = module
        self.modules[name] = module
        filename = '/m1-gap/' + self.case + '/' + name + '.py'
        exec(compile(raw, filename, 'exec'), vars(module))
        return module

    def make_chain(self):
        m = self.entry
        values, hashes = {}, {}
        def add(name, value):
            raw = encode(value)
            self.create(AUTHORITY + '/' + name + '.json', raw)
            values[name], hashes[name] = value, digest(raw)
        pins = {SOURCE + '/' + name + '.py': dict(bytes=size, sha256=sha, mode=0o600, uid=1000, gid=1000)
                for name, (size, sha) in PINS.items()}
        add('source-set', dict(schema='m1-selected-history-source-set-v1', sources=pins, candidateRuntimeSHA256=m.CANDIDATE_SHA))
        add('source-review', dict(schema='m1-selected-history-source-review-v1', decision='APPROVED_EXACT_SOURCE_ONLY',
            scope=m.SCOPE, sourceSetSHA256=hashes['source-set'], sourceHashes={k: v['sha256'] for k, v in pins.items()}))
        add('request', dict(schema='m1-selected-history-request-v1', scope=m.SCOPE,
            sourceSetSHA256=hashes['source-set'], sourceReviewSHA256=hashes['source-review'], argv=list(m.FIXED_ARGV),
            limits=dict(m.LIMITS), candidateRuntimeSHA256=m.CANDIDATE_SHA, regularFiles=1261, aliases=51,
            runtimeBytes=96262681, selectionSHA256=m.SELECTION_SHA, tocSHA256=m.TOC_SHA,
            archiveSHA256=m.ARCHIVE_SHA, historyOracleApproval=None))
        unit = 'openplan-m1-selected-history-supplied-gap'
        add('config', dict(schema='m1-selected-history-config-v1', scope=m.SCOPE, requestSHA256=hashes['request'],
            sourceSetSHA256=hashes['source-set'], sourceReviewSHA256=hashes['source-review'], unitName=unit,
            cgroupRelative='/SUPPLIED_ONLY/' + unit + '.service', userPolicy=dict(m.USER_POLICY),
            environment=dict(m.ENVIRONMENT), outerSourceSHA256='a'*64, supervisorSourceSHA256='b'*64,
            compilerLockPolicy=dict(m.LOCK_POLICY)))
        add('op-review', dict(schema='m1-selected-history-op-review-v1', decision='APPROVED_EXACT_READ_ONLY_PROTOCOL',
            scope=m.SCOPE, requestSHA256=hashes['request'], configSHA256=hashes['config'],
            sourceSetSHA256=hashes['source-set'], sourceReviewSHA256=hashes['source-review']))
        add('grant', dict(schema='m1-selected-history-grant-v1', status='GRANTED_ONE_SELECTED_HISTORY_CAPTURE',
            scope=m.SCOPE, requestSHA256=hashes['request'], configSHA256=hashes['config'], sourceSetSHA256=hashes['source-set'],
            sourceReviewSHA256=hashes['source-review'], opReviewSHA256=hashes['op-review'], supervisorPID=101,
            unitName=unit, notBeforeEpochNS=0, expiresEpochNS=2000000000, oneUse=True, historyOracleApproval=None))
        add('entry-receipt', dict(schema='m1-selected-history-entry-receipt-v1', scope=m.SCOPE,
            requestSHA256=hashes['request'], configSHA256=hashes['config'], sourceSetSHA256=hashes['source-set'],
            sourceReviewSHA256=hashes['source-review'], opReviewSHA256=hashes['op-review'], grantSHA256=hashes['grant'],
            supervisorPID=101, managerClientPID=102, sandboxEntryPID=103, innerPID=4242, INVOCATION_ID=INV,
            parentRealUID=1000, parentRealGID=1000, hostNamespaces={n:n+':[1]' for n in ('net','pid','mnt','user')},
            cgroupRelative=values['config']['cgroupRelative'], unitName=unit, outerSourceSHA256='a'*64,
            supervisorSourceSHA256='b'*64, noQuiet=True, postShow=False,
            compilerLock=dict(key=m.LOCK_POLICY['key'], supervisorPID=101, acquiredBeforeManager=True,
                              releaseBoundary=m.LOCK_POLICY['releaseBoundary'])))
        self.chain = values
        self.bindings = m.ExternalBindings(*(hashes[n] for n in m.AUTH_NAMES))
        self.sys.argv = [SOURCE + '/operation_entry.py'] + list(self.bindings.digests().values())

    def save_inputs(self):
        paths = [self.route(RUNTIME), self.route(DATA)] + sorted((self.root/'chain').iterdir())
        self.inputs = {str(path): (path.read_bytes(), stat.S_IMODE(path.lstat().st_mode)) for path in paths}

    def cleanup_actions(self):
        actions = []
        for fd in tuple(self.os.owned):
            def close(fd=fd):
                os.close(fd)
                del self.os.owned[fd]
            actions.append(('owned-fd.close:' + str(fd), close))
        for owner, name, value in reversed(self.changed):
            actions.append(('model-binding.restore:' + name, lambda o=owner,n=name,v=value: setattr(o,n,v)))
        actions.append(('model-pid.restore', lambda: setattr(self.os, 'pid', 4242)))
        for name, module in reversed(tuple(self.modules.items())):
            def remove(name=name, module=module):
                found = sys.modules.get(name)
                require(found is module, 'gap:temporary-module-replaced:' + name)
                del sys.modules[name]
            actions.append(('module.restore:' + name, remove))
        return actions

    def close(self, primary=None, saved=None):
        actions = [('owned-fd.empty-before-cleanup',
                    lambda: require(not self.os.owned, 'gap:subject-owned-fd-leak'))]
        for name, (raw, mode) in self.inputs.items():
            def check(name=name, raw=raw, mode=mode):
                path = RealPath(name)
                require(path.read_bytes() == raw and stat.S_IMODE(path.lstat().st_mode) == mode,
                        'gap:fixture-restoration-bytes-mode')
            actions.append(('fixture.check:' + name, check))
        actions.append(('global-process.check', lambda: require(
            self.before_real == (os.open, os.read, os.write, os.close, os.fsync, dict(os.environ), list(sys.argv)),
            'gap:global-process-delegate-change')))
        actions.append(('frozen-source.check', lambda: require(source_buffers() == self.buffers,
            'gap:source-restoration-bytes-mode')))
        actions.extend(self.cleanup_actions())
        finish(primary, saved, actions)
        return dict(fiveModuleNamesRestored=True, globalProcessDelegatesExact=True, fixtureBytesModesExact=True,
                    actualOwnedFDsEmpty=True, sourceBuffersExact=True, inodeCtimeRestorationClaim=False)

    def finite_runner(self, bindings, issue, consume):
        b = self.boundary
        caller = b.caller.capture_after_separate_root_admission
        issue(b)
        if self.case == 'F04-driver-failure-revoke':
            raise self.driver_error  # ORIGIN:driver-after-issue
        if self.case == 'F07-double-issue':
            issue(b)  # FRAME:double-issue
        if self.case == 'F05-pid-changed': self.os.pid = 4243
        if self.case in ('F03-wrong-caller', 'F06-state-omission'):
            consume(b, None)  # FRAME:wrong-caller
        else:
            consume(b, caller)  # FRAME:normal-consume
        if self.case == 'F02-second-consume':
            consume(b, caller)  # FRAME:second-consume
        return dict(consumed=b.consumed)

    def identity_case(self):
        b = self.boundary
        if self.case == 'M02-module-file':
            module = b.core
            self.changed.append((module, '__file__', module.__file__))
            module.__file__ = '/SUPPLIED_ONLY/wrong.py'
        if self.case in ('M03-function-globals', 'M05-globals-omission'):
            old = b.core.assess_production
            self.changed.append((b.core, 'assess_production', old))
            b.core.assess_production = types.FunctionType(old.__code__, dict(vars(b.core)), old.__name__, old.__defaults__)
        if self.case == 'M04-consume-identity':
            self.changed.append((b.caller, 'consume_entry_state', b.caller.consume_entry_state))
            b.caller.consume_entry_state = lambda *unused: None
        b.verify_modules()  # FRAME:identity-verifier
        return dict(actualVerifierReturned=True)

    def factory_case(self):
        primary = saved = None
        try:
            return self.entry.run_operation(self.bindings)  # FRAME:factory-call
        except SuppliedDriverError as error:
            if self.case != 'F04-driver-failure-revoke' or type(error) is not SuppliedDriverError or error is not self.driver_error:
                raise
            primary, saved = error, error.__traceback__
            self.driver_primary_same = True
        try:
            self.entry.consume_entry_state(self.boundary, self.boundary.caller.capture_after_separate_root_admission)  # FRAME:after-revoke
        except self.entry.EntryRefusal as error:
            if type(error) is not self.entry.EntryRefusal or str(error) != 'selected-history:entry-state-once': raise
            self.post_error = error
        else:
            raise AssertionError('gap:revocation-missing-refusal')
        raise primary.with_traceback(saved)  # FRAME:driver-reraise

    def setup_snapshot(self):
        b = self.boundary
        pin = lambda raw: dict(bytes=len(raw), sha256=digest(raw), mode=0o600, uid=1000, gid=1000)
        b.candidate = dict(files={RUNTIME:pin(b'M1FD0001')}, aliases={LINK:dict(target='../files/runtime.bin', mode=0o777)})
        if self.case == 'S02-runtime-hash': b.candidate['files'][RUNTIME]['sha256'] = '0'*64
        b.data_pins = {DATA:pin(b'M1DATA01')}
        b.store = QuarantineStore(self, fail=self.case == 'S03-quarantine-refusal')
        self.os.reads.clear()

    def independent_counts(self):
        reads = self.os.reads
        require(all(r['closed'] for r in reads), 'gap:snapshot-read-fd-not-closed')
        group = lambda predicate: [r for r in reads if predicate(r['label'])]
        runtime = group(lambda p:p==RUNTIME)
        sources = group(lambda p:p.startswith(SOURCE + '/'))
        data = group(lambda p:p==DATA)
        authority = group(lambda p:p.startswith(AUTHORITY + '/'))
        return dict(runtimeFiles=len(runtime), runtimeBytes=sum(r['bytesRead'] for r in runtime),
            sourceFiles=len(sources), sourceBytes=sum(r['bytesRead'] for r in sources), dataFiles=len(data),
            dataBytes=sum(r['bytesRead'] for r in data), authorityReads=len(authority), readFileCalls=len(reads),
            fullSnapshotEligible=False)

    def snapshot_case(self):
        self.setup_snapshot()
        b = self.boundary
        b.snapshot('initial')  # FRAME:snapshot-initial
        if self.case in ('S04-identity-changed', 'S05-identity-omission'):
            extra = self.root/'test/files/runtime.next'
            self.create('/m1/test/files/runtime.next', b'M1FD0001')
            os.replace(extra, self.route(RUNTIME))
            b.snapshot('before-tool')  # FRAME:snapshot-second
        return dict(progress=copy.deepcopy(b.snapshot_progress), independentCounts=self.independent_counts(),
                    quarantine=copy.deepcopy(b.store.raw), nativeOrSourceCustodyEligible=False)

    def early_case(self):
        self.changed.append((self.entry, 'observe', self.entry.observe))
        self.entry.observe = lambda: dict(tier=TIER, supplied=True, actualNamespaceObservation=False)
        if self.case == 'E02-terminal-fsync': self.os.fail_terminal_fsync = True
        return self.entry._run_bound_entry({}, None, self.entry.consume_entry_state)  # FRAME:early-entry

    def fragment_case(self):
        raw = b''.join(self.variant.splitlines(keepends=True)[734:762])
        wrapper = b'\n'*732 + b'def terminal_fragment_model(primary, saved, issues, result_valid, boundary, store, output, terminal_ack=None):\n    if True:\n' + raw
        filename = '/m1-gap/' + self.case + '/operation_entry.py'
        self.announce(dict(event='BEFORE_TERMINAL_FRAGMENT_DEFINITION', case=self.case, sourceSHA256=digest(raw),
                           actualFullEntry=False, tier=TIER))
        exec(compile(wrapper, filename, 'exec'), vars(self.entry))
        store = QuarantineStore(self, fragment=True, fail=self.case == 'T08-terminal-callback')
        self.fragment_store = store
        b = types.SimpleNamespace(source_final_attempted=True, mount_final_attempted=True,
            operation_terminal={'tier':TIER}, raw_capture_terminal={'returncode':0}, record_failures={}, snapshot_progress={})
        output = dict(entries={})
        if self.case == 'T04-partial-output' or self.case == 'T05-partial-omission':
            output['entries']['entry.intent.json.partial'] = 37
        if self.case == 'T06-final-source-missing' or self.case == 'T07-final-source-omission': b.source_final_attempted = False
        valid = self.case not in ('T02-result-invalid', 'T03-result-omission')
        return self.entry.terminal_fragment_model(None, None, [], valid, b, store, output)  # FRAME:fragment-call

    def execute(self):
        if self.case.startswith(('G', 'M', 'R')): return self.identity_case()  # FRAME:dispatch-identity
        if self.case.startswith('F'): return self.factory_case()  # FRAME:dispatch-factory
        if self.case.startswith('S'): return self.snapshot_case()  # FRAME:dispatch-snapshot
        if self.case.startswith('E'): return self.early_case()  # FRAME:dispatch-early
        if self.case.startswith('T'): return self.fragment_case()  # FRAME:dispatch-fragment
        raise ModelConflict('gap:unselected-case')
