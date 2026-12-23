"""Exact supplied-report reader. No operating approval or source execution."""
import re

TIER = 'SUPPLIED_GAP_MODELS_AND_OWNED_REAL_FDS_ONLY'
IDS = ('G00-harmless-first', 'M01-identity-baseline', 'M02-module-file', 'M03-function-globals',
    'M04-consume-identity', 'M05-globals-omission', 'F01-issue-consume', 'F02-second-consume',
    'F03-wrong-caller', 'F04-driver-failure-revoke', 'F05-pid-changed', 'F06-state-omission',
    'F07-double-issue', 'S01-reduced-ack', 'S02-runtime-hash', 'S03-quarantine-refusal',
    'S04-identity-changed', 'S05-identity-omission', 'S06-ack-omission', 'E01-early-binding',
    'E02-terminal-fsync', 'T01-fragment-complete', 'T02-result-invalid', 'T03-result-omission',
    'T04-partial-output', 'T05-partial-omission', 'T06-final-source-missing',
    'T07-final-source-omission', 'T08-terminal-callback', 'R00-restored')
RESTORATION = dict(fiveModuleNamesRestored=True, globalProcessDelegatesExact=True, fixtureBytesModesExact=True,
    actualOwnedFDsEmpty=True, sourceBuffersExact=True, inodeCtimeRestorationClaim=False)


class ReportRefusal(RuntimeError):
    pass


def require(value, reason):
    if not value:
        raise ReportRefusal(reason)


def exact(value, wanted, reason):
    """Recursive scalar types remain exact, including bool versus int in diagnostics."""
    require(type(value) is type(wanted), reason + ':type')
    if type(wanted) is dict:
        require(set(value) == set(wanted), reason + ':keys')
        for key in wanted:
            exact(value[key], wanted[key], reason + '.' + key)
    elif type(wanted) in (list, tuple):
        require(len(value) == len(wanted), reason + ':length')
        for index in range(len(wanted)):
            exact(value[index], wanted[index], reason + '.' + str(index))
    else:
        require(value == wanted, reason + ':value')


def raw_trace(value, wanted, reason):
    require(type(value) is str and value.startswith(wanted['tracePrefix'])
            and value.endswith(wanted['traceClass'] + ': ' + wanted['message'] + '\n'), reason + ':framing')
    found = []
    for line in value.splitlines():
        if line.startswith('  File '):
            match = re.fullmatch(r'  File "([^"\n]+)", line ([0-9]+), in (.+)', line)
            require(match is not None, reason + ':frame-format')
            found.append(dict(file=match[1], function=match[3], line=int(match[2])))
    exact(found, wanted['frames'], reason + ':raw-frames')


def error_view(value, wanted, reason):
    if wanted is None:
        exact(value, None, reason)
        return
    keys = {'fullClass', 'message', 'frames', 'rawTraceback', 'suppressContext', 'cause', 'context'}
    if 'diagnostics' in wanted:
        keys.add('diagnostics')
    if wanted.get('originalPrimaryFields', False):
        keys |= {'originalPrimaryCause', 'originalPrimaryContext'}
    require(type(value) is dict and set(value) == keys, reason + ':keys')
    for key in ('fullClass', 'message', 'frames', 'suppressContext'):
        exact(value[key], wanted[key], reason + ':' + key)
    raw_trace(value['rawTraceback'], wanted, reason)
    error_view(value['cause'], wanted['cause'], reason + ':cause')
    error_view(value['context'], wanted['context'], reason + ':context')
    if 'diagnostics' in wanted:
        finalization(value['diagnostics'], wanted['diagnostics'], reason + ':diagnostics')
    if wanted.get('originalPrimaryFields', False):
        exact(value['originalPrimaryCause'], None, reason + ':original-cause')
        exact(value['originalPrimaryContext'], None, reason + ':original-context')


def detail(value, wanted, reason):
    keys = {'fullClass', 'message', 'traceback'}
    if 'entryDiagnostics' in wanted:
        keys.add('entryDiagnostics')
    require(type(value) is dict and set(value) == keys, reason + ':keys')
    exact(value['fullClass'], wanted['fullClass'], reason + ':class')
    exact(value['message'], wanted['message'], reason + ':message')
    raw_trace(value['traceback'], wanted, reason)
    if 'entryDiagnostics' in wanted:
        issues(value['entryDiagnostics'], wanted['entryDiagnostics'], reason + ':nested')


def issues(values, wanted, reason):
    require(type(values) is list and len(values) == len(wanted), reason + ':length')
    for index, expected in enumerate(wanted):
        found = values[index]
        require(type(found) is dict and 'operation' in found, reason + ':issue-shape')
        exact(found['operation'], expected['operation'], reason + ':operation')
        detail({k:v for k,v in found.items() if k != 'operation'}, expected['error'], reason + ':' + str(index))


def terminal(value, expected, reason):
    require(type(value) is dict and set(value) == {
        'operationStatus', 'managerExit', 'assessmentExit', 'accepted', 'history', 'productionOracleApproval',
        'primaryFailure', 'entryFinalizationIssues', 'operationTerminal', 'outputArtifactAudit', 'rawCaptureTerminal',
        'recordCallbackFailures', 'snapshotProgress', 'rawToolReturncode',
        'committedRecordAcknowledgmentsBeforeThisRecord', 'terminalRecordAttempted', 'terminalRecordFailure',
        'retry', 'parentCustodyAndLockTerminal'}, reason + ':keys')
    for key, wanted in expected['literals'].items():
        exact(value[key], wanted, reason + ':' + key)
    if expected['primary'] is None:
        exact(value['primaryFailure'], None, reason + ':primary')
    else:
        detail(value['primaryFailure'], expected['primary'], reason + ':primary')
    issues(value['entryFinalizationIssues'], expected['issues'], reason + ':issues')
    if expected['recordFailure'] is None:
        exact(value['terminalRecordFailure'], None, reason + ':record-failure')
    else:
        detail(value['terminalRecordFailure'], expected['recordFailure'], reason + ':record-failure')
    acknowledgments = value['committedRecordAcknowledgmentsBeforeThisRecord']
    require(type(acknowledgments) is dict and sorted(acknowledgments) == expected['ackNames'], reason + ':ack-names')
    for name, ack in acknowledgments.items():
        if expected['ackTier'] == 'QUARANTINE':
            exact(ack, dict(tier=TIER, durable=False), reason + ':quarantine-ack')
        else:
            require(type(ack) is dict and set(ack) == {'path','bytes','sha256','writeFsyncCloseLinkDirectoryFsyncCloseReturned'},
                    reason + ':actual-ack-shape')
            exact(ack['path'], name, reason + ':ack-path')
            exact(ack['writeFsyncCloseLinkDirectoryFsyncCloseReturned'], True, reason + ':ack-cleanup')
            require(type(ack['bytes']) is int and 0 < ack['bytes'] <= 2097152
                and type(ack['sha256']) is str and re.fullmatch('[0-9a-f]{64}', ack['sha256']) is not None,
                reason + ':ack-bytes-hash')


def finalization(value, expected, reason):
    require(type(value) is dict and set(value) == {'issues','terminal'}, reason + ':keys')
    issues(value['issues'], expected['issues'], reason + ':issues')
    terminal(value['terminal'], expected['terminal'], reason + ':terminal')


def snapshot(state, spec, reason):
    counts = state['independentCounts']
    exact(counts, spec['counts'], reason + ':independent-counts')
    progress = state['progress']
    exact(progress, spec['progress'], reason + ':progress')
    records = state['quarantine']
    require(type(records) is list and len(records) == len(spec['quarantine']), reason + ':quarantine-count')
    for actual, wanted in zip(records, spec['quarantine']):
        require(type(actual) is dict and set(actual) == {'name','preAcknowledgmentCopy','tier','nativeOrSourceCustodyEligible'},
                reason + ':quarantine-shape')
        exact(actual['name'], wanted['name'], reason + ':quarantine-name')
        exact(actual['tier'], TIER, reason + ':quarantine-tier')
        exact(actual['nativeOrSourceCustodyEligible'], False, reason + ':quarantine-eligibility')
        record = actual['preAcknowledgmentCopy']
        require(type(record) is dict and set(record) == {'stage','runtimeFilesHashed','runtimeBytesHashed','files','aliases',
            'progressBeforeRecordAcknowledgment','systemOwnerParity'}, reason + ':snapshot-record-shape')
        exact(record['stage'], wanted['stage'], reason + ':snapshot-stage')
        exact(record['runtimeFilesHashed'], 1261, reason + ':quarantined-file-literal')
        exact(record['runtimeBytesHashed'], 96262681, reason + ':quarantined-byte-literal')
        exact(record['progressBeforeRecordAcknowledgment'], wanted['preAckProgress'], reason + ':pre-ack-progress')
        exact(record['systemOwnerParity'], 'UNPROVED_UNMAPPED_HOST_ROOT_NOT_TRANSLATED', reason + ':owner-limit')
        require(type(record['files']) is dict and set(record['files']) == set(spec['filePins']), reason + ':actual-fixture-files')
        for name, pin in spec['filePins'].items():
            found = record['files'][name]
            require(type(found) is dict and set(found) == {'bytes','sha256','metadata'}, reason + ':readback-shape')
            exact(found['bytes'], pin['bytes'], reason + ':readback-bytes')
            exact(found['sha256'], pin['sha256'], reason + ':readback-hash')
            metadata(found['metadata'], pin, reason + ':readback-metadata')
        require(type(record['aliases']) is dict and set(record['aliases']) == {'/m1/test/links/runtime-link'}, reason + ':alias-key')
        link = record['aliases']['/m1/test/links/runtime-link']
        require(type(link) is dict and set(link) == {'target','metadata'}, reason + ':alias-shape')
        exact(link['target'], '../files/runtime.bin', reason + ':alias-target')
        metadata(link['metadata'], dict(bytes=20, mode=0o777, regularFile=False), reason + ':alias-metadata')
    require(type(state['recordFailures']) is dict and set(state['recordFailures']) == set(spec['recordFailures']),
            reason + ':callback-failure-keys')
    for name, expected in spec['recordFailures'].items():
        detail(state['recordFailures'][name], expected, reason + ':callback-failure')


def metadata(value, pin, reason):
    require(type(value) is dict and set(value) == {'bytes','mode','uid','gid','device','inode','mtimeNs','ctimeNs','regularFile'},
            reason + ':keys')
    for key in ('bytes','mode','uid','gid','device','inode','mtimeNs','ctimeNs'):
        require(type(value[key]) is int, reason + ':integer:' + key)
    require(value['device'] >= 0 and value['inode'] > 0 and value['mtimeNs'] >= 0 and value['ctimeNs'] >= 0, reason + ':identity')
    expected = dict(uid=1000, gid=1000, regularFile=True)
    expected.update(pin)
    for key, wanted in expected.items():
        if key != 'sha256':
            exact(value[key], wanted, reason + ':' + key)


def check_one(row, wanted, trace):
    case = wanted['id']
    reason = 'gap-report:' + case
    require(type(row) is dict and set(row) == {'id','kind','error','state','restoration','tier','observedKernelOrNative'}, reason + ':keys')
    for key, value in dict(id=case, kind=wanted['kind'], tier=TIER, observedKernelOrNative=False).items():
        exact(row[key], value, reason + ':' + key)
    error_view(row['error'], trace['error'], reason + ':error')
    exact(row['restoration'], RESTORATION, reason + ':restoration')
    state = row['state']
    expected_keys = {'consumed','value','ownedFDsBeforeRestoration','ownedFDPeak','ioEvents','originalDriverObjectPreserved',
        'afterRunRefusal','productionOracleApproval','operationSourceApproval','actualFullEntryPositive',
        'namespaceObservation','nativeOrSourceCustodyEligible'} | set(trace['extraStateKeys'])
    require(type(state) is dict and set(state) == expected_keys, reason + ':state-keys')
    for key, value in trace['stateLiterals'].items():
        exact(state[key], value, reason + ':state:' + key)
    error_view(state['afterRunRefusal'], trace['afterRunRefusal'], reason + ':after-run')
    exact(state['ioEvents'], trace['ioEvents'], reason + ':io-events')
    require(type(state['ownedFDPeak']) is int and state['ownedFDPeak'] == trace['ownedFDPeak'], reason + ':fd-peak')
    if case.startswith('S'):
        snapshot(state, trace['snapshot'], reason + ':snapshot')
        if case == 'S01-reduced-ack':
            exact(state['value'], dict(progress=state['progress'], independentCounts=state['independentCounts'],
                quarantine=state['quarantine'], nativeOrSourceCustodyEligible=False), reason + ':snapshot-value')
    if case.startswith('E'):
        owned = state['ownedRecords']
        require(type(owned) is dict and sorted(owned) == trace['ownedRecordNames'], reason + ':owned-records')
        for name, record in owned.items():
            require(type(record) is dict and set(record) == {'bytes','sha256','mode','value','actualOwnedTestRecord','operatingCustodyEligible'},
                    reason + ':record-shape')
            require(type(record['bytes']) is int and 0 < record['bytes'] <= 2097152
                and type(record['sha256']) is str and re.fullmatch('[0-9a-f]{64}', record['sha256']) is not None,
                reason + ':record-bytes-sha')
            for key, value in dict(mode=0o600, actualOwnedTestRecord=True, operatingCustodyEligible=False).items():
                exact(record[key], value, reason + ':record:' + key)
        terminal(owned[trace['terminalFile']]['value'], trace['prewriteTerminal'], reason + ':prewrite-terminal')
        terminal(row['error']['cause']['diagnostics']['terminal'], trace['memoryTerminal'], reason + ':memory-terminal')
        memory = row['error']['cause']['diagnostics']['terminal']
        expected_acks = ['entry.intent.json','entry.raw.initial.json','entry.raw.final.json']
        for name in expected_acks:
            ack = memory['committedRecordAcknowledgmentsBeforeThisRecord'][name]
            exact(ack['bytes'], owned[name]['bytes'], reason + ':actual-ack-bytes')
            exact(ack['sha256'], owned[name]['sha256'], reason + ':actual-ack-sha')
        for name in ('entry.raw.initial.json','entry.raw.final.json'):
            exact(owned[name]['value'], dict(tier=TIER,supplied=True,actualNamespaceObservation=False), reason + ':raw-test-observation')
        intent = owned['entry.intent.json']['value']
        require(type(intent) is dict and set(intent) == {'actualPID','argc','argvSHA256','source','retry'}, reason + ':intent-shape')
        exact({k:v for k,v in intent.items() if k != 'argvSHA256'},
            dict(actualPID=4242,argc=8,source='/m1/source/operation_entry.py',retry=False), reason + ':intent')
        require(type(intent['argvSHA256']) is str and re.fullmatch('[0-9a-f]{64}',intent['argvSHA256']) is not None,
                reason + ':intent-argv-hash')
        audit = memory['outputArtifactAudit']
        sizes = {name:owned[name]['bytes'] for name in expected_acks}
        exact(audit, dict(entries=sizes,bytesBeforeEntryTerminal=sum(sizes.values()),entryTerminalReserveBytes=2097152,
            kernelQuota=False,parentAggregateAudit='REQUIRED_SEPARATELY_NOT_SELF_ATTESTED'), reason + ':actual-output-audit')
    if case.startswith('T'):
        require(type(state['quarantine']) is list and len(state['quarantine']) == 1, reason + ':fragment-quarantine-count')
        record = state['quarantine'][0]
        exact({k:v for k,v in record.items() if k != 'preAcknowledgmentCopy'},
            dict(name='entry.terminal.json',tier=TIER,nativeOrSourceCustodyEligible=False), reason + ':fragment-quarantine')
        terminal(record['preAcknowledgmentCopy'], trace['prewriteTerminal'], reason + ':fragment-terminal')


def check_inventory(selected, traces):
    require(type(selected) is dict and type(selected['cases']) is list
        and tuple(row['id'] for row in selected['cases']) == IDS, 'gap-report:selection')
    exact(selected['count'], 30, 'gap-report:count')
    require(type(traces) is dict and traces['schema'] == 'M1_GAP30_FROZEN_STATIC_TRACES_V1'
        and set(traces['cases']) == set(IDS) and traces['outcomesObserved'] is False, 'gap-report:trace-inventory')
    for row in selected['cases']:
        expected = traces['cases'][row['id']]['error']
        exact(None if expected is None else expected['fullClass'], row['expectedFullClass'], 'gap-report:map-class')
        exact(None if expected is None else expected['message'], row['expectedCompleteMessage'], 'gap-report:map-message')


def check_report(report, selected, traces):
    require(type(report) is dict and set(report) == {'schema','tier','rows','cases','selectedOmissions','moduleConstructions',
        'terminalFragmentDefinitions','privatePairConstructions','old39plus8Replayed','successfulActualFullEntry',
        'productionOracleApproval','history','futureInterpreterClosure'}, 'gap-report:report-keys')
    for key, value in dict(schema='M1_GAP30_SUPPLIED_REPORT_V1',tier=TIER,cases=30,selectedOmissions=7,moduleConstructions=150,
        terminalFragmentDefinitions=8,privatePairConstructions=30,old39plus8Replayed=False,
        successfulActualFullEntry='REQUIRED_UNPROVED',productionOracleApproval=None,history='UNASSESSED',
        futureInterpreterClosure='UNASSESSED').items():
        exact(report[key], value, 'gap-report:report:' + key)
    require(type(report['rows']) is list and len(report['rows']) == 30, 'gap-report:rows')
    for row, wanted in zip(report['rows'], selected['cases']):
        check_one(row, wanted, traces['cases'][wanted['id']])
