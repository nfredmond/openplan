"""Exact supplied-definition report reader. No native or operating approval."""
import json


class ReportRefusal(RuntimeError):
    pass


def require(value, reason):
    if not value:
        raise ReportRefusal(reason)


def same(left, right):
    return _typed_same(left, right)


def check_diagnostics(actual, expected, name):
    if expected is None:
        require(actual is None, 'definition-report:diagnostics:' + name)
        return
    require(type(actual) is list and len(actual) == len(expected), 'definition-report:diagnostics:' + name)
    for found, wanted in zip(actual, expected):
        require(type(found) is dict and set(found) == {'operation', 'fullClass', 'message', 'traceback'}
            and all(found[k] == wanted[k] for k in ('operation', 'fullClass', 'message')),
            'definition-report:diagnostics:' + name)
        text = found['traceback']
        require(type(text) is str and text.startswith(wanted['tracePrefix'])
            and text.endswith(wanted['traceSuffix'])
            and [line for line in text.splitlines() if line.startswith('  File ')] == wanted['frameHeaders'],
            'definition-report:diagnostic-trace:' + name)


def read(report, case_map):
    require(type(report) is dict and set(report) == {'tier', 'sourceSHA256', 'rows', 'restoration',
        'actualDefinitionConstructions', 'realToolCalls', 'kernelSignals', 'history',
        'productionOracleApproval', 'fullEntryInvoked'}, 'definition-report:shape')
    require(report['tier'] == case_map['tier'] and report['sourceSHA256'] == case_map['sourceSHA256'],
            'definition-report:source')
    require(type(report['actualDefinitionConstructions']) is int
        and report['actualDefinitionConstructions'] == len(case_map['cases'])
        and type(report['rows']) is list and len(report['rows']) == len(case_map['cases']),
        'definition-report:count')
    require(type(report['realToolCalls']) is int and type(report['kernelSignals']) is int
        and report['realToolCalls'] == report['kernelSignals'] == 0
        and report['history'] == 'UNASSESSED' and report['productionOracleApproval'] is None
        and report['fullEntryInvoked'] is False, 'definition-report:tier')
    for row, wanted in zip(report['rows'], case_map['cases']):
        name = wanted['id']
        require(type(row) is dict and set(row) == {'id', 'operation', 'module', 'sourceSHA256',
                                                 'status', 'error', 'value'}, 'definition-report:row-shape:' + name)
        require(row['id'] == name and row['operation'] == wanted['operation']
            and row['module'] == wanted['module'] and row['sourceSHA256'] == wanted['variantSHA256']
            and row['status'] == wanted['status'], 'definition-report:identity:' + name)
        require(same(row['value'], wanted['value']), 'definition-report:value:' + name)
        expected = wanted['error']
        actual = row['error']
        if expected is None:
            require(actual is None, 'definition-report:unexpected-error:' + name)
            continue
        require(type(actual) is dict and set(actual) == {'fullClass', 'message', 'frames', 'traceback',
            'cause', 'context', 'diagnostics', 'secondaryDiagnostics'}, 'definition-report:error-shape:' + name)
        require(actual['fullClass'] == expected['fullClass'], 'definition-report:class:' + name)
        require(actual['message'] == expected['message'], 'definition-report:message:' + name)  # FENCE:message
        require(same(actual['frames'], expected['frames']), 'definition-report:frames:' + name)
        require(same(actual['cause'], expected['cause']) and same(actual['context'], expected['context']),
                'definition-report:chain:' + name)
        check_diagnostics(actual['diagnostics'], expected['diagnostics'], name)
        check_diagnostics(actual['secondaryDiagnostics'], expected['secondaryDiagnostics'], name)
        require(type(actual['traceback']) is str and actual['traceback'].startswith(expected['tracePrefix']),
                'definition-report:trace-prefix:' + name)
        require(actual['traceback'].endswith(expected['traceSuffix']), 'definition-report:trace-suffix:' + name)
    require(type(report['restoration']) is list and len(report['restoration']) == len(case_map['cases']),
            'definition-report:restoration-count')
    for actual, wanted in zip(report['restoration'], case_map['cases']):
        require(same(actual, dict(id=wanted['id'], inputBytesModesExact=True, actualOwnedFDsEmpty=True,
             globalDelegatesEnvironmentArgvExact=True, kernelSignals=0, realToolCalls=0, nativeBodiesRead=False)),
             'definition-report:restoration:' + wanted['id'])
    return dict(tier='EXACT_SUPPLIED_DEFINITION_REPORT_ONLY', accepted=True, history='UNASSESSED',
                productionOracleApproval=None, nativeOrOperatingAcceptance=False)


def _typed_same(left, right):
    json.dumps(left, sort_keys=True, allow_nan=False)
    json.dumps(right, sort_keys=True, allow_nan=False)
    return _exact_tree(left, right)


def _exact_tree(left, right):
    if type(left) is not type(right):
        return False
    if type(left) is dict:
        if len(left) != len(right):
            return False
        for key in left:
            matching = [other for other in right if type(other) is type(key) and other == key]
            if len(matching) != 1 or not _exact_tree(left[key], right[matching[0]]):
                return False
        return True
    if type(left) in (list, tuple):
        return len(left) == len(right) and all(_exact_tree(a, b) for a, b in zip(left, right))
    return left == right
