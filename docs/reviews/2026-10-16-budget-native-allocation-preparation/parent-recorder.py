#!/usr/bin/python3
"""Record one wrapper only. Native authority remains controller.ready."""
import hashlib
import os
from pathlib import Path
import runpy
import sys

ROOT = Path("/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016")
WRAPPER = ROOT/'run-allocation-window.sh'
RECORDER = Path('/home/nathaniel/.local/state/openplan/budget-catalog-outer-transport-20261016/collector.py')
RECORDER_SHA = '05bc862604ebc65bf52ae5f58565cf30f765080d8df5bc14b142ba481d8066cc'
ARGV = ['/bin/bash', str(WRAPPER)]
FILES = {'controllerSHA256': Path('/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/controller.py'), 'journalSHA256': Path('/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/journal.py'), 'policySHA256': Path('/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/policy.py'), 'sqlSHA256': Path('/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/sql.py'), 'packageSHA256': Path('/home/nathaniel/.t3/worktrees/openplan/t3-e4106cfb/docs/reviews/2026-10-16-budget-native-allocation-preparation/source-capsule.json'), 'planSHA256': Path('/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/plan.json'), 'inputSHA256': Path('/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/allocation-input.contract.json'), 'scopeSHA256': Path('/home/nathaniel/.local/state/openplan/budget-catalog-settings-correction-20261016/capture-v2/capture-attempt/original-scope.json'), 'observeCompleteSHA256': Path('/home/nathaniel/.local/state/openplan/budget-catalog-settings-correction-20261016/runtime-v2/stages/observe/complete.json'), 'observeManagerTerminalSHA256': Path('/home/nathaniel/.local/state/openplan/budget-catalog-settings-correction-20261016/runtime-v2/stages/observe/manager-terminal.json'), 'observeAckSHA256': Path('/home/nathaniel/.local/state/openplan/budget-catalog-settings-correction-20261016/runtime-v2/stages/observe/manager-ack.json'), 'observeAcceptanceSHA256': Path('/home/nathaniel/.local/state/openplan/budget-native-observe-root-decision-20261016/acceptance.json'), 'observeProofSHA256': Path('/home/nathaniel/.local/state/openplan/budget-native-observe-root-decision-20261016/native-proof-manifest.json'), 'admissionSHA256': Path('/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/admissions/allocate.json'), 'reviewSHA256': Path('/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/reviews/allocate.md'), 'windowSHA256': Path('/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/windows/allocate.json'), 'publicationSHA256': Path('/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/publications/allocate.json')}
KNOWN = {'scopeSHA256': '6b662207002833fc5b9dee820cc628d0313689810d42f1f977e731a4f2435c65', 'observeCompleteSHA256': 'dfeb54f9a476a952d7e7e1f662a47faecc5d7cd3b000504c4080602ce53e8ea8', 'observeManagerTerminalSHA256': '37c124019f6ac1d15abea440b1188db825878b37d829ab89f1f17df62445b63d', 'observeAckSHA256': '1b05fb1da686f886fd8e341f21ac6c9036b39b6af48883905146a1f2d81bad81', 'observeAcceptanceSHA256': 'e0d4ddca724b345873a61294386d80d3f2bb01010c4577e7ec70c9a433439f48', 'observeProofSHA256': 'ad3af10cb6b5a6a9dcf530dfb597b59eddee997dd8217cb4c5c08059d40d553c'}


def require(value, reason):
    if not value:
        raise ValueError(reason)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def configure(namespace):
    collect = namespace['collect']
    globs = collect.__globals__
    globs['ARGV'] = list(ARGV)
    globs['DEADLINE'] = 335
    globs['BOUNDS'] = {'stdout': 1048576, 'stderr': 65536}
    return collect


def main():
    os.umask(0o077)
    require(sys.argv[1:] == ['--record-once'], 'fixed-allocation-recorder-entry')
    require(sha(RECORDER) == RECORDER_SHA, 'exact-retained-recorder')
    namespace = runpy.run_path(str(RECORDER), run_name='openplan_allocate_collect_definitions')
    private, read, record = namespace['private'], namespace['read'], namespace['record']
    private(ROOT, True)
    private(Path(__file__))
    private(WRAPPER)
    intent_path = ROOT/'root-allocation-outer-intent.json'
    intent = read(intent_path)
    expected = {'schema': 1, 'purpose': 'RECORD_ONE_ROOT_ADMITTED_ALLOCATION_NO_AUTHORITY',
        'stage': 'allocate', 'argv': ARGV, 'environment': namespace['manager_env'](),
        'deadlineSeconds': 335, 'stdoutLimit': 1048576, 'stderrLimit': 65536,
        'retry': 'FORBIDDEN', 'recorderGrantsNativeAuthority': False,
        'recorderSHA256': RECORDER_SHA, 'wrapperSHA256': sha(WRAPPER),
        'parentSourceSHA256': sha(Path(__file__))}
    for key, path in FILES.items():
        private(path)
        actual = sha(path)
        if key in KNOWN:
            require(actual == KNOWN[key], 'pinned-file:'+key)
        expected[key] = actual
    for key, value in expected.items():
        require(type(intent.get(key)) is type(value) and intent.get(key) == value,
                'root-allocation-intent:'+key)
    folder = ROOT/'native-allocation-parent'
    folder.mkdir(mode=0o700)
    namespace['sync'](ROOT)
    record(folder/'intent.json', dict(expected, rootIntentSHA256=sha(intent_path),
        parentPID=os.getpid(), uid=os.getuid(), nativeAcceptance='UNASSESSED'))
    terminal = configure(namespace)(folder)
    final = {'recorderSHA256': sha(RECORDER), 'wrapperSHA256': sha(WRAPPER),
        'parentSourceSHA256': sha(Path(__file__)), 'rootIntentSHA256': sha(intent_path),
        'files': {key: sha(path) for key, path in FILES.items()}}
    exact = (final['recorderSHA256'] == RECORDER_SHA and
        final['wrapperSHA256'] == expected['wrapperSHA256'] and
        final['parentSourceSHA256'] == expected['parentSourceSHA256'] and
        final['rootIntentSHA256'] == read(folder/'intent.json')['rootIntentSHA256'] and
        all(final['files'][key] == expected[key] for key in FILES))
    record(folder/'source-final-readback.json', dict(final, sourceExact=exact))
    require(exact, 'allocation-recorder-input-drift')
    require(terminal.get('returncode') == 0 and terminal.get('failure') is None,
            'outer-transport-refused')
    record(folder/'recorder-result.json', {'status': 'RECORDED_TRANSPORT_ONLY',
        'terminalSHA256': sha(folder/'terminal.json'), 'backendDeath': 'UNASSESSED',
        'nativeAcceptance': 'UNASSESSED_REQUIRES_INDEPENDENT_ROOT_ACK_STAGE_AUDIT',
        'successorGranted': False})


if __name__ == '__main__':
    try:
        main()
    except BaseException:
        print('STOP: retain intent/partial streams; no replay or successor', file=sys.stderr)
        raise SystemExit(1)
