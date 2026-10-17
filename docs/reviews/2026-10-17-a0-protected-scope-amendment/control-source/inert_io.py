"""Module-local literal-path I/O and parser facades. No global monkeypatches."""
import builtins
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
from types import SimpleNamespace

from inert_fixture import PID, INV, RECORD, ROOT, check


class Ownership:
    def __init__(self):
        self.files = []
        self.raw = {}
        self.events = []

    def file(self, stream, label):
        self.files.append((stream, label))
        self.events.append({'kind': 'file', 'fd': stream.fileno(), 'label': label})
        return stream

    def opened(self, fd, label):
        check(fd not in self.raw, 'io-raw-fd-already-owned')
        self.raw[fd] = label
        self.events.append({'kind': 'raw-open', 'fd': fd, 'label': label})
        return fd

    def fdopen(self, fd, *args, **kwargs):
        check(fd in self.raw, 'io-fdopen-unowned')
        stream = os.fdopen(fd, *args, **kwargs)
        label = self.raw.pop(fd)
        return self.file(stream, label)

    def close(self, fd):
        check(fd in self.raw, 'io-close-unowned')
        os.close(fd)
        self.raw.pop(fd)

    def owns(self, fd):
        return fd in self.raw or any(not f.closed and f.fileno() == fd for f, _ in self.files)

    def cleanup(self):
        errors = []
        for stream, label in reversed(self.files):
            try:
                if not stream.closed:
                    stream.close()
            except BaseException as error:
                errors.append({'phase': 'owned-file-close', 'label': label,
                               'type': type(error).__name__, 'message': str(error)})
        for fd, label in list(self.raw.items()):
            try:
                os.close(fd)
                self.raw.pop(fd)
            except BaseException as error:
                errors.append({'phase': 'owned-raw-close', 'label': label,
                               'type': type(error).__name__, 'message': str(error)})
        if self.raw or any(not f.closed for f, _ in self.files):
            errors.append({'phase': 'owned-fd-survivor'})
        return errors


class Paths:
    def __init__(self, config, source_root, runtime, record, system_files, ownership):
        self.config = config
        self.source_root = source_root
        self.runtime = runtime
        self.owner = ownership
        self.alias = {ROOT + '/' + n: source_root / n for n in
                      ('catalogue-admission.json', 'catalogue-bindings.json',
                       'source-review.md', 'operation-review.md')}
        self.alias.update({ROOT + '/runtime/' + n: runtime / n for n in config['runtime']})
        self.alias[ROOT + '/scope-amendment-record.json'] = record
        self.alias.update(system_files)
        self.dirs = {ROOT: source_root, ROOT + '/runtime': runtime}
        self.ro = {name: Path(name) for name in config['readOnly']}
        self.absent = {name: source_root.parent / 'absent' / str(i) for i, name in enumerate(
            ('/nonexistent', '/nonexistent/' + config['unit'] + '.pgpass',
             '/nonexistent/' + config['unit'] + '.pg_service.conf'))}

    def physical(self, value, write=False):
        logical = str(value)
        check(logical.startswith('/') and '..' not in PurePosixPath(logical).parts,
              'io-logical-path-shape')
        if logical in self.alias:
            check(not write, 'io-authority-source-write-forbidden')
            return self.alias[logical]
        if logical in self.dirs:
            check(not write, 'io-root-directory-write-forbidden')
            return self.dirs[logical]
        if logical in self.absent:
            check(not write, 'io-absence-write-forbidden')
            return self.absent[logical]
        journal = ROOT + '/catalogue-attempt'
        if logical == journal or logical.startswith(journal + '/'):
            return self.source_root / str(PurePosixPath(logical).relative_to(ROOT))
        if logical in self.ro:
            check(not write, 'io-approved-ro-write-forbidden')
            return self.ro[logical]
        raise AssertionError('io-path-not-allowlisted:' + logical)

    def open(self, value, mode='r', *args, **kwargs):
        check(type(mode) is str, 'io-open-mode')
        physical = self.physical(value, any(x in mode for x in 'wax+'))
        return self.owner.file(builtins.open(physical, mode, *args, **kwargs), str(value))

    def path_class(self):
        mapper = self
        class LogicalPath:
            def __init__(self, value):
                self.logical = PurePosixPath(str(value))
            def __str__(self): return str(self.logical)
            def __fspath__(self): return str(mapper.physical(self))
            def __truediv__(self, item): return LogicalPath(self.logical / str(item))
            def __eq__(self, other): return str(self) == str(other)
            def __hash__(self): return hash(str(self))
            @property
            def parent(self): return LogicalPath(self.logical.parent)
            @property
            def name(self): return self.logical.name
            def with_name(self, value): return LogicalPath(self.logical.with_name(value))
            def resolve(self):
                physical = mapper.physical(self)
                check(physical.absolute() == physical.resolve(), 'io-resolve-symlink')
                return LogicalPath(self.logical)
            def lstat(self): return mapper.physical(self).lstat()
            def stat(self): return mapper.physical(self).stat()
            def is_file(self): return mapper.physical(self).is_file()
            def is_dir(self): return mapper.physical(self).is_dir()
            def is_symlink(self): return mapper.physical(self).is_symlink()
            def mkdir(self, mode=0o777): return mapper.physical(self, True).mkdir(mode=mode)
            def open(self, mode='r', *args, **kwargs): return mapper.open(self, mode, *args, **kwargs)
            def read_bytes(self):
                with mapper.open(self, 'rb') as stream:
                    return stream.read()
            def read_text(self, encoding=None):
                with mapper.open(self, 'r', encoding=encoding) as stream:
                    return stream.read()
        return LogicalPath


class JsonFacade:
    JSONDecoder = json.JSONDecoder
    dumps = staticmethod(json.dumps)

    def __init__(self, case, bad_record_sha):
        self.case = case
        self.bad_sha = bad_record_sha
        self.events = []

    def loads(self, raw, *args, **kwargs):
        result = json.loads(raw, *args, **kwargs)
        encoded = raw.encode('utf-8') if type(raw) is str else raw
        if type(encoded) is not bytes or len(encoded) != 17760:
            return result
        digest = hashlib.sha256(encoded).hexdigest()
        if digest not in (RECORD, self.bad_sha):
            return result
        check(type(result) is dict and result.get('schema') ==
              'OPENPLAN_A0_PROTECTED_SCOPE_ONE_ALLOCATION_AMENDMENT_V1', 'json-record-model-shape')
        event = {'rawSHA256': digest, 'actualParserDelegatedFirst': True,
                 'counterfactual': None}
        self.events.append(event)
        if self.case['id'] == 'T2' and digest == self.bad_sha:
            raise AssertionError('scope-record-unhashed-decode')
        if digest == RECORD and self.case['record'] == 'version-bool':
            result['version'] = True
            event['counterfactual'] = 'version-int-to-bool'
        elif digest == RECORD and self.case['record'] == 'event-true':
            result['claimLimits']['eventAttribution'] = True
            event['counterfactual'] = 'event-false-to-true'
        return result


def os_facade(paths, owner, surface):
    def opened(path, flags, mode=0o777):
        write = bool(flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND))
        physical = paths.physical(path, write)
        return owner.opened(os.open(physical, flags, mode), str(path))
    def read(fd, size):
        check(owner.owns(fd), 'io-read-unowned')
        return os.read(fd, size)
    def write(fd, data):
        check(owner.owns(fd), 'io-write-unowned')
        return surface.write(fd, data)
    names = ('O_RDONLY', 'O_DIRECTORY', 'O_NOFOLLOW', 'O_WRONLY', 'O_CREAT', 'O_EXCL')
    values = {name: getattr(os, name) for name in names}
    values.update(open=opened, close=owner.close, fdopen=owner.fdopen, fstat=os.fstat,
                  fsync=os.fsync, fchmod=os.fchmod, set_blocking=os.set_blocking,
                  read=read, write=write, getpid=lambda: PID, getuid=os.getuid,
                  umask=os.umask, environ={'INVOCATION_ID': INV},
                  path=SimpleNamespace(lexists=lambda p: os.path.lexists(paths.physical(p))))
    return SimpleNamespace(**values)
