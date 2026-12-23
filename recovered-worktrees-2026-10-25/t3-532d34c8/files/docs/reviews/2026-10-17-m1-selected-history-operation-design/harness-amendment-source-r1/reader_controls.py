"""Eight reader calls over one future actual report; no subject reconstruction."""
import copy
import hashlib
import types
import sys
import traceback

MESSAGE_ANCHOR = "        require(actual['message'] == expected['message'], 'definition-report:message:' + name)  # FENCE:message"


def load_reader(raw, name, announce):
    if name in sys.modules:
        raise AssertionError('reader:module-collision')
    module = types.ModuleType(name)
    module.__file__ = '/m1-supplied-reader/' + name + '.py'
    announce(dict(event='BEFORE_READER_DEFINITION', module=name, sourceSHA256=hashlib.sha256(raw).hexdigest()))
    sys.modules[name] = module
    try:
        exec(compile(raw, module.__file__, 'exec'), vars(module))
        if any(type(getattr(module, n)) is not types.FunctionType or getattr(module, n).__globals__ is not vars(module) for n in ('read', 'require', 'same', '_typed_same', '_exact_tree')):
            raise AssertionError('reader:detached-function-globals')
        return module
    except BaseException as error:
        finish_owned(error, error.__traceback__, [('reader.load.module:' + name,
            lambda: remove_owned_module(name, module, AssertionError('reader:module-replaced-before-restoration')))])
        raise


def checked_refusal(module, report, case_map, reason):
    try:
        module.read(report, case_map)  # FRAME:reader-call
    except module.ReportRefusal as error:
        if type(error) is not module.ReportRefusal or str(error) != reason:
            raise
        return dict(fullClass=type(error).__module__ + '.' + type(error).__qualname__,
                    message=str(error), frames=[dict(file=f.filename, line=f.lineno, function=f.name)
                    for f in traceback.extract_tb(error.__traceback__)],
                    traceback=''.join(traceback.format_exception(error)))
    raise AssertionError('reader-missing-message-refusal')  # ORIGIN:reader-missing-message-refusal


def run_reader_controls(report, case_map, raw, read_map, announce):
    rows, owned, primary, saved_tb = [], [], None, None
    before = hashlib.sha256(raw).hexdigest()
    try:
        reader = load_reader(raw, 'm1_definition_reader_intact', announce)
        owned.append(('m1_definition_reader_intact', reader))
        selected = next(w['id'] for w in case_map['cases'] if w['kind'] == 'refusal')
        index = next(i for i, w in enumerate(case_map['cases']) if w['id'] == selected)
        harmless = copy.deepcopy(report)
        harmless = {key: harmless[key] for key in reversed(tuple(harmless))}
        rows.append(dict(id='reader-harmless-first', status='SURVIVED', value=reader.read(harmless, case_map), error=None))
        rows.append(dict(id='reader-baseline', status='PASS', value=reader.read(report, case_map), error=None))
        for label, field, reason in (
            ('wrong-message', 'message', 'definition-report:message:'),
            ('wrong-origin', 'frames', 'definition-report:frames:'),
            ('wrong-suffix', 'traceback', 'definition-report:trace-suffix:'),
            ('wrong-class', 'fullClass', 'definition-report:class:')):
            changed = copy.deepcopy(report)
            error = changed['rows'][index]['error']
            if field == 'frames': error[field][-1]['line'] += 1
            elif field == 'traceback': error[field] += 'wrong-refusal-suffix\n'
            elif field == 'fullClass': error[field] = 'builtins.RuntimeError'
            else: error[field] += ':wrong-refusal-suffix'
            found = checked_refusal(reader, changed, case_map, reason + selected)
            rows.append(dict(id=label, status='REFUSED', value=None, error=found))
        text = raw.decode('utf-8')
        if text.count(MESSAGE_ANCHOR) != 1:
            raise AssertionError('reader:message-anchor-not-unique')
        mutant = text.replace(MESSAGE_ANCHOR, '        pass  # Omitted exact structured-message fence only.', 1).encode()
        bypass = load_reader(mutant, 'm1_definition_reader_message_omission', announce)
        owned.append(('m1_definition_reader_message_omission', bypass))
        changed = copy.deepcopy(report)
        changed['rows'][index]['error']['message'] += ':wrong-refusal-suffix'
        try:
            checked_refusal(bypass, changed, case_map, 'definition-report:message:' + selected)  # FRAME:reader-bypass-call
        except AssertionError as error:
            if type(error) is not AssertionError or str(error) != 'reader-missing-message-refusal':
                raise
            rows.append(dict(id='reader-message-omission', status='KILLED', value=None,
                error=dict(fullClass='builtins.AssertionError', message=str(error),
                    frames=[dict(file=f.filename, line=f.lineno, function=f.name)
                            for f in traceback.extract_tb(error.__traceback__)],
                    traceback=''.join(traceback.format_exception(error)))))
        restored = load_reader(raw, 'm1_definition_reader_restored', announce)
        owned.append(('m1_definition_reader_restored', restored))
        rows.append(dict(id='reader-restored', status='RESTORED', value=restored.read(report, case_map), error=None))
        check_reader_outcomes(reader, rows, read_map)












        return dict(rows=rows, calls=8, strictReaderDefinitions=3, sameSubjectReport=True,
                    strictReaderSHA256=before, readerSourceRestored=True)
    except BaseException as error:
        primary, saved_tb = error, error.__traceback__
        raise
    finally:
        actions = []
        for name, module in reversed(owned):
            actions.append(('reader.module:' + name, lambda n=name, m=module:
                remove_owned_module(n, m, AssertionError('reader:module-replaced-before-restoration'))))
        actions.append(('reader.source', lambda: _reader_source_check(raw, before)))
        finish_owned(primary, saved_tb, actions)


def check_reader_outcomes(reader, rows, read_map):
    if len(rows) != len(read_map['cases']):
        raise AssertionError('reader-outcome:count')
    for row, expected in zip(rows, read_map['cases']):
        if row['id'] != expected['id'] or row['status'] != expected['status'] or not reader.same(row['value'], expected['value']):
            raise AssertionError('reader-outcome:identity')
        found, wanted = row['error'], expected['error']
        if wanted is None:
            if found is not None: raise AssertionError('reader-outcome:unexpected-error')
            continue
        if any(not reader.same(found[k], wanted[k]) for k in ('fullClass', 'message', 'frames')):
            raise AssertionError('reader-outcome:class-message-frames')
        if not found['traceback'].startswith(wanted['tracePrefix']) or not found['traceback'].endswith(wanted['traceSuffix']):
            raise AssertionError('reader-outcome:trace-framing')


def _reader_source_check(raw, before):
    if hashlib.sha256(raw).hexdigest() != before:
        raise AssertionError('reader:source-not-restored')


from m1_harness_finalization import finish_owned, remove_owned_module
