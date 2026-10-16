#!/usr/bin/env python3
"""Seal local Git and static captures. No runtime, credential or environment reads."""
import csv
import fcntl
import json
from pathlib import Path
import re
import resource
import subprocess
from common import (APP_TREE, BASE, CAPTURE, HEAD, LOCK, MISSING, PACKET, PG_IMAGE,
                    PREVIOUS, PRIVATE, REPO, SOURCE, canonical, private_directory, require, sha, write)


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
SELECT current_user='postgres' AND NOT (SELECT rolsuper FROM pg_roles WHERE rolname=current_user)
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
SELECT jsonb_build_object('database',current_database(),'oid',(SELECT oid FROM pg_database WHERE datname=current_database()),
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


PLATFORM = """\\set ON_ERROR_STOP on
SET statement_timeout='10s'; SET lock_timeout='3s'; SET work_mem='16MB';
BEGIN READ ONLY;
SELECT jsonb_build_object(
 'database',current_database(),'oid',(SELECT oid FROM pg_database WHERE datname=current_database()),
 'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()),
 'template1Oid',(SELECT oid FROM pg_database WHERE datname='template1'),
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


def prepare():
    require(git('rev-parse','HEAD').decode().strip() == HEAD,'assigned checkout differs')
    require(git('rev-parse','HEAD:openplan').decode().strip() == APP_TREE,'application tree differs')
    out = PRIVATE/'inputs'
    out.mkdir(mode=0o700)  # never overwrite a prior preparation
    for name in ['migrations','sql','static']:
        (out/name).mkdir(mode=0o700)
    prior = {}
    for name in ['TRANSPORT_RECIPE.md','PREREQUISITES.json','source-bindings.json',
                 'baseline418-migrations.tsv','preflight-readonly.sql','parent-cached-platform-identity.json',
                 'parent-cached-bootstrap-source-binding.json']:
        data = (PREVIOUS/name).read_bytes()
        prior[name] = sha(data)
        write(out/name,data)
    bindings = json.loads((out/'source-bindings.json').read_text())
    for entry in bindings['sources']:
        require(sha(git('show',SOURCE+':'+entry['path'])) == entry['sha256'],'prior source binding differs')
    statics = json.loads((out/'parent-cached-bootstrap-source-binding.json').read_text())
    for entry in statics:
        data = (PREVIOUS/entry['privateCopy']).read_bytes()
        require(sha(data) == entry['sha256'] and len(data) == entry['bytes'],'cached static binding differs')
        write(out/'static'/entry['privateCopy'],data)
    capture_binding = json.loads((CAPTURE/'source-bindings.json').read_text())
    capture_inventory = json.loads((CAPTURE/'inventory.json').read_text())
    require(capture_binding['image'] == PG_IMAGE and len(capture_binding['files']) == 60,
            'additional static capture identity/count differs')
    require(sorted('/'+p for p in capture_binding['files']) == sorted(capture_inventory['staticPaths']),
            'capture inventory differs')
    for name,item in capture_binding['files'].items():
        data = (CAPTURE/'sources'/name).read_bytes()
        require(sha(data) == item['sha256'] and len(data) == item['bytes'],'additional static capture bytes differ')
        target = out/'static'/name
        private_directory(target.parent)
        write(target,data)
    write(out/'static/source-bindings.json',canonical(capture_binding))
    write(out/'static/inventory.json',canonical(capture_inventory))
    rows = list(csv.DictReader((out/'baseline418-migrations.tsv').read_text().splitlines(),delimiter='\t'))
    paths = git('ls-tree','-r','--name-only',BASE,'openplan/supabase/migrations').decode().splitlines()
    require([r['gitPath'] for r in rows] == [p for p in paths if p.endswith('.sql')],'migration set differs')
    require(len(rows) == 418 and rows[-1]['version'] == '20261017000015','418 boundary differs')
    metadata = []
    for row in rows:
        data = git('show',BASE+':'+row['gitPath'])
        require(sha(data) == row['sha256'] and len(data) == int(row['bytes']),'migration bytes differ')
        require(git('rev-parse',BASE+':'+row['gitPath']).decode().strip() == row['gitBlob'],'migration blob differs')
        write(out/'migrations'/Path(row['gitPath']).name,data)
        wrapper,outer = migration_sql(row,data.decode())
        write(out/'sql'/(row['version']+'.sql'),wrapper)
        metadata.append(row | {'outerTransactionUnwrapped':outer,'wrapperSha256':sha(wrapper.encode())})
    # The bootstrap's operating seal has no dependency on an unadmitted harness
    # packet. Parent review binds a later harness to these generic native seals.
    route = git('show',SOURCE+':openplan/src/app/api/reports/[reportId]/generate/route.ts').decode()
    columns = route.split('const PACKET_PROJECT_COLUMNS = "')[1].split('";')[0].split(',')
    write(out/'sql/preflight.sql',preflight_sql([r['version'] for r in rows],columns))
    write(out/'sql/platform.sql',PLATFORM)
    write(out/'migration-execution.json',canonical(metadata))
    write(out/'missing-static-sources.json',canonical({'status':'BLOCKED_STATIC_PREREQUISITES',
      'image':PG_IMAGE,'pathsNeeded':MISSING,'noRuntimeAcceptance':True}))
    manifest = {'schema':'openplan.418-bootstrap-inputs.v1','checkout':HEAD,'sourceCommit':SOURCE,
      'appTree':APP_TREE,'baselineCommit':BASE,'migrationCount':418,'latest':'20261017000015',
      'pgImage':PG_IMAGE,'priorInputs':prior,'files':{},'packetFiles':{}}
    for path in sorted(out.rglob('*')):
        if path.is_file(): manifest['files'][str(path.relative_to(PRIVATE))] = sha(path.read_bytes())
    for path in sorted(PACKET.glob('*')):
        if path.is_file() and (path.suffix in ['.py','.sh'] or path.name == 'README.md'):
            manifest['packetFiles'][path.name] = sha(path.read_bytes())
    write(PRIVATE/'manifest.json',canonical(manifest))
    print(json.dumps({'prepared':True,'migrationCount':418,'manifestSha256':sha(canonical(manifest)),
                      'runtimeExecuted':False,'blocked':'additional official static sources required'}))


if __name__ == '__main__':
    resource.setrlimit(resource.RLIMIT_AS,(1073741824,1073741824))
    with LOCK.open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        prepare()
