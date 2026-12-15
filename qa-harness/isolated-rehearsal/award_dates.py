"""Exercise new award dates only on this job's private, fresh Supabase stack."""
import json, hashlib, re, subprocess as sp
from pathlib import Path


def session_day_defect(errors):
    # A session east of the workspace accepts tomorrow. A session west of it
    # rejects today. Require the expected result for every calendar fixture.
    expected={'east of UTC','west of UTC','Japan without a saved zone',
              'United States without a saved zone','no home country or saved zone',
              'saved zone before single-country inference'}
    prefix, suffix='uses the workspace payment day ', ' despite a different session day'
    relevant=[a for a in errors if a['title'].startswith(prefix) and a['title'].endswith(suffix)]
    if len(relevant)!=len(expected) or {a['title'][len(prefix):-len(suffix)] for a in relevant}!=expected:
        return False
    for a in relevant:
        if len(a['failureMessages'])!=1:
            return False
        message=a['failureMessages'][0]
        refused=('ERROR:  The payment date cannot be in the future\n' in message
            and 'public.guard_reimbursement_request_status()' in message
            and "status='paid',paid_date=day WHERE id=request" in message)
        accepted=bool(re.search(r'ERROR:  AWARD_CALENDAR: invalid payment \d{4}-\d{2}-\d{2}: statement unexpectedly accepted\n',message))
        if refused==accepted:
            return False
    return True

def authority_cases():
    for group, clause in [('ordinary', "role IN ('owner', 'admin')"), ('managed', "role IN ('owner','admin')")]:
        actions=['earned_coverage','reopen','already_closed']
        if group=='ordinary':
            actions+=['reconciled_with_balance','recorded_on_import']
        for name, new, targets in [
            ('order', "role IN ('admin','owner')", []),
            ('parentheses', '('+clause+')', []),
            ('member', "role IN ('owner','admin','member')", actions),
            ('admin', "role='owner'", actions),
            *[(a, "("+clause+" OR (role='member' AND p_event='"+a+"'))", [a])
              for a in actions if a in ('recorded_on_import','reopen')]]:
            wanted={}
            for entry in (['ordinary'] if group=='ordinary' else ['managed-five','managed-six']):
                for action in targets:
                    for role in (['admin'] if name=='admin' else ['owner','admin']):
                        denial=f'{entry} {action} denied actor '
                        downgrade=f'{entry} {action} role downgrade after review'
                        wanted[f'requires a current administrator for {entry} {action}, then permits {role}']=denial
                        wanted[f'rechecks a reviewed {role} after downgrade for {entry} {action}']=downgrade
            if name=='admin':
                wanted={t:'Current award administrator required' for t in wanted}
            yield 'role-'+group+'-'+name,clause,new,wanted

def authority_defect(errors, wanted):
    if len(errors)!=len(wanted) or {a['title'] for a in errors}!=set(wanted):
        return False
    for a in errors:
        detail=wanted[a['title']]
        if len(a['failureMessages'])!=1:
            return False
        message=a['failureMessages'][0]
        if detail=='Current award administrator required':
            if 'ERROR:  '+detail+'\n' not in message:
                return False
        elif ('ERROR:  AWARD_CALENDAR: '+detail not in message or
              ': statement unexpectedly accepted\n' not in message):
            return False
    return True

def test_calendar(app, stack, out, env, source, record, receipt, require):
    file = app / 'src/test/award-workspace-payment-dates-rls.test.ts'
    live = file.name
    test = 'award-calendar-country-zones.test.ts'
    legacy = ['award-reimbursement-custody-rls.test.ts', 'award-condition-handoff-rls.test.ts',
              'workspace-time-zone-rls.test.ts', 'work-program-evidence-date-workspace-calendar-rls.test.ts']
    sqlfile = app / 'supabase/migrations/20261215000300_award_workspace_payment_dates.sql'
    sql = sqlfile.read_text()
    raw = file.read_bytes()
    require(receipt['catalog']=='462|20261215000300' and stack.is_absolute(), 'catalog before date checks')
    require(json.loads((app/'package.json').read_bytes())['scripts']['test:rls-live'].split().count('src/test/'+live)==1, 'registered')
    live_env = dict(env, OPENPLAN_SUPABASE_WORKDIR=str(stack), OPENPLAN_RLS_LIVE_TEST='1')
    receipt['calendar'] = []
    def run(label, args, variables=env, limit=600):
        with (out/(label+'.txt')).open('xb') as log:
            return sp.run(['node',*args], env=variables, stdin=sp.DEVNULL, stdout=log, stderr=sp.STDOUT,
                          timeout=limit, cwd=app).returncode
    record('Check calendar types and source')
    receipt['lint']=run('lint',['node_modules/eslint/bin/eslint.js','--max-warnings=0','src/test/'+test,'src/test/'+live,'src/test/'+legacy[0]])
    receipt['tsc']=run('typescript',['--max-old-space-size=6144','node_modules/typescript/bin/tsc','--noEmit','--pretty','false','--incremental','false'])
    def exercise(label, tests, reason='', minimum=1):
        path=out/(label+'.json')
        rc=run(label, ['node_modules/vitest/vitest.mjs','run',*['src/test/'+f for f in tests],
            '--no-file-parallelism','--no-cache','--maxWorkers=1','--reporter=json','--outputFile='+str(path)], live_env)
        if not path.is_file():
            receipt['calendar'].append(dict(label=label,ok=False,exit=rc,missing=True))
            record('Inspect '+label)
            return False
        data=json.loads(path.read_bytes())
        files=data['testResults']
        rows=[a for f in files for a in f['assertionResults']]
        errors=[a for a in rows if a['status']=='failed']
        good=(len(files)==len(tests) and {Path(f['name']).name for f in files}==set(tests)
              and all(f['assertionResults'] for f in files) and not data['numPendingTests']
              and all(a['status'] in ('passed','failed') for a in rows)
              and len(rows)==data['numTotalTests'] and len(rows)>=minimum
              and len(errors)==data['numFailedTests'])
        if reason:
            good=(good and rc==1 and data['success'] is False
                  and (authority_defect(errors,reason) if isinstance(reason,dict) else
                       session_day_defect(errors) if label=='db-today' else
                       any(reason in str(a['failureMessages']) for a in errors)))
        else:
            good=good and not rc and data['success'] is True and not errors
        receipt['calendar'].append(dict(label=label,exit=rc,ok=good,checked=len(rows),
                                       failures=len(errors),reason=list(reason) if isinstance(reason,dict) else reason))
        record(('Verified ' if good else 'Inspect ')+label)
        return good
    ok=exercise('baseline',[live,test],minimum=86)
    exercise('compatibility',legacy,minimum=54)
    if ok:
        anchor="      CREATE FUNCTION pg_temp.assert_calendar("
        require(file.read_text().count(anchor)==1, 'fixture frame')
        for label,old,new,reason in [
          ('harmless','NEW.period_start > NEW.period_end','NEW.period_end < NEW.period_start',''),
          ('reverse','IF NEW.period_start > NEW.period_end THEN','IF false THEN','reversed draft period'),
          ('infinite','WHERE d.value NOT BETWEEN','WHERE false AND d.value NOT BETWEEN','nonfinite draft'),
          ('prior','OR NEW.paid_date < NEW.invoice_date THEN','OR false THEN','invalid payment'),
          ('future','IF NEW.paid_date > (clock_timestamp() AT TIME ZONE payment_zone)::date THEN','IF false THEN','service cannot bypass future-payment rule'),
          ('edit-invoice',"IF NEW.status = 'paid' AND NEW.invoice_date > NEW.paid_date THEN","IF false THEN",'later invoice date before close'),
          ('paid-date','OR i.paid_date > p_day','OR false','invalid historical evidence'),
          ('close-sequence','OR i.paid_date < i.invoice_date)','OR false)','invalid historical evidence'),
          ('ordinary','    PERFORM public.check_award_payment_dates(a.id, closure_day);\n  ELSE','    NULL;\n  ELSE','reconciled invalid paid evidence'),
          ('managed',"\n  PERFORM public.check_award_payment_dates(a.id, closure_day);\n  basis:=","\n  NULL;\n  basis:=",'invalid historical evidence at managed close'),
          ('stale','IF p_calendar_date IS DISTINCT FROM closure_day THEN','IF false THEN','stale workspace closeout day'),
          ('milestone',"'complete',closure_day,p_actor","'complete',current_date,p_actor",'milestone'),
          ('stamp','THEN stamp END,\'priorClosureBasis\'',"THEN stamp + interval '1 minute' END,'priorClosureBasis'",'returned close stamp differs'),
          ('today','(clock_timestamp() AT TIME ZONE payment_zone)::date','current_date','wrong day in all six calendars'),
          *authority_cases(),
        ]:
            require(sql.count(old)==1 and old!=new,'calendar mutation anchor '+label)
            replacement=sql.replace(old,new)
            # These are complete function replacements inside each exercise's
            # BEGIN/ROLLBACK. The application and the installed schema stay put.
            require(all(x not in replacement for x in ('\x60','\x24{','\\')),'no template escapes')
            try:
                file.write_text(raw.decode().replace(anchor,replacement+'\n'+anchor))
                require(file.read_bytes()!=raw,'mutation')
                exercise('db-'+label,[live],reason,minimum=85)
            finally:
                file.write_bytes(raw)
                require(file.read_bytes()==raw,'restore')
            source()
        # A country-map change must reach the actual application comparison.
        for label, old, new, reason in [('space','"JP":"Asia/Tokyo"','"JP": "Asia/Tokyo"',''),
            ('zone','"JP":"Asia/Tokyo"','"JP":"Europe/Paris"','Calendar mismatch for JP. Expected Asia/Tokyo.')]:
            require(sql.count(old)==1,'country anchor')
            try:
                sqlfile.write_text(sql.replace(old,new))
                exercise('country-'+label,[test],reason)
            finally:
                sqlfile.write_text(sql)
            source()
        exercise('restored',[live,test],minimum=86)
    source()
    receipt['calendarPassed']=(receipt['lint']==receipt['tsc']==0 and len(receipt['calendar'])==30 and
            all(x['ok'] for x in receipt['calendar']))
    record('Completed calendar verification')
    require(receipt['calendarPassed'],'calendar failure')
