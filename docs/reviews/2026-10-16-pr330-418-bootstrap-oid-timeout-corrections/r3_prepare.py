#!/usr/bin/env python3
"""Seal local Git and static captures. No runtime, credential or environment reads."""
import csv
import fcntl
import json
from pathlib import Path
import re
import resource
import subprocess
from r3_core import (APP_TREE, BASE, PACKET, PG_IMAGE, PRIVATE, REPO, SOURCE,
                    canonical, private_directory, require, sha, write)


def git(*args):
    return subprocess.check_output(['/usr/bin/git','-C',str(REPO),*args])


def split_sql(text):
    # Delimit only top-level SQL. Function bodies, quoted identifiers and comments
    # must not turn their BEGIN/COMMIT into application transaction boundaries.
    parts, start, i, depth = [], 0, 0, 0
    token = ''
    quote = None
    while i < len(text):
        pair = text[i:i+2]
        if quote == '--':
            if text[i] == '\n': quote = None
        elif quote == '/*':
            if pair == '/*': depth += 1; i += 1
            elif pair == '*/':
                depth -= 1; i += 1
                if depth == 0: quote = None
        elif quote in ["'",'"']:
            if text[i] == quote:
                if i+1 < len(text) and text[i+1] == quote: i += 1
                else: quote = None
            elif text[i] == '\\' and quote == "'" and token.lower().endswith('e'):
                i += 1
        elif quote:
            if text.startswith(quote,i): i += len(quote)-1; quote = None
        elif pair == '--': quote = '--'; i += 1
        elif pair == '/*': quote = '/*'; depth = 1; i += 1
        elif text[i] in ["'",'"']: quote = text[i]
        elif text[i] == '$':
            match = re.match(r'\$(?:[A-Za-z_][A-Za-z_0-9]*)?\$',text[i:])
            if match: quote = match.group(); i += len(quote)-1
            else: token += text[i]
        elif text[i] == ';':
            parts.append((text[start:i+1],token.strip()))
            start = i+1; token = ''
        else: token += text[i]
        i += 1
    require(quote in [None,'--'],'unterminated SQL quote/comment')
    if text[start:].strip(): parts.append((text[start:],token.strip()))
    return parts


def transaction_body(text):
    parts = split_sql(text)
    nonempty = [i for i,p in enumerate(parts) if p[1]]
    require(bool(nonempty),'empty application migration')
    first,last = nonempty[0],nonempty[-1]
    outer = parts[first][1].upper() == 'BEGIN' and parts[last][1].upper() == 'COMMIT'
    if outer:
        # Preserve leading comments, strip just the two outer transaction words.
        parts[first] = (re.sub(r'\bBEGIN\s*;\s*$', '', parts[first][0],flags=re.I),'')
        parts[last] = (re.sub(r'\bCOMMIT\s*;\s*$', '', parts[last][0],flags=re.I),'')
    for raw, token in parts:
        require(not re.match(r'^(BEGIN|START\s+TRANSACTION|COMMIT|END|ROLLBACK|ABORT)\b',token,re.I),
                'unreviewed top-level transaction command')
        require(not re.search(r'\bCONCURRENTLY\b',token,re.I),'nontransactional migration needs review')
        require(not re.match(r'^\\',token),'psql metacommand in application input')
    return ''.join(raw for raw,_ in parts),outer


def history_ddl(text):
    body,_ = transaction_body(text)
    for _,token in split_sql(body):
        if token:
            require(re.match(r'^(CREATE\s+(SCHEMA|TABLE)|ALTER\s+TABLE|GRANT|COMMENT\s+ON)\b',token,re.I),
                    'official empty history source contains non-DDL operation')
    return body


IDENTITY = """\\set ON_ERROR_STOP on
SELECT current_database() = :'expected_database'
 AND (SELECT oid FROM pg_database WHERE datname=current_database()) = :'expected_oid'::oid
 AND (SELECT system_identifier::text FROM pg_control_system()) = :'expected_system_identifier'
 AND current_user = 'supabase_admin' AS target_matches \\gset
\\if :target_matches
\\else
\\quit 9
\\endif
SET statement_timeout='120s';
SET lock_timeout='3s';
SET work_mem='16MB';
"""


def migration_sql(row, raw):
    body,outer = transaction_body(raw)
    tag = '$op330_'+sha(raw.encode())[:24]+'$'
    require(tag not in raw,'SQL literal delimiter collision')
    name = Path(row['gitPath']).stem.split('_',1)[1]
    require(re.fullmatch('[a-zA-Z0-9_]+',name),'migration name is not a literal')
    version = row['version']
    # History is written in the same transaction as the actual migration. The
    # statements array records its exact original bytes, including outer BEGIN.
    wrapper = IDENTITY + f"""BEGIN;
SET LOCAL ROLE postgres;
SET LOCAL search_path TO public, extensions;
SELECT current_user='postgres' AND NOT (SELECT rolsuper FROM pg_roles WHERE rolname=current_user)
 AND (SELECT setting FROM pg_settings WHERE name='search_path')='public, extensions'
 AND (SELECT setting FROM pg_settings WHERE name='lock_timeout')='3000'
 AS runner_matches \\gset
\\if :runner_matches
\\else
\\quit 11
\\endif
\\echo OP330_MIGRATION_EXECUTION_ROLE
SELECT jsonb_build_object('role',current_user,'sessionUser',session_user,
 'super',(SELECT rolsuper FROM pg_roles WHERE rolname=current_user),
 'transactionId',txid_current()::text);
{body}
INSERT INTO supabase_migrations.schema_migrations(version,name,statements)
 VALUES ('{version}','{name}',ARRAY[{tag}{raw}{tag}]);
COMMIT;
\\echo OP330_MIGRATION_RECEIPT
SELECT jsonb_build_object('version','{version}','runnerRole','postgres','name','{name}',
 'history',(SELECT to_jsonb(h) FROM supabase_migrations.schema_migrations h WHERE version='{version}'),
 'count',(SELECT count(*) FROM supabase_migrations.schema_migrations),
 'latest',(SELECT max(version) FROM supabase_migrations.schema_migrations));
"""
    return wrapper,outer


def preflight_sql(versions, columns):
    values = ','.join("('"+v+"')" for v in versions)
    present = [c.strip() for c in columns if c.strip() != 'jurisdiction_context']
    require(len(present) == len(set(present)) and all(re.fullmatch('[a-z_][a-z_0-9]*',c) for c in present),
            'candidate projection is not a literal column list')
    names = ','.join("'"+c+"'" for c in present)
    return IDENTITY+f"""BEGIN READ ONLY;
WITH expected(version) AS (VALUES {values}), actual AS (
 SELECT version FROM supabase_migrations.schema_migrations)
SELECT NOT EXISTS(SELECT version FROM expected EXCEPT SELECT version FROM actual)
 AND NOT EXISTS(SELECT version FROM actual EXCEPT SELECT version FROM expected)
 AND (SELECT count(*) FROM actual)=418
 AND NOT EXISTS(SELECT FROM information_schema.columns WHERE table_schema='public'
 AND table_name='projects' AND column_name='jurisdiction_context')
 AND (SELECT count(*) FROM information_schema.columns WHERE table_schema='public'
 AND table_name='projects' AND column_name IN ({names}))={len(present)}
 AND EXISTS(SELECT FROM pg_roles WHERE rolname='postgres' AND NOT rolsuper)
 AND EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated' AND NOT rolsuper AND NOT rolbypassrls)
 AND EXISTS(SELECT FROM pg_roles WHERE rolname='authenticator' AND NOT rolsuper AND NOT rolbypassrls)
 AS baseline_matches \\gset
\\if :baseline_matches
\\else
\\quit 10
\\endif
SELECT jsonb_build_object('database',current_database(),'oid',(SELECT oid::pg_catalog.int8 FROM pg_database WHERE datname=current_database()),
 'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()),
 'versions',(SELECT jsonb_agg(version ORDER BY version) FROM supabase_migrations.schema_migrations),
 'history',(SELECT jsonb_agg(to_jsonb(h) ORDER BY version) FROM supabase_migrations.schema_migrations h),
 'roles',(SELECT jsonb_agg(jsonb_build_object('name',rolname,'super',rolsuper,'bypass',rolbypassrls,'inherit',rolinherit) ORDER BY rolname) FROM pg_roles),
 'memberships',(SELECT jsonb_agg(to_jsonb(m) ORDER BY roleid,member,grantor) FROM pg_auth_members m),
 'extensions',(SELECT jsonb_agg(jsonb_build_object('name',extname,'version',extversion) ORDER BY extname) FROM pg_extension),
 'relations',(SELECT jsonb_agg(jsonb_build_object('name',c.oid::regclass::text,'owner',pg_get_userbyid(c.relowner),'acl',c.relacl::text,'rls',c.relrowsecurity,'force',c.relforcerowsecurity) ORDER BY c.oid::regclass::text)
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','auth','storage') AND c.relkind IN ('r','p')));
ROLLBACK;
"""


def initial_pg_sql():
    return """\\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT jsonb_build_object('database',current_database(),
 'oid',(SELECT oid::pg_catalog.int8 FROM pg_database WHERE datname=current_database()),
 'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()),
 'template1Oid',(SELECT oid::pg_catalog.int8 FROM pg_database WHERE datname='template1'),
 'version',current_setting('server_version_num'),
 'authShape',current_user='supabase_admin' AND
 to_regclass('auth.schema_migrations') IS NOT NULL
 AND (SELECT relkind='r' AND pg_get_userbyid(relowner)='supabase_auth_admin' FROM pg_class WHERE oid=to_regclass('auth.schema_migrations'))
 AND (SELECT count(*) FROM pg_attribute WHERE attrelid=to_regclass('auth.schema_migrations') AND attnum>0 AND NOT attisdropped)=1
 AND EXISTS(SELECT FROM pg_attribute WHERE attrelid=to_regclass('auth.schema_migrations') AND attname='version' AND atttypid='varchar'::regtype AND atttypmod=259 AND attnotnull)
 AND EXISTS(SELECT FROM pg_constraint WHERE conrelid=to_regclass('auth.schema_migrations') AND conname='schema_migrations_pkey' AND contype='p' AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=to_regclass('auth.schema_migrations') AND attname='version')]),
 'authVersions',(SELECT jsonb_agg(version ORDER BY version) FROM auth.schema_migrations),
 'storageHistory',to_regclass('storage.migrations')::text,
 'applicationHistory',to_regclass('supabase_migrations.schema_migrations')::text);
ROLLBACK;
"""


def derived_inputs():
    from r3_sources import load
    profile,files = load()
    rows = list(csv.DictReader(files['baseline418-migrations.tsv'].decode().splitlines(),delimiter='\t'))
    require(len(rows) == 418 and rows[-1]['version'] == '20261017000015','exact application418 boundary differs')
    metadata = []
    for row in rows:
        raw = files['migrations/'+Path(row['gitPath']).name]
        wrapper,outer = migration_sql(row,raw.decode())
        files['sql/'+row['version']+'.sql'] = wrapper.encode()
        metadata.append(row|{'wrapperSha256':sha(wrapper.encode()),'outerTransactionUnwrapped':outer})
    files['migration-execution.json'] = canonical(metadata)
    files['sql/initialized-pg.sql'] = initial_pg_sql().encode()
    # Regenerate the actual consumed inventories, including the inherited inputs.
    route = git('show',SOURCE+':openplan/src/app/api/reports/[reportId]/generate/route.ts')
    files['candidate/report-route.ts'] = route
    columns = route.decode().split('const PACKET_PROJECT_COLUMNS = "')[1].split('";')[0].split(',')
    files['sql/preflight.sql'] = preflight_sql([r['version'] for r in rows],columns).encode()
    files['sql/platform.sql'] = PLATFORM.encode()
    profile.update(command=profile['pgCommand'],entrypoint=profile['pgEntrypoint'],
      imageFiles={'pg/'+name:'/'+name for name in profile['pgFiles']},
      imageModes={'pg/'+name:meta['mode'] for name,meta in profile['pgFiles'].items()},
      authVersions=profile['auth']['expectedInstalledVersionsConditionalOnSuccess'],
      storageVersions=list(range(61)),authVersion='v2.192.0 source inputs',storageVersion='v1.62.5 source inputs',
      storagePolicy={'DB_INSTALL_ROLES':False,'DB_ALLOW_MIGRATION_REFRESH':False,'DB_MIGRATIONS_FREEZE_AT':None,
                     'databaseAccessMethod':'heap','multiTenant':False,'icebergShards':[],'vectorBucketProvider':'s3'},
      customDifferences={
        'Auth':'initialized native varchar255 history only, fully qualified history, exact string skips, finite Namespace substitution, unreadable/empty refusal, admin session SET ROLE plus explicit auth search_path/120s statement/3s lock/16MB work_mem',
        'Storage':'original SQL via whole -c, source ignore replacement before transaction marker, original SHA1(filename+SQL), no refresh or install roles, heap prerequisite, numeric current prefix only, separate lock-holder connection, at most two connections, no Node logger worker/timers, 12h native statement timeout retained, external150s per-file client bound',
        'CLI':'four exact sourced DDL literals; whole original file as one history element; SET LOCAL ROLE postgres; explicit public/extensions search_path; 3s lock, not official split/trimmed arrays and 4s lock',
        'Acceptance':'reference fixture only; no Auth/Storage/CLI binary parity or independently installed clean-install acceptance'})
    profile['sourceFiles'] = {name:sha(raw) for name,raw in files.items()}
    profile['files'] = profile['sourceFiles'].copy()
    return profile,files


def prepare():
    import os
    os.umask(0o077)
    profile,files = derived_inputs()
    (PRIVATE/'inputs').mkdir(mode=0o700)
    for name,raw in files.items():
        path = PRIVATE/'inputs'/name
        private_directory(path.parent)
        write(path,raw)
    write(PRIVATE/'source-bindings.json',canonical(profile))
    manifest = {'schema':'openplan.418-bootstrap-inputs.v2','sourceCommit':SOURCE,'appTree':APP_TREE,
      'baselineCommit':BASE,'migrationCount':418,'latest':'20261017000015',
      'sourceBindingsSha256':sha(canonical(profile)),
      'files':{'inputs/'+name:sha(raw) for name,raw in files.items()},
      'packetFiles':{p.name:sha(p.read_bytes()) for p in sorted(PACKET.iterdir()) if p.is_file() and p.suffix in ['.py','.sh']}}
    write(PRIVATE/'manifest.json',canonical(manifest))
    print(json.dumps({'prepared':True,'manifestSha256':sha(canonical(manifest)),
      'sourceBindingsSha256':sha(canonical(profile)),'inputCount':len(files),'runtimeExecuted':False}))


PLATFORM = """\\set ON_ERROR_STOP on
SET statement_timeout='10s'; SET lock_timeout='3s'; SET work_mem='16MB';
BEGIN READ ONLY;
SELECT jsonb_build_object(
 'database',current_database(),'oid',(SELECT oid::pg_catalog.int8 FROM pg_database WHERE datname=current_database()),
 'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()),
 'template1Oid',(SELECT oid::pg_catalog.int8 FROM pg_database WHERE datname='template1'),
 'version',version(),'serverVersionNum',current_setting('server_version_num'),
 'authHistory',(SELECT jsonb_agg(to_jsonb(h) ORDER BY version) FROM auth.schema_migrations h),
 'storageHistory',(SELECT jsonb_agg(to_jsonb(h) ORDER BY id) FROM storage.migrations h),
 'emptyUserCounts',jsonb_build_object('users',(SELECT count(*) FROM auth.users),
 'buckets',(SELECT count(*) FROM storage.buckets),'objects',(SELECT count(*) FROM storage.objects)),
 'ownership',jsonb_build_object(
 'database',(SELECT jsonb_build_object('name',datname,'owner',pg_get_userbyid(datdba),'acl',datacl::text)
 FROM pg_database WHERE datname=current_database()),
 'schemas',(SELECT jsonb_agg(jsonb_build_object('name',nspname,'owner',pg_get_userbyid(nspowner),
 'acl',nspacl::text) ORDER BY nspname) FROM pg_namespace),
 'relations',(SELECT jsonb_agg(jsonb_build_object('schema',n.nspname,'name',c.relname,'kind',c.relkind,
 'owner',pg_get_userbyid(c.relowner),'acl',c.relacl::text) ORDER BY n.nspname,c.relname)
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'),
 'functions',(SELECT jsonb_agg(jsonb_build_object('schema',n.nspname,'name',p.proname,
 'arguments',pg_get_function_identity_arguments(p.oid),'owner',pg_get_userbyid(p.proowner),
 'acl',p.proacl::text,'securityDefiner',p.prosecdef) ORDER BY n.nspname,p.proname,pg_get_function_identity_arguments(p.oid))
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema')),
 'roles',(SELECT jsonb_agg(jsonb_build_object('name',rolname,'super',rolsuper,'bypass',rolbypassrls,
 'inherit',rolinherit,'login',rolcanlogin,'createRole',rolcreaterole,'createDb',rolcreatedb,
 'replication',rolreplication,'connectionLimit',rolconnlimit,'settings',rolconfig) ORDER BY rolname) FROM pg_roles),
 'schemas',(SELECT jsonb_agg(jsonb_build_object('name',nspname,'owner',pg_get_userbyid(nspowner),'acl',nspacl::text) ORDER BY nspname)
 FROM pg_namespace WHERE nspname IN ('auth','storage','public','extensions')),
 'authFunctions',(SELECT jsonb_agg(jsonb_build_object('name',p.proname,'owner',pg_get_userbyid(p.proowner),
 'definition',pg_get_functiondef(p.oid)) ORDER BY p.proname)
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='auth' AND p.proname IN ('uid','jwt','role')),
 'memberships',(SELECT jsonb_agg(to_jsonb(m) ORDER BY roleid,member,grantor) FROM pg_auth_members m),
 'extensions',(SELECT jsonb_agg(jsonb_build_object('name',extname,'version',extversion,'owner',pg_get_userbyid(extowner),
 'schema',(SELECT nspname FROM pg_namespace WHERE oid=extnamespace)) ORDER BY extname) FROM pg_extension),
 'relations',(SELECT jsonb_agg(jsonb_build_object('name',c.oid::regclass::text,'owner',pg_get_userbyid(c.relowner),
 'acl',c.relacl::text,'rls',c.relrowsecurity) ORDER BY c.oid::regclass::text)
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('auth','storage','public') AND c.relkind IN ('r','p')));
ROLLBACK;
"""


if __name__ == '__main__': prepare()
