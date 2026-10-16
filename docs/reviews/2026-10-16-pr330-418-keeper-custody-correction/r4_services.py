"""Declared custom psql reference runner. Native execution requires parent admission."""
import json
import os
from pathlib import Path
import selectors
import signal
import subprocess
import time
from r4_core import PRIVATE, canonical, require, sha, write
from r4_prepare import IDENTITY

LOCK_KEY = '-8525285245963000605'
SETTINGS = {'auth':{'search_path':'auth','statement_timeout':'120000','lock_timeout':'3000','work_mem':'16384'},
            'storage':{'search_path':'storage, public, extensions','statement_timeout':'43200000','lock_timeout':'0','work_mem':'16384'}}
ROLES = {'auth':'supabase_auth_admin','storage':'supabase_storage_admin'}


def literal(value):
    require(isinstance(value,str) and '\x00' not in value,'invalid SQL literal')
    return "'"+value.replace("'","''")+"'"


def role_setup(kind):
    role = ROLES[kind]
    setting = SETTINGS[kind]
    sql = f"SET ROLE {role};\n"
    for key,value in setting.items():
        if key == 'search_path':
            sql += 'SET search_path TO '+value+';\n'
            continue
        suffix = 'ms' if key.endswith('timeout') else 'kB' if key == 'work_mem' else ''
        sql += f'SET {key} TO '+literal(value+suffix)+';\n'
    expected = ' AND '.join(f"(SELECT setting FROM pg_settings WHERE name={literal(k)})={literal(v)}" for k,v in setting.items())
    sql += f"""DO $r2$ BEGIN
 IF (current_user={literal(role)} AND NOT (SELECT rolsuper FROM pg_roles WHERE rolname=current_user)
     AND {expected}) IS NOT TRUE THEN RAISE EXCEPTION 'r2 role/settings mismatch'; END IF;
END $r2$;
"""
    if kind == 'storage':
        values = {'install_roles':'false','multitenant':'false','anon_role':'anon',
          'authenticated_role':'authenticated','service_role':'service_role','super_user':'postgres',
          'iceberg_default_shard':'','iceberg_shards':'{}','vector_bucket_provider':'s3'}
        sql += '\n'.join(f"SELECT set_config('storage.{k}',{literal(v)},false);" for k,v in values.items())+'\n'
        test = ' AND '.join(f"current_setting('storage.{k}')={literal(v)}" for k,v in values.items())
        sql += f"DO $r2$ BEGIN IF ({test}) IS NOT TRUE THEN RAISE EXCEPTION 'r2 storage GUC mismatch'; END IF; END $r2$;\n"
        sql += "DO $r2$ BEGIN IF current_setting('default_table_access_method')<>'heap' THEN RAISE EXCEPTION 'r2 original-SQL heap prerequisite'; END IF; END $r2$;\n"
    sql += "SELECT jsonb_build_object('r2Receipt','execution','role',current_user,'sessionUser',session_user,'pid',pg_backend_pid(),'settings',(SELECT jsonb_object_agg(name,setting) FROM pg_settings WHERE name IN ('search_path','statement_timeout','lock_timeout','work_mem')));\n"
    return sql


AUTH_SHAPE = """DO $r2$ BEGIN
 IF (to_regclass('auth.schema_migrations') IS NOT NULL
 AND to_regclass('schema_migrations')=to_regclass('auth.schema_migrations')
 AND (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid=to_regclass('auth.schema_migrations'))='supabase_auth_admin'
 AND (SELECT count(*) FROM pg_attribute WHERE attrelid=to_regclass('auth.schema_migrations') AND attnum>0 AND NOT attisdropped)=1
 AND EXISTS(SELECT FROM pg_attribute WHERE attrelid=to_regclass('auth.schema_migrations') AND attname='version'
 AND atttypid='varchar'::regtype AND atttypmod=259 AND attnotnull)
 AND EXISTS(SELECT FROM pg_constraint WHERE conrelid=to_regclass('auth.schema_migrations') AND contype='p'
 AND conname='schema_migrations_pkey' AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE
 attrelid=to_regclass('auth.schema_migrations') AND attname='version')])) IS NOT TRUE
 THEN RAISE EXCEPTION 'r2 initialized Auth history prerequisite'; END IF;
END $r2$;
"""
AUTH_HISTORY = "SELECT jsonb_build_object('r2Receipt','auth-history','versions',(SELECT coalesce(jsonb_agg(version ORDER BY version),'[]') FROM auth.schema_migrations));\n"
STORAGE_HISTORY = "SELECT jsonb_build_object('r2Receipt','storage-history','rows',(SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY id),'[]') FROM storage.migrations m));\n"
STORAGE_SHAPE = """DO $r2$ BEGIN
 IF (to_regclass('migrations')=to_regclass('storage.migrations')
 AND (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid=to_regclass('storage.migrations'))='supabase_storage_admin'
 AND (SELECT array_agg(attname::text ORDER BY attnum) FROM pg_attribute WHERE attrelid=to_regclass('storage.migrations') AND attnum>0 AND NOT attisdropped)=ARRAY['id','name','hash','executed_at']
 AND EXISTS(SELECT FROM pg_attribute WHERE attrelid=to_regclass('storage.migrations') AND attname='id' AND atttypid='int4'::regtype AND attnotnull)
 AND EXISTS(SELECT FROM pg_attribute WHERE attrelid=to_regclass('storage.migrations') AND attname='name' AND atttypid='varchar'::regtype AND atttypmod=104 AND attnotnull)
 AND EXISTS(SELECT FROM pg_attribute WHERE attrelid=to_regclass('storage.migrations') AND attname='hash' AND atttypid='varchar'::regtype AND atttypmod=44 AND attnotnull)
 AND EXISTS(SELECT FROM pg_attribute WHERE attrelid=to_regclass('storage.migrations') AND attname='executed_at' AND atttypid='timestamp'::regtype)
 AND EXISTS(SELECT FROM pg_constraint WHERE conrelid=to_regclass('storage.migrations') AND contype='p' AND conkey=ARRAY[1]::smallint[])
 AND EXISTS(SELECT FROM pg_constraint WHERE conrelid=to_regclass('storage.migrations') AND contype='u' AND conkey=ARRAY[2]::smallint[])) IS NOT TRUE
 THEN RAISE EXCEPTION 'r2 Storage history resolution/owner/columns'; END IF;
END $r2$;\n"""


def parse_receipt(raw, name):
    rows = []
    for line in raw.splitlines():
        if line.startswith('{'):
            try: row = json.loads(line)
            except ValueError: continue
            if row.get('r2Receipt') == name: rows.append(row)
    require(len(rows) == 1,'native receipt count differs: '+name)
    return rows[0]


def auth_history(versions, profile, final=False):
    require(type(versions) is list and all(type(v) is str for v in versions),'Auth versions must remain strings')
    seeds = profile['auth']['initialStaticPGVersions']
    expected = profile['auth']['expectedInstalledVersionsConditionalOnSuccess']
    require(len(set(versions)) == len(versions) and versions == sorted(versions),'Auth native history duplicates/order')
    require(set(seeds) <= set(versions) <= set(expected),'Auth seven seeds or allowed exact versions differ')
    if final: require(versions == expected and len(versions) == 77,'conditional Auth77 native success absent')
    return set(versions)


def storage_history(rows, profile, final=False):
    require(type(rows) is list and [r['id'] for r in rows] == list(range(len(rows))) and len(rows)<=61,
            'Storage history must be an exact current prefix')
    for row,expected in zip(rows,profile['storage']):
        require(row['name'] == expected['name'] and row['hash'] == expected['hash'],'Storage hash/name differs; refresh refused')
    if final: require(len(rows) == 61,'Storage61 native success absent')
    return {r['id'] for r in rows}


def psql_arguments(run, database='postgres'):
    native = run.previous('postgres-initial-check')['native']
    env = run.env_for_native(database)
    argv = ['/usr/bin/psql','-X','-q','-A','-t','--no-password','-v','ON_ERROR_STOP=1',
      '-v','expected_database='+database,'-v','expected_oid='+str(native['oid']),
      '-v','expected_system_identifier='+native['systemIdentifier']]
    return argv,env


def worker(run, kind, row, body):
    argv,env = psql_arguments(run)
    header = IDENTITY+role_setup(kind)
    path = run.root/(kind+'-'+str(row.get('version',row.get('id')))+'-identity.sql')
    write(path,header)
    run.event('service-sql-inputs-sealed',kind=kind,inputId=row.get('version',row.get('id')),
              headerSha256=sha(header.encode()),bodySha256=sha(body.encode()))
    # -c sends one complete SQL string to the server. psql never splits the
    # original Auth/Storage body through its file parser. Transaction markers
    # govern only the explicit wrapper, after the source ignore replacement.
    argv += ['-f',str(path)]
    tx = kind == 'auth' or row['transaction']
    if kind == 'auth':
        argv += ['-c',AUTH_SHAPE]
        insert = 'INSERT INTO auth.schema_migrations(version) VALUES ('+literal(row['version'])+');'
        history = AUTH_HISTORY
    else:
        insert = 'INSERT INTO storage.migrations(id,name,hash) VALUES ('+str(row['id'])+','+literal(row['name'])+','+literal(row['hash'])+');'
        history = STORAGE_HISTORY
    if tx: argv += ['-c','BEGIN;']
    argv += ['-c',body,'-c',insert]
    if tx: argv += ['-c','COMMIT;']
    if kind == 'storage': argv += ['-c',STORAGE_SHAPE]
    argv += ['-c',history]
    # The full exact body and argv are private custody inputs, not a credential.
    result = run.command(kind+'-'+str(row.get('version',row.get('id'))),argv,env,True,timeout=150)
    text = result.read_text()
    execution = parse_receipt(text,'execution')
    require(execution['role'] == ROLES[kind] and execution['sessionUser'] == 'supabase_admin' and
            execution['settings'] == SETTINGS[kind],'native service role/settings receipt differs')
    return parse_receipt(text,kind+'-history'),execution,sha(result.read_bytes())


class Keeper:
    """One bounded psql lock/metadata connection, with durable request ACKs."""
    def __init__(self, run, argv=None, env=None):
        require(time.time()<run.admission['expiresEpoch'],'keeper admission expired before connect')
        self.run,self.counter = run,0
        if argv is None: argv,env = psql_arguments(run)
        self.out = run.root/'keeper.stdout'; self.err = run.root/'keeper.stderr'
        self.streams = [self.out.open('xb'),self.err.open('xb')]
        for file in [self.out,self.err]: os.chmod(file,0o600)
        write(run.root/'keeper.argv.json',canonical(argv))
        run.event('keeper-connect-intent',argvSha256=sha(canonical(argv)))
        self.process = None
        self.selector = None
        reserved=False
        try:
            run.reserve_native();reserved=True
            self.process = subprocess.Popen(argv,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,
              stderr=subprocess.PIPE,start_new_session=True,cwd=PRIVATE)
            run.event('keeper-client-id-returned',pid=self.process.pid)
            self.selector = selectors.DefaultSelector()
            for pipe,sink in zip([self.process.stdout,self.process.stderr],self.streams):
                self.selector.register(pipe,selectors.EVENT_READ,sink)
        except BaseException as error:
            if self.process is not None:
                if self.process.poll() is None:
                    try:os.killpg(self.process.pid,signal.SIGTERM)
                    except ProcessLookupError:pass
                    try:self.process.wait(timeout=3)
                    except subprocess.TimeoutExpired:
                        try:os.killpg(self.process.pid,signal.SIGKILL)
                        except ProcessLookupError:pass
                self.process.wait()
                # Construction failed before request dispatch. Drain the owned
                # client's available terminal diagnostics, including an already
                # exited client's buffered pipes. No follow-on SQL is sent.
                for pipe,sink in zip([self.process.stdout,self.process.stderr],self.streams):
                    if pipe is not None and not pipe.closed:
                        os.set_blocking(pipe.fileno(),False)
                        while True:
                            try:chunk=os.read(pipe.fileno(),65536)
                            except BlockingIOError:break
                            if not chunk:break
                            sink.write(chunk)
                        pipe.close()
                self.process.stdin.close()
            if self.selector is not None:self.selector.close()
            for stream in self.streams:stream.flush();os.fsync(stream.fileno());stream.close()
            if reserved:run.release_native()
            code=None if self.process is None else self.process.returncode
            run.event('keeper-startup-terminal-failure',pid=None if self.process is None else self.process.pid,
                      exit=code,signal=-code if code is not None and code<0 else None,
                      reaped=self.process is not None,classification='startup-failure',errorType=type(error).__name__,
                      startupPhase='no-pid' if self.process is None else 'postspawn-setup',
                      stdoutSha256=sha(self.out.read_bytes()),stderrSha256=sha(self.err.read_bytes()),
                      externalRequestOutcome='UNKNOWN',replayAllowed=False,
                      backendCancellationProved=False,transactionOutcomeProved=False)
            raise
        self.pending = b''

    def request(self, name, sql, timeout=10):
        require(time.time()<self.run.admission['expiresEpoch'],'keeper admission expired before request')
        self.counter += 1
        token = sha((name+str(self.counter)).encode())
        file = self.run.root/(f'keeper-{self.counter:03d}-'+name+'.sql')
        write(file,sql+'\n\\echo R2_ACK_'+token+'\n')
        self.run.event('keeper-request-intent',name=name,sqlSha256=sha(file.read_bytes()),pid=self.process.pid)
        require(self.process.poll() is None,'keeper lost ACK before dispatch')
        self.process.stdin.write(("\\i '"+str(file)+"'\n").encode());self.process.stdin.flush()
        deadline = time.monotonic()+timeout
        response = b''
        marker = ('R2_ACK_'+token+'\n').encode()
        while marker not in self.pending:
            require(time.monotonic() < deadline and self.process.poll() is None,'keeper failure/lost ACK; no replay')
            for key,_ in self.selector.select(min(0.1,max(0,deadline-time.monotonic()))):
                chunk = os.read(key.fileobj.fileno(),65536)
                if not chunk: self.selector.unregister(key.fileobj);continue
                key.data.write(chunk);key.data.flush();os.fsync(key.data.fileno())
                if key.fileobj is self.process.stdout: self.pending += chunk
        response,self.pending = self.pending.split(marker,1)
        self.run.event('keeper-request-returned',name=name,responseSha256=sha(response),pid=self.process.pid)
        return response.decode()

    def close(self):
        self.process.stdin.close()
        deadline = time.monotonic()+3
        while self.selector.get_map() and time.monotonic()<deadline:
            for key,_ in self.selector.select(0.1):
                chunk=os.read(key.fileobj.fileno(),65536)
                if not chunk:
                    self.selector.unregister(key.fileobj);key.fileobj.close()
                else:
                    key.data.write(chunk);key.data.flush();os.fsync(key.data.fileno())
        if self.process.poll() is None:
            try: self.process.wait(timeout=max(0.01,deadline-time.monotonic()))
            except subprocess.TimeoutExpired:
                os.killpg(self.process.pid,signal.SIGTERM)
                try: self.process.wait(timeout=3)
                except subprocess.TimeoutExpired: os.killpg(self.process.pid,signal.SIGKILL);self.process.wait()
        code = self.process.wait()
        for key in list(self.selector.get_map().values()):
            while True:
                chunk = os.read(key.fileobj.fileno(),65536)
                if not chunk: break
                key.data.write(chunk)
            self.selector.unregister(key.fileobj);key.fileobj.close()
        for stream in self.streams: stream.flush();os.fsync(stream.fileno());stream.close()
        self.selector.close()
        self.run.event('keeper-terminal',exit=code,pid=self.process.pid,
                       stdoutSha256=sha(self.out.read_bytes()),stderrSha256=sha(self.err.read_bytes()))
        self.run.release_native()
        return code


def migrate_auth(run):
    setup = IDENTITY+role_setup('auth')+AUTH_SHAPE+AUTH_HISTORY
    output = run.sql('auth-initial',setup,database='postgres')
    versions = parse_receipt(output.read_text(),'auth-history')['versions']
    applied = auth_history(versions,run.profile)
    receipts = []
    for row in run.profile['auth']['migrations']:
        version = row['version']
        if version in applied:
            receipt = {'version':version,'action':'skipped-exact-existing-version','nativeInitialSha256':sha(output.read_bytes())}
        else:
            body = (PRIVATE/'inputs/auth/rendered'/row['file']).read_bytes()
            require(sha(body) == row['renderedSha256'],'Auth rendered body drift')
            history,execution,digest = worker(run,'auth',row,body.decode())
            updated = auth_history(history['versions'],run.profile)
            require(updated == applied|{version},'Auth per-file success history differs')
            applied = updated
            receipt = {'version':version,'action':'applied','sourceSha256':row['sourceSha256'],
                       'renderedSha256':row['renderedSha256'],'execution':execution,'nativeOutputSha256':digest}
        write(run.root/('auth-'+version+'.receipt.json'),canonical(receipt))
        run.event('auth-file-terminal',version=version,receiptSha256=sha(canonical(receipt)))
        receipts.append(sha(canonical(receipt)))
    auth_history(sorted(applied),run.profile,True)
    return {'runner':'declared-custom-psql-reference-fixture','authVersions':sorted(applied),
            'fileReceiptSetSha256':sha(canonical(receipts)),'maximumConnections':1,'maximumPsqlProcesses':71}


def migrate_storage(run):
    run.inspect('postgres',True)
    keeper = Keeper(run)
    lock_held = False
    try:
        keeper.request('identity-role',IDENTITY+role_setup('storage'))
        start,tries = time.monotonic(),1
        while True:
            require(time.monotonic()-start <= 3,'Storage advisory-lock three-second bound')
            response = keeper.request('lock-'+str(tries),f"SELECT jsonb_build_object('r2Receipt','lock','locked',pg_try_advisory_lock({LOCK_KEY}));")
            if parse_receipt(response,'lock')['locked']: lock_held=True;break
            time.sleep(0.02*tries);tries += 1
        exists = keeper.request('history-resolution',"SELECT jsonb_build_object('r2Receipt','history-exists','oid',to_regclass('storage.migrations')::text,'resolved',to_regclass('migrations')::text);")
        state = parse_receipt(exists,'history-exists')
        require(state['oid'] == state['resolved'],'Storage existing history misresolved')
        rows = [] if state['oid'] is None else parse_receipt(keeper.request('history-initial',STORAGE_SHAPE+STORAGE_HISTORY),'storage-history')['rows']
        applied = storage_history(rows,run.profile)
        receipts = []
        for row in run.profile['storage']:
            if row['id'] in applied:
                receipt = {'id':row['id'],'action':'skipped-exact-current-prefix','hash':row['hash']}
            else:
                raw = (PRIVATE/'inputs/storage/sql'/row['fileName']).read_bytes()
                require(sha(raw) == row['sha256'],'Storage original body drift')
                body = 'SELECT 1;' if row['ignored'] else raw.decode()
                require(sha(body.encode()) == row['effectiveSha256'],'Storage source ignore semantics drift')
                history,execution,digest = worker(run,'storage',row,body)
                updated = storage_history(history['rows'],run.profile)
                require(updated == applied|{row['id']},'Storage per-file success history differs')
                applied = updated
                receipt = {'id':row['id'],'action':'applied','originalSha256':row['sha256'],
                  'originalHash':row['hash'],'ignored':row['ignored'],'transaction':row['transaction'],
                  'execution':execution,'nativeOutputSha256':digest}
            write(run.root/(f"storage-{row['id']:02d}.receipt.json"),canonical(receipt))
            run.event('storage-file-terminal',id=row['id'],receiptSha256=sha(canonical(receipt)))
            receipts.append(sha(canonical(receipt)))
        final = parse_receipt(keeper.request('history-final',STORAGE_SHAPE+STORAGE_HISTORY),'storage-history')['rows']
        storage_history(final,run.profile,True)
        result = {'runner':'declared-custom-psql-reference-fixture','storageIds':sorted(applied),
          'fileReceiptSetSha256':sha(canonical(receipts)),'maximumConnections':2,'maximumPsqlProcesses':62,
          'statementTimeoutMilliseconds':43200000,'loggerWorkerOrTimersExecuted':False}
        require(parse_receipt(keeper.request('unlock',f"SELECT jsonb_build_object('r2Receipt','unlock','released',pg_advisory_unlock({LOCK_KEY}));"),'unlock')['released'],
                'Storage advisory unlock failed')
        lock_held=False
    finally:
        # EOF closes only our new keeper connection. On failure, issue no new
        # SQL request after the uncertain worker and never replay a migration.
        code = keeper.close()
        run.event('storage-lock-connection-terminal',unknownLockOutcome=lock_held)
    require(code == 0,'Storage keeper terminal failure')
    return result
