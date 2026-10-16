#!/usr/bin/env python3
"""Parent-only admitted stages. No container creation, helper start or bootstrap."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time
from urllib.parse import urlparse
from prepare import (APP_TREE, BASE, CASES, GUARD, LOCK, PACKET, PG_IMAGE, PRIVATE,
                     REPO, ROUTE, SOURCE, git, json_bytes, mutate, sha, write)

PROTECTED = 'a4181e334bb0da63e213aaea5966d163e24faab58ddb3e6122665b3c41042cce'
PGRST_IMAGE = 'sha256:2f8e7b656f09db697a8875177694b417b35cb76c21370de07fc54e711e902326'
STAGES = ['preflight','fixtures',*CASES,'final']


def require(value, reason):
    if not value:
        raise RuntimeError(reason)


def private_json(path):
    path = Path(path)
    require(path.is_file() and not path.is_symlink(), 'Required private file absent or symlinked')
    require(path.stat().st_mode & 0o777 == 0o600, 'Required private file is not 0600')
    return json.loads(path.read_text())


def validate(admission, config, manifest, manifest_sha, now=None):
    now = time.time() if now is None else now
    require(admission.get('schema') == 'openplan.pending-schema-native-admission.v2', 'Admission schema differs')
    require(admission.get('parentAuthorized') is True, 'Parent runtime authorization missing')
    require(admission.get('expiresEpoch',0) > now, 'Admission expired')
    require(admission.get('manifestSha256') == manifest_sha, 'Manifest seal differs')
    require(admission.get('sourceCommit') == SOURCE and admission.get('appTree') == APP_TREE, 'Candidate binding differs')
    require(admission.get('baselineCommit') == BASE, 'Baseline binding differs')
    require(re.fullmatch(r'[0-9a-f]{40}',admission.get('independentReviewCommit','')) is not None, 'Independent review receipt missing')
    require(admission['independentReviewCommit'] not in ['375b3fe029373ebc7af5a47eaa060ac49db95788',
      '0e8bdfd7ffe0bc3cb3339df684570c7413a92c14'],'Failed or self-reviewed r1 candidate cannot admit r2')
    target = admission.get('target',{})
    require(re.fullmatch(r'[0-9a-f]{64}',target.get('pgContainerId','')) is not None, 'New PostgreSQL identity missing')
    require(target.get('pgContainerId') != PROTECTED, 'Protected cluster refused')
    require(target.get('pgrstContainerId') != target.get('pgContainerId') and
            re.fullmatch(r'[0-9a-f]{64}',target.get('pgrstContainerId','')) is not None, 'Exclusive helper identity missing')
    require(target.get('pgImage') == PG_IMAGE and target.get('pgrstImage') == PGRST_IMAGE, 'Image pin differs')
    require(target.get('pgrstVersion') == '14.15', 'PostgREST binary attestation differs')
    require(re.fullmatch(r'openplan_pr330_pending_schema_[a-f0-9]{12,32}',target.get('database','')) is not None, 'Owned database prefix differs')
    require(isinstance(target.get('oid'),int) and target['oid'] not in [6056500,6072103,6087679], 'Protected or absent OID')
    require(re.fullmatch(r'[0-9]+',target.get('systemIdentifier','')) is not None, 'Native system identifier absent')
    require(admission.get('capacity') == {'postgresMemoryBytes':1073741824,'postgresSwapBytes':0,
      'postgresCpu':0.5,'postgrestMemoryBytes':536870912,'postgrestSwapBytes':0,'postgrestCpu':0.5,
      'runnerHeapBytes':1073741824,'exclusive':True}, 'Capacity admission differs')
    require(admission.get('bootstrap',{}).get('method') in ['official-cached-platform-plus-418','reviewed-417-metadata-plus-15'], 'Bootstrap method absent')
    for key in ['receiptSha256','platformInventorySha256','migrationHistorySha256','staticSourcesSha256']:
        require(re.fullmatch(r'[a-f0-9]{64}',admission['bootstrap'].get(key,'')) is not None, 'Reviewed bootstrap receipt missing: '+key)
    require(admission['bootstrap'].get('reviewed') is True, 'Bootstrap review missing')
    require(admission['bootstrap'].get('copiedProtectedData') is False, 'Protected data copying refused')
    require(admission['bootstrap'].get('ran419Or420') is False, '419/420 downgrade refused')
    require(config.get('pgDatabase') == target['database'], 'Native database differs')
    require(config.get('pgHost') == '127.0.0.1', 'Native target is not loopback')
    require(config.get('pgUser') == 'supabase_admin', 'Native inventory/ACL role differs')
    require(isinstance(config.get('pgPort'),int) and 1024 < config['pgPort'] < 65536, 'Native port differs')
    url = urlparse(config.get('supabaseUrl',''))
    require(url.scheme == 'http' and url.hostname == '127.0.0.1' and url.port == target.get('restPort')
            and url.path in ['', '/'] and not url.username and not url.password and not url.query and not url.fragment,
            'REST target differs')
    require(config['pgPort'] != url.port, 'Native and REST listener collide')
    for name in ['anonKey','actorJwt','serviceJwt']:
        require(isinstance(config.get(name),str) and bool(config[name]), 'Fresh credential input absent')
    require(manifest.get('pgImage') == PG_IMAGE and manifest.get('bootstrapReceiptRequired') is True, 'Preparation manifest differs')


def durable_append(path, record):
    with path.open('a',encoding='utf8') as stream:
        os.chmod(path,0o600)
        stream.write(json.dumps(record,sort_keys=True)+'\n')
        stream.flush()
        os.fsync(stream.fileno())
    fd = os.open(path.parent,os.O_DIRECTORY)
    try: os.fsync(fd)
    finally: os.close(fd)


class Run:
    def __init__(self, stage, admission, config):
        self.stage, self.admission, self.config = stage,admission,config
        self.root = PRIVATE/'runs'/stage
        self.root.mkdir(mode=0o700)  # an existing stage is never replayed
        self.journal = self.root/'execution-journal.jsonl'
        self.n = 0

    def event(self,event,**fields):
        durable_append(self.journal,{'atEpoch':time.time(),'stage':self.stage,'event':event,**fields})

    def command(self,name,argv,env,mutator=False):
        self.n += 1
        output = self.root/f'{self.n:02d}-{name}.private.log'
        self.event('x-intent' if mutator else 'read-intent', operation=name, sequence=self.n,
                   argvSha256=sha(json_bytes(argv)),output=output.name)
        with output.open('xb') as log:
            os.chmod(output,0o600)
            try:
                process = subprocess.Popen(argv,cwd=REPO,env=env,stdout=log,stderr=subprocess.STDOUT,start_new_session=True)
                self.event('returned-process-id',operation=name,pid=process.pid,processGroup=process.pid,sequence=self.n)
                code = process.wait(timeout=140)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid,signal.SIGTERM)  # only this newly created process group
                try: code = process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid,signal.SIGKILL)
                    code = process.wait()
                self.event('timeout-no-replay',operation=name,exit=code,sequence=self.n)
                raise RuntimeError('Owned runner timeout; retained, no replay')
            finally:
                log.flush()
                os.fsync(log.fileno())
        self.event('returned',operation=name,sequence=self.n,exit=code,output=output.name,sha256=sha(output.read_bytes()))
        return code,output

    def env(self):
        return {'PATH':'/usr/bin:/bin','HOME':str(PRIVATE/'home'),'TMPDIR':str(PRIVATE/'tmp'),
                'XDG_CACHE_HOME':str(PRIVATE/'cache'),'PYTHONDONTWRITEBYTECODE':'1','NODE_OPTIONS':'--max-old-space-size=1024'}

    def sql(self,name,sql,mutator=False):
        file = self.root/(f'{self.n+1:02d}-'+name+'.sql')
        write(file,sql)
        self.event('sealed-sql-input',operation=name,file=file.name,sha256=sha(file.read_bytes()))
        target = self.admission['target']
        env = self.env() | {'PGHOST':self.config['pgHost'],'PGPORT':str(self.config['pgPort']),
          'PGDATABASE':self.config['pgDatabase'],'PGUSER':self.config['pgUser'],
          'PGPASSFILE':str(PRIVATE/'pgpass'),'PGCONNECT_TIMEOUT':'5','PGSSLMODE':'disable'}
        argv = ['/usr/bin/psql','-X','-q','-A','-t','--no-password','-v','ON_ERROR_STOP=1',
          '-v','expected_database='+target['database'],'-v','expected_oid='+str(target['oid']),
          '-v','expected_system_identifier='+target['systemIdentifier'],'-f',str(file)]
        code,output = self.command(name,argv,env,mutator)
        require(code == 0,'Native SQL failed; private output retained: '+output.name)
        return output

    def preflight(self):
        output = self.sql('preflight',(PRIVATE/'sql/preflight.sql').read_text())
        inventory = json.loads(output.read_text())
        history_sha = sha(json_bytes(inventory['history']))
        require(history_sha == self.admission['bootstrap']['migrationHistorySha256'], 'Installed history receipt differs')
        posture = {key:inventory[key] for key in ['roles','memberships','extensions','relations']}
        require(sha(json_bytes(posture)) == self.admission['bootstrap']['platformInventorySha256'], 'Installed platform posture differs')
        self.event('preflight-accepted',inventorySha256=sha(output.read_bytes()))
        return inventory

    def acl(self):
        output = self.sql('acl-inventory',GUARD+"""SELECT jsonb_build_object('raw',relacl::text,'select',(
 SELECT coalesce(jsonb_agg(jsonb_build_object('grantor',pg_get_userbyid(grantor),
 'grantable',is_grantable) ORDER BY grantor),'[]') FROM aclexplode(relacl)
 WHERE grantee=(SELECT oid FROM pg_roles WHERE rolname='authenticated') AND privilege_type='SELECT'))
 FROM pg_class WHERE oid='public.projects'::regclass;
""")
        acl = json.loads(output.read_text())
        require(len(acl['select']) == 1,'Permission control requires one direct authenticated SELECT grant')
        grantor = acl['select'][0]['grantor']
        require(re.fullmatch(r'[a-z_][a-z0-9_]*',grantor) is not None, 'Unexpected ACL grantor')
        suffix = ' WITH GRANT OPTION' if acl['select'][0]['grantable'] else ''
        restore = GUARD+f'SET ROLE "{grantor}";\nGRANT SELECT ON public.projects TO authenticated{suffix};\nRESET ROLE;\n'
        write(self.root/'acl-restore.sql',restore)
        write(self.root/'acl-before.json',json_bytes(acl))
        return acl,restore

    def route(self):
        original = (PRIVATE/'candidate/original.ts').read_bytes()
        target = PRIVATE/'candidate/route.ts'
        require(target.read_bytes() == original, 'Candidate not restored before stage')
        acl_before = restore = None
        mutated_acl = False
        try:
            self.event('x-intent',operation='private-source-mutation',sourceSha256=sha(original),kind=self.stage)
            target.write_text(mutate(original.decode(),self.stage))
            self.event('returned',operation='private-source-mutation',sourceSha256=sha(target.read_bytes()))
            if self.stage == 'permission':
                acl_before,restore = self.acl()
                mutated_acl = True  # finally restores even after a lost revoke acknowledgement
                self.sql('acl-revoke',GUARD+"REVOKE SELECT ON public.projects FROM authenticated;\n",True)
                output = self.sql('acl-check',GUARD+"SELECT NOT has_table_privilege('authenticated','public.projects','SELECT');\n")
                require(output.read_text().strip() == 't','Inherited or PUBLIC SELECT bypasses permission control')
            env = self.env() | {'NODE_ENV':'test','NATIVE_PRIVATE_ROOT':str(PRIVATE),
              'NATIVE_RUN_ROOT':str(self.root),'NATIVE_STAGE':self.stage,'NATIVE_PACKET_ROOT':str(PACKET),
              'NATIVE_REPO_ROOT':str(REPO),'NATIVE_CACHE_ROOT':str(PRIVATE/'cache'/self.stage)}
            donor = Path('/home/nathaniel/.t3/worktrees/openplan/t3-0f743997/openplan/node_modules')
            # Packet-local resolution and private candidate resolution need the same donor.
            for link in [PACKET/'node_modules',PRIVATE/'candidate/node_modules']:
                require(link.is_symlink() and link.resolve() == donor,'Prepared module-resolution link absent')
            argv = ['/usr/bin/node',str(donor/'vitest/vitest.mjs'),'run','--configLoader','runner',
                    '--config',str(PACKET/'vitest.config.mts')]
            code,log = self.command('route',argv,env,True)
            result = private_json(self.root/'result.json')
            if self.stage == 'disabled':
                require(code == 1 and 'disabled fallback must fail the expected route status 200' in log.read_text()
                  and result.get('verdict') == 'targeted_behavior_failure'
                  and result.get('status') == 500 and result.get('artifactCount') == 0
                  and result.get('failedAssertion') == 'expected route status 200', 'Not a targeted mutation kill')
            else:
                expected = 'refusal_observed' if self.stage in ['unrelated','permission'] else 'observed'
                require(code == 0 and result.get('verdict') == expected, 'Route assertion or runner failure')
            audits = []
            for line in log.read_text().splitlines():
                if line.startswith('{'):
                    try: record = json.loads(line)
                    except ValueError: continue
                    if record.get('subsystem') == 'openplan/api': audits.append(record)
            warnings = [r for r in audits if r.get('event') == 'report_project_columns_schema_pending']
            if self.stage in ['baseline','harmless','restored']:
                require(len(warnings) == 1 and warnings[0]['context']['fieldGroup'] == 'jurisdiction', 'Actual audit warning differs')
                require(not [r for r in audits if r.get('level') == 'error'], 'Unexpected real audit error')
            else:
                require(not warnings,'Refusal performed a narrowed retry')
            write(self.root/'audits.json',json_bytes(audits))
            if self.stage in ['harmless','restored']:
                baseline = private_json(PRIVATE/'runs/baseline/result.json')
                require(result['pending'] == baseline['pending'], 'Pending payload changed on unchanged project')
                require(result['generatedAt'] != baseline['generatedAt'],'Generation clocks did not differ')
            self.event('stage-observed',verdict=result['verdict'])
        finally:
            # Restoration is explicit, journaled, and never replays the route call.
            self.event('x-intent',operation='restore-private-source',sha256=sha(original))
            target.write_bytes(original)
            require(target.read_bytes() == original,'Private source restoration failed')
            self.event('returned',operation='restore-private-source',sha256=sha(target.read_bytes()))
            if mutated_acl:
                self.sql('acl-restore',restore,True)
                output = self.sql('acl-restored-check',GUARD+"SELECT relacl::text FROM pg_class WHERE oid='public.projects'::regclass;\n")
                require(output.read_text().strip() == acl_before['raw'],'Native ACL differs after finally restoration')
                self.event('acl-restored',sha256=sha(output.read_bytes()))


def execute(stage, admission_sha):
    require(PRIVATE.stat().st_mode & 0o777 == 0o700,'Private root permissions differ')
    admission_path = PRIVATE/'admission.json'
    require(sha(admission_path.read_bytes()) == admission_sha,'Parent admission argument differs')
    admission = private_json(admission_path)
    config = private_json(PRIVATE/'connection.json')
    manifest = private_json(PRIVATE/'manifest.json')
    validate(admission,config,manifest,sha((PRIVATE/'manifest.json').read_bytes()))
    require(stage == admission.get('allowedStage'),'Admission does not authorize this stage')
    require(admission.get('connectionSha256') == sha((PRIVATE/'connection.json').read_bytes()),'Connection seal differs')
    require(git('rev-parse','HEAD:openplan').decode().strip() == APP_TREE,'Checkout app tree drift')
    for name,digest in manifest['files'].items():
        require(sha((PRIVATE/name).read_bytes()) == digest,'Private prepared input drift: '+name)
    for name,digest in manifest['packetFiles'].items():
        require(sha((PACKET/name).read_bytes()) == digest,'Packet input drift: '+name)
    correction = PACKET.parent/'2026-10-16-pr330-pending-schema-no-replay-correction'
    for name,digest in manifest['correctionFiles'].items():
        require(sha((correction/name).read_bytes()) == digest,'Correction check source drift: '+name)
    donor = Path('/home/nathaniel/.t3/worktrees/openplan/t3-0f743997/openplan/node_modules')
    for name,digest in manifest['dependencyBindings'].items():
        require(sha((donor/name/'package.json').read_bytes()) == digest,'Donor dependency identity drift')
    for name,digest in manifest['dependencySourceBindings'].items():
        require(sha((donor/name).read_bytes()) == digest,'Donor dependency source drift')
    for name in ['receipt','platformInventory','staticSources']:
        file = PRIVATE/('bootstrap-'+name+'.json')
        private_json(file)
        require(sha(file.read_bytes()) == admission['bootstrap'][name+'Sha256'],'Bootstrap receipt seal differs')
    pgpass = PRIVATE/'pgpass'
    require(pgpass.is_file() and not pgpass.is_symlink() and pgpass.stat().st_mode & 0o777 == 0o600,'Fresh pgpass absent')
    require(admission.get('pgpassSha256') == sha(pgpass.read_bytes()),'Fresh pgpass seal differs')
    previous = STAGES[:STAGES.index(stage)]
    for item in previous:
        receipt = private_json(PRIVATE/'runs'/item/'accepted.json')
        require(receipt['stage'] == item,'Prior stage not accepted')
    run = Run(stage,admission,config)
    run.event('admitted',admissionSha256=admission_sha,manifestSha256=sha((PRIVATE/'manifest.json').read_bytes()))
    try:
        run.preflight()
        if stage == 'fixtures':
            run.sql('fixtures',(PRIVATE/'sql/fixtures.sql').read_text(),True)
        elif stage in CASES:
            run.route()
            run.sql('after-snapshot',(PRIVATE/'sql/snapshot.sql').read_text())
        elif stage == 'final':
            output = run.sql('final-snapshot',(PRIVATE/'sql/snapshot.sql').read_text())
            final = json.loads(output.read_text())
            baselines = list((PRIVATE/'runs/baseline').glob('*-after-snapshot.private.log'))
            require(len(baselines) == 1,'Baseline native snapshot absent')
            before = json.loads(baselines[0].read_text())
            require(final['project'] == before['project'],'Final native project parity differs')
            require(final['projectsAcl'] == before['projectsAcl'],'Final native ACL parity differs')
            require(final['memberships'] == before['memberships'],'Synthetic actor memberships changed')
            fixture = private_json(PRIVATE/'fixture.json')
            artifacts = final['artifacts']
            for case,report_id in fixture['reports'].items():
                rows = [r for r in artifacts if r['report_id'] == report_id]
                require(len(rows) == (0 if case in ['disabled','unrelated','permission'] else 1), 'Final artifact count differs: '+case)
                report = next(r for r in final['reports'] if r['id'] == report_id)
                require(report['status'] == ('draft' if not rows else 'generated'),'Final report state differs: '+case)
            run.event('final-native-parity-accepted',snapshotSha256=sha(output.read_bytes()))
        run.preflight()
        write(run.root/'accepted.json',json_bytes({'stage':stage,'admissionSha256':admission_sha,'claim':'bounded synthetic-auth/object-sink native transport only'}))
        print(json.dumps({'stage':stage,'accepted':True,'journalSha256':sha(run.journal.read_bytes())}))
    except BaseException as error:
        run.event('failed-no-replay',failureType=type(error).__name__)
        print(json.dumps({'stage':stage,'accepted':False,'privateJournal':str(run.journal)}))
        raise


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('stage',choices=STAGES)
    parser.add_argument('admission_sha256')
    args = parser.parse_args()
    with LOCK.open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        try:
            execute(args.stage,args.admission_sha256)
        except Exception as error:
            # Detailed outputs remain private. No connection/JWT/exception repr.
            print(json.dumps({'refused':True,'failureType':type(error).__name__}),file=sys.stderr)
            sys.exit(1)
