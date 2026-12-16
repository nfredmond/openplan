"""Run pinned cases on the disposable checkout. Only synthetic application tests run here."""
import json
import hashlib
from pathlib import Path
import subprocess as sp


def harness(app, output, env, source, record, receipt, require):
    import re
    lib=app.parent/'qa-harness/award-job-journey-lib.js'
    before=lib.read_bytes()
    date='uses the workspace day for the payment and resubmission fields across midnight'
    close='closeout uses the workspace calendar returned by the server'
    assembly='the assembler refuses a run that is not a finished proof run'
    shape="the run file's journey has the record's fields"
    rules=[
        ('baseline','','',''),
        ('harmless','value !== dayIn(timeZone, moment)','dayIn(timeZone, moment) !== value',''),
        ('utc','value !== dayIn(timeZone, moment)','value !== moment.toISOString().slice(0, 10)',date),
        ('day','!isCalendarDate(value) || value !== dayIn(timeZone, moment)','!isCalendarDate(value)',date),
        ('zone','body.calendarLabel !== timeZone','false',close),
        ('closed',"requireWorkspaceDay(body.calendarDate, timeZone, 'Close-out date', new Date(body.closedAt));",'',close),
        ('missing','saved?.timeZoneStatus !== 200','!saved',assembly),
        ('mismatch','saved.timeZone !== run.journey?.workspaceTimeZone','false',assembly),
        ('valid','!isTimeZone(saved.timeZone)','false',assembly),
        ('omitted','workspaceTimeZone: state.workspaceTimeZone,','',shape),
        ('year','(?!0000)','',close),
        ('restored','','',''),
    ]
    receipt['harness']=[]
    for label, old, new, expected in rules:
        log=output/('harness-'+label+'.txt')
        try:
            if old:
                require(before.count(old.encode())==1 and old!=new,'harness anchor '+label)
                lib.write_bytes(before.replace(old.encode(),new.encode()))
            with log.open('xb') as f:
                rc=sp.run(['node','--test','--test-reporter=tap','qa-harness/award-job-journey.test.js'],
                          cwd=app.parent,env=env,stdout=f,stderr=sp.STDOUT,stdin=sp.DEVNULL,timeout=180).returncode
            data=log.read_text()
            failed=re.findall(r'^not ok \d+ - (.+)$',data,re.M)
            count=lambda key: int(re.search(r'^# '+key+r' (\d+)$',data,re.M)[1]) if re.search(r'^# '+key+r' (\d+)$',data,re.M) else -1
            ok=(count('tests')==45 and count('fail')==len(failed) and count('pass')+len(failed)==45 and
                count('skipped')==count('cancelled')==count('todo')==0 and
                ((rc==1 and any(expected in name for name in failed)) if expected else (rc==0 and not failed)))
            receipt['harness'].append(dict(label=label,exit=rc,failed=failed,ok=ok))
            record(('Verified ' if ok else 'Inspect ')+'harness-'+label)
        finally:
            lib.write_bytes(before)
            require(lib.read_bytes()==before,'harness restore')
    source()
    return len(receipt['harness'])==len(rules) and all(row['ok'] for row in receipt['harness'])

def controls(app, checks, output, env, source, record, receipt, require, award=False, public=False, review=False):
    plan = json.loads((checks/('review-cases.json' if review else 'public-cases.json' if public else 'award-cases.json' if award else 'cases.json')).read_bytes())
    sizes = (26, 38, 482) if review else (12,10,30) if public else (58, 55, 397) if award else (39,37,167)
    if award:
        receipt['scope']='Award calendar and worksheet evidence on synthetic records'
        receipt['harnessPassed']=harness(app,output,env,source,record,receipt,require)
    suites = plan['files']
    require(len(suites) == len(set(suites)) == sizes[0], 'unit selection')
    require(all((app/'src/test'/test).is_file() for test in suites), 'unit file')
    require(len(plan['cases']) == sizes[2] and len(plan['lint']) == len(set(plan['lint'])) == sizes[1], 'control plan')
    receipt['controls'] = []
    receipt['controlsPassed'] = False

    def run(label, cmd, limit=300):
        with (output/(label+'.txt')).open('xb') as log:
            if award and label=='baseline' and "managed-worksheet-ledger.test.ts" in suites:
                # Keep only the two synthetic versions for print inspection.
                import tempfile
                with tempfile.TemporaryDirectory() as folder:
                    opts = dict(env, TMPDIR=folder, OPENPLAN_KEEP_AWARD_PDFS='1')
                    rc = sp.run(cmd, cwd=app, env=opts, stdout=log, stderr=sp.STDOUT, stdin=sp.DEVNULL, timeout=limit).returncode
                    for key in ('chrome', 'builtin'):
                        name = 'managed-'+key+'.pdf'
                        found = list(Path(folder).glob('openplan-proven-award-real-*/'+name))
                        if len(found)==1:
                            result=found[0]
                            require(result.is_file() and not result.is_symlink() and result.resolve().is_relative_to(Path(folder).resolve()) and result.stat().st_size<6000000,'bounded PDF')
                            pdf=result.read_bytes()
                            require(pdf.startswith(b'%PDF-'),'PDF header')
                            with (output/name).open('xb') as capture:
                                capture.write(pdf)
                    return rc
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
            require(file.resolve()==file and file.is_file() and (file.is_relative_to(app/'src') or
                    (award and file==app/'scripts/ops/capability-evidence.mjs'))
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
    receipt['controlsPassed'] = bool((not award or receipt['harnessPassed']) and receipt['lint']==receipt['tsc']==0 and len(receipt['controls'])==len(plan['cases'])+2
                                     and all(case['ok'] for case in receipt['controls']))
    record('Completed verification checks')
    require(receipt['controlsPassed'], 'control result')
