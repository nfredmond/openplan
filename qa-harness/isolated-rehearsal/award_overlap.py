"""Manual, disposable Linux 462 overlap checks. Importing has no side effects."""
from __future__ import annotations

import hashlib
import datetime
import json
import os
from pathlib import Path
import queue
import re
import subprocess
import sys
import threading
import time
import tomllib
import uuid

PIN = 'fb23be3114250103cf8a13e62420f611d3103980'
TREE = '4423cc6518f2ff25fdc0f292ab0a787d99e2ef61'
VERSION = '20261215000300'
MIGRATION = VERSION + '_award_workspace_payment_dates.sql'
MIGRATION_SHA = '720cb75df3c352ddf22196ccef998e73123f0bfa529d395dd2cd47cb6a443a3c'
CONTAINER = 'supabase_db_award1212'
DOCKER = ['docker', '--host', 'unix:///var/run/docker.sock']
PSQL = DOCKER + ['exec', '-i', CONTAINER, 'psql', '-XqAt', '-U', 'postgres',
                 '-h', '/var/run/postgresql', '-p', '5432', '-w', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1']
SIGNATURES = {
    'reimbursement_workspace_zone': 'uuid',
    'check_award_payment_dates': 'uuid,date',
    'guard_reimbursement_request_status': '',
    'funding_award_closeout_command': 'uuid,uuid,text,text,date,text',
    'managed_award_closeout': 'uuid,uuid,uuid,text,text,text',
}


def literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def functions(sql):
    """Extract only complete reviewed 462 function definitions, not grants."""
    pattern = r'CREATE OR REPLACE FUNCTION public\.(\w+)\([\s\S]*?\bAS \$\$([\s\S]*?)\$\$;'
    found = {m[1]: (m[0], m[2].strip()) for m in re.finditer(pattern, sql)}
    if set(found) != set(SIGNATURES):
        raise RuntimeError('overlap function frame')
    return found


def terms(document):
    """Same synthetic notice terms as the pinned award-handoff test fixture."""
    return dict(
        ceiling='100.01', match='0.00',
        currency=dict(code='USD', minorUnits=2, source='Synthetic notice currency provision'),
        issued=True, issuanceDisposition=dict(state='issued', evidence='Synthetic issued notice provision', priorRevisionId=None),
        recipient='Synthetic recipient', funder='Synthetic funder', scope='Source-entered scope',
        differences='Source confirms proposal scope', commitments='Two source-confirmed reports',
        applicability='Unresolved, no geographic default', submissionReceipt='External receipt not recorded',
        scheduleCoverage='Two dates only; further reports unresolved', acceptance='not_recorded',
        acceptanceEvidence='Not recorded', acceptanceSourceId=None,
        authorization=dict(state='not_recorded', amount=None, amountCurrencyCode=None,
                           unknownReason='Authorization amount not recorded', sourceId=None,
                           authority='Unresolved', scope='Unresolved', period='Unresolved', evidence='Not recorded'),
        effective=True, effectiveEvidence='Synthetic actual notice effective provision', noticeSourceId=document,
        sources=[dict(family='kb_pdf', id=document, version='Synthetic notice v1', sourceDate='2026-10-18', citation='Page 1, conditions')],
        invoiceApplicability=[], occurrences=[dict(conditionKey='report', occurrenceKey=key,
            requirement='Report actual outputs', responsibleParty='Recipient reporting officer',
            citation=f'Page 2, report {i+1}', kind='report',
            clock=dict(kind='date_only', date='2027-04-15' if i else '2027-01-15'),
            disposition='new', legacyObligationId=None, priorOccurrenceId=None,
            reason='New actual requirement', distinctSourceIdentity='Notice report '+key,
            fulfillmentStillApplies=False) for i, key in enumerate(('first', 'second'))])


class Session:
    """Bounded psql pipe, with no inherited connection settings or saved logs."""
    def __init__(self, env, require):
        self.require = require
        self.lines = queue.Queue()
        self.process = subprocess.Popen(PSQL, env=env, stdin=subprocess.PIPE,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, bufsize=1)
        self.reader = threading.Thread(target=self._drain, daemon=True)
        self.reader.start()
        self.query("SET statement_timeout='12s'; SET lock_timeout='8s'; "
                   "SET idle_in_transaction_session_timeout='15s'; SET timezone='UTC'; "
                   "SET application_name='award-overlap';")
        require(self.query('SHOW session_replication_role;') == ['origin'], 'overlap normal triggers')
        require(self.query('SELECT current_user,current_database(),inet_server_addr() IS NULL;') == ['postgres|postgres|t'],
                'overlap local postgres connection')
        self.pid = int(self.query('SELECT pg_backend_pid();')[0])
        self.query('''CREATE FUNCTION pg_temp.capture(command text) RETURNS jsonb
          LANGUAGE plpgsql AS $capture$ DECLARE value text; state text; message text;
          BEGIN
            BEGIN EXECUTE command INTO value;
            EXCEPTION WHEN OTHERS THEN
              GET STACKED DIAGNOSTICS state=RETURNED_SQLSTATE,message=MESSAGE_TEXT;
              RETURN jsonb_build_object('state',state,'message',message);
            END;
            RETURN jsonb_build_object('state','00000','value',value);
          END $capture$;''')

    def _drain(self):
        for line in self.process.stdout:
            self.lines.put(line.rstrip('\n'))
        self.lines.put(None)

    def send(self, sql):
        token = 'OVERLAP_' + uuid.uuid4().hex
        self.process.stdin.write(sql + '\nSELECT ' + literal(token) + ';\n')
        self.process.stdin.flush()
        return token

    def collect(self, token):
        end = time.monotonic() + 18
        rows = []
        while time.monotonic() < end:
            try:
                line = self.lines.get(timeout=max(.01, end-time.monotonic()))
            except queue.Empty:
                break
            self.require(line is not None, 'overlap SQL session ended')
            if line == token:
                return rows
            rows.append(line)
            self.require(sum(map(len, rows)) < 2_000_000, 'overlap SQL output bound')
        raise RuntimeError('overlap SQL response timeout')

    def query(self, sql):
        return self.collect(self.send(sql))

    def capture(self, sql, asynchronous=False):
        token = self.send('SELECT pg_temp.capture(' + literal(sql) + ');')
        return token if asynchronous else self.result(token)

    def result(self, token):
        rows = self.collect(token)
        self.require(len(rows) == 1, 'overlap single result')
        return json.loads(rows[0])

    def close(self):
        # EOF rolls back our transaction. No backend termination or schema teardown.
        if self.process.poll() is None:
            try:
                self.process.stdin.close()
                self.process.wait(timeout=18)
            except (BrokenPipeError, subprocess.TimeoutExpired):
                # This kills only our docker client. Server timeouts still bound SQL.
                self.process.kill()
                self.process.wait(timeout=3)
        self.reader.join(timeout=1)


def check_overlap(app, output, receipt, record, require):
    """Run only after the lead provisions a fresh private 462 stack; fail closed."""
    app, output = Path(app).resolve(), Path(output).resolve()
    repo = app.parent
    checks = repo.parent / 'checks'
    stack = checks / 'stack'
    require(sys.platform == 'linux' and sys.version_info >= (3, 12), 'overlap Linux Python 3.12+')
    require(os.environ.get('SCOPE') == 'overlap' and
        os.environ.get('GITHUB_REPOSITORY') == 'nfredmond/openplan' and
        os.environ.get('GITHUB_REF') == 'refs/heads/work/rehearsal-runner-20261213' and
        os.environ.get('GITHUB_EVENT_NAME') == 'workflow_dispatch' and
        os.environ.get('GITHUB_ACTOR') == 'nfredmond' and
        os.environ.get('GITHUB_ACTIONS') == 'true', 'overlap manual scope')
    require(app.name == 'openplan' and repo.name == 'application' and
        output == repo.parent / 'evidence' and output.is_dir(), 'overlap job paths')
    run, attempt = os.environ.get('GITHUB_RUN_ID', ''), os.environ.get('GITHUB_RUN_ATTEMPT', '')
    require(bool(re.fullmatch('[0-9]+', run)) and bool(re.fullmatch('[0-9]+', attempt)), 'overlap run identity')
    env = {key: os.environ[key] for key in ('PATH', 'HOME', 'LANG') if key in os.environ}
    env.update(LC_ALL='C', TZ='UTC', GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL='/dev/null')

    def command(*args):
        result = subprocess.run(args, cwd=repo, env=env, stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30, text=True)
        require(result.returncode == 0 and len(result.stdout) < 4_000_000, 'overlap local command')
        return result.stdout.strip()

    def source():
        require(command('git', 'rev-parse', 'HEAD') == PIN and
            command('git', 'rev-parse', 'HEAD^{tree}') == TREE, 'overlap source identity')
        require(not command('git', 'status', '--porcelain', '--untracked-files=all'), 'overlap clean source')
        # Also detects assumed-unchanged tracked files, without changing the index.
        for item in command('git', 'ls-tree', '-rz', 'HEAD').split('\0'):
            if not item:
                continue
            header, rel = item.split('\t', 1)
            mode, kind, expected = header.split()
            path = repo / rel
            if mode == '120000':
                require(rel=='.agents/skills' and path.is_symlink() and
                        os.readlink(path)=='../.claude/skills', 'overlap expected skills link')
                raw=os.fsencode(os.readlink(path))
            else:
                require(kind=='blob' and mode in ('100644','100755') and path.is_file()
                        and not path.is_symlink(), 'overlap regular source')
                raw=path.read_bytes()
            require(hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest() == expected,
                    'overlap checked-in bytes')
        require(not any(p for p in app.glob('.env*') if not p.name.endswith('.example')),
                'overlap no application environment')
        require(not (app/'supabase/.temp/project-ref').exists() and
                not (stack/'supabase/.temp/project-ref').exists(), 'overlap no remote link')

    source()
    files = sorted((app/'supabase/migrations').glob('*.sql'))
    migration = app/'supabase/migrations'/MIGRATION
    require(len(files) == 462 and files[-1] == migration and
        hashlib.sha256(migration.read_bytes()).hexdigest() == MIGRATION_SHA, 'overlap migration bytes')
    sql_functions = functions(migration.read_text())
    config = tomllib.loads((stack/'supabase/config.toml').read_text())
    require(config['project_id'] == 'award1212' and config['db']['port'] == 58592 and
        config['api']['port'] == 58591 and config['auth']['site_url'] == 'http://localhost:3590' and
        config['auth']['additional_redirect_urls'] == ['http://localhost:3590','http://127.0.0.1:3590'] and
        config['inbucket']['enabled'] is True and config['inbucket']['port'] == 58594 and
        config['studio']['enabled'] is False and
        not config['auth']['email'].get('smtp', {}).get('enabled', False), 'overlap local config')
    require(not list((stack/'supabase').glob('.env*')), 'overlap no stack environment')
    bridge = 'measure-job-' + run + '-' + attempt
    network = json.loads(command(*DOCKER, 'network', 'inspect', bridge))[0]
    require(bool(receipt.get('stages')), 'overlap job start record')
    started = datetime.datetime.fromisoformat(receipt['stages'][0][1])
    require(started.tzinfo is not None, 'overlap aware job start')
    def created_this_job(value):
        # Docker uses nanoseconds. Python accepts these and retains microseconds.
        return started <= datetime.datetime.fromisoformat(value.replace('Z','+00:00')) <= datetime.datetime.now(datetime.timezone.utc)
    require(network['Driver'] == 'bridge' and not network.get('Ingress') and
        created_this_job(network['Created']) and
        network['Options'].get('com.docker.network.bridge.host_binding_ipv4') == '127.0.0.1',
        'overlap loopback bridge')
    names = command(*DOCKER, 'ps', '-a', '--filter', 'label=com.supabase.cli.project=award1212',
                    '--format', '{{.Names}}').splitlines()
    require({'supabase_'+s+'_award1212' for s in ('db','auth','kong','rest','storage','inbucket')} <= set(names)
        and len(names) == len(set(names)), 'overlap private containers')
    for name in names:
        require(bool(re.fullmatch('supabase_[a-z0-9_]+_award1212', name)), 'overlap container name')
        # Never inspect Config.Env, which contains local stack credentials.
        info = json.loads(command(*DOCKER, 'inspect', '--format',
            '{"networks":{{json .NetworkSettings.Networks}},"ports":{{json .NetworkSettings.Ports}},'
            '"mode":{{json .HostConfig.NetworkMode}},"running":{{json .State.Running}},'
            '"created":{{json .Created}},"image":{{json .Config.Image}},'
            '"labels":{{json .Config.Labels}}}', name))
        require(set(info['networks']) == {bridge} and info['running'] is True and created_this_job(info['created']) and
            info['mode'] not in ('host', 'container') and
            info['labels'].get('com.supabase.cli.project') == 'award1212', 'overlap isolated service')
        for bindings in info['ports'].values():
            for binding in bindings or []:
                require(binding['HostIp'] == '127.0.0.1' and
                        binding['HostPort'] in ('58590','58591','58592','58593','58594'), 'overlap loopback ports')
        if name == CONTAINER:
            require(info['ports'].get('5432/tcp') == [{'HostIp':'127.0.0.1','HostPort':'58592'}], 'overlap database port')
            require(info['image'] == 'public.ecr.aws/supabase/postgres:17.11.0.006', 'overlap database image')
    require(set(network['Containers']) == set(command(*DOCKER, 'inspect', '--format', '{{.Id}}', n) for n in names),
            'overlap network peers')
    observer = Session(env, require)
    report = dict(source=PIN, tree=TREE, migrationSha256=MIGRATION_SHA, acceptanceClaim=False,
                  syntheticOnly=True, checks=[], complete=False)
    receipt['overlap'] = report
    record('Verified overlap scope, source and local network')
    try:
        rows = observer.query("SELECT version||'_'||name FROM supabase_migrations.schema_migrations ORDER BY version;")
        require(rows == [p.stem for p in files], 'overlap exact installed 462 history')
        require(observer.query("SELECT count(*) FROM pg_stat_activity WHERE application_name='award-overlap';") == ['1'],
                'overlap sole operator')
        require(observer.query("SELECT count(*) FROM pg_trigger WHERE tgname='aaa_handoff_statement' AND tgenabled='O' "
            "AND tgrelid=ANY(ARRAY['public.funding_awards'::regclass,'public.billing_invoice_records'::regclass,"
            "'public.workspace_members'::regclass,'public.workspaces'::regclass]);") == ['4'], 'overlap entry triggers enabled')
        report['catalog'] = '462|' + VERSION
        # Tenant data, users and object identities must all be absent before our first write.
        observer.query('''DO $empty$ DECLARE t record; populated boolean; BEGIN
          FOR t IN SELECT DISTINCT table_schema,table_name FROM information_schema.columns
            WHERE table_schema='public' AND column_name='workspace_id'
            UNION SELECT 'public','workspaces' UNION SELECT 'auth','users'
            UNION SELECT 'storage','objects' LOOP
            EXECUTE format('SELECT EXISTS(SELECT FROM %I.%I)',t.table_schema,t.table_name) INTO populated;
            IF populated THEN RAISE EXCEPTION 'overlap disposable source is not empty'; END IF;
          END LOOP;
        END $empty$;''')
        originals = {}
        def body(name):
            sig = 'public.'+name+'('+SIGNATURES[name]+')'
            return json.loads(observer.query('SELECT to_json(prosrc) FROM pg_proc WHERE oid='+literal(sig)+'::regprocedure;')[0])
        for name, (_, expected) in sql_functions.items():
            originals[name] = body(name)
            require(originals[name].strip() == expected, 'overlap installed function bytes')
        wrapper = (app/'supabase/migrations/20261024200200_managed_award_reopen_status.sql').read_text()
        wrapper = wrapper[wrapper.index('CREATE OR REPLACE FUNCTION public.managed_award_closeout(p_actor uuid,p_award uuid,p_expected uuid,p_event text,p_note text)'):]
        wrapper_body = json.loads(observer.query("SELECT to_json(prosrc) FROM pg_proc WHERE oid="
            "'public.managed_award_closeout(uuid,uuid,uuid,text,text)'::regprocedure;")[0])
        require(wrapper_body.strip() == functions_for_one(wrapper), 'overlap installed five-argument wrapper')
        report['functionBodySha256'] = {n:hashlib.sha256(b.encode()).hexdigest() for n,b in originals.items()}
        record('Verified empty disposable source and installed 462 functions')

        def snapshot(ids):
            queries = {'award':('funding_awards','id',ids['award']), 'project':('projects','id',ids['project']),
                'requests':('billing_invoice_records','funding_award_id',ids['award']),
                'milestones':('project_milestones','funding_award_id',ids['award']),
                'receipts':('funding_award_closure_receipts','award_id',ids['award']),
                'revisions':('funding_award_handoff_revisions','award_id',ids['award'])}
            return {key: observer.query('SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id),\'[]\'::jsonb) '
                'FROM public.'+table+' t WHERE '+column+'='+literal(value)+';')[0]
                for key,(table,column,value) in queries.items()}

        def seed(entry, role, calendar, payment):
            ids = {k:str(uuid.uuid4()) for k in ('actor','backup','workspace','project','award','opportunity','document','request')}
            q = {k:literal(v) for k,v in ids.items()}
            # Opposite civil days are at least 25 hours apart; no frozen database clock.
            days = json.loads(observer.query("SELECT json_build_object('old',(clock_timestamp() AT TIME ZONE 'Pacific/Kiritimati')::date,"
                "'new',(clock_timestamp() AT TIME ZONE 'Pacific/Pago_Pago')::date,'safe',"
                "least(extract(epoch FROM (clock_timestamp() AT TIME ZONE 'Pacific/Kiritimati')::time),"
                "86400-extract(epoch FROM (clock_timestamp() AT TIME ZONE 'Pacific/Kiritimati')::time),"
                "extract(epoch FROM (clock_timestamp() AT TIME ZONE 'Pacific/Pago_Pago')::time),"
                "86400-extract(epoch FROM (clock_timestamp() AT TIME ZONE 'Pacific/Pago_Pago')::time))>120);")[0])
            require(days['safe'] is True and days['old'] > days['new'], 'overlap stable opposing dates')
            zone = 'Pacific/Kiritimati' if calendar else 'UTC'
            observer.query(f'''BEGIN;
              INSERT INTO auth.users(id,email) VALUES({q['actor']},{literal(ids['actor']+'@example.test')}),
                ({q['backup']},{literal(ids['backup']+'@example.test')});
              INSERT INTO public.workspaces(id,name,slug,time_zone) VALUES({q['workspace']},'Synthetic overlap',{q['workspace']},{literal(zone)});
              INSERT INTO public.workspace_members(workspace_id,user_id,role) VALUES
                ({q['workspace']},{q['actor']},{literal(role)}),({q['workspace']},{q['backup']},'owner');
              INSERT INTO public.projects(id,workspace_id,name) VALUES({q['project']},{q['workspace']},'Synthetic overlap');
              INSERT INTO public.funding_opportunities(id,workspace_id,project_id,title,pursuit_kind)
                VALUES({q['opportunity']},{q['workspace']},{q['project']},'Synthetic overlap','grant');
              INSERT INTO public.funding_awards(id,workspace_id,project_id,funding_opportunity_id,title,awarded_amount,spending_status)
                VALUES({q['award']},{q['workspace']},{q['project']},{q['opportunity']},'Synthetic overlap',100.01,'active'); COMMIT;''')
            if entry != 'ordinary':
                payload = literal(json.dumps(terms(ids['document']), separators=(',',':')))
                observer.query(f'''BEGIN;
                  INSERT INTO storage.objects(bucket_id,name,metadata)
                    VALUES('kb-documents',{literal(ids['workspace']+'/'+ids['document']+'/notice.pdf')},'{{"size":5}}');
                  INSERT INTO public.kb_documents(id,workspace_id,title,source_kind,content_type,byte_size,checksum,storage_ref,status)
                    VALUES({q['document']},{q['workspace']},'Synthetic notice identity','uploaded_pdf','application/pdf',5,repeat('a',64),
                    {literal('storage://kb-documents/'+ids['workspace']+'/'+ids['document']+'/notice.pdf')},'stored');
                  SET LOCAL ROLE service_role;
                  DO $handoff$ DECLARE preview jsonb; result jsonb; BEGIN
                    preview:=public.award_handoff_command({q['actor']},{q['award']},'preview',
                      jsonb_build_object('requestKey',gen_random_uuid(),'opportunityId',{q['opportunity']},'terms',{payload}::jsonb));
                    result:=public.award_handoff_command({q['actor']},{q['award']},'apply',preview->'reviewed',preview->>'reviewHash',
                      (SELECT jsonb_agg(jsonb_build_object('id',s->>'id','checksum',s->>'checksum','byteSize',s->'byteSize','objectIdentity',s->'objectIdentity'))
                       FROM jsonb_array_elements(preview->'reviewed'->'state'->'sources') s));
                    IF result->>'revisionId' IS NULL THEN RAISE EXCEPTION 'overlap managed fixture absent'; END IF;
                  END $handoff$; COMMIT;''')
            paid = literal(days['new'])+'::date-1' if calendar else "(clock_timestamp() AT TIME ZONE 'UTC')::date-1"
            observer.query(f'''BEGIN; SET LOCAL ROLE service_role;
              INSERT INTO public.billing_invoice_records(id,workspace_id,project_id,funding_award_id,invoice_number,status,
                amount,retention_amount,retention_percent,net_amount,currency_code,award_handoff_revision_id,invoice_date)
                SELECT {q['request']},{q['workspace']},{q['project']},{q['award']},'Synthetic overlap','draft',100.01,0,0,100.01,
                  'USD',current_handoff_revision_id,{paid}-2 FROM public.funding_awards WHERE id={q['award']};
              UPDATE public.billing_invoice_records SET status='approved_for_payment' WHERE id={q['request']};
              {'' if payment else f"UPDATE public.billing_invoice_records SET status='paid',paid_date={paid} WHERE id={q['request']};"}
              COMMIT;''')
            return ids, q, days

        def blocked(waiter, holder):
            end = time.monotonic()+4
            while time.monotonic() < end:
                result = observer.query(f"SELECT count(*) FROM pg_stat_activity WHERE pid={waiter.pid} "
                    f"AND state='active' AND wait_event_type='Lock' AND {holder.pid}=ANY(pg_blocking_pids(pid));")
                if result == ['1']:
                    # The actual entry mutex must be held, not a timing guess.
                    require(observer.query(f"SELECT count(*) FROM pg_locks WHERE pid={holder.pid} AND granted "
                        "AND locktype='advisory' AND classid=713 AND objid=1 AND objsubid=2;") == ['1'], 'overlap entry mutex')
                    return
                time.sleep(.04)
            raise RuntimeError('overlap expected blocker absent')

        def persisted(q, entry, payment, zone, day):
            if payment:
                require(observer.query(f"SELECT count(*) FROM public.billing_invoice_records WHERE id={q['request']} "
                    f"AND status='paid' AND paid_date={literal(day)}::date AND amount=100.01 AND net_amount=100.01;") == ['1'],
                    'overlap exact payment persisted')
                return
            require(observer.query(f"SELECT count(*) FROM public.funding_awards WHERE id={q['award']} "
                f"AND spending_status='fully_spent' AND closure_basis='earned_coverage' AND closed_at IS NOT NULL AND closed_by={q['actor']};") == ['1'],
                'overlap exact close persisted')
            require(observer.query(f"SELECT count(*) FROM public.project_milestones m JOIN public.funding_awards a ON a.id=m.funding_award_id "
                f"WHERE a.id={q['award']} AND m.milestone_type='closeout' AND m.actual_date=(a.closed_at AT TIME ZONE {literal(zone)})::date;") == ['1'],
                'overlap decision instant and calendar')
            require(observer.query(f"SELECT count(*) FROM public.funding_award_closure_receipts WHERE award_id={q['award']} "
                f"AND actor_id={q['actor']} AND event='earned_coverage';") == ['0' if entry == 'ordinary' else '1'],
                'overlap exact close receipt')

        def one(kind, entry='ordinary', role='admin', reverse=False, mode='baseline'):
            calendar, payment = kind != 'role', kind == 'payment'
            ids, q, days = seed(entry, role, calendar, payment)
            require(observer.query(f"SELECT role FROM public.workspace_members WHERE workspace_id={q['workspace']} "
                f"AND user_id={q['actor']};") == [role], 'overlap reviewed current role')
            before = snapshot(ids)
            if payment:
                action = f"UPDATE public.billing_invoice_records SET status='paid',paid_date={literal(days['old'])}::date WHERE id={q['request']} RETURNING status"
            elif entry == 'ordinary':
                day = literal(days['old'])+'::date' if calendar else "(clock_timestamp() AT TIME ZONE 'UTC')::date"
                action = f"SELECT public.funding_award_closeout_command({q['actor']},{q['award']},'earned_coverage','Synthetic overlap',{day},NULL)->>'status'"
            else:
                extra = ',NULL' if entry == 'managed-six' else ''
                action = f"SELECT public.managed_award_closeout({q['actor']},{q['award']},current_handoff_revision_id,'earned_coverage','Synthetic overlap'{extra})->>'status' FROM public.funding_awards WHERE id={q['award']}"
            edit = (f"UPDATE public.workspaces SET time_zone='Pacific/Pago_Pago' WHERE id={q['workspace']} RETURNING 'updated'" if calendar else
                f"UPDATE public.workspace_members SET role='member' WHERE workspace_id={q['workspace']} AND user_id={q['actor']} RETURNING 'updated'")
            a, b = Session(env, require), None
            try:
                b = Session(env, require)
                a.query('BEGIN ISOLATION LEVEL READ COMMITTED;')
                b.query('BEGIN ISOLATION LEVEL READ COMMITTED;')
                if reverse:
                    a.query('SET LOCAL ROLE service_role;')
                    accepted = a.capture(action)
                    require(accepted == {'state':'00000','value':'paid' if payment else 'closed'}, 'overlap first authorized decision')
                    token = b.capture(edit, asynchronous=True)
                    blocked(b, a)
                    a.query('COMMIT;')
                    result = b.result(token)
                    require(result == {'state':'00000','value':'updated'}, 'overlap later edit')
                    b.query('COMMIT;')
                    after = snapshot(ids)
                    require(after != before, 'overlap successful decision persisted')
                    persisted(q, entry, payment, 'Pacific/Kiritimati' if calendar else 'UTC', days['old'])
                    if not payment:
                        require(all(after[k] == before[k] for k in ('requests','revisions')), 'overlap reverse history preserved')
                    else:
                        require(all(after[k] == before[k] for k in ('award','milestones','receipts','revisions')), 'overlap reverse payment preservation')
                    outcome = 'authorized decision committed before blocked edit'
                else:
                    require(a.capture(edit) == {'state':'00000','value':'updated'}, 'overlap first edit')
                    b.query('SET LOCAL ROLE service_role;')
                    token = b.capture(action, asynchronous=True)
                    blocked(b, a)
                    a.query('COMMIT;')
                    result = b.result(token)
                    b.query('COMMIT;')
                    expected = ('42501','Current award administrator required') if kind == 'role' else (
                        ('23514','The payment date cannot be in the future') if payment else
                        ('PT409','The workspace day changed. Review the closeout again'))
                    intact = snapshot(ids) == before
                    refused = result.get('state') == expected[0] and result.get('message') == expected[1]
                    if mode == 'fault':
                        require(result == {'state':'00000','value':'paid' if payment else 'closed'} and not intact,
                                'overlap fault must kill exact refusal and preservation check')
                        persisted(q, entry, payment, 'Pacific/Pago_Pago' if calendar else 'UTC', days['old'])
                        outcome = 'targeted fault killed expected refusal and preservation'
                    else:
                        require(refused and intact, 'overlap precise refusal and unchanged affected rows')
                        # Fresh authorization/date succeeds after a clean, side-effect-free refusal.
                        if kind == 'role':
                            observer.query(edit.replace("role='member'", 'role='+literal(role))+';')
                        fresh = action.replace(literal(days['old'])+'::date', literal(days['new'])+'::date') if calendar else action
                        fresh_session = Session(env, require)
                        try:
                            fresh_session.query('BEGIN; SET LOCAL ROLE service_role;')
                            require(fresh_session.capture(fresh) == {'state':'00000','value':'paid' if payment else 'closed'},
                                    'overlap fresh authorized decision')
                            fresh_session.query('COMMIT;')
                        finally:
                            fresh_session.close()
                        require(snapshot(ids) != before, 'overlap fresh decision persisted')
                        persisted(q, entry, payment, 'Pacific/Pago_Pago' if calendar else 'UTC', days['new'])
                        after = snapshot(ids)
                        keep = ('award','milestones','receipts','revisions') if payment else ('requests','revisions')
                        require(all(after[k] == before[k] for k in keep), 'overlap fresh history preservation')
                        outcome = expected[0] + '; unchanged; fresh authorized decision committed'
                # Verify the first edit actually persisted, without publishing random IDs.
                if calendar:
                    require(observer.query(f"SELECT time_zone FROM public.workspaces WHERE id={q['workspace']};") == ['Pacific/Pago_Pago'], 'overlap calendar edit persisted')
                else:
                    expected_role = 'member' if reverse or mode == 'fault' else role
                    require(observer.query(f"SELECT role FROM public.workspace_members WHERE workspace_id={q['workspace']} AND user_id={q['actor']};") == [expected_role], 'overlap role edit persisted')
                report['checks'].append(dict(kind=kind, entry=entry, role=role, reverse=reverse,
                    mode=mode, blocked=True, entryMutex=True, observedSqlstate=result['state'], outcome=outcome, passed=True))
                record('Verified overlap '+mode+' '+entry+' '+kind+' '+role+(' reverse' if reverse else ' forward'))
            finally:
                a.close()
                if b is not None:
                    b.close()

        for entry in ('ordinary','managed-five','managed-six'):
            for role in ('owner','admin'):
                for reverse in (False, True):
                    one('role', entry, role, reverse)
        for kind in ('payment','closure'):
            for reverse in (False, True):
                one(kind, reverse=reverse)
        # Function-only mutations in the disposable catalog. Never edit migrations/history.
        selected = [('role','ordinary'),('role','managed-five'),('role','managed-six'),('payment','ordinary'),('closure','ordinary')]
        for kind, entry in selected:
            name = ('guard_reimbursement_request_status' if kind == 'payment' else
                    'managed_award_closeout' if entry != 'ordinary' else 'funding_award_closeout_command')
            definition = sql_functions[name][0]
            if kind == 'role':
                anchor = "role IN ('owner', 'admin')" if entry == 'ordinary' else "role IN ('owner','admin')"
                harmless, fault = "role IN ('admin','owner')", "role IN ('owner','admin','member')"
            elif kind == 'payment':
                anchor = 'IF NEW.paid_date > (clock_timestamp() AT TIME ZONE payment_zone)::date THEN'
                harmless = 'IF (clock_timestamp() AT TIME ZONE payment_zone)::date < NEW.paid_date THEN'
                fault = 'IF false THEN'
            else:
                anchor = 'IF p_calendar_date IS DISTINCT FROM closure_day THEN'
                harmless = 'IF closure_day IS DISTINCT FROM p_calendar_date THEN'
                fault = 'IF false THEN'
            require(definition.count(anchor) == 1 and anchor != harmless and anchor != fault, 'overlap unique mutation')
            for mode, replacement in (('harmless',harmless),('fault',fault)):
                try:
                    changed = definition.replace(anchor, replacement)
                    observer.query(changed)
                    require(body(name).strip() == functions_for_one(changed), 'overlap mutation installed')
                    one(kind, entry, mode=mode)
                finally:
                    observer.query(definition)
                    require(body(name) == originals[name], 'overlap original function restored exactly')
            one(kind, entry, mode='restored')
        require(len(report['checks']) == 31 and all(c['passed'] for c in report['checks']), 'overlap complete case matrix')
        for name in originals:
            require(body(name) == originals[name], 'overlap final originals')
        require(observer.query("SELECT version||'_'||name FROM supabase_migrations.schema_migrations ORDER BY version;") == rows,
                'overlap migration history unchanged')
        source()
        report['complete'] = True
        record('Completed 31 synthetic overlap checks with original functions restored')
    finally:
        observer.close()


def functions_for_one(definition):
    """Compare the exact installed body of a single disposable replacement."""
    match = re.search(r'\bAS \$\$([\s\S]*?)\$\$;', definition)
    if not match:
        raise RuntimeError('overlap replacement frame')
    return match[1].strip()
