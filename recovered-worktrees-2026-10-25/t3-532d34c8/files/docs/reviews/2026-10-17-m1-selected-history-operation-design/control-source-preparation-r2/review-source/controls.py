"""Held finite controls. No main, launcher, authority or operating entry."""
import hashlib
import json
import traceback
import types


def full_class(error):
    return type(error).__module__ + '.' + type(error).__qualname__


def frames(error):
    return [{'file': f.filename, 'line': f.lineno, 'function': f.name}
            for f in traceback.extract_tb(error.__traceback__)]


def describe(error):
    return dict(fullClass=full_class(error), message=str(error), frames=frames(error),
                traceback=''.join(traceback.format_exception(error)),
                cause=(dict(fullClass=full_class(error.__cause__), message=str(error.__cause__), frames=frames(error.__cause__))
                       if error.__cause__ is not None else None),
                context=(dict(fullClass=full_class(error.__context__), message=str(error.__context__), frames=frames(error.__context__))
                         if error.__context__ is not None else None),
                diagnostics=getattr(error, 'diagnostics', None),
                secondaryDiagnostics=getattr(error.__cause__, 'diagnostics', None))


def literal_assert(value, label):
    if not value:
        raise AssertionError(label)


def dispatch(f, operation):
    m = f.module
    if operation == 'invalid-utf8':
        return m.decode_json(b'"\xff"')  # FRAME:invalid-utf8
    if operation == 'extra-key':
        return m.exact_keys({'x': 1, 'extra': 2}, ('x',), 'supplied:exact-key')  # FRAME:extra-key
    if operation == 'binding-type':
        return m.load_chain({}, lambda: None)  # FRAME:binding-type
    if operation.startswith('chain-'):
        return m.load_chain(f.bindings, lambda: None)  # FRAME:chain
    if operation.startswith('read-'):
        expected = dict(bytes=8, mode=0o600, sha256=hashlib.sha256(b'M1FD0001').hexdigest())
        if operation == 'read-hash':
            expected['sha256'] = '0' * 64
        return m.read_file(f.path('/m1/test/input.bin'), 8, lambda: None, expected, private=True)  # FRAME:read
    if operation.startswith('record-'):
        f.store = m.RecordStore()
        return f.store.record('entry.intent.json', {'tier': 'SUPPLIED_WRITER_FIXTURE_ONLY'})  # FRAME:record
    if operation.startswith('raw-'):
        raw, chain = f.supplied_raw()
        if operation == 'raw-uid': raw['uid_map'] = '0 1000 1\n'
        if operation == 'raw-resource': raw['resource.memory.max'] = '1073741824'
        if operation == 'raw-security': raw['status'] = raw['status'].replace('Seccomp:\t2', 'Seccomp:\t0')
        if operation == 'raw-env': f.os.environ['UNREVIEWED'] = 'SUPPLIED_ONLY'
        if operation == 'raw-named-ro':
            raw['mountinfo'] = ''.join(line for line in raw['mountinfo'].splitlines(True)
                                       if ' /m1/test/input.bin ' not in line)
        if operation == 'raw-rw':
            raw['mountinfo'] = raw['mountinfo'].replace('/proc ro -', '/proc rw -')
        return m.guard_observation(raw, chain, None, {'/m1/test/input.bin'})  # FRAME:raw
    if operation == 'alias-cycle':
        return m.expected_alias_path('/a', {'/a': {'target': '/b'}, '/b': {'target': '/a'}})  # FRAME:alias
    if operation == 'erofs':
        return m.erofs_probe('/m1/test/erofs-probe')  # FRAME:erofs
    if operation == 'deadline':
        boundary = m.Boundary(None, {'grant': {'notBeforeEpochNS': 0, 'expiresEpochNS': 1}},
                              {}, None, 0, None)
        return boundary.deadline()  # FRAME:deadline
    if operation == 'classifier':
        result, boundary = f.classifier_input()
        result['assessment']['accepted'] = True
        return m.validate_result(result, boundary)  # FRAME:classifier
    if operation == 'output-extra':
        return m.output_audit()  # FRAME:output
    if operation == 'unissued':
        return m.consume_entry_state(object(), None)  # FRAME:unissued
    if operation == 'baseline':
        literal_assert(m.decode_json(b'{"a":1}') == {'a': 1}, 'baseline:decoder')
        literal_assert(m.same_json({'a': 1}, {'a': 1}) and not m.same_json(True, 1), 'baseline:types')
        m.exact_keys({'a': 1}, ('a',), 'supplied:exact-key')
        raw, evidence = m.read_file(f.path('/m1/test/input.bin'), 8, lambda: None,
            dict(bytes=8, mode=0o600, sha256=hashlib.sha256(b'M1FD0001').hexdigest()), private=True)
        literal_assert(raw == b'M1FD0001' and evidence['bytes'] == 8, 'baseline:read')
        chain = m.load_chain(f.bindings, lambda: None)
        literal_assert(chain['request']['historyOracleApproval'] is None, 'baseline:chain')
        store = m.RecordStore()
        ack = store.record('entry.intent.json', {'tier': 'SUPPLIED_WRITER_FIXTURE_ONLY'})
        literal_assert(store.committed == {'entry.intent.json': ack}
            and ack['writeFsyncCloseLinkDirectoryFsyncCloseReturned'] is True, 'baseline:writer-ack')
        raw, chain = f.supplied_raw()
        m.guard_observation(raw, chain, None, {'/m1/test/input.bin'})
        literal_assert(m.expected_alias_path('/a/x', {'/a': {'target': '/b'}}) == '/b/x', 'baseline:alias')
        m.erofs_probe('/m1/test/erofs-probe')
        m.Boundary(None, {'grant': {'notBeforeEpochNS': 0, 'expiresEpochNS': 2000000000}},
                   {}, None, 0, None).deadline()
        result, boundary = f.classifier_input()
        m.validate_result(result, boundary)
        audited = m.output_audit()
        literal_assert(audited['kernelQuota'] is False and audited['entries'] ==
                       {'entry.intent.json': (f.records / 'entry.intent.json').stat().st_size}, 'baseline:audit')
        return dict(decoder=True, types=True, exactKeys=True, realRead=True, syntheticChain=True,
                    realWriterAck=True, suppliedRawGuard=True, aliasResolver=True,
                    suppliedEROFS=True, suppliedDeadline=True, classifier=True, outputAudit=True)
    raise AssertionError('unselected-operation')


def configure(f, operation):
    if operation == 'baseline' or operation.startswith('chain-'):
        change = None
        if operation == 'chain-type':
            def change(name, value):
                if name == 'request': value['limits']['toolCalls'] = True
        elif operation == 'chain-hash':
            change = 'whitespace-after-pins'
        elif operation == 'chain-frozen':
            def change(name, value):
                if name == 'source-set': value['sources']['/m1/source/history_core.py']['sha256'] = 'c' * 64
        elif operation == 'chain-pid':
            def change(name, value):
                if name == 'entry-receipt': value['innerPID'] = 4243
        f.make_chain(change)
    if operation == 'read-primary-close':
        from supplied_adapter import SuppliedReadError
        f.expected_primary = SuppliedReadError('supplied-read-primary')
        f.os.read_error = f.expected_primary
        f.os.close_error = True
    if operation == 'read-close': f.os.close_error = True
    if operation == 'record-fsync': f.os.file_fsync_error = True
    if operation == 'record-dirclose': f.os.directory_close_error = True
    if operation == 'erofs': f.os.probe_errno = 13
    if operation == 'output-extra': f.create(f.records / 'extra.bin', b'EXTRA001')
    f.save_inputs()


def verify_invariants(f, operation, error):
    if operation == 'read-primary-close':
        literal_assert(error is f.expected_primary, 'primary:object-replaced')
        literal_assert(type(error.__cause__) is f.module.EntryFinalizationError
            and str(error.__cause__) == 'selected-history:read-finalization', 'primary:cleanup-cause')
        literal_assert(error.__cause__.original_primary_cause is None
            and error.__cause__.original_primary_context is None, 'primary:original-chain')
    if operation in ('read-primary-close', 'read-close'):
        literal_assert(f.os.operations.count('close.file') == 1 and not f.os.fds, 'read:close-not-once')
    if operation.startswith('record-'):
        wanted = ['open.directory', 'open.file', 'write', 'fsync.file', 'close.file']
        if operation == 'record-dirclose': wanted += ['link', 'unlink.partial']
        wanted += ['fsync.directory', 'close.directory']
        literal_assert(f.os.operations == wanted, 'record:cleanup-order')
        literal_assert(f.store.committed == {} and not f.os.fds, 'record:false-ack-or-fd-leak')
        literal_assert((f.records / 'entry.intent.json.partial').exists() == (operation == 'record-fsync'),
                       'record:partial-state')


def exercise(f, spec):
    try:
        value = dispatch(f, spec['operation'])  # FRAME:exercise-call
    except BaseException as error:
        if type(spec.get('intactClass')) is not str:
            raise
        wanted_class = spec['intactClass'].replace('{module}', f.module.__name__)
        if full_class(error) != wanted_class or str(error) != spec['intactMessage']:
            raise
        verify_invariants(f, spec['operation'], error)
        if spec['kind'] == 'fault':
            raise AssertionError('fault-retained-refusal:' + spec['id']) from error
        return dict(status='REFUSED', error=describe(error), value=None)
    if spec['kind'] in ('refusal', 'fault'):
        raise AssertionError(spec['missingRefusal'])  # ORIGIN:missing-refusal
    return dict(status=spec['status'], error=None, value=value)


def source_variant(original, spec):
    mutation = spec.get('mutation')
    if mutation is None: return original
    if mutation['kind'] == 'harmless': return original + b'\n# Supplied harmless annotation only.\n'
    old, new = mutation['old'], mutation['new']
    text = original.decode('utf-8')
    literal_assert(text.count(old) == 1, 'mutation:anchor-not-unique:' + spec['id'])
    literal_assert(old.count('\n') == new.count('\n'), 'mutation:line-count:' + spec['id'])
    return text.replace(old, new, 1).encode('utf-8')


def run_controls(source_bytes, scratch, case_map, announce):
    """Future ROOT dispatch must authorize this pure call; no authority is made here."""
    from supplied_adapter import ENTRY_SHA, TIER, Fixture, construct, release, frozen_source_readback
    literal_assert(hashlib.sha256(source_bytes).hexdigest() == ENTRY_SHA, 'source:original-entry-hash')
    literal_assert(case_map['tier'] == TIER and case_map['sourceSHA256'] == ENTRY_SHA, 'cases:source-binding')
    source_identity = frozen_source_readback()
    rows, restoration = [], []
    for spec in case_map['cases']:
        announce(dict(event='CONTROL_ENTRY', tier=TIER, case=spec['id'], operatingAuthority=False))
        f = Fixture(scratch, spec['id'])
        module = None
        primary = None
        try:
            variant = source_variant(source_bytes, spec)
            module = construct(variant, f, spec['id'], announce)
            configure(f, spec['operation'])
            try:
                outcome = exercise(f, spec)  # FRAME:run-exercise
            except AssertionError as error:
                if spec['kind'] != 'fault' or type(error) is not AssertionError or str(error) != spec['missingRefusal']:
                    raise
                outcome = dict(status='KILLED', error=describe(error), value=None)
            row = dict(id=spec['id'], operation=spec['operation'], module=module.__name__,
                       sourceSHA256=hashlib.sha256(variant).hexdigest(), **outcome)
            rows.append(row)
        except BaseException as error:
            primary = error
            raise
        finally:
            if module is not None:
                try:
                    restored = release(f, module)
                    literal_assert(hashlib.sha256(source_bytes).hexdigest() == ENTRY_SHA, 'source:final-entry-hash')
                    literal_assert(frozen_source_readback() == source_identity, 'source:final-entry-bytes-mode-identity')
                    restoration.append(dict(id=spec['id'], **restored))
                except BaseException as cleanup:
                    if primary is not None:
                        primary.add_note('definition-control finalization failed: ' + full_class(cleanup) + ':' + str(cleanup))
                        raise primary.with_traceback(primary.__traceback__) from cleanup
                    raise
    return dict(tier=TIER, sourceSHA256=ENTRY_SHA, rows=rows, restoration=restoration,
                actualDefinitionConstructions=len(rows), realToolCalls=0, kernelSignals=0,
                history='UNASSESSED', productionOracleApproval=None, fullEntryInvoked=False)
