#!/usr/bin/env python3
"""Explicit parent-admitted operations, with fail-stop custody and no replay."""
import argparse
import base64
import fcntl
import hmac
import json
import os
from pathlib import Path
import re
import resource
import secrets
import selectors
import signal
import subprocess
import sys
import time
from urllib.parse import quote
import uuid
from r3_core import (APP_TREE, BASE, CAPACITY, LOCK, OIDS, PACKET, PG_IMAGE, PRIVATE,
                    PROTECTED, REPO, REST_IMAGE, SOURCE, STAGES, canonical,
                    command_plan, fsync_dir, full_id, private_file, private_json,
                    require, sha, source_gate, target_ok, validate_admission, write)
from r3_prepare import IDENTITY, history_ddl


def environment():
    return {'PATH':'/usr/bin:/bin','HOME':str(PRIVATE/'home'),'TMPDIR':str(PRIVATE/'tmp'),
            'PYTHONDONTWRITEBYTECODE':'1','LANG':'C.UTF-8'}


def directory_seal(root):
    result = {}
    for path in sorted(root.rglob('*')):
        require(not path.is_symlink(),'stage custody contains symlink')
        if path.is_file() and path.name != 'accepted.json':
            result[str(path.relative_to(root))] = sha(private_file(path))
    return result


def jwt(secret, role, actor=None):
    def enc(raw): return base64.urlsafe_b64encode(raw).rstrip(b'=')
    body = {'role':role,'iss':'openplan-exclusive-synthetic-fixture','iat':int(time.time()),
            'exp':int(time.time())+86400}
    if actor: body['sub'] = actor
    msg = enc(b'{"alg":"HS256","typ":"JWT"}')+b'.'+enc(json.dumps(body,separators=(',',':')).encode())
    return (msg+b'.'+enc(hmac.digest(secret.encode(),msg,'sha256'))).decode()


def configure(pg_port, rest_port, actor):
    require(str(uuid.UUID(actor)) == actor,'synthetic actor UUID differs')
    token = secrets.token_hex(12)
    target = {'database':'openplan_pr330_pending_schema_'+token,'network':'op330_net_'+token,
              'postgres':'op330_pg_'+token,'postgrest':'op330_rest_'+token,
              'pgPort':pg_port,'restPort':rest_port}
    target_ok(target)
    for name in ['pgdata','runs','home','tmp','handoff']:
        (PRIVATE/name).mkdir(mode=0o700)
    dbpass, authpass, jwtsecret = [secrets.token_hex(32) for _ in range(3)]
    config = {'pgHost':'127.0.0.1','pgPort':pg_port,'pgDatabase':target['database'],
      'pgUser':'supabase_admin','supabaseUrl':f'http://127.0.0.1:{rest_port}',
      'anonKey':jwt(jwtsecret,'anon'),'actorJwt':jwt(jwtsecret,'authenticated',actor),
      'serviceJwt':jwt(jwtsecret,'service_role')}
    write(PRIVATE/'connection.json',canonical(config))
    # No source cluster or helper environment is read. Passwords stay in private
    # files, never argv, journals or terminal output.
    write(PRIVATE/'postgres.env',f'POSTGRES_USER=supabase_admin\nPOSTGRES_DB=postgres\nPOSTGRES_PASSWORD={dbpass}\nPGDATA=/var/lib/postgresql/data\n')
    options = quote('-c search_path=public,extensions -c work_mem=16MB -c statement_timeout=10000 -c lock_timeout=3000',safe='')
    uri = f'postgres://authenticator:{quote(authpass,safe="")}@db:5432/{target["database"]}?sslmode=disable&options={options}'
    write(PRIVATE/'postgrest.env',f'PGRST_DB_URI={uri}\nPGRST_DB_SCHEMAS=public\nPGRST_DB_ANON_ROLE=anon\nPGRST_JWT_SECRET={jwtsecret}\nPGRST_DB_POOL=2\nPGRST_SERVER_PORT=3000\nPGRST_DB_CONFIG=false\n')
    # bootstrap connections use only the new cluster's bootstrap/template DBs.
    write(PRIVATE/'pgpass',f"127.0.0.1:{pg_port}:*:supabase_admin:{dbpass}\n")
    credential_sql = IDENTITY+f"ALTER ROLE authenticator WITH PASSWORD '{authpass}';\n"
    write(PRIVATE/'credentials.sql',credential_sql)
    plan = {'schema':'openplan.418-bootstrap-command-plan.v1','target':target,
            'commands':command_plan(target),'capacity':CAPACITY,'actor':actor,
            'inputs':{name:sha(private_file(PRIVATE/name)) for name in
              ['connection.json','postgres.env','postgrest.env','pgpass','credentials.sql']}}
    write(PRIVATE/'plan.json',canonical(plan))
    print(json.dumps({'configured':True,'planSha256':sha(canonical(plan)),
                      'runtimeExecuted':False,'credentialsPrinted':False}))


def verify_sources(profile):
    source_gate(profile)
    for name,digest in profile['sourceFiles'].items():
        require(sha(private_file(PRIVATE/'inputs'/name)) == digest,'sealed static source drift: '+name)


def check_container(info, target, kind, identity, network_id, profile, running=None):
    require(full_id(identity) and info.get('Id') == identity,'container identity differs/protected')
    require(info.get('Name') == '/'+target[kind],'container name differs')
    image = PG_IMAGE if kind == 'postgres' else REST_IMAGE
    memory = 1073741824 if kind == 'postgres' else 536870912
    port = '5432/tcp' if kind == 'postgres' else '3000/tcp'
    host_port = target['pgPort' if kind == 'postgres' else 'restPort']
    require(info.get('Image') == image,'container image differs')
    host = info['HostConfig']
    require(host['Memory'] == memory and host['MemorySwap'] == memory and
            host['NanoCpus'] == 500000000 and host['PidsLimit'] == 128,'container caps differ')
    require(host['PortBindings'] == {port:[{'HostIp':'127.0.0.1','HostPort':str(host_port)}]},'container listener differs')
    require(host['NetworkMode'] == target['network'] and not host.get('Privileged') and
            host.get('RestartPolicy',{}).get('Name') == 'no','container isolation differs')
    require(info.get('Labels',{}).get('openplan.pr330.owned') == target['database'],'container ownership label differs')
    require(set(info.get('Networks',{})) == {target['network']} and
            info['Networks'][target['network']]['NetworkID'] == network_id,'exclusive network identity differs')
    mounts = info.get('Mounts',[])
    if kind == 'postgres':
        require(len(mounts) == 1 and mounts[0]['Type'] == 'bind' and
                mounts[0]['Source'] == str(PRIVATE/'pgdata') and
                mounts[0]['Destination'] == '/var/lib/postgresql/data' and mounts[0]['RW'] is True,
                'owned data mount differs')
        require(info.get('Cmd') == profile['command'] and info.get('Entrypoint') == profile['entrypoint'],
                'official entrypoint/command differs')
    else:
        require(not mounts,'helper has unexpected mounts')
    if running is not None: require(info['Running'] is running,'container running state differs')


class Run:
    def __init__(self, stage, admission, plan, profile):
        self.stage,self.admission,self.plan,self.profile = stage,admission,plan,profile
        self.target = plan['target']
        self.root = PRIVATE/'runs'/stage
        self.root.mkdir(mode=0o700)  # even interrupted/failed stages cannot replay
        fsync_dir(self.root.parent)
        self.sequence = 0
        self.psql_total,self.psql_active = 0,0
        self.journal = self.root/'journal.jsonl'

    def event(self, event, **details):
        with self.journal.open('a',encoding='utf8') as stream:
            os.chmod(self.journal,0o600)
            stream.write(json.dumps({'at':time.time(),'stage':self.stage,'event':event,**details},sort_keys=True)+'\n')
            stream.flush(); os.fsync(stream.fileno())
        fsync_dir(self.root)

    def reserve_native(self):
        total={'auth-migrations':71,'storage-migrations':62,'application-migrations':420}.get(self.stage,16)
        concurrent=2 if self.stage=='storage-migrations' else 1
        require(self.psql_total<total and self.psql_active<concurrent,'native client process/connection budget exceeded')
        self.psql_total+=1;self.psql_active+=1

    def release_native(self):
        require(self.psql_active>0,'native client slot custody differs')
        self.psql_active-=1

    def command(self, name, argv, env=None, mutator=False, timeout=150):
        native=argv[0]=='/usr/bin/psql'
        if native:self.reserve_native()
        try:return self._command(name,argv,env,mutator,timeout)
        finally:
            if native:self.release_native()

    def _command(self, name, argv, env=None, mutator=False, timeout=150):
        require(time.time() < self.admission['expiresEpoch'],'admission expired during stage; no replay')
        self.sequence += 1
        stem = f'{self.sequence:04d}-{name}'
        stdout,stderr = self.root/(stem+'.stdout'),self.root/(stem+'.stderr')
        write(self.root/(stem+'.argv.json'),canonical(argv))
        self.event('mutation-intent' if mutator else 'read-intent',name=name,sequence=self.sequence,
                   argvSha256=sha(canonical(argv)),stdout=stdout.name,stderr=stderr.name)
        process = None
        phase = 'startup'
        with stdout.open('xb') as out, stderr.open('xb') as err:
            os.chmod(stdout,0o600); os.chmod(stderr,0o600)
            try:
                process = subprocess.Popen(argv,env=environment() if env is None else env,cwd=REPO,
                  stdout=subprocess.PIPE,stderr=subprocess.PIPE,start_new_session=True)
                self.event('client-pid-returned',name=name,pid=process.pid)
                deadline = time.monotonic()+timeout
                with selectors.DefaultSelector() as selector:
                    for pipe,sink in [(process.stdout,out),(process.stderr,err)]:
                        selector.register(pipe,selectors.EVENT_READ,sink)
                    phase = 'streaming'
                    while selector.get_map():
                        remaining = deadline-time.monotonic()
                        if remaining <= 0: raise subprocess.TimeoutExpired(argv,timeout)
                        for key,_ in selector.select(min(remaining,1)):
                            chunk = os.read(key.fileobj.fileno(),65536)
                            if not chunk:
                                selector.unregister(key.fileobj); key.fileobj.close()
                            else:
                                key.data.write(chunk); key.data.flush(); os.fsync(key.data.fileno())
                code = process.wait(timeout=max(0.01,deadline-time.monotonic()))
            except BaseException as error:
                # Terminate only the new client process group, never a container.
                # Its request may already have succeeded. Retain intent, block
                # every next stage and require external reconciliation.
                if process is not None:
                    if process.poll() is None:
                        try: os.killpg(process.pid,signal.SIGTERM)
                        except ProcessLookupError: pass
                        try: process.wait(timeout=3)
                        except subprocess.TimeoutExpired:
                            try: os.killpg(process.pid,signal.SIGKILL)
                            except ProcessLookupError: pass
                    process.wait()  # Reap even when poll already observed exit.
                    # Retain terminal buffered bytes after the owned client exits.
                    # No new external request is sent during this local drain.
                    for pipe,sink in [(process.stdout,out),(process.stderr,err)]:
                        if pipe is not None and not pipe.closed:
                            os.set_blocking(pipe.fileno(),False)
                            while True:
                                try: chunk = os.read(pipe.fileno(),65536)
                                except BlockingIOError: break
                                if not chunk: break
                                sink.write(chunk)
                            pipe.close()
                out.flush(); err.flush(); os.fsync(out.fileno()); os.fsync(err.fileno())
                classification = ('startup-failure' if phase == 'startup' else
                  'timeout' if isinstance(error,subprocess.TimeoutExpired) else
                  'interruption' if isinstance(error,(KeyboardInterrupt,SystemExit)) else 'client-failure')
                code = None if process is None else process.returncode
                self.event('client-exceptional-terminal',name=name,
                  pid=None if process is None else process.pid,exit=code,
                  signal=-code if code is not None and code < 0 else None,
                  reaped=process is not None,classification=classification,errorType=type(error).__name__,
                  stdoutSha256=sha(stdout.read_bytes()),stderrSha256=sha(stderr.read_bytes()),
                  externalRequestOutcome='UNKNOWN',replayAllowed=False,
                  backendCancellationProved=False,transactionOutcomeProved=False)
                self.event('lost-ack-or-client-failure-no-replay',name=name,externalRequestOutcome='UNKNOWN')
                raise
            finally:
                out.flush(); err.flush(); os.fsync(out.fileno()); os.fsync(err.fileno())
        self.event('command-returned',name=name,pid=process.pid,exit=code,
                   signal=-code if code < 0 else None,reaped=True,
                   classification='success' if code == 0 else 'normal-nonzero',
                   externalRequestOutcome='UNASSESSED' if code == 0 else 'UNKNOWN',
                   replayAllowed=False,backendCancellationProved=False,transactionOutcomeProved=False,
                   stdoutSha256=sha(stdout.read_bytes()),stderrSha256=sha(stderr.read_bytes()))
        require(code == 0,'command failed; no replay: '+name)
        return stdout

    def previous(self, stage):
        return private_json(PRIVATE/'runs'/stage/'accepted.json')

    def resource(self, kind):
        return self.previous(kind+'-create')['resourceId']

    def inspect(self, kind, running=None, identity=None):
        ident = self.resource(kind) if identity is None else identity
        require(full_id(ident) and ident not in self.admission['excludedContainerIds'],
                'protected container refused before request')
        # Excludes Config.Env and other credential-bearing fields.
        format_string = '{'+','.join('"'+key+'":{{json '+field+'}}' for key,field in {
          'Id':'.Id','Name':'.Name','Image':'.Image','HostConfig':'.HostConfig','Mounts':'.Mounts',
          'Labels':'.Config.Labels','Entrypoint':'.Config.Entrypoint','Cmd':'.Config.Cmd',
          'Networks':'.NetworkSettings.Networks','Running':'.State.Running'}.items())+'}'
        path = self.command('inspect-'+kind,['/usr/bin/docker','inspect','--format',format_string,ident])
        info = json.loads(path.read_text())
        check_container(info,self.target,kind,ident,self.resource('network'),self.profile,running)
        return info

    def network_check(self, identity=None):
        ident = self.resource('network') if identity is None else identity
        require(full_id(ident),'network identity differs before request')
        output = self.command('inspect-network',['/usr/bin/docker','network','inspect','--format',
             '{"Id":{{json .Id}},"Name":{{json .Name}},"Internal":{{json .Internal}},"Labels":{{json .Labels}}}',ident])
        info = json.loads(output.read_text())
        require(info.get('Id') == ident and info.get('Name') == self.target['network'] and
                info.get('Internal') is True and
                info.get('Labels',{}).get('openplan.pr330.owned') == self.target['database'],
                'network ownership/isolation differs')

    def env_for_native(self, database):
        require(database in [self.target['database'],'postgres','template1'],'unowned native database')
        return environment() | {'PGHOST':'127.0.0.1','PGPORT':str(self.target['pgPort']),
          'PGDATABASE':database,'PGUSER':'supabase_admin','PGPASSFILE':str(PRIVATE/'pgpass'),
          'PGCONNECT_TIMEOUT':'5','PGSSLMODE':'disable','PGOPTIONS':'-c search_path=public,extensions'}

    def sql(self, name, sql, database=None, guard=True, mutator=False):
        self.inspect('postgres',True)
        native = self.previous('postgres-initial-check')['native'] if guard else None
        path = self.root/(f'{self.sequence+1:04d}-'+name+'.sql')
        write(path,sql)
        self.event('sql-sealed',name=name,path=path.name,sha256=sha(path.read_bytes()))
        database = self.target['database'] if database is None else database
        require(database in [self.target['database'],'postgres','template1'],'unowned SQL database')
        env = environment() | {'PGHOST':'127.0.0.1','PGPORT':str(self.target['pgPort']),
          'PGDATABASE':database,'PGUSER':'supabase_admin','PGPASSFILE':str(PRIVATE/'pgpass'),
          'PGCONNECT_TIMEOUT':'5','PGSSLMODE':'disable','PGOPTIONS':'-c search_path=public,extensions'}
        argv = ['/usr/bin/psql','-X','-q','-A','-t','--no-password','-v','ON_ERROR_STOP=1']
        if guard:
            require(native['oid'] not in self.admission['excludedOids'],'protected OID refused before SQL')
            # database OID differs for the fresh template and application DB.
            oid = self.previous('database-create')['native']['oid'] if database == self.target['database'] else native['oid']
            if database == 'template1': oid = native['template1Oid']
            require(type(oid) is int and oid > 0 and oid not in self.admission['excludedOids'],'protected OID refused')
            argv += ['-v','expected_database='+database,'-v','expected_oid='+str(oid),
                     '-v','expected_system_identifier='+native['systemIdentifier']]
        argv += ['-f',str(path)]
        return self.command(name,argv,env,mutator)

    def create(self, kind):
        if kind == 'postgres':
            require(not any((PRIVATE/'pgdata').iterdir()),'data directory is not brand new')
        output = self.command(kind+'-create',self.plan['commands'][kind+'-create'],mutator=True)
        ident = output.read_text().strip()
        require(full_id(ident) and ident not in self.admission['excludedContainerIds'],
                'returned full resource identity missing/protected; no replay')
        # Journal and fsync the returned full identity before any inspect/start.
        self.event('resource-id-returned',kind=kind,resourceId=ident)
        write(self.root/'returned-identity.json',canonical({'resourceId':ident,'kind':kind}))
        return ident

    def fresh_image_parity(self, ident):
        directory = self.root/'fresh-image-sources'; directory.mkdir(mode=0o700)
        for index,(name,original) in enumerate(sorted(self.profile['imageFiles'].items())):
            target = directory/str(index)
            self.command('copy-static-'+str(index),['/usr/bin/docker','cp',ident+':'+original,str(target)])
            require(target.is_file() and not target.is_symlink(),'fresh image static is not regular file')
            require(target.stat().st_mode & 0o777 == self.profile['imageModes'][name],
                    'fresh image static mode differs')
            os.chmod(target,0o600)
            require(sha(target.read_bytes()) == self.profile['files'][name],'fresh image static parity differs')
            with target.open('rb') as stream: os.fsync(stream.fileno())
        fsync_dir(directory)
        self.event('fresh-image-static-parity',count=len(self.profile['imageFiles']))

    def execute(self):
        stage = self.stage
        if stage != 'network-create': self.network_check()
        if stage.endswith('-create') and stage != 'database-create':
            kind = stage[:-7]
            ident = self.create(kind)
            if kind == 'network': self.network_check(ident)
            else: self.inspect(kind,False,identity=ident)
            if kind == 'postgres': self.fresh_image_parity(ident)
            return {'resourceId':ident}
        if stage in ['postgres-start','postgrest-start']:
            kind = stage[:-6]
            self.inspect(kind,False)
            ident = self.resource(kind)
            result = self.command(stage,['/usr/bin/docker','start',ident],mutator=True)
            require(result.read_text().strip() == ident,'start acknowledgement differs; no replay')
            self.inspect(kind,True)
            self.command(stage+'-logs',['/usr/bin/docker','logs','--timestamps',ident])
            return {'resourceId':ident}
        if stage == 'postgres-initial-check':
            from r3_services import auth_history
            output = self.sql('initialized-pg',(PRIVATE/'inputs/sql/initialized-pg.sql').read_text(),database='postgres',guard=False)
            inventory = json.loads(output.read_text())
            native = {key:inventory[key] for key in ['database','oid','systemIdentifier','template1Oid']}
            require(native['database'] == 'postgres' and type(native['oid']) is int and native['oid'] > 0 and native['oid'] not in self.admission['excludedOids'], 'initialized PG target differs')
            require(type(native['template1Oid']) is int and native['template1Oid'] > 0 and native['template1Oid'] not in self.admission['excludedOids'], 'initialized template1 identity differs')
            require(inventory['version'] == '170006' and inventory['authShape'] is True,'initialized PG version/Auth table contract differs')
            auth_history(inventory['authVersions'],self.profile)
            require(inventory['authVersions'] == sorted(self.profile['auth']['initialStaticPGVersions']), 'fresh PG seven seeds differ')
            require(inventory['storageHistory'] is None and inventory['applicationHistory'] is None, 'fresh PG has non-initial history')
            return {'native':native,'initializedHistorySha256':sha(output.read_bytes())}
        if stage == 'auth-migrations':
            from r3_services import migrate_auth
            return migrate_auth(self)
        if stage == 'storage-migrations':
            from r3_services import migrate_storage
            return migrate_storage(self)
        if stage == 'platform-check':
            output = self.sql('platform',(PRIVATE/'inputs/sql/platform.sql').read_text(),database='postgres',guard=False)
            inventory = json.loads(output.read_text())
            native = {key:inventory[key] for key in ['database','oid','systemIdentifier','template1Oid']}
            require(native['database'] == 'postgres' and type(native['oid']) is int and native['oid'] > 0 and native['oid'] not in self.admission['excludedOids'],
                    'bootstrap identity differs')
            require(type(native['template1Oid']) is int and native['template1Oid'] > 0 and native['template1Oid'] not in self.admission['excludedOids'], 'platform template1 identity differs')
            require(inventory['serverVersionNum'] == '170006','PostgreSQL version differs')
            roles = {r['name']:r for r in inventory['roles']}
            require(roles['supabase_admin']['super'] and not roles['postgres']['super'] and
                    not roles['authenticator']['super'] and not roles['authenticated']['bypass'],
                    'official platform role posture differs')
            require(self.profile['authVersions'] == [r['version'] for r in inventory['authHistory'] or []] and
                    self.profile['storageVersions'] == [r['id'] for r in inventory['storageHistory'] or []],
                    'platform service history differs')
            require(inventory['emptyUserCounts'] == {'users':0,'buckets':0,'objects':0},
                    'official template contains preexisting user data')
            require(all(r['name'] != 'public.projects' for r in inventory['relations']),
                    'bootstrap database already contains application schema')
            return {'native':native,'platformInventorySha256':sha(output.read_bytes())}
        if stage == 'database-create':
            database = self.target['database']
            # The sole template is the data-free official postgres DB just made
            # in this new cluster. No external/source417/native419 data is read.
            self.sql('create-fresh-application',IDENTITY+f'CREATE DATABASE "{database}" TEMPLATE postgres OWNER postgres;\n',
                     database='template1',mutator=True)
            output = self.sql('new-database-identity',(PRIVATE/'inputs/sql/platform.sql').read_text(),guard=False)
            native = json.loads(output.read_text())
            require(native['database'] == database and type(native['oid']) is int and native['oid'] > 0 and native['oid'] not in self.admission['excludedOids'] and
                    native['systemIdentifier'] == self.previous('platform-check')['native']['systemIdentifier'],
                    'new database identity differs')
            return {'native':{k:native[k] for k in ['database','oid','systemIdentifier']}}
        if stage == 'application-migrations':
            # The official empty table DDL must be supplied and reviewed. It
            # creates history structure, never an invented installed baseline.
            ddl = history_ddl(private_file(PRIVATE/'inputs/cli/official-history.sql').decode())
            self.sql('official-history-ddl',IDENTITY+'BEGIN; SET LOCAL ROLE postgres;\n'+ddl+'\nCOMMIT;\n',mutator=True)
            before = self.sql('empty-history',IDENTITY+'SELECT count(*) FROM supabase_migrations.schema_migrations;\n')
            require(before.read_text().strip() == '0','application history not empty; no replay')
            rows = private_json(PRIVATE/'inputs/migration-execution.json')
            receipts = []
            for index,row in enumerate(rows,1):
                wrapper = PRIVATE/'inputs/sql'/(row['version']+'.sql')
                require(sha(wrapper.read_bytes()) == row['wrapperSha256'],'migration wrapper drift')
                output = self.sql('migration-'+row['version'],wrapper.read_text(),mutator=True)
                text = output.read_text()
                require(text.count('OP330_MIGRATION_EXECUTION_ROLE\n') == 1,'native execution role receipt missing')
                role_receipt = json.loads(text.split('OP330_MIGRATION_EXECUTION_ROLE\n')[1].splitlines()[0])
                require(role_receipt['role'] == 'postgres' and role_receipt['sessionUser'] == 'supabase_admin' and
                        role_receipt['super'] is False,'native application runner role differs')
                require(text.count('OP330_MIGRATION_RECEIPT\n') == 1,'migration receipt marker differs')
                receipt = json.loads(text.split('OP330_MIGRATION_RECEIPT\n')[1].strip())
                require(receipt['count'] == index and receipt['latest'] == row['version'] and
                        receipt['version'] == row['version'],'migration history order/count differs')
                original = (PRIVATE/'inputs/migrations'/Path(row['gitPath']).name).read_text()
                require(receipt['history']['statements'] == [original],'executed migration history bytes differ')
                receipt |= {'inputSha256':row['sha256'],'wrapperSha256':row['wrapperSha256'],
                            'outputSha256':sha(output.read_bytes()),'nativeExecution':role_receipt}
                write(self.root/('migration-'+row['version']+'.receipt.json'),canonical(receipt))
                self.event('migration-custody-returned',version=row['version'],receiptSha256=sha(canonical(receipt)))
                receipts.append(sha(canonical(receipt)))
            return {'migrationCount':418,'perMigrationReceiptsSha256':sha(canonical(receipts))}
        if stage == 'baseline-check':
            result = self.sql('418-preflight',(PRIVATE/'inputs/sql/preflight.sql').read_text())
            inventory = json.loads(result.read_text())
            posture = {k:inventory[k] for k in ['roles','memberships','extensions','relations']}
            write(self.root/'platformInventory.json',canonical(posture))
            complete = self.sql('complete-platform-inventory',IDENTITY+(PRIVATE/'inputs/sql/platform.sql').read_text())
            complete_inventory = json.loads(complete.read_text())
            write(self.root/'completeInventory.json',canonical(complete_inventory))
            return {'inventorySha256':sha(result.read_bytes()),'migrationHistorySha256':sha(canonical(inventory['history'])),
                    'platformInventorySha256':sha(canonical(posture)),
                    'completeInventorySha256':sha(canonical(complete_inventory))}
        if stage == 'credentials':
            self.sql('fresh-authenticator-password',private_file(PRIVATE/'credentials.sql').decode(),mutator=True)
            return {'role':'authenticator','freshPasswordSet':True,'attributesChanged':False}
        if stage == 'handoff':
            self.inspect('postgrest',True)
            version = self.command('postgrest-version',['/usr/bin/docker','exec',self.resource('postgrest'),
                                    '/bin/postgrest','--version'])
            require(re.search(r'\b14\.15\b',version.read_text()),'PostgREST binary version differs')
            result = self.sql('handoff-preflight',(PRIVATE/'inputs/sql/preflight.sql').read_text())
            inventory = json.loads(result.read_text())
            posture = {k:inventory[k] for k in ['roles','memberships','extensions','relations']}
            baseline = self.previous('baseline-check')
            require(sha(canonical(posture)) == baseline['platformInventorySha256'] and
                    sha(canonical(inventory['history'])) == baseline['migrationHistorySha256'],'final installed posture/history differs')
            complete = self.sql('handoff-complete-inventory',IDENTITY+(PRIVATE/'inputs/sql/platform.sql').read_text())
            complete_inventory = json.loads(complete.read_text())
            require(sha(canonical(complete_inventory)) == baseline['completeInventorySha256'],
                    'complete ownership/platform inventory changed')
            static = {'provenance':'mechanically sealed sources; fresh PG image byte/mode parity only',
                      'sourceBindingsSha256':sha(private_file(PRIVATE/'source-bindings.json')),
                      'files':self.profile['files'],'image':PG_IMAGE}
            target = {'pgContainerId':self.resource('postgres'),'pgrstContainerId':self.resource('postgrest'),
                      'pgImage':PG_IMAGE,'pgrstImage':REST_IMAGE,'pgrstVersion':'14.15',
                      'database':self.target['database'],'oid':inventory['oid'],
                      'systemIdentifier':inventory['systemIdentifier'],'restPort':self.target['restPort']}
            receipt = {'method':'declared-custom-psql-reference-fixture','target':target,
              'sourceCommit':SOURCE,'appTree':APP_TREE,'baselineCommit':BASE,
              'copiedProtectedData':False,'ran419Or420':False,'migrationCount':418,'latest':'20261017000015',
              'roles':{'initialScripts':'postgres','platformMigrations':'supabase_admin',
                       'applicationMigrations':'postgres (NOSUPERUSER)','inventory':'supabase_admin'},
              'platformVersions':{'postgres':'17.6.1.156','auth':self.profile['authVersion'],
                                  'storage':self.profile['storageVersion'],'postgrest':'14.15'},
              'construction':'declared-custom-psql-reference-fixture','binaryParity':False,'cleanInstallAcceptance':False,'httpR2':self.profile['httpR2'],
              'customDifferences':self.profile['customDifferences'],
              'capacity':CAPACITY,'exclusions':{'container':PROTECTED,'oids':OIDS},
              'executionReceipts':{s:sha(private_file(PRIVATE/'runs'/s/'accepted.json')) for s in STAGES[:-1]},
              'migrationHistorySha256':baseline['migrationHistorySha256'],
              'ownershipInventorySha256':sha(canonical(posture)),
              'completeNativeInventorySha256':baseline['completeInventorySha256'],
              'claim':'declared custom psql reference fixture only; no binary or clean-install parity'}
            for name,value in [('bootstrap-staticSources.json',static),('bootstrap-platformInventory.json',posture),
                               ('bootstrap-receipt.json',receipt),('bootstrap-completeInventory.json',complete_inventory),
                               ('connection.json',private_json(PRIVATE/'connection.json'))]:
                write(PRIVATE/'handoff'/name,canonical(value))
            # The harness requires exact new DB matching, never a wildcard passfile.
            passfile = private_file(PRIVATE/'pgpass').replace(b':*:supabase_admin:',
                         (':'+self.target['database']+':supabase_admin:').encode())
            write(PRIVATE/'handoff/pgpass',passfile)
            return {'target':target,'bootstrap':{'method':receipt['method'],'reviewed':False,
              'copiedProtectedData':False,'ran419Or420':False,
              'receiptSha256':sha(canonical(receipt)),'staticSourcesSha256':sha(canonical(static)),
              'platformInventorySha256':sha(canonical(posture)),
              'migrationHistorySha256':baseline['migrationHistorySha256']},
              'parentReviewRequired':True,
              'handoffFilesSha256':{p.name:sha(private_file(p)) for p in sorted((PRIVATE/'handoff').iterdir())}}
        raise RuntimeError('unsupported stage')


def execute(stage, admission_sha):
    require(PRIVATE.is_dir() and not PRIVATE.is_symlink() and PRIVATE.stat().st_mode & 0o777 == 0o700,
            'private root differs')
    raw = private_file(PRIVATE/'admission.json')
    require(sha(raw) == admission_sha,'parent admission argument differs')
    admission = json.loads(raw)
    manifest_raw,plan_raw = private_file(PRIVATE/'manifest.json'),private_file(PRIVATE/'plan.json')
    validate_admission(admission,stage,sha(manifest_raw),sha(plan_raw),time.time())
    manifest,plan = json.loads(manifest_raw),json.loads(plan_raw)
    target_ok(plan['target'])
    require(plan['commands'] == command_plan(plan['target']),'command plan differs')
    for name,digest in manifest['files'].items():
        require(sha(private_file(PRIVATE/name)) == digest,'prepared input drift: '+name)
    for name,digest in manifest['packetFiles'].items():
        require(sha((PACKET/name).read_bytes()) == digest,'controller source drift: '+name)
    for name,digest in plan['inputs'].items():
        require(sha(private_file(PRIVATE/name)) == digest,'fresh private configuration drift')
    profile_raw = private_file(PRIVATE/'source-bindings.json')
    require(sha(profile_raw) == admission['sourceBindingsSha256'],'source profile seal differs')
    profile = json.loads(profile_raw)
    verify_sources(profile)
    inventory_raw = private_file(PRIVATE/'fresh-inventory.json')
    require(sha(inventory_raw) == admission['freshInventorySha256'],'fresh inventory seal differs')
    inventory = json.loads(inventory_raw)
    require(inventory.get('target') == plan['target'] and inventory.get('capacityAdmitted') is True and
            0 <= time.time()-inventory.get('atEpoch',0) <= 120,'fresh target/capacity inventory differs')
    require(inventory.get('excludedContainerIds') == admission['excludedContainerIds'] and
            inventory.get('excludedOids') == admission['excludedOids'] and
            inventory.get('excludedServices') == admission['excludedServices'],'fresh exclusions differ')
    if stage in ['network-create','postgres-create','postgrest-create']:
        kind = stage[:-7]
        require(plan['target'][kind] in inventory.get('absentNames',[]),'new resource absence unproved')
        if kind != 'network':
            port = plan['target']['pgPort' if kind == 'postgres' else 'restPort']
            require(port in inventory.get('absentLoopbackPorts',[]),'new listener absence unproved')
    previous = '0'*64
    for item in STAGES[:STAGES.index(stage)]:
        raw_receipt = private_file(PRIVATE/'runs'/item/'accepted.json')
        receipt = json.loads(raw_receipt)
        require(receipt['stage'] == item and receipt['priorReceiptSha256'] == previous and
                receipt['manifestSha256'] == sha(manifest_raw) and receipt['planSha256'] == sha(plan_raw) and
                receipt['sourceBindingsSha256'] == sha(profile_raw),
                'prior accepted receipt chain differs')
        root = PRIVATE/'runs'/item
        require(receipt['filesSha256'] == directory_seal(root) and
                receipt['admissionSha256'] == sha(private_file(root/'admitted.json')) and
                receipt['journalSha256'] == sha(private_file(root/'journal.jsonl')),
                'prior stage custody drift')
        previous = sha(raw_receipt)
    require(previous == admission['expectedPriorReceiptSha256'],'fresh prior receipt admission differs')
    # A nonce may be used by exactly one stage, including a failed attempt.
    for directory in (PRIVATE/'runs').iterdir():
        for name in ['admitted.json','accepted.json']:
            if (directory/name).exists():
                require(private_json(directory/name).get('nonce') != admission['nonce'],'admission nonce replay')
    run = Run(stage,admission,plan,profile)
    write(run.root/'admitted.json',raw)
    run.event('admitted',admissionSha256=admission_sha)
    try:
        result = run.execute()
        receipt = {'stage':stage,'admissionSha256':admission_sha,'nonce':admission['nonce'],
                   'priorReceiptSha256':previous,'manifestSha256':sha(manifest_raw),'planSha256':sha(plan_raw),
                   'sourceBindingsSha256':sha(profile_raw),**result}
        run.event('stage-returned',resultSha256=sha(canonical(result)))
        receipt['journalSha256'] = sha(private_file(run.journal))
        receipt['filesSha256'] = directory_seal(run.root)
        write(run.root/'accepted.json',canonical(receipt))
        print(json.dumps({'stage':stage,'accepted':True,'receiptSha256':sha(canonical(receipt))}))
    except BaseException as error:
        run.event('failed-no-replay',failureType=type(error).__name__,
                  reason=str(error) if isinstance(error,RuntimeError) else 'client/interruption failure; inspect private streams')
        raise


def main():
    resource.setrlimit(resource.RLIMIT_AS,(1073741824,1073741824))
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest='operation',required=True)
    config = sub.add_parser('configure')
    config.add_argument('pg_port',type=int); config.add_argument('rest_port',type=int); config.add_argument('actor')
    run = sub.add_parser('run'); run.add_argument('stage',choices=STAGES); run.add_argument('admission_sha256')
    args = parser.parse_args()
    with LOCK.open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if args.operation == 'configure': configure(args.pg_port,args.rest_port,args.actor)
        else:
            require(re.fullmatch('[a-f0-9]{64}',args.admission_sha256),'invalid admission digest')
            execute(args.stage,args.admission_sha256)


if __name__ == '__main__':
    try: main()
    except Exception as error:
        print(json.dumps({'refused':True,'failureType':type(error).__name__,
                          'detail':'private inputs or stage failed; no automatic retry'}),file=sys.stderr)
        sys.exit(1)
