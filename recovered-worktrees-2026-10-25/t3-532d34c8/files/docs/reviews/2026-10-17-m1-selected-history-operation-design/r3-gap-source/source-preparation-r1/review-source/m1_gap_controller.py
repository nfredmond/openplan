"""Held 30-case controller. No CLI, operating entry, authority or runner."""
import copy
import hashlib
import json
from pathlib import Path
import stat
import traceback

import m1_gap_support as support
import m1_gap_reader as reader

HERE = Path('/home/nathaniel/.local/state/openplan/m1-selected-history-operation-design-20261017/r3-gap-source/source-preparation-r1')
MAP_SHA = '7d0660e10d277f0c634bf5c471fc56376d1e1ddb8703f8821bb6585c18730c4b'
ANCHOR_SHA = 'ba6b4b1f36f921a3e93d2f94ee6cbc18757791757525f97ab92202f307ac05f9'


def frames(error):
    found, cursor = [], error.__traceback__
    while cursor is not None:
        code = cursor.tb_frame.f_code
        found.append(dict(file=code.co_filename, function=code.co_name, line=cursor.tb_lineno))
        cursor = cursor.tb_next
    return found


def error_view(error, seen=()):
    if error is None:
        return None
    support.require(id(error) not in seen and len(seen) < 8, 'gap:unreviewed-exception-cycle')
    seen = seen + (id(error),)
    result = dict(fullClass=type(error).__module__ + '.' + type(error).__qualname__, message=str(error),
        frames=frames(error), rawTraceback=''.join(traceback.format_exception(error)),
        suppressContext=error.__suppress_context__, cause=error_view(error.__cause__, seen),
        context=error_view(error.__context__, seen))
    if hasattr(error, 'diagnostics'):
        result['diagnostics'] = copy.deepcopy(error.diagnostics)
    if hasattr(error, 'original_primary_cause'):
        result['originalPrimaryCause'] = error_view(error.original_primary_cause, seen)
        result['originalPrimaryContext'] = error_view(error.original_primary_context, seen)
    return result


def exercise(model):
    """These seven independently literal assertions are the only intended kills."""
    value = model.execute()  # FRAME:exercise-subject
    case = model.case
    if case == 'M05-globals-omission':
        raise AssertionError('gap:module-globals-missing-refusal')  # ORACLE:M05
    if case == 'F06-state-omission':
        raise AssertionError('gap:state-missing-refusal')  # ORACLE:F06
    if case == 'S05-identity-omission':
        raise AssertionError('gap:snapshot-identity-missing-refusal')  # ORACLE:S05
    if case == 'S06-ack-omission' and model.boundary.snapshot_progress['initial']['recordAcknowledged'] is not True:
        raise AssertionError('gap:snapshot-ack-not-recorded')  # ORACLE:S06
    if case == 'T03-result-omission':
        raise AssertionError('gap:terminal-result-missing-refusal')  # ORACLE:T03
    if case == 'T05-partial-omission':
        raise AssertionError('gap:terminal-partial-missing-refusal')  # ORACLE:T05
    if case == 'T07-final-source-omission':
        raise AssertionError('gap:terminal-readback-missing-refusal')  # ORACLE:T07
    return value


def owned_records(model):
    result = {}
    for path in sorted(model.records.iterdir()):
        before = path.lstat()
        support.require(stat.S_ISREG(before.st_mode) and before.st_size <= 2097152,
                        'gap:owned-record-type-cap')
        raw = path.read_bytes()
        after = path.lstat()
        support.require((before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns)
            == (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns),
            'gap:owned-record-read-identity')
        result[path.name] = dict(bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest(),
            mode=stat.S_IMODE(after.st_mode), value=json.loads(raw),
            actualOwnedTestRecord=True, operatingCustodyEligible=False)
    return result


def state_view(model, primary, value):
    state = dict(consumed=model.boundary.consumed, value=copy.deepcopy(value),
        ownedFDsBeforeRestoration=len(model.os.owned), ownedFDPeak=model.os.peak,
        ioEvents=list(model.os.events), originalDriverObjectPreserved=(primary is model.driver_error)
            if model.case == 'F04-driver-failure-revoke' else None,
        afterRunRefusal=error_view(model.post_error), productionOracleApproval=model.boundary.core.PRODUCTION_ORACLE_APPROVAL,
        operationSourceApproval=model.boundary.caller.OPERATION_SOURCE_APPROVAL,
        actualFullEntryPositive='REQUIRED_UNPROVED', namespaceObservation='SUPPLIED_NOT_KERNEL',
        nativeOrSourceCustodyEligible=False)
    if model.case.startswith('S'):
        state.update(progress=copy.deepcopy(model.boundary.snapshot_progress),
            independentCounts=model.independent_counts(), quarantine=copy.deepcopy(model.boundary.store.raw),
            recordFailures=copy.deepcopy(model.boundary.record_failures))
    if model.case.startswith('E'):
        state['ownedRecords'] = owned_records(model)
    if model.case.startswith('T'):
        state['quarantine'] = copy.deepcopy(model.fragment_store.raw)
        state['actualPrecedingCustodyProven'] = False
    return state


def run_one(scratch, wanted, buffers, anchors, trace, announce):
    case = wanted['id']
    announce(dict(event='BEFORE_GAP_CASE', case=case, operatingAuthority=False))
    model = None
    primary = saved = None
    value = None
    state, restoration = {}, {}
    try:
        model = support.Model(scratch, case, buffers, anchors, announce)
        value = exercise(model)  # FRAME:case-exercise
    except BaseException as error:
        primary, saved = error, error.__traceback__
    finally:
        if model is not None:
            # A state-projection failure is a fatal secondary, never a selected kill.
            support.finish(primary, saved, [
                ('report-state', lambda: state.update(state_view(model, primary, value))),
                ('model-finally', lambda: restoration.update(model.close()))])
    row = dict(id=case, kind=wanted['kind'], error=error_view(primary), state=state,
        restoration=restoration, tier=support.TIER, observedKernelOrNative=False)
    expected_type = {'operation_entry.EntryRefusal': model.entry.EntryRefusal,
        'operation_entry.EntryFinalizationError': model.entry.EntryFinalizationError,
        'm1_gap_support.SuppliedDriverError': support.SuppliedDriverError,
        'm1_gap_support.QuarantineRecordError': support.QuarantineRecordError,
        'builtins.AssertionError': AssertionError}.get(wanted['expectedFullClass']) if model is not None else None
    if primary is not None and (type(primary) is not expected_type or str(primary) != wanted['expectedCompleteMessage']):
        raise primary.with_traceback(saved)
    reader.check_one(row, wanted, trace)  # FRAME:strict-row-reader
    announce(dict(event='AFTER_GAP_CASE', case=case, exactReaderReturned=True, operatingAuthority=False))
    return row


def construct_report(scratch, map_path, anchor_path, trace_path, announce):
    """A future separately reviewed pure caller supplies scratch and durable announce."""
    announce(dict(event='GAP_CONTROL_ENTRY', sourceTier='UNEXECUTED_UNTIL_SEPARATE_ROOT_GRANT',
                  operatingAuthority=False))
    support.require(Path(__file__) == HERE / 'm1_gap_controller.py'
        and Path(support.__file__) == HERE / 'm1_gap_support.py'
        and Path(reader.__file__) == HERE / 'm1_gap_reader.py', 'gap:support-source-alias')
    raw_map, raw_anchors = Path(map_path).read_bytes(), Path(anchor_path).read_bytes()
    support.require(support.digest(raw_map) == MAP_SHA and support.digest(raw_anchors) == ANCHOR_SHA,
                    'gap:frozen-map-anchor-bytes')
    selected, anchors = json.loads(raw_map), json.loads(raw_anchors)
    traces = json.loads(Path(trace_path).read_bytes())
    reader.check_inventory(selected, traces)
    buffers = support.source_buffers()
    rows = []
    for wanted in selected['cases']:
        rows.append(run_one(scratch, wanted, buffers, anchors['anchors'], traces['cases'][wanted['id']], announce))
    support.require(support.source_buffers() == buffers, 'gap:final-source-bytes-mode')
    report = dict(schema='M1_GAP30_SUPPLIED_REPORT_V1', tier=support.TIER, rows=rows,
        cases=30, selectedOmissions=7, moduleConstructions=150, terminalFragmentDefinitions=8,
        privatePairConstructions=30, old39plus8Replayed=False, successfulActualFullEntry='REQUIRED_UNPROVED',
        productionOracleApproval=None, history='UNASSESSED', futureInterpreterClosure='UNASSESSED')
    reader.check_report(report, selected, traces)
    return report
