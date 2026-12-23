"""Held source only. No launcher, authority file, output creation or CLI entry."""
from dataclasses import dataclass
import errno
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import time
import traceback
import types

SOURCE = Path('/m1/source')
OUT = SOURCE / 'extraction-output-01'
AUTHORITY = Path('/m1/authority')
CGROUP = Path('/m1/cgroup')
CANDIDATE = Path('/m1/metadata/candidate-runtime.json')
SCOPE = 'ONE_SELECTED_SCHEMA_MIGRATIONS_SQL_CAPTURE_645_13880'
CANDIDATE_SHA = '5b91089c6cf99876e45592ab127a701fc6af624e09d1108e5326be43d4d1bcc2'
SELECTION_PATH = Path('/home/nathaniel/.local/state/openplan/land-use-context-native-preparation-20261016/history-consumer-source-preparation-r1/reviewed-history.list')
TOC_PATH = Path('/home/nathaniel/.local/state/openplan/land-use-context-native-preparation-20261016/empty-root-toc-consumer-preparation-r2/output-01/toc.stdout.bin')
SELECTION_SHA = '1d734465ad89f4d6cbdac4392bef29d748ae2e2e71c004440496869a131c52ab'
TOC_SHA = '802b17ac728118d4245b5aa61ca6ccf92045157a12a508f0eb46e8be08e0d9a1'
ARCHIVE_SHA = '181caa01d5ebe66b50da9dcba1242b225e75cfdc8bd0fe03e3c4a9ae86e4d398'
ARCHIVE_PATH = '/home/nathaniel/.local/state/openplan/gtfs-managed-ingestion-proof-20261009/project-geography-preview-final-20261015/source-private.dump'
TOOL_PATH = '/home/nathaniel/.local/state/openplan/m1-artifact-tool-acquisition-20261016/trial02/pg_restore'
FIXED_ARGV = ('/lib64/ld-linux-x86-64.so.2', '--inhibit-cache', '--library-path',
              '/home/nathaniel/.local/state/openplan/land-use-context-native-preparation-20261016/artifact-request-r1/libraries',
              TOOL_PATH, '--use-list=' + str(SELECTION_PATH), '--file=-',
              '--restrict-key=OpenPlanM1HistoryInspection20261016', ARCHIVE_PATH)
LIMITS = {'toolCalls': 1, 'toolSeconds': 10, 'innerSeconds': 25, 'unitSeconds': 30,
          'parentSeconds': 40, 'cleanupSeconds': 2, 'memoryBytes': 536870912,
          'swapBytes': 0, 'cpuPercent': 50, 'tasksMax': 64, 'stdoutBytes': 67108864,
          'stderrBytes': 131072, 'acceptedStderrBytes': 0, 'artifactAuditBytes': 100663296,
          'kernelArtifactQuota': False}
USER_POLICY = {'unshareUser': True, 'uid': 1000, 'gid': 1000, 'devpts': False,
               'disableUsernsFlag': False, 'uidMap': [[1000, 1000, 1]],
               'gidMap': [[1000, 1000, 1]]}
ENVIRONMENT = {'PATH': '/usr/bin', 'HOME': '/tmp/home', 'TMPDIR': '/tmp',
               'PWD': str(OUT), 'LANG': 'C', 'LC_ALL': 'C', 'PYTHONDONTWRITEBYTECODE': '1'}
LOCK_POLICY = {'key': '103:04:133604183', 'owner': 'EXTERNAL_ROOT_SUPERVISOR_ONLY',
               'releaseBoundary': 'AFTER_PROTECTED_SUPERVISOR_TERMINAL', 'lockCalls': 1}
MODULES = ('history_core', 'archive_checks', 'history_stream_capture', 'operation_caller')
SOURCE_NAMES = ('operation_entry.py',) + tuple(name + '.py' for name in MODULES)
FROZEN = {'history_core.py': 'f030a173c7bddcb7ed2bb0ec1d57e2adb09cd7e9118137552f7b611c04fad26d',
          'archive_checks.py': '43e1d48440a8b59dd7735577c2be88a10d41e9956d70a8ce6a6f5f6fc5ff748b',
          'history_stream_capture.py': '9d15d5edd87eb3cd578ed80fb8e21660262bbbef0e134572f4dfbd889992f53f'}
AUTH_NAMES = ('source-set', 'source-review', 'request', 'config', 'op-review', 'grant', 'entry-receipt')
MAX_METADATA = 2097152
RECORD_NAMES = frozenset(('entry.intent.json', 'entry.subject-import-intent.json',
    'entry.raw.initial.json', 'entry.raw.preopen.json', 'entry.raw.before-tool.json',
    'entry.raw.final.json', 'source.initial.json', 'source.before-tool.json', 'source.final.json',
    'archive.preparse.json', 'archive.postparse.json', 'history.intent.json', 'history.returned.json',
    'history.terminal.json', 'history.assessment.json', 'operation.terminal.json', 'entry.terminal.json'))


class EntryRefusal(RuntimeError):
    pass


class EntryFinalizationError(RuntimeError):
    def __init__(self, message, diagnostics):
        super().__init__(message)
        self.diagnostics = diagnostics


@dataclass(frozen=True)
class ExternalBindings:
    """Only a later reviewed ROOT dispatch supplies these seven trusted digests."""
    source_set: str
    source_review: str
    request: str
    config: str
    op_review: str
    grant: str
    entry_receipt: str

    def digests(self):
        return dict(zip(AUTH_NAMES, (self.source_set, self.source_review, self.request,
                                    self.config, self.op_review, self.grant, self.entry_receipt)))


def require(value, reason):
    if not value:
        raise EntryRefusal(reason)


def detail(error):
    result = {'fullClass': type(error).__module__ + '.' + type(error).__qualname__,
              'message': str(error), 'traceback': ''.join(traceback.format_exception(error))}
    if type(error) is EntryFinalizationError:
        result['entryDiagnostics'] = error.diagnostics
    if type(error.__cause__) is EntryFinalizationError:
        result['entrySecondaryDiagnostics'] = error.__cause__.diagnostics
    return result


def attempt(issues, name, action):
    try:
        return action()
    except BaseException as error:
        issues.append({'operation': name, **detail(error)})


def propagate(primary, saved, issues, reason, terminal=None):
    diagnostics = issues if terminal is None else {'issues': issues, 'terminal': terminal}
    if primary is not None:
        if issues:
            secondary = EntryFinalizationError(reason, diagnostics)
            secondary.original_primary_cause = primary.__cause__
            secondary.original_primary_context = primary.__context__
            raise BaseException.with_traceback(primary, saved) from secondary
        raise BaseException.with_traceback(primary, saved)
    if issues:
        raise EntryFinalizationError(reason, diagnostics)


def metadata(found):
    return {'bytes': found.st_size, 'mode': stat.S_IMODE(found.st_mode), 'uid': found.st_uid,
            'gid': found.st_gid, 'device': found.st_dev, 'inode': found.st_ino,
            'mtimeNs': found.st_mtime_ns, 'ctimeNs': found.st_ctime_ns,
            'regularFile': stat.S_ISREG(found.st_mode)}


def read_file(path, limit, deadline, expected=None, retain=True, private=False, canonical=True):
    """Own each read FD before comparison; close once without replacing a primary."""
    fd = None
    primary = saved = None
    issues = []
    result = None
    chunks = []
    try:
        deadline()
        if canonical:
            entry = path.lstat()
            require(stat.S_ISREG(entry.st_mode) and not stat.S_ISLNK(entry.st_mode)
                    and str(path.resolve(strict=True)) == str(path), 'selected-history:file-path-type')
        fd = os.open(path, os.O_RDONLY | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK)
        before = metadata(os.fstat(fd))
        if canonical:
            require(before == metadata(entry), 'selected-history:file-open-identity')
        require(before['regularFile'], 'selected-history:file-not-regular')
        if private:
            require(before['uid'] == before['gid'] == 1000, 'selected-history:private-owner')
        if expected is not None:
            require((before['bytes'], before['mode']) == (expected['bytes'], expected['mode']),
                    'selected-history:file-length-mode')
        elif private:
            require(before['mode'] == 0o600, 'selected-history:authority-mode')
        used, digest = 0, hashlib.sha256()
        while True:
            deadline()
            raw = os.read(fd, min(1048576, limit - used + 1))
            if not raw:
                break
            used += len(raw)
            require(used <= limit, 'selected-history:input-cap')
            digest.update(raw)
            if retain:
                chunks.append(raw)
        sha = digest.hexdigest()
        if expected is not None:
            require(used == expected['bytes'] and sha == expected['sha256'], 'selected-history:input-hash')
        after = metadata(os.fstat(fd))
        require(after == before, 'selected-history:input-changed')
        if canonical:
            require(metadata(path.lstat()) == before, 'selected-history:input-path-changed')
        result = (b''.join(chunks) if retain else None,
                  {'bytes': used, 'sha256': sha, 'metadata': before})
    except BaseException as error:
        primary, saved = error, error.__traceback__
    finally:
        if fd is not None:
            attempt(issues, 'read.close:' + str(path), lambda: os.close(fd))
    propagate(primary, saved, issues, 'selected-history:read-finalization')
    return result


class RecordStore:
    """Finite named metadata records; success acknowledgment follows all owned FD cleanup."""
    def __init__(self):
        self.attempted = []
        self.committed = {}

    def record(self, name, value):
        # FENCE:record-completion. Pre-write objects never acknowledge durability.
        require(name in RECORD_NAMES and name not in self.attempted, 'selected-history:record-name-once')
        self.attempted.append(name)
        raw = (json.dumps(value, sort_keys=True, separators=(',', ':')) + '\n').encode('utf-8')
        require(len(raw) <= MAX_METADATA, 'selected-history:record-cap')
        directory = fd = None
        primary = saved = None
        issues = []
        linked = False
        partial = name + '.partial'
        try:
            entry = OUT.lstat()
            require(stat.S_ISDIR(entry.st_mode) and str(OUT.resolve(strict=True)) == str(OUT)
                    and stat.S_IMODE(entry.st_mode) == 0o700 and entry.st_uid == entry.st_gid == 1000,
                    'selected-history:output-directory')
            directory = os.open(OUT, os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC | os.O_NOFOLLOW)
            require((os.fstat(directory).st_dev, os.fstat(directory).st_ino) == (entry.st_dev, entry.st_ino),
                    'selected-history:output-directory-identity')
            fd = os.open(partial, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_CLOEXEC | os.O_NOFOLLOW,
                         0o600, dir_fd=directory)
            offset = 0
            while offset < len(raw):
                wrote = os.write(fd, raw[offset:offset + 65536])
                require(wrote > 0, 'selected-history:record-short-write')
                offset += wrote
        except BaseException as error:
            primary, saved = error, error.__traceback__
        finally:
            if fd is not None:
                attempt(issues, 'record.file.fsync:' + name, lambda: os.fsync(fd))
                attempt(issues, 'record.file.close:' + name, lambda: os.close(fd))
                fd = None
            if primary is None and not issues and directory is not None:
                try:
                    os.link(partial, name, src_dir_fd=directory, dst_dir_fd=directory, follow_symlinks=False)
                    linked = True
                    os.unlink(partial, dir_fd=directory)
                except BaseException as error:
                    primary, saved = error, error.__traceback__
            if directory is not None:
                attempt(issues, 'record.directory.fsync:' + name, lambda: os.fsync(directory))
                attempt(issues, 'record.directory.close:' + name, lambda: os.close(directory))
                directory = None
        propagate(primary, saved, issues, 'selected-history:record-finalization')
        require(linked, 'selected-history:record-incomplete')
        ack = {'path': name, 'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest(),
               'writeFsyncCloseLinkDirectoryFsyncCloseReturned': True}
        self.committed[name] = ack
        return ack


def observe():
    """Capture every bounded raw observation before any corresponding guard refuses."""
    raw, issues = {}, []
    paths = {'mountinfo': '/proc/self/mountinfo', 'status': '/proc/self/status',
             'uid_map': '/proc/self/uid_map', 'gid_map': '/proc/self/gid_map',
             'cgroup': '/proc/self/cgroup'}
    paths.update({'resource.' + name: str(CGROUP / name) for name in
                 ('memory.max', 'memory.swap.max', 'cpu.max', 'pids.max', 'memory.peak',
                  'memory.events', 'pids.current', 'pids.peak', 'pids.events')})
    for key, path in paths.items():
        value = attempt(issues, 'observe.' + key,
                        lambda path=path: read_file(Path(path), MAX_METADATA, lambda: None, canonical=False)[0])
        raw[key] = value.decode('ascii', errors='backslashreplace') if value is not None else None
    raw['namespaces'] = {name: attempt(issues, 'observe.ns.' + name,
        lambda name=name: os.readlink('/proc/self/ns/' + name)) for name in ('net', 'pid', 'mnt', 'user')}
    raw['actualPID'] = os.getpid()
    raw['resUID'] = list(os.getresuid())
    raw['resGID'] = list(os.getresgid())
    raw['environmentNames'] = sorted(os.environ)
    raw['environmentSHA256'] = hashlib.sha256(json.dumps(dict(os.environ), sort_keys=True).encode()).hexdigest()
    raw['issues'] = issues
    return raw


def exact_keys(value, wanted, reason):
    require(type(value) is dict and set(value) == set(wanted), reason)


def decode_json(raw):
    def pairs(items):
        result = {}
        for key, value in items:
            require(key not in result, 'selected-history:duplicate-json-key')
            result[key] = value
        return result
    return json.loads(raw.decode('utf-8'), object_pairs_hook=pairs,
                      parse_constant=lambda unused: require(False, 'selected-history:nonfinite-json'))


def same_json(left, right):
    """Exact JSON value types, including bool versus int; object key order is immaterial."""
    return (json.dumps(left, sort_keys=True, separators=(',', ':'), allow_nan=False)
            == json.dumps(right, sort_keys=True, separators=(',', ':'), allow_nan=False))


def load_chain(bindings, deadline):
    # FENCE:external-bindings. No digest is learned from its own purported authority.
    require(type(bindings) is ExternalBindings, 'selected-history:external-binding-type')
    digests = bindings.digests()
    require(all(type(v) is str and re.fullmatch('[0-9a-f]{64}', v) for v in digests.values()),
            'selected-history:external-binding-digests')
    require(sys.argv == [str(SOURCE / 'operation_entry.py')] + list(digests.values()),
            'selected-history:subject-argv')
    values = {}
    for name, sha in digests.items():
        raw, found = read_file(AUTHORITY / (name + '.json'), MAX_METADATA, deadline, private=True)
        require(found['sha256'] == sha, 'selected-history:authority-file-hash:' + name)
        values[name] = decode_json(raw)
    source, review, request, config, op, grant, receipt = (values[name] for name in AUTH_NAMES)
    exact_keys(source, ('schema', 'sources', 'candidateRuntimeSHA256'), 'selected-history:source-set-shape')
    require(source['schema'] == 'm1-selected-history-source-set-v1'
            and source['candidateRuntimeSHA256'] == CANDIDATE_SHA
            and type(source['sources']) is dict
            and set(source['sources']) == {str(SOURCE / name) for name in SOURCE_NAMES},
            'selected-history:source-set')
    for path, pin in source['sources'].items():
        exact_keys(pin, ('bytes', 'sha256', 'mode', 'uid', 'gid'), 'selected-history:source-pin-shape')
        require(type(pin['bytes']) is int and 0 < pin['bytes'] <= MAX_METADATA
                and type(pin['sha256']) is str and re.fullmatch('[0-9a-f]{64}', pin['sha256'])
                and all(type(pin[k]) is int for k in ('mode', 'uid', 'gid'))
                and pin['mode'] == 0o600 and pin['uid'] == pin['gid'] == 1000,
                'selected-history:source-pin')
        if Path(path).name in FROZEN:
            require(pin['sha256'] == FROZEN[Path(path).name], 'selected-history:frozen-source')
    exact_keys(review, ('schema', 'decision', 'scope', 'sourceSetSHA256', 'sourceHashes'),
               'selected-history:source-review-shape')
    require(same_json(review, {'schema': 'm1-selected-history-source-review-v1', 'decision': 'APPROVED_EXACT_SOURCE_ONLY',
        'scope': SCOPE, 'sourceSetSHA256': bindings.source_set,
        'sourceHashes': {k: v['sha256'] for k, v in source['sources'].items()}}),
        'selected-history:authority-binding')
    exact_keys(request, ('schema', 'scope', 'sourceSetSHA256', 'sourceReviewSHA256', 'argv', 'limits',
        'candidateRuntimeSHA256', 'regularFiles', 'aliases', 'runtimeBytes', 'selectionSHA256',
        'tocSHA256', 'archiveSHA256', 'historyOracleApproval'), 'selected-history:request-shape')
    require(same_json(request, {'schema': 'm1-selected-history-request-v1', 'scope': SCOPE,
        'sourceSetSHA256': bindings.source_set, 'sourceReviewSHA256': bindings.source_review,
        'argv': list(FIXED_ARGV), 'limits': LIMITS, 'candidateRuntimeSHA256': CANDIDATE_SHA,
        'regularFiles': 1261, 'aliases': 51, 'runtimeBytes': 96262681,
        'selectionSHA256': SELECTION_SHA, 'tocSHA256': TOC_SHA, 'archiveSHA256': ARCHIVE_SHA,
        'historyOracleApproval': None}), 'selected-history:request-contract')
    exact_keys(config, ('schema', 'scope', 'requestSHA256', 'sourceSetSHA256', 'sourceReviewSHA256',
        'unitName', 'cgroupRelative', 'userPolicy', 'environment', 'outerSourceSHA256',
        'supervisorSourceSHA256', 'compilerLockPolicy'), 'selected-history:config-shape')
    require(config['schema'] == 'm1-selected-history-config-v1' and config['scope'] == SCOPE
        and config['requestSHA256'] == bindings.request and config['sourceSetSHA256'] == bindings.source_set
        and config['sourceReviewSHA256'] == bindings.source_review and same_json(config['userPolicy'], USER_POLICY)
        and same_json(config['environment'], ENVIRONMENT)
        and same_json(config['compilerLockPolicy'], LOCK_POLICY)
        and type(config['unitName']) is str and re.fullmatch('openplan-m1-selected-history-[a-z0-9-]+', config['unitName'])
        and type(config['cgroupRelative']) is str and config['cgroupRelative'].startswith('/')
        and (config['unitName'] + '.service') in config['cgroupRelative'].split('/')
        and all(type(config[k]) is str and re.fullmatch('[0-9a-f]{64}', config[k])
                for k in ('outerSourceSHA256', 'supervisorSourceSHA256')), 'selected-history:config-contract')
    require(same_json(op, {'schema': 'm1-selected-history-op-review-v1', 'decision': 'APPROVED_EXACT_READ_ONLY_PROTOCOL',
        'scope': SCOPE, 'requestSHA256': bindings.request, 'configSHA256': bindings.config,
        'sourceSetSHA256': bindings.source_set, 'sourceReviewSHA256': bindings.source_review}),
        'selected-history:op-review')
    exact_keys(grant, ('schema', 'status', 'scope', 'requestSHA256', 'configSHA256', 'sourceSetSHA256',
        'sourceReviewSHA256', 'opReviewSHA256', 'supervisorPID', 'unitName', 'notBeforeEpochNS',
        'expiresEpochNS', 'oneUse', 'historyOracleApproval'), 'selected-history:grant-shape')
    require(grant['schema'] == 'm1-selected-history-grant-v1'
        and grant['status'] == 'GRANTED_ONE_SELECTED_HISTORY_CAPTURE' and grant['scope'] == SCOPE
        and grant['requestSHA256'] == bindings.request and grant['configSHA256'] == bindings.config
        and grant['sourceSetSHA256'] == bindings.source_set and grant['sourceReviewSHA256'] == bindings.source_review
        and grant['opReviewSHA256'] == bindings.op_review and grant['unitName'] == config['unitName']
        and type(grant['supervisorPID']) is int and grant['supervisorPID'] > 1
        and type(grant['notBeforeEpochNS']) is int and type(grant['expiresEpochNS']) is int
        and 0 < grant['expiresEpochNS'] - grant['notBeforeEpochNS'] <= 42000000000
        and grant['oneUse'] is True and grant['historyOracleApproval'] is None, 'selected-history:grant-contract')
    exact_keys(receipt, ('schema', 'scope', 'requestSHA256', 'configSHA256', 'sourceSetSHA256',
        'sourceReviewSHA256', 'opReviewSHA256', 'grantSHA256', 'supervisorPID', 'managerClientPID',
        'sandboxEntryPID', 'innerPID', 'INVOCATION_ID', 'parentRealUID', 'parentRealGID',
        'hostNamespaces', 'cgroupRelative', 'unitName', 'outerSourceSHA256', 'supervisorSourceSHA256',
        'noQuiet', 'postShow', 'compilerLock'), 'selected-history:entry-receipt-shape')
    require(receipt['schema'] == 'm1-selected-history-entry-receipt-v1' and receipt['scope'] == SCOPE
        and all(receipt[key] == value for key, value in {
          'requestSHA256': bindings.request, 'configSHA256': bindings.config,
          'sourceSetSHA256': bindings.source_set, 'sourceReviewSHA256': bindings.source_review,
          'opReviewSHA256': bindings.op_review, 'grantSHA256': bindings.grant,
          'supervisorPID': grant['supervisorPID'], 'cgroupRelative': config['cgroupRelative'],
          'unitName': config['unitName'], 'outerSourceSHA256': config['outerSourceSHA256'],
          'supervisorSourceSHA256': config['supervisorSourceSHA256']}.items())
        and all(type(receipt[k]) is int for k in ('supervisorPID', 'managerClientPID', 'sandboxEntryPID',
                                                  'innerPID', 'parentRealUID', 'parentRealGID'))
        and receipt['parentRealUID'] == receipt['parentRealGID'] == 1000
        and receipt['innerPID'] == os.getpid()
        and all(type(receipt[k]) is int and receipt[k] > 1 for k in ('managerClientPID', 'sandboxEntryPID'))
        and len({receipt[k] for k in ('supervisorPID', 'managerClientPID', 'sandboxEntryPID')}) == 3
        and type(receipt['INVOCATION_ID']) is str and re.fullmatch('[0-9a-f]{32}', receipt['INVOCATION_ID'])
        and receipt['noQuiet'] is True and receipt['postShow'] is False,
        'selected-history:entry-pid-inv-scope')
    # This is a bound external observation/policy, not an inner lock acquisition or future self-ACK.
    require(same_json(receipt['compilerLock'], {'key': LOCK_POLICY['key'],
        'supervisorPID': grant['supervisorPID'], 'acquiredBeforeManager': True,
        'releaseBoundary': LOCK_POLICY['releaseBoundary']}), 'selected-history:external-lock-custody')
    exact_keys(receipt['hostNamespaces'], ('net', 'pid', 'mnt', 'user'), 'selected-history:host-namespace-shape')
    for name, value in receipt['hostNamespaces'].items():
        require(type(value) is str and re.fullmatch(name + r':\[[0-9]+\]', value),
                'selected-history:host-namespace-value')
    return values


def unescape_mount(value):
    for old, new in (('\\040', ' '), ('\\011', '\t'), ('\\012', '\n'), ('\\134', '\\')):
        value = value.replace(old, new)
    require('\\' not in value, 'selected-history:mount-escape')
    return value


def guard_observation(raw, chain, baseline_mounts, readonly):
    # FENCE:namespace-map. Host-root owners outside this map are never translated.
    require(not raw['issues'], 'selected-history:observation-incomplete')
    status = dict(line.split(':', 1) for line in raw['status'].splitlines() if ':' in line)
    require(raw['resUID'] == raw['resGID'] == [1000, 1000, 1000]
        and status['Uid'].split() == status['Gid'].split() == ['1000'] * 4
        and [[int(x) for x in line.split()] for line in raw['uid_map'].splitlines()] == [[1000, 1000, 1]]
        and [[int(x) for x in line.split()] for line in raw['gid_map'].splitlines()] == [[1000, 1000, 1]],
        'selected-history:uid-gid-map')
    require(status['NoNewPrivs'].strip() == '1' and status['Seccomp'].strip() == '2'
        and status['Umask'].strip() == '0077'
        and all(int(status[k].strip(), 16) == 0 for k in ('CapInh', 'CapPrm', 'CapEff', 'CapBnd', 'CapAmb')),
        'selected-history:security')
    receipt = chain['entry-receipt']
    require(all(type(raw['namespaces'][k]) is str
                and re.fullmatch(k + r':\[[0-9]+\]', raw['namespaces'][k])
                and raw['namespaces'][k] != receipt['hostNamespaces'][k] for k in receipt['hostNamespaces']),
            'selected-history:fresh-namespaces')
    require(raw['cgroup'].splitlines() == ['0::' + chain['config']['cgroupRelative']],
            'selected-history:unit-cgroup')
    require({k: raw['resource.' + k].strip() for k in ('memory.max', 'memory.swap.max', 'cpu.max', 'pids.max')}
        == {'memory.max': '536870912', 'memory.swap.max': '0', 'cpu.max': '50000 100000', 'pids.max': '64'},
        'selected-history:resource-caps')
    require(dict(os.environ) == dict(ENVIRONMENT, INVOCATION_ID=receipt['INVOCATION_ID'])
        and os.getcwd() == str(OUT), 'selected-history:private-environment-cwd')
    found = os.lstat('/dev/null')
    require(set(os.listdir('/dev')) == {'null'} and stat.S_ISCHR(found.st_mode)
            and (os.major(found.st_rdev), os.minor(found.st_rdev)) == (1, 3),
            'selected-history:null-device')
    require(not os.listdir('/run') and not os.listdir('/var')
            and all(os.statvfs(p).f_flag & os.ST_RDONLY for p in ('/run', '/var', '/dev')),
            'selected-history:empty-service-directories')
    mounts = {}
    for line in raw['mountinfo'].splitlines():
        before, after = line.split(' - ', 1)
        fields = before.split()
        point, flags = unescape_mount(fields[4]), set(fields[5].split(','))
        require(('rw' in flags) != ('ro' in flags), 'selected-history:mount-flags')
        require(point in readonly or point in ('/', '/proc', '/dev', '/m1/cgroup',
                str(OUT), '/m1/observer', '/tmp', '/dev/null'), 'selected-history:unexpected-mount')
        mounts.setdefault(point, []).append(flags)
        require('rw' not in flags or point in (str(OUT), '/m1/observer', '/tmp', '/dev/null'),
                'selected-history:unexpected-rw-mount')
    require(all(any('rw' in flags for flags in mounts.get(p, []))
                for p in (str(OUT), '/m1/observer', '/tmp', '/dev/null')), 'selected-history:required-rw-mount')
    require(all(p in mounts and all('ro' in flags for flags in mounts[p]) and
                os.statvfs(p).f_flag & os.ST_RDONLY for p in readonly), 'selected-history:named-ro-mount')
    require(all(p in mounts and all('ro' in flags for flags in mounts[p])
                for p in ('/', '/proc', '/m1/cgroup')), 'selected-history:root-proc-cgroup-ro')
    require(baseline_mounts is None or raw['mountinfo'] == baseline_mounts, 'selected-history:mount-table-changed')


def erofs_probe(path):
    # FENCE:erofs30. Open-only probes never write or truncate a source file.
    fd = None
    primary = saved = None
    issues = []
    try:
        try:
            fd = os.open(path, os.O_WRONLY | os.O_CLOEXEC | os.O_NOFOLLOW)
        except OSError as error:
            require(error.errno == errno.EROFS, 'selected-history:erofs30')
        else:
            raise EntryRefusal('selected-history:erofs30')
    except BaseException as error:
        primary, saved = error, error.__traceback__
    finally:
        if fd is not None:
            attempt(issues, 'erofs-probe.close', lambda: os.close(fd))
    propagate(primary, saved, issues, 'selected-history:probe-finalization')


def output_audit():
    """Stat only the new flat output; never reopen captured SQL or follow an extra entry."""
    # FENCE:output-audit. The parent must separately audit output + ROOT artifacts <=96MiB.
    entries = {}
    allowed = set(RECORD_NAMES) | {name + '.partial' for name in RECORD_NAMES}
    allowed |= {'history.stdout.bin', 'history.stderr.bin'}
    for path in OUT.iterdir():
        require(path.name in allowed, 'selected-history:unexpected-output-entry')
        found = path.lstat()
        require(stat.S_ISREG(found.st_mode) and stat.S_IMODE(found.st_mode) == 0o600
                and found.st_uid == found.st_gid == 1000, 'selected-history:output-file-type-mode-owner')
        entries[path.name] = found.st_size
    used = sum(entries.values())
    require(used + MAX_METADATA <= LIMITS['artifactAuditBytes'], 'selected-history:artifact-audit')
    return {'entries': entries, 'bytesBeforeEntryTerminal': used,
            'entryTerminalReserveBytes': MAX_METADATA, 'kernelQuota': False,
            'parentAggregateAudit': 'REQUIRED_SEPARATELY_NOT_SELF_ATTESTED'}


def expected_alias_path(path, aliases):
    """Resolve only the pinned finite alias strings, independently of observed filesystem links."""
    for unused in range(64):
        matches = [key for key in aliases if path == key or path.startswith(key + '/')]
        if not matches:
            return path
        key = max(matches, key=len)
        target = aliases[key]['target']
        if not target.startswith('/'):
            target = os.path.join(os.path.dirname(key), target)
        path = os.path.normpath(target + path[len(key):])
    raise EntryRefusal('selected-history:alias-cycle')


def validate_result(result, boundary):
    # FENCE:result-classifier. Validate in the primary try, never index unknown data in finally.
    assessment = result.get('assessment') if type(result) is dict else None
    require(type(result) is dict and result is boundary.operation_terminal
        and type(assessment) is dict and result.get('operationStatus') == 'CAPTURED_UNASSESSED'
        and type(result.get('managerExit')) is int and result['managerExit'] == 0
        and type(result.get('rawToolReturncode')) is int and result['rawToolReturncode'] == 0
        and type(assessment.get('assessmentExit')) is int and assessment['assessmentExit'] == 2
        and assessment.get('accepted') is False and assessment.get('envelope') == 'UNASSESSED'
        and assessment.get('history') == result.get('history') == 'UNASSESSED'
        and assessment.get('fullClass') == 'history_core.HistoryUnassessed'
        and assessment.get('message') == 'history-oracle-absent'
        and result.get('finalizationIssues') == [] and result.get('terminalRecordFailure') is None,
        'selected-history:terminal-state')


class Boundary:
    def __init__(self, bindings, chain, candidate, store, started, consume_identity):
        self.bindings, self.chain, self.candidate, self.store = bindings, chain, candidate, store
        self.started = started
        self.consume_identity = consume_identity
        self.environment = dict(ENVIRONMENT)
        self.initial_mounts = None
        self.identities = None
        self.modules = {}
        self.consumed = False
        self.initial_done = self.before_tool_done = self.source_final_attempted = self.mount_final_attempted = False
        self.raw_capture_terminal = self.operation_terminal = None
        self.record_failures = {}
        self.snapshot_progress = {}
        self.selection = self.saved_toc = None

    def deadline(self):
        require(time.monotonic_ns() - self.started < 25000000000, 'selected-history:inner-deadline')
        grant = self.chain['grant']
        # FENCE:grant-expiry. Monotonic inner budget is independent of wall-clock validity.
        require(grant['notBeforeEpochNS'] <= time.time_ns() <= grant['expiresEpochNS'],
                'selected-history:admission-expired')

    def record(self, name, value):
        if name == 'history.terminal.json':
            self.raw_capture_terminal = value
        if name == 'operation.terminal.json':
            self.operation_terminal = value
        try:
            return self.store.record(name, value)
        except BaseException as error:
            self.record_failures[name] = detail(error)
            raise

    def readonly(self):
        return (set(self.candidate['files']) | set(self.chain['source-set']['sources']) |
                {str(CANDIDATE), str(SELECTION_PATH), str(TOC_PATH), ARCHIVE_PATH} |
                {str(AUTHORITY / (name + '.json')) for name in AUTH_NAMES})

    def verify_modules(self):
        require(sys.modules.get('operation_entry') is sys.modules.get(__name__)
                and __name__ == 'operation_entry', 'selected-history:entry-module-identity')
        for name, module in self.modules.items():
            require(type(module) is types.ModuleType and sys.modules.get(name) is module
                    and module.__file__ == str(SOURCE / (name + '.py')), 'selected-history:module-identity')
        for module, name in ((self.core, 'assess_production'), (self.archive, 'binary_readback'),
                             (self.capture, 'capture_once'), (self.caller, 'capture_after_separate_root_admission')):
            function = getattr(module, name)
            require(type(function) is types.FunctionType and function.__globals__ is vars(module),
                    'selected-history:actual-function-globals')
        require(self.caller.consume_entry_state is self.consume_identity
                and consume_entry_state is self.consume_identity
                and self.caller.OPERATION_SOURCE_APPROVAL is None
                and self.core.PRODUCTION_ORACLE_APPROVAL is None
                and self.core.FIXED_ARGV == FIXED_ARGV and self.archive.ARCHIVE_PATH == ARCHIVE_PATH
                and self.capture.OUT == OUT, 'selected-history:protected-module-values')

    def snapshot(self, stage):
        # FENCE:full-snapshots. No runtime pruning or metadata-only hash substitution.
        progress = {'stage': stage, 'phase': 'authority', 'currentPath': None,
            'runtimeFilesCompleted': 0, 'runtimeBytesCompleted': 0, 'sourceFilesCompleted': 0,
            'dataFilesCompleted': 0, 'aliasesCompleted': 0, 'readbacksComplete': False,
            'recordAcknowledged': False, 'unfinishedInputBytes': 'UNKNOWN_NOT_INFERRED'}
        self.snapshot_progress[stage] = progress
        self.deadline()
        current = load_chain(self.bindings, self.deadline)
        require(same_json(current, self.chain), 'selected-history:authority-changed')
        files = {}
        for path, pin in sorted(self.candidate['files'].items()):
            progress['phase'], progress['currentPath'] = 'runtime', path
            files[path] = read_file(Path(path), pin['bytes'], self.deadline, pin, retain=False,
                                    private=pin['uid'] == 1000)[1]
            progress['runtimeFilesCompleted'] += 1
            progress['runtimeBytesCompleted'] += pin['bytes']
        for path, pin in sorted(self.chain['source-set']['sources'].items()):
            progress['phase'], progress['currentPath'] = 'source', path
            files[path] = read_file(Path(path), pin['bytes'], self.deadline, pin, retain=False, private=True)[1]
            progress['sourceFilesCompleted'] += 1
        for path, pin in self.data_pins.items():
            progress['phase'], progress['currentPath'] = 'data', path
            files[path] = read_file(Path(path), pin['bytes'], self.deadline, pin, retain=False, private=True)[1]
            progress['dataFilesCompleted'] += 1
        links = {}
        for path, pin in self.candidate['aliases'].items():
            progress['phase'], progress['currentPath'] = 'alias', path
            self.deadline()
            entry = Path(path).lstat()
            require(stat.S_ISLNK(entry.st_mode) and stat.S_IMODE(entry.st_mode) == pin['mode']
                    and os.readlink(path) == pin['target'], 'selected-history:alias-target-mode')
            require(str(Path(path).resolve(strict=True)) == expected_alias_path(path, self.candidate['aliases']),
                    'selected-history:alias-resolved-path')
            if path.startswith('/home/nathaniel/'):
                require(entry.st_uid == entry.st_gid == 1000, 'selected-history:private-alias-owner')
            links[path] = {'target': pin['target'], 'metadata': metadata(entry)}
            progress['aliasesCompleted'] += 1
        identities = {'files': {path: found['metadata'] for path, found in files.items()}, 'aliases': links}
        require(self.identities is None or identities == self.identities, 'selected-history:source-identity-changed')
        if self.identities is None:
            self.identities = identities
        self.verify_modules()
        progress['phase'], progress['currentPath'] = 'record', None
        progress['readbacksComplete'] = True
        self.record('source.' + stage + '.json', {'stage': stage, 'runtimeFilesHashed': 1261,
            'runtimeBytesHashed': 96262681, 'files': files, 'aliases': links,
            'progressBeforeRecordAcknowledgment': dict(progress),
            'systemOwnerParity': 'UNPROVED_UNMAPPED_HOST_ROOT_NOT_TRANSLATED'})
        progress['recordAcknowledged'] = True

    def observation(self, stage):
        raw = observe()
        self.record('entry.raw.' + stage + '.json', raw)
        guard_observation(raw, self.chain, self.initial_mounts, self.readonly())
        if self.initial_mounts is None:
            self.initial_mounts = raw['mountinfo']
        erofs_probe(SOURCE / 'operation_entry.py')
        erofs_probe(AUTHORITY / 'config.json')

    def verify_initial_admission(self):
        require(self.consumed and not self.initial_done, 'selected-history:initial-entry-once')
        self.snapshot('initial')
        self.observation('preopen')
        self.deadline()
        self.initial_done = True

    def verify_before_tool(self):
        # FENCE:before-tool-freshness. Source/resource/owner/expiry checks repeat after prehash.
        require(self.initial_done and not self.before_tool_done, 'selected-history:before-tool-once')
        self.snapshot('before-tool')
        self.observation('before-tool')
        self.deadline()
        self.before_tool_done = True

    def final_source_readback(self):
        require(not self.source_final_attempted, 'selected-history:final-source-once')
        self.source_final_attempted = True
        self.snapshot('final')

    def final_mount_security_readback(self):
        require(not self.mount_final_attempted, 'selected-history:final-mount-once')
        self.mount_final_attempted = True
        self.observation('final')


def _run_bound_entry(bindings, issue, consume_identity):
    """Only run_operation's private closure provides the one-use state issuer."""
    started = time.monotonic_ns()
    store = RecordStore()
    boundary = chain = None
    primary = saved = None
    issues = []
    result = terminal_ack = output = None
    result_valid = False
    try:
        os.chdir(OUT)
        store.record('entry.intent.json', {'actualPID': os.getpid(), 'argc': len(sys.argv),
            'argvSHA256': hashlib.sha256(json.dumps(sys.argv).encode()).hexdigest(),
            'source': str(SOURCE / 'operation_entry.py'), 'retry': False})
        initial = observe()
        # Initial raw observations survive even if chain/namespace guards refuse.
        store.record('entry.raw.initial.json', initial)
        def budget():
            require(time.monotonic_ns() - started < 25000000000, 'selected-history:inner-deadline')
        chain = load_chain(bindings, budget)
        raw, found = read_file(CANDIDATE, MAX_METADATA, budget, private=True)
        require(found['sha256'] == CANDIDATE_SHA, 'selected-history:candidate-manifest-hash')
        candidate = decode_json(raw)
        require(len(candidate['files']) == 1261 and len(candidate['aliases']) == 51
                and sum(x['bytes'] for x in candidate['files'].values()) == 96262681,
                'selected-history:candidate-count-bytes')
        boundary = Boundary(bindings, chain, candidate, store, started, consume_identity)
        boundary.data_pins = {str(CANDIDATE): {'bytes': len(raw), 'sha256': CANDIDATE_SHA, 'mode': 0o600},
            str(SELECTION_PATH): {'bytes': 146, 'sha256': SELECTION_SHA, 'mode': 0o600},
            str(TOC_PATH): {'bytes': 706854, 'sha256': TOC_SHA, 'mode': 0o600}}
        guard_observation(initial, chain, None, boundary.readonly())
        boundary.initial_mounts = initial['mountinfo']
        source_bytes = {}
        for path, pin in chain['source-set']['sources'].items():
            source_bytes[path] = read_file(Path(path), pin['bytes'], boundary.deadline, pin, private=True)[0]
        require(sys.modules.get('operation_entry') is sys.modules.get(__name__)
                and __name__ == 'operation_entry' and __file__ == str(SOURCE / 'operation_entry.py'),
                'selected-history:entry-source-alias')
        store.record('entry.subject-import-intent.json', {'sourceHashes':
            {path: hashlib.sha256(value).hexdigest() for path, value in source_bytes.items()},
            'moduleOrder': list(MODULES), 'actualPID': os.getpid(), 'historyOracleApproval': None})
        for name in MODULES:
            require(name not in sys.modules, 'selected-history:module-already-loaded')
            module = types.ModuleType(name)
            module.__file__ = str(SOURCE / (name + '.py'))
            sys.modules[name] = module
            # Future subject definitions execute only verified bytes, at fixed namespace filenames.
            exec(compile(source_bytes[module.__file__], module.__file__, 'exec'), vars(module))
            boundary.modules[name] = module
        boundary.core, boundary.archive, boundary.capture, boundary.caller = (boundary.modules[name] for name in MODULES)
        boundary.verify_modules()
        boundary.selection = read_file(SELECTION_PATH, 146, boundary.deadline,
                                       boundary.data_pins[str(SELECTION_PATH)], private=True)[0]
        boundary.saved_toc = read_file(TOC_PATH, 706854, boundary.deadline,
                                       boundary.data_pins[str(TOC_PATH)], private=True)[0]
        issue(boundary)
        result = boundary.caller.capture_after_separate_root_admission(boundary)
        validate_result(result, boundary)
        result_valid = True
    except BaseException as error:
        primary, saved = error, error.__traceback__
    finally:
        if boundary is not None:
            if not boundary.source_final_attempted:
                attempt(issues, 'entry.final-source', boundary.final_source_readback)
            if not boundary.mount_final_attempted:
                attempt(issues, 'entry.final-mount-resource', boundary.final_mount_security_readback)
        else:
            attempt(issues, 'entry.final-source-not-admitted',
                    lambda: require(False, 'selected-history:final-source-not-admitted'))
            attempt(issues, 'entry.final-raw-mount-resource',
                    lambda: store.record('entry.raw.final.json', observe()))
        output = attempt(issues, 'entry.output-artifact-audit', output_audit)
        # FENCE:terminal-state. Raw0/assessment2 never hides cleanup or record failure.
        complete = (primary is None and not issues and result_valid
            and boundary is not None and boundary.source_final_attempted and boundary.mount_final_attempted
            and set(store.committed) == RECORD_NAMES - {'entry.terminal.json'}
            and output is not None and not any(name.endswith('.partial') for name in output['entries']))
        terminal = {'operationStatus': 'CAPTURED_UNASSESSED' if complete else 'FAILED',
            'managerExit': 0 if complete else 1, 'assessmentExit': 2 if complete else None,
            'accepted': False, 'history': 'UNASSESSED', 'productionOracleApproval': None,
            'primaryFailure': detail(primary) if primary is not None else None,
            'entryFinalizationIssues': issues, 'operationTerminal': boundary.operation_terminal if boundary else None,
            'outputArtifactAudit': output,
            'rawCaptureTerminal': boundary.raw_capture_terminal if boundary else None,
            'recordCallbackFailures': boundary.record_failures if boundary else {},
            'snapshotProgress': boundary.snapshot_progress if boundary else {},
            'rawToolReturncode': (boundary.raw_capture_terminal.get('returncode')
                if boundary is not None and type(boundary.raw_capture_terminal) is dict else None),
            'committedRecordAcknowledgmentsBeforeThisRecord': dict(store.committed),
            'terminalRecordAttempted': True, 'terminalRecordFailure': None, 'retry': False,
            'parentCustodyAndLockTerminal': 'ROOT_OUTER_REQUIRED_NOT_SELF_ATTESTED'}
        try:
            terminal_ack = store.record('entry.terminal.json', terminal)
        except BaseException as error:
            terminal['terminalRecordFailure'] = detail(error)
            terminal['operationStatus'], terminal['managerExit'] = 'FAILED', 1
            issues.append({'operation': 'entry.terminal-record', **detail(error)})
    propagate(primary, saved, issues, 'selected-history:entry-finalization', terminal=terminal)
    require(terminal['managerExit'] == 0 and terminal_ack is not None, 'selected-history:entry-incomplete')
    return {'terminal': terminal, 'terminalCommitAcknowledgment': terminal_ack,
            'managerExit': 0, 'assessmentExit': 2, 'history': 'UNASSESSED', 'accepted': False}


def private_entry_pair():
    """The issuer and registry remain closure-private; no JSON/global approval toggle exists."""
    issued = {}
    boundary_type = Boundary
    runner = _run_bound_entry

    def consume(boundary, caller):
        # FENCE:one-use-state. Exact object/function/process identity, consumed before archive open.
        state = issued.pop(id(boundary), None)
        require(state is not None and state[0] is boundary and type(boundary) is boundary_type
            and state[1] == os.getpid() and state[2] == os.environ.get('INVOCATION_ID')
            and state[3] is caller and caller is boundary.caller.capture_after_separate_root_admission
            and caller.__globals__ is vars(boundary.caller)
            and caller.__globals__['consume_entry_state'] is consume,
            'selected-history:entry-state-once')
        boundary.verify_modules()
        boundary.deadline()
        boundary.consumed = True

    def run(bindings):
        owned = []
        def issue(boundary):
            require(type(boundary) is boundary_type and not boundary.consumed and id(boundary) not in issued,
                    'selected-history:entry-state-issue')
            boundary.verify_modules()
            boundary.deadline()
            issued[id(boundary)] = (boundary, os.getpid(), boundary.chain['entry-receipt']['INVOCATION_ID'],
                                   boundary.caller.capture_after_separate_root_admission)
            owned.append(id(boundary))
        try:
            return runner(bindings, issue, consume)
        finally:
            for key in owned:
                issued.pop(key, None)
    return run, consume


run_operation, consume_entry_state = private_entry_pair()
del private_entry_pair
