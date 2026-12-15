"""Run pinned cases on the disposable checkout. Only synthetic application tests run here."""
import json
import hashlib
from pathlib import Path
import subprocess as sp


def controls(app, checks, output, env, source, record, receipt, require):
    plan = json.loads((checks/'cases.json').read_bytes())
    suites = plan['files']
    require(len(suites) == len(set(suites)) == 36, 'unit selection')
    require(all((app/'src/test'/test).is_file() for test in suites), 'unit file')
    require(len(plan['cases']) == 115 and len(plan['lint']) == len(set(plan['lint'])) == 36, 'control plan')
    receipt['controls'] = []
    receipt['controlsPassed'] = False

    def run(label, cmd, limit=300):
        with (output/(label+'.txt')).open('xb') as log:
            return sp.run(cmd, cwd=app, env=env, stdout=log, stderr=sp.STDOUT, stdin=sp.DEVNULL, timeout=limit).returncode

    def exercise(label, tests, expected):
        report = output/(label+'.json')
        code = run(label, ['node', 'node_modules/vitest/vitest.mjs', 'run', *['src/test/'+test for test in tests],
                          '--no-file-parallelism', '--no-cache', '--maxWorkers=1', '--testTimeout=30000',
                          '--reporter=json', '--outputFile='+str(report)], 900)
        if not report.is_file():
            return dict(label=label, ok=False, exit=code, missing=True)
        data = json.loads(report.read_bytes())
        actual = data['testResults']
        good = (len(actual)==len(tests) and {Path(f['name']).name for f in actual}==set(tests)
                and all(f['assertionResults'] for f in actual) and not data['numPendingTests'])
        rows = [a for f in actual for a in f['assertionResults']]
        failed = [a for a in rows if a['status']=='failed']
        good = (good and all(a['status'] in ('passed','failed') for a in rows)
                and len(rows)==data['numTotalTests'] and len(failed)==data['numFailedTests']
                and len(rows)-len(failed)==data['numPassedTests'] > 0)
        if expected:
            good = (good and code==1 and data['success'] is False
                    and any(expected in a['title'] and a['failureMessages'] for a in failed))
        else:
            good = good and code==0 and data['success'] is True and not failed and all(f['status']=='passed' for f in actual)
        return dict(label=label, ok=good, exit=code, passed=data['numPassedTests'], failed=[a['title'] for a in failed])

    def execute(case):
        receipt['controls'].append(case)
        record('Verified '+case['label'] if case['ok'] else 'Inspect '+case['label'])

    record('Check changed source and tests')
    receipt['lint'] = run('lint', ['node','node_modules/eslint/bin/eslint.js','--max-warnings=0',*plan['lint']])
    record('Lint attempted')
    receipt['tsc'] = run('typescript', ['node','--max-old-space-size=6144','node_modules/typescript/bin/tsc',
                                        '--noEmit','--pretty','false','--incremental','false'], 600)
    record('Type checking attempted')
    baseline = exercise('baseline', suites, '')
    execute(baseline)
    if baseline['ok']:
        for i, (path, old, new, test_names, expected) in enumerate(plan['cases']):
            file = app/path
            tests = test_names.split()
            require(file.resolve()==file and file.is_relative_to(app/'src') and file.is_file()
                    and set(tests)<=set(suites) and len(tests)==len(set(tests)), 'test scope')
            data = file.read_bytes()
            require(data.count(old.encode())==1 and old!=new, 'anchor')
            edited = data.replace(old.encode(),new.encode())
            label = ('reject-' if expected else 'allow-') + str(i)
            try:
                file.write_bytes(edited)
                require(file.read_bytes()==edited, 'mutation')
                result = exercise(label, tests, expected)
                result.update(path=path, expected=expected, baseline=hashlib.sha256(data).hexdigest(),
                              mutation=hashlib.sha256(edited).hexdigest())
            finally:
                file.write_bytes(data)
                require(file.read_bytes()==data, 'restore')
            execute(result)
        source()
        execute(exercise('restored',suites,''))
    source()
    receipt['controlsPassed'] = bool(receipt['lint']==receipt['tsc']==0 and len(receipt['controls'])==len(plan['cases'])+2
                                     and all(case['ok'] for case in receipt['controls']))
    record('Completed verification checks')
    require(receipt['controlsPassed'], 'control result')
