"""Held source-control support. A future ROOT entry owns provenance and invocation."""
import copy
import hashlib
import json
from pathlib import Path
import stat
import sys
import traceback
import types

from m1_harness_finalization import finish_owned, remove_owned_module

TIER = 'SUPPLIED_HARNESS_AND_OWNED_REAL_FDS_ONLY'
SOURCE_ROOT = '/home/nathaniel/.local/state/openplan/m1-selected-history-operation-design-20261017/harness-amendment-source-r1/'
SOURCE_NAMES = ('strict_reader.py','reader_controls.py','supplied_adapter.py','controls.py',
    'm1_harness_finalization.py','m1_harness_control_support.py','m1_harness_reader_sensitivity.py','m1_harness_cleanup_controls.py')
R3_SOURCE = '/home/nathaniel/.local/state/openplan/m1-selected-history-operation-design-20261017/r3-gap-source/source-preparation-r1/m1_gap_reader.py'


def require(value, message):
    if not value:
        raise AssertionError(message)


def frames(error):
    result, tb = [], error.__traceback__
    while tb is not None:
        result.append(dict(file=tb.tb_frame.f_code.co_filename, line=tb.tb_lineno, function=tb.tb_frame.f_code.co_name))
        tb = tb.tb_next
    return result


def typed_equal(left, right):
    if type(left) is not type(right):
        return False
    if type(left) is dict:
        return set(left) == set(right) and all(typed_equal(left[k], right[k]) for k in left)
    if type(left) in (list, tuple):
        return len(left) == len(right) and all(typed_equal(a, b) for a, b in zip(left, right))
    return left == right


def error_view(error):
    return dict(fullClass=type(error).__module__ + '.' + type(error).__qualname__, message=str(error),
        frames=frames(error), traceback=''.join(traceback.format_exception(error)))


def exact_error(error, spec):
    value = error_view(error)
    for key in ('fullClass', 'message', 'frames'):
        require(typed_equal(value[key], spec[key]), 'sensitivity:unexpected-' + key)
    require(value['traceback'].startswith(spec['tracePrefix']) and value['traceback'].endswith(spec['traceSuffix']),
            'sensitivity:unexpected-trace-framing')
    require(type(spec['emptyChain']) is bool,'sensitivity:chain-spec-type')
    if spec['emptyChain']:
        require(error.__cause__ is None and error.__context__ is None, 'sensitivity:unexpected-chain')
    return value


def load(raw, name, announce, owned):
    require(name not in sys.modules, 'sensitivity:module-collision')
    module = types.ModuleType(name)
    module.__file__ = '/m1-harness-sensitivity/' + name + '.py'
    announce(dict(event='BEFORE_HARNESS_DEFINITION', name=name, tier=TIER,
        sha256=hashlib.sha256(raw).hexdigest(), operatingAuthority=False))
    sys.modules[name] = module
    owned.append((name, module))
    exec(compile(raw, module.__file__, 'exec'), vars(module))
    return module


def actual_functions(module, names):
    require(type(module) is types.ModuleType and sys.modules.get(module.__name__) is module,
            'sensitivity:module-identity')
    for name in names:
        value = getattr(module, name)
        require(type(value) is types.FunctionType and value.__globals__ is vars(module),
                'sensitivity:detached-function-globals')


def expect_refusal(call, error_type, message, missing, spec):
    try:
        call()  # FRAME:refusal-call
    except error_type as error:
        if type(error) is not error_type or str(error) != message:
            raise
        return exact_error(error, spec)
    raise AssertionError(missing)  # ORIGIN:missing-refusal


def kill(call, message, spec):
    try:
        call()  # FRAME:kill-call
    except AssertionError as error:
        if type(error) is not AssertionError or str(error) != message:
            raise
        return exact_error(error, spec)
    raise AssertionError('sensitivity:omission-did-not-reach-oracle')


def mutate(raw, old, new):
    require(raw.count(old) == 1 and old.count(b'\n') == new.count(b'\n'), 'sensitivity:mutation-anchor')
    return raw.replace(old, new, 1)


def validate_refs(refs):
    expected = {SOURCE_ROOT + name for name in SOURCE_NAMES} | {R3_SOURCE}
    require(type(refs) is list and len(refs) == len(expected)
        and all(type(ref) is dict for ref in refs) and {ref.get('path') for ref in refs} == expected,
        'sensitivity:fixed-source-reference-set')
    for ref in refs:
        require(type(ref.get('bytes')) is int and ref['bytes'] > 0 and type(ref.get('sha256')) is str
            and len(ref['sha256']) == 64 and set(ref['sha256']) <= set('0123456789abcdef')
            and type(ref.get('mode')) is int and ref['mode'] == 0o600
            and type(ref.get('uid')) is int and type(ref.get('gid')) is int
            and ref['uid'] == ref['gid'] == 1000, 'sensitivity:source-reference-fields')


def bind_buffer(raw, filename, refs):
    path = R3_SOURCE if filename == 'm1_gap_reader.py' else SOURCE_ROOT + filename
    ref = next(item for item in refs if item['path'] == path)
    require(type(raw) is bytes and len(raw) == ref['bytes']
        and hashlib.sha256(raw).hexdigest() == ref['sha256'], 'sensitivity:source-buffer-binding')


def source_readback(ref):
    path = Path(ref['path'])
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode) and not path.is_symlink()
        and path.resolve(strict=True) == path and stat.S_IMODE(before.st_mode) == ref['mode']
        and before.st_uid == ref['uid'] and before.st_gid == ref['gid'], 'sensitivity:source-metadata')
    raw = path.read_bytes()
    after = path.lstat()
    same = lambda s:(s.st_dev,s.st_ino,s.st_mode,s.st_size,s.st_uid,s.st_gid,s.st_mtime_ns,s.st_ctime_ns)
    require(same(before) == same(after) and len(raw) == ref['bytes']
        and hashlib.sha256(raw).hexdigest() == ref['sha256'], 'sensitivity:source-readback')


def restore(primary, saved, owned, refs, extra=()):
    actions = list(extra)
    for name, module in reversed(owned):
        actions.append(('sensitivity.module:' + name, lambda n=name, m=module:
            remove_owned_module(n, m, AssertionError('sensitivity:foreign-module-during-restoration'))))
    for ref in refs:
        actions.append(('sensitivity.source:' + ref['path'], lambda r=ref: source_readback(r)))
    finish_owned(primary, saved, actions)


def observation(announce, label):
    announce(dict(event='BEFORE_HARNESS_OBSERVATION',id=label,operatingAuthority=False))


def positive(label, status, call, announce):
    observation(announce,label)
    value = call()
    return dict(id=label, status=status, value=value, error=None)


def report_digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()


def unchanged_report(value, expected):
    require(report_digest(value) == expected, 'sensitivity:input-report-changed')


def source_buffers_unchanged(actual, before):
    require(set(actual) == set(before) and all(type(actual[k]) is bytes and actual[k] == before[k] for k in before),
            'sensitivity:source-buffer-changed')


def check_rows(rows, specs, expected_ids):
    require(type(rows) is list and [row['id'] for row in rows] == list(expected_ids), 'sensitivity:row-population')
    for row in rows:
        spec = specs[row['id']]
        require(type(row) is dict and set(row) == {'id','status','value','error'}, 'sensitivity:row-shape')
        require(type(row['status']) is str and row['status'] == spec['status']
            and typed_equal(row['value'], spec['value']), 'sensitivity:row-value-or-status')
        if 'fullClass' not in spec:
            require(row['error'] is None, 'sensitivity:unexpected-row-error')
        else:
            value = row['error']
            require(type(value) is dict and set(value) == {'fullClass','message','frames','traceback'},
                    'sensitivity:row-error-shape')
            for key in ('fullClass','message','frames'):
                require(typed_equal(value[key],spec[key]),'sensitivity:row-error:' + key)
            require(type(value['traceback']) is str and value['traceback'].startswith(spec['tracePrefix'])
                and value['traceback'].endswith(spec['traceSuffix']),'sensitivity:row-trace')
