"""Held C5/R11/O4 source controls. No runner or baseline manufacture."""
import copy
import sys
import types

import m1_harness_control_support as S

TYPE_ANCHOR = b'    if type(left) is not type(right):\n        return False\n'
R3_MESSAGE_ANCHOR = b"    for key in ('fullClass', 'message', 'frames', 'suppressContext'):\n"
R3_TYPE_ANCHOR = b"    require(type(value) is type(wanted), reason + ':type')\n"
OUTCOME_ANCHOR = b"        if row['id'] != expected['id'] or row['status'] != expected['status'] or not reader.same(row['value'], expected['value']):\n"


def comparison_fixture():
    """This one-row oracle is supplied comparison data, never an actual exception."""
    cause = dict(fullClass='SUPPLIED_COMPARISON_ONLY.Cause', message='supplied-cause',
                 frames=[dict(file='SUPPLIED_DATA_NOT_SOURCE', function='supplied', line=1)])
    error = dict(fullClass='SUPPLIED_COMPARISON_ONLY.Refusal', message='supplied-refusal', frames=[],
                 traceback='SUPPLIED_TRACE_ONLY\n', cause=copy.deepcopy(cause), context=None,
                 diagnostics=None, secondaryDiagnostics=None)
    expected = dict(fullClass=error['fullClass'], message=error['message'], frames=[], cause=cause, context=None,
        diagnostics=None, secondaryDiagnostics=None, tracePrefix='SUPPLIED_TRACE_ONLY', traceSuffix='ONLY\n')
    sha = '138ce201777be6ea253dfb588b6b3047a298d053c94a8ce9b9c9632c203952ec'
    case = dict(id='supplied-nested-type', operation='SUPPLIED_READER_ROW_ONLY', module='SUPPLIED_COMPARISON_ONLY',
                variantSHA256=sha, status='REFUSED', value=None, error=expected)
    case_map = dict(tier='SUPPLIED_READER_ROW_ONLY', sourceSHA256=sha, cases=[case])
    row = dict(id=case['id'], operation=case['operation'], module=case['module'], sourceSHA256=sha,
               status='REFUSED', value=None, error=error)
    restored = dict(id=case['id'], inputBytesModesExact=True, actualOwnedFDsEmpty=True,
        globalDelegatesEnvironmentArgvExact=True, kernelSignals=0, realToolCalls=0, nativeBodiesRead=False)
    report = dict(tier=case_map['tier'], sourceSHA256=sha, rows=[row], restoration=[restored],
        actualDefinitionConstructions=1, realToolCalls=0, kernelSignals=0, history='UNASSESSED',
        productionOracleApproval=None, fullEntryInvoked=False)
    return report, case_map


def run_comparison_controls(raw, specs, refs, announce):
    S.validate_refs(refs)
    S.bind_buffer(raw,'strict_reader.py',refs)
    owned, rows = [], []
    primary = saved = None
    report, case_map = comparison_fixture()
    before = S.report_digest(report)
    try:
        intact = S.load(raw, 'm1_r2_reader_typed_intact', announce, owned)
        S.actual_functions(intact, ('read','require','same','_typed_same','_exact_tree'))
        harmless = copy.deepcopy(report)
        harmless = {k:harmless[k] for k in reversed(tuple(harmless))}
        rows.append(S.positive('C00-harmless-first','SURVIVED',lambda: intact.read(harmless,case_map),announce))
        rows.append(S.positive('C01-baseline','PASS',lambda: intact.read(report,case_map),announce))
        wrong = copy.deepcopy(report)
        wrong['rows'][0]['error']['cause']['frames'][0]['line'] = True
        S.observation(announce,'C02-bool-int')
        error = S.expect_refusal(lambda: intact.read(wrong,case_map), intact.ReportRefusal,
            'definition-report:chain:supplied-nested-type','reader2:missing-nested-type-refusal',specs['C02-bool-int'])  # CALL:C02
        rows.append(dict(id='C02-bool-int',status='REFUSED',value=None,error=error))
        variant = S.mutate(raw,TYPE_ANCHOR,b'    pass\n\n')
        bypass = S.load(variant,'m1_r2_reader_typed_omission',announce,owned)
        S.actual_functions(bypass, ('read','require','same','_typed_same','_exact_tree'))
        S.observation(announce,'C03-type-omission')
        error = S.kill(lambda: S.expect_refusal(lambda: bypass.read(wrong,case_map),bypass.ReportRefusal,
            'definition-report:chain:supplied-nested-type','reader2:missing-nested-type-refusal',specs['C02-bool-int']),
            'reader2:missing-nested-type-refusal',specs['C03-type-omission'])  # CALL:C03
        rows.append(dict(id='C03-type-omission',status='KILLED',value=None,error=error))
        restored = S.load(raw,'m1_r2_reader_typed_restored',announce,owned)
        S.actual_functions(restored, ('read','require','same','_typed_same','_exact_tree'))
        rows.append(S.positive('C04-restored','RESTORED',lambda: restored.read(report,case_map),announce))
    except BaseException as error:
        primary,saved=error,error.__traceback__
        raise
    finally:
        S.restore(primary,saved,owned,refs,[('comparison.report',lambda:S.unchanged_report(report,before))])
    S.check_rows(rows,specs,('C00-harmless-first','C01-baseline','C02-bool-int','C03-type-omission','C04-restored'))
    return rows


def _r3_wrong(row, label):
    changed = copy.deepcopy(row)
    error = changed['error']
    if label in ('R02-wrong-message','R08-message-omission'):
        error['message'] += ':wrong-refusal-suffix'
    elif label == 'R03-wrong-suffix':
        error['rawTraceback'] += 'wrong-refusal-suffix\n'
    elif label == 'R04-generic-class':
        error['fullClass'] = 'builtins.RuntimeError'
    elif label in ('R05-nested-bool-int','R09-type-omission'):
        error['cause']['diagnostics']['terminal']['accepted'] = 0
    elif label == 'R06-wrong-frame':
        error['frames'][0]['line'] += 1
    elif label == 'R07-wrong-chain':
        error['cause']['context'] = 'unexpected-context'
    else:
        raise AssertionError('reader3:unknown-supplied-change')
    return changed


def run_r3_reader_controls(raw, report, selection, traces, specs, refs, announce):
    """ROOT must pass the direct report from its future first actual r3 construction."""
    S.validate_refs(refs)
    S.bind_buffer(raw,'m1_gap_reader.py',refs)
    S.require(S.hashlib.sha256(raw).hexdigest() == '79fe13a03cd2c6013b33469cc47d4598c278b5536a4046b667228e808c07a2fd',
              'reader3:frozen-reader-source')
    S.require(type(report) is dict and report.get('schema') == 'M1_GAP30_SUPPLIED_REPORT_V1'
        and type(report.get('rows')) is list and len(report['rows']) == 30,'reader3:first-report-required')
    rows_by_id = {row['id']:row for row in report['rows']}
    wanted = {row['id']:row for row in selection['cases']}
    S.require(len(rows_by_id)==30 and set(rows_by_id)==set(wanted), 'reader3:report-population')
    # This API cannot authenticate its producer. No provenance tag is accepted as authority.
    # A future ROOT entry must bind the direct producer object before invoking this API.
    before = S.report_digest(report)
    owned, result = [], []
    primary=saved=None
    try:
        reader=S.load(raw,'m1_r3_reader_sensitivity_intact',announce,owned)
        S.actual_functions(reader,('check_one','require','exact','error_view','terminal'))
        reader.check_inventory(selection,traces)
        first=copy.deepcopy(rows_by_id['M02-module-file'])
        first={k:first[k] for k in reversed(tuple(first))}
        result.append(S.positive('R00-harmless-first','SURVIVED',lambda:
            reader.check_one(first,wanted[first['id']],traces['cases'][first['id']]),announce))
        base=rows_by_id['E01-early-binding']
        result.append(S.positive('R01-baseline','PASS',lambda:
            reader.check_one(base,wanted[base['id']],traces['cases'][base['id']]),announce))
        for label,row_id,reason in (
            ('R02-wrong-message','M02-module-file','gap-report:M02-module-file:error:message:value'),
            ('R03-wrong-suffix','M02-module-file','gap-report:M02-module-file:error:framing'),
            ('R04-generic-class','M02-module-file','gap-report:M02-module-file:error:fullClass:value'),
            ('R05-nested-bool-int','E01-early-binding','gap-report:E01-early-binding:error:cause:diagnostics:terminal:accepted:type'),
            ('R06-wrong-frame','M02-module-file','gap-report:M02-module-file:error:frames.0.line:value'),
            ('R07-wrong-chain','E01-early-binding','gap-report:E01-early-binding:error:cause:context:type')):
            wrong=_r3_wrong(rows_by_id[row_id],label)
            S.observation(announce,label)
            error=S.expect_refusal(lambda:reader.check_one(wrong,wanted[row_id],traces['cases'][row_id]),
                reader.ReportRefusal,reason,'reader3:intact-missing-refusal',specs[label])  # CALL:R-INTACT
            result.append(dict(id=label,status='REFUSED',value=None,error=error))
        variant=S.mutate(raw,R3_MESSAGE_ANCHOR,b"    for key in ('fullClass', 'frames', 'suppressContext'):\n")
        bypass=S.load(variant,'m1_r3_reader_message_omission',announce,owned)
        S.actual_functions(bypass,('check_one','require','exact','error_view'))
        wrong=_r3_wrong(rows_by_id['M02-module-file'],'R08-message-omission')
        S.observation(announce,'R08-message-omission')
        error=S.kill(lambda:S.expect_refusal(lambda:bypass.check_one(wrong,wanted['M02-module-file'],traces['cases']['M02-module-file']),
            bypass.ReportRefusal,'gap-report:M02-module-file:error:message:value','reader3:missing-message-refusal',specs['R02-wrong-message']),
            'reader3:missing-message-refusal',specs['R08-message-omission'])  # CALL:R08
        result.append(dict(id='R08-message-omission',status='KILLED',value=None,error=error))
        variant=S.mutate(raw,R3_TYPE_ANCHOR,b'    pass\n')
        bypass=S.load(variant,'m1_r3_reader_type_omission',announce,owned)
        S.actual_functions(bypass,('check_one','require','exact','error_view'))
        wrong=_r3_wrong(rows_by_id['E01-early-binding'],'R09-type-omission')
        S.observation(announce,'R09-type-omission')
        error=S.kill(lambda:S.expect_refusal(lambda:bypass.check_one(wrong,wanted['E01-early-binding'],traces['cases']['E01-early-binding']),
            bypass.ReportRefusal,'gap-report:E01-early-binding:error:cause:diagnostics:terminal:accepted:type','reader3:missing-nested-type-refusal',specs['R05-nested-bool-int']),
            'reader3:missing-nested-type-refusal',specs['R09-type-omission'])  # CALL:R09
        result.append(dict(id='R09-type-omission',status='KILLED',value=None,error=error))
        restored=S.load(raw,'m1_r3_reader_sensitivity_restored',announce,owned)
        S.actual_functions(restored,('check_one','require','exact','error_view','terminal'))
        result.append(S.positive('R10-restored','RESTORED',lambda:
            restored.check_one(base,wanted[base['id']],traces['cases'][base['id']]),announce))
    except BaseException as error:
        primary,saved=error,error.__traceback__
        raise
    finally:
        S.restore(primary,saved,owned,refs,[('reader3.report',lambda:S.unchanged_report(report,before))])
    S.check_rows(result,specs,('R00-harmless-first','R01-baseline','R02-wrong-message','R03-wrong-suffix',
        'R04-generic-class','R05-nested-bool-int','R06-wrong-frame','R07-wrong-chain',
        'R08-message-omission','R09-type-omission','R10-restored'))
    return result


def outcome_fixture():
    row=dict(id='supplied-positive-outcome',status='PASS',value=dict(accepted=True,nested=[False,{'value':1}]),error=None)
    return [row],dict(cases=[copy.deepcopy(row)])


def run_outcome_controls(reader_raw, checker_raw, specs, refs, announce):
    S.validate_refs(refs)
    S.bind_buffer(reader_raw,'strict_reader.py',refs)
    S.bind_buffer(checker_raw,'reader_controls.py',refs)
    owned,result=[],[]
    primary=saved=None
    rows,expected=outcome_fixture()
    before=S.report_digest(rows)
    try:
        reader=S.load(reader_raw,'m1_r2_outcome_intact_reader',announce,owned)
        S.actual_functions(reader,('read','require','same','_typed_same','_exact_tree'))
        checker=S.load(checker_raw,'m1_r2_outcome_intact_checker',announce,owned)
        S.actual_functions(checker,('run_reader_controls','check_reader_outcomes'))
        S.require(checker.run_reader_controls.__globals__['check_reader_outcomes'] is checker.check_reader_outcomes
            and 'check_reader_outcomes' in checker.run_reader_controls.__code__.co_names,
            'reader-outcome:caller-helper-link')
        S.require(checker_raw.count(b'        check_reader_outcomes(reader, rows, read_map)\n')==1,
            'reader-outcome:caller-source-anchor')
        harmless=copy.deepcopy(rows)
        harmless[0]={k:harmless[0][k] for k in reversed(tuple(harmless[0]))}
        result.append(S.positive('O00-harmless-first','SURVIVED',lambda:checker.check_reader_outcomes(reader,harmless,expected),announce))
        wrong=copy.deepcopy(rows);wrong[0]['value']['accepted']=1
        S.observation(announce,'O01-bool-int')
        error=S.expect_refusal(lambda:checker.check_reader_outcomes(reader,wrong,expected),AssertionError,
            'reader-outcome:identity','reader-outcome:missing-nested-type-refusal',specs['O01-bool-int'])  # CALL:O01
        result.append(dict(id='O01-bool-int',status='REFUSED',value=None,error=error))
        variant=S.mutate(checker_raw,OUTCOME_ANCHOR,
            b"        if row['id'] != expected['id'] or row['status'] != expected['status'] or row['value'] != expected['value']:\n")
        bypass=S.load(variant,'m1_r2_outcome_checker_omission',announce,owned)
        S.actual_functions(bypass,('run_reader_controls','check_reader_outcomes'))
        S.observation(announce,'O02-comparison-omission')
        error=S.kill(lambda:S.expect_refusal(lambda:bypass.check_reader_outcomes(reader,wrong,expected),AssertionError,
            'reader-outcome:identity','reader-outcome:missing-nested-type-refusal',specs['O01-bool-int']),
            'reader-outcome:missing-nested-type-refusal',specs['O02-comparison-omission'])  # CALL:O02
        result.append(dict(id='O02-comparison-omission',status='KILLED',value=None,error=error))
        restored=S.load(checker_raw,'m1_r2_outcome_checker_restored',announce,owned)
        S.actual_functions(restored,('run_reader_controls','check_reader_outcomes'))
        result.append(S.positive('O03-restored','RESTORED',lambda:restored.check_reader_outcomes(reader,rows,expected),announce))
    except BaseException as error:
        primary,saved=error,error.__traceback__
        raise
    finally:
        S.restore(primary,saved,owned,refs,[('outcome.rows',lambda:S.unchanged_report(rows,before))])
    S.check_rows(result,specs,('O00-harmless-first','O01-bool-int','O02-comparison-omission','O03-restored'))
    return result
