"""Held fixed-target catalogue rules. No fixture or RLS launch selectors exist."""
import hashlib
import json
import os
import re
from pathlib import Path

ROOT=Path('/home/nathaniel/.local/state/openplan/a0-catalogue-protected-scope-amendment-20261017')
SOURCE='f8a571bb0a18b8b6501870acb5ef1e760d487e1c'
APP='d577a9cd955018b3253f42b3d9af2a96a9a10b53'
CONNECTOR='228ce912b1cf63dba408445422dc6e2b690d91f4'
SOURCE_REPO=Path('/home/nathaniel/.t3/worktrees/openplan/t3-ac91cc52')
PREDECESSOR=ROOT.with_name('a0-native18-continuation-20261016')
DECISION=ROOT.with_name('a0-native18-root-decision-20261016')
TARGET='openplan_a0_limit_c730358675ac8bb47ac15fdd'
OID=6227945
SYSTEM='7683856985084612646'
UNIT='openplan-a0-catalogue-protected-scope-amendment-20261017'
RUNTIME=180
STDOUT_MAX=8388608
STDERR_MAX=65536
INPUT_MAX=2097152
ABSENT_ROOT='/nonexistent'
PASSFILE=ABSENT_ROOT+'/openplan-a0-catalogue-protected-scope-amendment-20261017.pgpass'
SERVICEFILE=ABSENT_ROOT+'/openplan-a0-catalogue-protected-scope-amendment-20261017.pg_service.conf'
HOST_ENV={'PATH':'/usr/bin:/bin','HOME':ABSENT_ROOT,'LANG':'C.UTF-8'}
CONTAINER='a4181e334bb0da63e213aaea5966d163e24faab58ddb3e6122665b3c41042cce'
PREFIX=['/usr/bin/docker','exec','-i',CONTAINER]
NATIVE_ENV=['/usr/bin/env','-i','PATH=/usr/bin:/bin','LANG=C.UTF-8','HOME='+ABSENT_ROOT,
            'PGPASSFILE='+PASSFILE,'PGSERVICEFILE='+SERVICEFILE,'PGCONNECT_TIMEOUT=5']
ROOTS=('auth.users','public.workspaces','public.workspace_members','public.projects',
       'public.assistant_provider_connections','public.assistant_provider_turns')
ROLES=('supabase_admin','postgres','service_role','authenticated','anon')
MANAGER_FIELDS=('Id','InvocationID','MainPID','ControlGroup','ActiveState','SubState','RuntimeMaxUSec',
                'MemoryMax','MemorySwapMax','CPUQuotaPerSecUSec','TasksMax')
FINISH='public.finish_assistant_provider_turn(pg_catalog.uuid,pg_catalog.uuid,pg_catalog.uuid,pg_catalog.uuid,pg_catalog.text,pg_catalog.jsonb,pg_catalog.jsonb,pg_catalog.text)'
VALIDATOR='public.valid_assistant_native_limit_receipt(pg_catalog.jsonb,public.assistant_provider_turns)'


def require(value,reason):
    if not value:raise ValueError(reason)


def same(expected,actual,reason):
    require(type(expected) is type(actual) and expected==actual,reason)


def typed(expected,actual):
    if type(expected) is not type(actual):return False
    if type(expected) is dict:return expected.keys()==actual.keys() and all(typed(expected[k],actual[k]) for k in expected)
    if type(expected) is list:return len(expected)==len(actual) and all(typed(a,b) for a,b in zip(expected,actual))
    return expected==actual


def equal(expected,actual,reason):require(typed(expected,actual),reason)


def positive(value,reason):require(type(value) is int and value>0,reason)


def digest(raw):return hashlib.sha256(raw).hexdigest()


def canonical(value):return (json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=True)+'\n').encode()


def loads(raw):
    def pairs(items):
        result={}
        for key,value in items:
            require(key not in result,'duplicate-json-key');result[key]=value
        return result
    return json.loads(raw,object_pairs_hook=pairs,parse_constant=lambda _:(_ for _ in ()).throw(ValueError('json-nonfinite')))


def hextext(text):
    require(type(text) is str and '\x00' not in text,'sql-text')
    return "pg_catalog.convert_from(pg_catalog.decode('"+text.encode('utf-8').hex()+"','hex'),'UTF8')"


def qualified(schema,name):
    for value in [schema,name]:require(type(value) is str and value and '\x00' not in value,'identifier-type')
    return '"'+schema.replace('"','""')+'"."'+name.replace('"','""')+'"'


def sql_argv():
    return PREFIX+NATIVE_ENV+['psql','-XqAt','-h','/var/run/postgresql','-p','5432','-w','-U','supabase_admin','-d',TARGET,'-v','ON_ERROR_STOP=1']


def absence_argv():
    return PREFIX+['/usr/bin/env','-i','PATH=/usr/bin:/bin','LANG=C.UTF-8','/usr/bin/find','-P','/',
                   '-mindepth','1','-maxdepth','1','-name','nonexistent','-print']


def inspect_argv():
    fmt='{"Id":{{json .Id}},"Image":{{json .Image}},"Name":{{json .Name}},"Project":{{json (index .Config.Labels "com.supabase.cli.project")}},"NetworkID":{{json (index .NetworkSettings.Networks "supabase_network_openplan-restore-target-2026091050").NetworkID}},"Running":{{json .State.Running}},"Paused":{{json .State.Paused}},"Restarting":{{json .State.Restarting}}}'
    return ['/usr/bin/docker','inspect','--format',fmt,CONTAINER]


def container(value):
    equal({'Id':CONTAINER,'Image':'sha256:ca7871b587ca2c401ac0f325df6249c9aa0d25647ded34631158efc51176767f',
        'Name':'/supabase_db_openplan-restore-target-2026091050','Project':'openplan-restore-target-2026091050',
        'NetworkID':'a095943e3f3c26f3c41fb1df0054bf455c210eafc17a5f650e48e35b2bd2b154',
        'Running':True,'Paused':False,'Restarting':False},value,'container-custody')


def manager_argv():
    return ['/usr/bin/systemctl','--user','show',UNIT+'.service','--no-pager','--property='+','.join(MANAGER_FIELDS)]


def manager_env():
    uid=os.getuid();positive(uid,'manager-local-uid')
    return {'PATH':'/usr/bin:/bin','HOME':'/home/nathaniel','LANG':'C.UTF-8','XDG_RUNTIME_DIR':'/run/user/'+str(uid),
            'DBUS_SESSION_BUS_ADDRESS':'unix:path=/run/user/'+str(uid)+'/bus'}


def transport_argv(argv,purpose):
    if purpose=='manager-self':same(manager_argv(),argv,'manager-fixed-command')
    else:require(argv in [sql_argv(),absence_argv(),inspect_argv()],'fixed-native-command')


def resource(row):
    equal({'memoryMax':536870912,'swapMax':0,'cpuMax':'50000 100000','tasksMax':64},row,'entry-resources')


def duration_us(value):
    scales={'us':1,'ms':1000,'s':1000000,'min':60000000,'h':3600000000};total=0;seen=set()
    for token in value.split(' '):
        m=re.fullmatch(r'([0-9]+)(?:\.([0-9]{1,6}))?(us|ms|s|min|h)',token)
        require(m is not None and m[3] not in seen,'manager-duration')
        seen.add(m[3]);fraction=m[2] or '';n=int(m[1])*10**len(fraction)+(int(fraction) if fraction else 0)
        require(n*scales[m[3]]%10**len(fraction)==0,'manager-duration-precision');total+=n*scales[m[3]]//10**len(fraction)
    return total


def manager_properties(raw):
    require(type(raw) is bytes and 0<len(raw)<=16384,'manager-raw-bound');values={}
    for line in raw.decode('ascii').splitlines():
        key,value=line.split('=',1);require(key in MANAGER_FIELDS and key not in values,'manager-property-unique');values[key]=value
    same(set(MANAGER_FIELDS),set(values),'manager-property-set')
    for key in ('MainPID','MemoryMax','MemorySwapMax','TasksMax'):
        require(re.fullmatch('0|[1-9][0-9]*',values[key]) is not None,'manager-integer');values[key]=int(values[key])
    for key in ('RuntimeMaxUSec','CPUQuotaPerSecUSec'):values[key]=duration_us(values[key])
    return values


def manager_binding(properties,entry,unit,runtime):
    same(UNIT,unit,'manager-fixed-unit');same(RUNTIME,runtime,'manager-fixed-runtime')
    positive(entry['pid'],'entry-pid');positive(entry['uid'],'entry-uid');same([entry['uid']]*4,entry['uids'],'entry-uids')
    require(re.fullmatch('[a-f0-9]{32}',entry['invocation']) is not None and entry['invocation']!='0'*32,'entry-invocation')
    require(entry['controlGroup'].endswith('/'+UNIT+'.service') and '..' not in entry['controlGroup'].split('/'),'entry-cgroup')
    resource(entry['resources'])
    expected={'Id':UNIT+'.service','InvocationID':entry['invocation'],'MainPID':entry['pid'],'ControlGroup':entry['controlGroup'],
        'ActiveState':'active','SubState':'running','RuntimeMaxUSec':runtime*1000000,'MemoryMax':536870912,
        'MemorySwapMax':0,'CPUQuotaPerSecUSec':500000,'TasksMax':64}
    equal(expected,properties,'manager-entry-binding')


def identity(value):
    expected={'database':TARGET,'oid':OID,'systemIdentifier':SYSTEM,'sessionRole':'supabase_admin','currentRole':'supabase_admin',
        'adminSuperuser':True,'postgresSuperuser':False,'scs':'on','clientEncoding':'UTF8','serverEncoding':'UTF8','readOnly':'on','namespaceReady':True}
    same(set(expected)|{'pid','sessionOid','currentOid','postgresOid','version'},set(value),'native-fields')
    for key,wanted in expected.items():same(wanted,value.get(key),'native-'+key)
    for key in ['pid','sessionOid','currentOid','postgresOid']:positive(value[key],'native-positive-'+key)
    same(value['sessionOid'],value['currentOid'],'native-admin-oid')
    require(type(value['version']) is str and re.fullmatch('17[0-9]{4}',value['version']) is not None,'native-version')
    return value


def inventory(rows,reference):
    require(type(rows) is list and len(rows)==382,'inventory-cardinality');labels=[];oids=[]
    for row in rows:
        require(type(row) is dict,'inventory-row-type')
        same({'oid','schema','name','kind'},set(row),'inventory-fields');positive(row['oid'],'inventory-positive-oid')
        for key in ['schema','name']:require(type(row[key]) is str and row[key] and '.' not in row[key] and '\x00' not in row[key],'inventory-name')
        label=row['schema']+'.'+row['name'];require(label in reference and label!='__pg_sequences__','inventory-allowlist')
        required='S' if set(reference[label])=={'last_value','log_cnt','is_called'} else 'ordinary'
        require(row['kind']=='S' if required=='S' else row['kind'] in ['r','p'],'inventory-kind')
        labels.append(label);oids.append(row['oid'])
    same(set(reference)-{'__pg_sequences__'},set(labels),'inventory-exact-labels')
    require(len(set(labels))==len(labels) and len(set(oids))==len(oids),'inventory-duplicate')
    return rows


def full_map(reference,current):
    equal(reference,current,'retained-post18-full-map')
    same(383,len(current),'map-cardinality')
    for label,value in current.items():
        if label=='__pg_sequences__':require(type(value) is str and re.fullmatch('[a-f0-9]{32}',value) is not None,'census-shape')
        elif set(value)=={'count','digest'}:
            require(type(value['count']) is int and value['count']>=0 and type(value['digest']) is str and re.fullmatch('[a-f0-9]{32}',value['digest']) is not None,'ordinary-shape')
        else:
            same({'last_value','log_cnt','is_called'},set(value),'sequence-fields')
            require(type(value['last_value']) is int and type(value['log_cnt']) is int and type(value['is_called']) is bool,'sequence-types')


def map_sql(reference):
    pieces=[]
    for label in sorted(reference):
        if label=='__pg_sequences__':continue
        require(label.count('.')==1,'map-source-label-ambiguity');schema,name=label.split('.')
        table=qualified(schema,name)
        if set(reference[label])=={'count','digest'}:
            value="pg_catalog.jsonb_build_object('count',pg_catalog.count(*),'digest',pg_catalog.md5(coalesce(pg_catalog.string_agg(pg_catalog.md5(pg_catalog.to_jsonb(t)::pg_catalog.text),'' ORDER BY pg_catalog.md5(pg_catalog.to_jsonb(t)::pg_catalog.text)),'')))"
            pieces.append('SELECT '+hextext(label)+' AS label,'+value+' AS value FROM ONLY '+table+' t')
        else:
            pieces.append('SELECT '+hextext(label)+" AS label,pg_catalog.jsonb_build_object('last_value',s.last_value,'log_cnt',s.log_cnt,'is_called',s.is_called) AS value FROM "+table+' s')
    pieces.append("SELECT '__pg_sequences__' AS label,pg_catalog.to_jsonb(pg_catalog.md5(coalesce(pg_catalog.string_agg(pg_catalog.md5(pg_catalog.to_jsonb(t)::pg_catalog.text),'' ORDER BY pg_catalog.md5(pg_catalog.to_jsonb(t)::pg_catalog.text)),''))) AS value FROM pg_catalog.pg_sequences t")
    return '(SELECT pg_catalog.json_object_agg(label,value ORDER BY label) FROM ('+' UNION ALL '.join(pieces)+') snapshot)'


INVENTORY_SQL="""(SELECT coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('oid',c.oid::pg_catalog.int8,'schema',n.nspname,'name',c.relname,'kind',c.relkind) ORDER BY n.nspname,c.relname),'[]'::pg_catalog.json) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p','S') AND n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema')"""
HISTORY_SQL="""(SELECT pg_catalog.json_build_object('versions',pg_catalog.json_agg(version ORDER BY version),'count',pg_catalog.count(*),'latest',pg_catalog.max(version),'digest',pg_catalog.md5(coalesce(pg_catalog.string_agg(pg_catalog.md5(pg_catalog.to_jsonb(h)::pg_catalog.text),'' ORDER BY pg_catalog.md5(pg_catalog.to_jsonb(h)::pg_catalog.text)),''))) FROM supabase_migrations.schema_migrations h)"""
EXACT_SQL="""(SELECT pg_catalog.json_build_object('priorDigest',(SELECT pg_catalog.md5(coalesce(pg_catalog.string_agg(pg_catalog.md5(pg_catalog.to_jsonb(p)::pg_catalog.text),'' ORDER BY pg_catalog.md5(pg_catalog.to_jsonb(p)::pg_catalog.text)),'')) FROM supabase_migrations.schema_migrations p WHERE version<>'20261017000018'),'rows',coalesce(pg_catalog.json_agg(pg_catalog.json_build_object('version',version,'name',name,'cardinality',pg_catalog.cardinality(statements),'statements',statements,'dimensions',pg_catalog.array_ndims(statements),'lowerBound',pg_catalog.array_lower(statements,1),'upperBound',pg_catalog.array_upper(statements,1),'byteLength',pg_catalog.octet_length(pg_catalog.convert_to(statements[1],'UTF8')),'utf8hex',pg_catalog.encode(pg_catalog.convert_to(statements[1],'UTF8'),'hex'),'sha256',pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(statements[1],'UTF8')),'hex'))),'[]'::pg_catalog.json)) FROM supabase_migrations.schema_migrations WHERE version='20261017000018')"""
FUNCTION_VALUE="""pg_catalog.json_build_object('body',p.prosrc,'language',(SELECT lanname FROM pg_catalog.pg_language WHERE oid=p.prolang),'result',pg_catalog.pg_get_function_result(p.oid),'sha256',pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.pg_get_functiondef(p.oid),'UTF8')),'hex'),'definition',pg_catalog.pg_get_functiondef(p.oid),'owner',pg_catalog.pg_get_userbyid(p.proowner),'definer',p.prosecdef,'volatility',p.provolatile,'config',p.proconfig,'acl',(SELECT pg_catalog.json_agg(pg_catalog.json_build_object('grantor',grantor,'grantee',grantee,'privilege',privilege_type,'grantable',is_grantable) ORDER BY grantor,grantee,privilege_type) FROM pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner)))))"""
IDENTITY_SQL="""SELECT pg_catalog.json_build_object('database',pg_catalog.current_database(),'oid',(SELECT oid::pg_catalog.int8 FROM pg_catalog.pg_database WHERE datname=pg_catalog.current_database()),'systemIdentifier',(SELECT system_identifier::pg_catalog.text FROM pg_catalog.pg_control_system()),'sessionRole',session_user,'currentRole',current_user,'sessionOid',(SELECT oid::pg_catalog.int8 FROM pg_catalog.pg_roles WHERE rolname=session_user),'currentOid',(SELECT oid::pg_catalog.int8 FROM pg_catalog.pg_roles WHERE rolname=current_user),'postgresOid',(SELECT oid::pg_catalog.int8 FROM pg_catalog.pg_roles WHERE rolname='postgres'),'adminSuperuser',(SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname=session_user),'postgresSuperuser',(SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname='postgres'),'pid',pg_catalog.pg_backend_pid(),'scs',pg_catalog.current_setting('standard_conforming_strings'),'clientEncoding',pg_catalog.current_setting('client_encoding'),'serverEncoding',pg_catalog.current_setting('server_encoding'),'readOnly',pg_catalog.current_setting('transaction_read_only'),'version',pg_catalog.current_setting('server_version_num'),'namespaceReady',pg_catalog.current_setting('search_path') OPERATOR(pg_catalog.=) 'pg_catalog, public, pg_temp' AND (pg_catalog.current_schemas(false))[1:2] OPERATOR(pg_catalog.=) ARRAY['pg_catalog','public']::pg_catalog.name[]);\n"""
PRELUDE="BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSET LOCAL search_path TO pg_catalog, public, pg_temp;\nSET LOCAL statement_timeout='15s';\nSET LOCAL lock_timeout='3s';\nSET LOCAL idle_in_transaction_session_timeout='20s';\nSET LOCAL work_mem='16MB';\nSET LOCAL client_encoding='UTF8';\n"+IDENTITY_SQL


def catalogue_ctes():
    roots=','.join('('+hextext(x)+')' for x in ROOTS)
    roles=','.join('('+hextext(x)+')' for x in ROLES)
    return """WITH RECURSIVE root_names(name) AS (VALUES """+roots+"""),
 targets AS (SELECT name,pg_catalog.to_regclass(name)::pg_catalog.oid AS oid FROM root_names),
 rels(oid) AS (SELECT oid FROM targets WHERE oid IS NOT NULL UNION SELECT c.confrelid FROM pg_catalog.pg_constraint c JOIN rels r ON r.oid=c.conrelid WHERE c.contype='f' AND c.confrelid<>0),
 object_roots(classid,objid) AS (
 SELECT 'pg_catalog.pg_trigger'::pg_catalog.regclass,oid FROM pg_catalog.pg_trigger WHERE tgrelid IN (SELECT oid FROM rels)
 UNION SELECT 'pg_catalog.pg_constraint'::pg_catalog.regclass,oid FROM pg_catalog.pg_constraint WHERE conrelid IN (SELECT oid FROM rels)
 UNION SELECT 'pg_catalog.pg_attrdef'::pg_catalog.regclass,oid FROM pg_catalog.pg_attrdef WHERE adrelid IN (SELECT oid FROM rels)
 UNION SELECT 'pg_catalog.pg_policy'::pg_catalog.regclass,oid FROM pg_catalog.pg_policy WHERE polrelid IN (SELECT oid FROM rels)
 UNION SELECT 'pg_catalog.pg_rewrite'::pg_catalog.regclass,oid FROM pg_catalog.pg_rewrite WHERE ev_class IN (SELECT oid FROM rels)),
 fn_roots(oid) AS (SELECT tgfoid FROM pg_catalog.pg_trigger WHERE tgrelid IN (SELECT oid FROM rels)
 UNION SELECT d.refobjid FROM pg_catalog.pg_depend d JOIN object_roots o ON o.classid=d.classid AND o.objid=d.objid WHERE d.refclassid='pg_catalog.pg_proc'::pg_catalog.regclass
 UNION SELECT pg_catalog.to_regprocedure('auth.uid()')::pg_catalog.oid
 UNION SELECT pg_catalog.to_regprocedure('auth.jwt()')::pg_catalog.oid WHERE pg_catalog.to_regprocedure('auth.jwt()') IS NOT NULL),
 funcs(oid) AS (SELECT oid FROM fn_roots WHERE oid IS NOT NULL UNION SELECT d.refobjid FROM pg_catalog.pg_depend d JOIN funcs f ON d.classid='pg_catalog.pg_proc'::pg_catalog.regclass AND d.objid=f.oid WHERE d.refclassid='pg_catalog.pg_proc'::pg_catalog.regclass),
 role_names(name) AS (VALUES """+roles+"""),
 role_roots(oid) AS (SELECT pg_catalog.to_regrole(name)::pg_catalog.oid FROM role_names
 UNION SELECT relowner FROM pg_catalog.pg_class WHERE oid IN (SELECT oid FROM rels)
 UNION SELECT proowner FROM pg_catalog.pg_proc WHERE oid IN (SELECT oid FROM funcs)
 UNION SELECT nspowner FROM pg_catalog.pg_namespace WHERE oid IN (SELECT relnamespace FROM pg_catalog.pg_class WHERE oid IN (SELECT oid FROM rels))
 UNION SELECT pg_catalog.unnest(polroles) FROM pg_catalog.pg_policy WHERE polrelid IN (SELECT oid FROM rels)
 UNION SELECT a.grantee FROM pg_catalog.pg_attribute c CROSS JOIN LATERAL pg_catalog.aclexplode(c.attacl) a WHERE c.attrelid IN (SELECT oid FROM rels)
 UNION SELECT a.grantor FROM pg_catalog.pg_attribute c CROSS JOIN LATERAL pg_catalog.aclexplode(c.attacl) a WHERE c.attrelid IN (SELECT oid FROM rels)
 UNION SELECT a.grantee FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(c.relacl,pg_catalog.acldefault('r',c.relowner))) a WHERE c.oid IN (SELECT oid FROM rels)
 UNION SELECT a.grantor FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(c.relacl,pg_catalog.acldefault('r',c.relowner))) a WHERE c.oid IN (SELECT oid FROM rels)
 UNION SELECT a.grantee FROM pg_catalog.pg_proc f CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(f.proacl,pg_catalog.acldefault('f',f.proowner))) a WHERE f.oid IN (SELECT oid FROM funcs)
 UNION SELECT a.grantor FROM pg_catalog.pg_proc f CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(f.proacl,pg_catalog.acldefault('f',f.proowner))) a WHERE f.oid IN (SELECT oid FROM funcs)),
 roles(oid) AS (SELECT oid FROM role_roots WHERE oid IS NOT NULL AND oid>0 UNION SELECT CASE WHEN m.member=r.oid THEN m.roleid ELSE m.member END FROM pg_catalog.pg_auth_members m JOIN roles r ON r.oid=m.member OR r.oid=m.roleid)
 """


def definition_predicate(alias,expected):
    if expected is None:return 'FALSE'
    same(2,len(expected),'definition-two-reviewed-identities')
    rules=[]
    for signature in [FINISH,VALIDATOR]:
        # Resolver input is a source constant, never a discovered signature/OID.
        name=signature.split('(',1)[0].split('.')[-1]
        matches=[row for key,row in expected.items() if key.split('(',1)[0]==name]
        same(1,len(matches),'definition-reviewed-identity');row=matches[0]
        rules.append('('+','.join(['pg_catalog.to_regprocedure('+hextext(signature)+')::pg_catalog.oid',
            hextext(digest(row['body'].encode('UTF8'))),hextext(row['sha256']),
            hextext(json.dumps(row['config'],ensure_ascii=True,separators=(',',':')))+'::pg_catalog.jsonb'])+')')
    return 'EXISTS (SELECT 1 FROM (VALUES '+','.join(rules)+') reviewed(oid,body_sha,definition_sha,config) WHERE reviewed.oid='+alias+".oid AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to("+alias+".prosrc,'UTF8')),'hex')=reviewed.body_sha AND CASE WHEN "+alias+".prokind IN ('f','p','w') THEN pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.pg_get_functiondef("+alias+".oid),'UTF8')),'hex') END=reviewed.definition_sha AND coalesce(pg_catalog.to_jsonb("+alias+".proconfig),'null'::pg_catalog.jsonb) IS NOT DISTINCT FROM reviewed.config)"


def function_metadata(alias):
    return "pg_catalog.json_build_object('oid',"+alias+".oid::pg_catalog.int8,'identity',"+alias+".oid::pg_catalog.regprocedure::pg_catalog.text,'bodyBytes',pg_catalog.octet_length(pg_catalog.convert_to("+alias+".prosrc,'UTF8')),'bodySHA256',pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to("+alias+".prosrc,'UTF8')),'hex'),'definitionBytes',CASE WHEN "+alias+".prokind IN ('f','p','w') THEN pg_catalog.octet_length(pg_catalog.convert_to(pg_catalog.pg_get_functiondef("+alias+".oid),'UTF8')) END,'definitionSHA256',CASE WHEN "+alias+".prokind IN ('f','p','w') THEN pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.pg_get_functiondef("+alias+".oid),'UTF8')),'hex') END,'configCount',coalesce(pg_catalog.cardinality("+alias+".proconfig),0),'configBytes',pg_catalog.octet_length(pg_catalog.convert_to(coalesce(pg_catalog.to_jsonb("+alias+".proconfig)::pg_catalog.text,'null'),'UTF8')),'configSHA256',pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(coalesce(pg_catalog.to_jsonb("+alias+".proconfig)::pg_catalog.text,'null'),'UTF8')),'hex'))"


def functions_sql(expected):
    reviewed=definition_predicate('p',expected)
    value=FUNCTION_VALUE
    return '(SELECT pg_catalog.json_object_agg(p.oid::pg_catalog.regprocedure::pg_catalog.text,CASE WHEN '+reviewed+' THEN '+value+' ELSE '+function_metadata('p')+' END) FROM pg_catalog.pg_proc p WHERE p.oid IN (pg_catalog.to_regprocedure('+hextext(FINISH)+'),pg_catalog.to_regprocedure('+hextext(VALIDATOR)+')))'


def function_projection(expected):
    reviewed=definition_predicate('p',expected)
    return "SELECT p.oid::pg_catalog.int8,p.pronamespace::pg_catalog.int8,p.proname,p.proowner::pg_catalog.int8,p.prolang::pg_catalog.int8,p.prokind,p.prosecdef,p.provolatile,p.proisstrict,p.proleakproof,p.proparallel,p.prorettype::pg_catalog.int8,p.proretset,p.proacl,(SELECT pg_catalog.json_agg(pg_catalog.to_jsonb(x)) FROM pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) x) AS expanded_acl,p.oid::pg_catalog.regprocedure::pg_catalog.text AS identity,"+function_metadata('p')+" AS fingerprints,"+reviewed+" AS reviewed,CASE WHEN "+reviewed+" THEN pg_catalog.json_build_object('body',p.prosrc,'definition',pg_catalog.pg_get_functiondef(p.oid),'config',p.proconfig) ELSE NULL END AS definition_data FROM pg_catalog.pg_proc p WHERE p.oid IN (SELECT oid FROM funcs) ORDER BY p.oid"


def sections(expected=None):
    # Definitions are captured data. No returned definition is ever SQL input.
    return {
      'roots':(6,'SELECT name,oid::pg_catalog.int8 FROM targets ORDER BY name'),
      'relations':(32,"SELECT c.oid::pg_catalog.int8,n.nspname,c.relname,n.nspowner::pg_catalog.int8,c.relowner::pg_catalog.int8,c.relkind,c.relpersistence,c.relrowsecurity,c.relforcerowsecurity,c.relacl,pg_catalog.pg_get_expr(c.relpartbound,c.oid) AS partition_bound,CASE WHEN c.relkind='p' THEN pg_catalog.pg_get_partkeydef(c.oid) END AS partition_key,(SELECT pg_catalog.json_agg(pg_catalog.to_jsonb(x)) FROM pg_catalog.aclexplode(coalesce(c.relacl,pg_catalog.acldefault('r',c.relowner))) x) AS expanded_acl FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE c.oid IN (SELECT oid FROM rels) ORDER BY c.oid"),
      'columns':(8192,"SELECT a.attrelid::pg_catalog.int8,a.attnum,a.attname,a.atttypid::pg_catalog.int8,a.atttypmod,a.attcollation::pg_catalog.int8,a.attnotnull,a.attidentity,a.attgenerated,a.attisdropped,a.attacl,pg_catalog.format_type(a.atttypid,a.atttypmod) AS formatted_type,(SELECT pg_catalog.json_agg(pg_catalog.to_jsonb(x)) FROM pg_catalog.aclexplode(a.attacl) x) AS expanded_acl FROM pg_catalog.pg_attribute a WHERE a.attrelid IN (SELECT oid FROM rels) AND a.attnum>0 ORDER BY a.attrelid,a.attnum"),
      'defaults':(8192,"SELECT d.oid::pg_catalog.int8,d.adrelid::pg_catalog.int8,d.adnum,pg_catalog.pg_get_expr(d.adbin,d.adrelid) AS expression,pg_catalog.octet_length(pg_catalog.convert_to(pg_catalog.pg_get_expr(d.adbin,d.adrelid),'UTF8'))>8192 AS expression_oversize FROM pg_catalog.pg_attrdef d WHERE d.adrelid IN (SELECT oid FROM rels) ORDER BY d.oid"),
      'constraints':(256,"SELECT c.oid::pg_catalog.int8,c.conname,c.contype,c.conrelid::pg_catalog.int8,c.confrelid::pg_catalog.int8,c.conkey,c.confkey,c.condeferrable,c.condeferred,c.convalidated,c.connoinherit,c.conparentid::pg_catalog.int8,pg_catalog.pg_get_constraintdef(c.oid,true) AS definition,pg_catalog.octet_length(pg_catalog.convert_to(pg_catalog.pg_get_constraintdef(c.oid,true),'UTF8'))>8192 AS expression_oversize FROM pg_catalog.pg_constraint c WHERE c.conrelid IN (SELECT oid FROM rels) ORDER BY c.oid"),
      'indexes':(256,"SELECT i.indexrelid::pg_catalog.int8,i.indrelid::pg_catalog.int8,i.indkey,i.indisunique,i.indnullsnotdistinct,i.indisprimary,i.indisexclusion,i.indimmediate,i.indisvalid,i.indisready,pg_catalog.pg_get_indexdef(i.indexrelid) AS definition,pg_catalog.pg_get_expr(i.indexprs,i.indrelid) AS expression,pg_catalog.pg_get_expr(i.indpred,i.indrelid) AS predicate FROM pg_catalog.pg_index i WHERE i.indrelid IN (SELECT oid FROM rels) ORDER BY i.indexrelid"),
      'triggers':(2048,"SELECT t.oid::pg_catalog.int8,t.tgname,t.tgrelid::pg_catalog.int8,t.tgfoid::pg_catalog.int8,t.tgenabled,t.tgisinternal,t.tgconstraint::pg_catalog.int8,t.tgconstrrelid::pg_catalog.int8,t.tgparentid::pg_catalog.int8,pg_catalog.pg_get_triggerdef(t.oid,true) AS definition,pg_catalog.octet_length(pg_catalog.convert_to(pg_catalog.pg_get_triggerdef(t.oid,true),'UTF8'))>8192 AS expression_oversize FROM pg_catalog.pg_trigger t WHERE t.tgrelid IN (SELECT oid FROM rels) ORDER BY t.oid"),
      'policies':(128,"SELECT p.oid::pg_catalog.int8,p.polname,p.polrelid::pg_catalog.int8,p.polpermissive,p.polcmd,p.polroles,pg_catalog.pg_get_expr(p.polqual,p.polrelid) AS using_expression,pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid) AS check_expression FROM pg_catalog.pg_policy p WHERE p.polrelid IN (SELECT oid FROM rels) ORDER BY p.oid"),
      'rewrites':(128,"SELECT r.oid::pg_catalog.int8,r.rulename,r.ev_class::pg_catalog.int8,r.ev_type,r.ev_enabled,r.is_instead,pg_catalog.pg_get_ruledef(r.oid,true) AS definition FROM pg_catalog.pg_rewrite r WHERE r.ev_class IN (SELECT oid FROM rels) ORDER BY r.oid"),
      'inheritance':(128,'SELECT inhrelid::pg_catalog.int8,inhparent::pg_catalog.int8,inhseqno,inhdetachpending FROM pg_catalog.pg_inherits WHERE inhrelid IN (SELECT oid FROM rels) OR inhparent IN (SELECT oid FROM rels) ORDER BY inhrelid,inhseqno'),
      'role_names':(5,'SELECT name,pg_catalog.to_regrole(name)::pg_catalog.int8 AS oid FROM role_names ORDER BY name'),
      'roles':(128,'SELECT oid::pg_catalog.int8,rolname,rolsuper,rolbypassrls,rolinherit,rolcanlogin FROM pg_catalog.pg_roles WHERE oid IN (SELECT oid FROM roles) ORDER BY oid'),
      'memberships':(128,'SELECT roleid::pg_catalog.int8,member::pg_catalog.int8,grantor::pg_catalog.int8,admin_option,inherit_option,set_option FROM pg_catalog.pg_auth_members WHERE roleid IN (SELECT oid FROM roles) AND member IN (SELECT oid FROM roles) ORDER BY roleid,member,grantor'),
      'rights':(768,"SELECT r.oid::pg_catalog.int8 AS role_oid,c.oid::pg_catalog.int8 AS table_oid,c.relowner::pg_catalog.int8,r.rolsuper,r.rolbypassrls,pg_catalog.has_schema_privilege(r.oid,n.oid,'USAGE') AS schema_usage,pg_catalog.has_schema_privilege(r.oid,n.oid,'CREATE') AS schema_create,pg_catalog.has_table_privilege(r.oid,c.oid,'SELECT') AS table_select,pg_catalog.has_table_privilege(r.oid,c.oid,'INSERT') AS table_insert,(SELECT pg_catalog.json_agg(pg_catalog.json_build_object('attnum',a.attnum,'select',pg_catalog.has_column_privilege(r.oid,c.oid,a.attnum,'SELECT'),'insert',pg_catalog.has_column_privilege(r.oid,c.oid,a.attnum,'INSERT')) ORDER BY a.attnum) FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) AS column_rights FROM pg_catalog.pg_roles r CROSS JOIN targets t JOIN pg_catalog.pg_class c ON c.oid=t.oid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE r.oid IN (SELECT oid FROM roles) AND r.oid>0 ORDER BY r.oid,c.oid"),
      'function_rights':(8192,"SELECT r.oid::pg_catalog.int8 AS role_oid,f.oid::pg_catalog.int8 AS function_oid,pg_catalog.has_function_privilege(r.oid,f.oid,'EXECUTE') AS execute,pg_catalog.has_schema_privilege(r.oid,f.pronamespace,'USAGE') AS schema_usage FROM pg_catalog.pg_roles r CROSS JOIN pg_catalog.pg_proc f WHERE r.oid IN (SELECT oid FROM roles) AND r.oid>0 AND f.oid IN (SELECT oid FROM funcs) ORDER BY r.oid,f.oid"),
      'default_acl':(128,"SELECT d.oid::pg_catalog.int8,d.defaclrole::pg_catalog.int8,d.defaclnamespace::pg_catalog.int8,d.defaclobjtype,d.defaclacl,(SELECT pg_catalog.json_agg(pg_catalog.to_jsonb(x)) FROM pg_catalog.aclexplode(d.defaclacl) x) AS expanded_acl FROM pg_catalog.pg_default_acl d WHERE d.defaclrole IN (SELECT oid FROM roles) AND (d.defaclnamespace=0 OR d.defaclnamespace IN (SELECT relnamespace FROM pg_catalog.pg_class WHERE oid IN (SELECT oid FROM rels))) ORDER BY d.oid"),
      'functions':(64,function_projection(expected)),
      'dependencies':(8192,"SELECT d.classid::pg_catalog.int8,d.objid::pg_catalog.int8,d.objsubid,d.refclassid::pg_catalog.int8,d.refobjid::pg_catalog.int8,d.refobjsubid,d.deptype::pg_catalog.text AS deptype,pg_catalog.count(*) AS multiplicity FROM pg_catalog.pg_depend d WHERE (d.classid,d.objid) IN (SELECT classid,objid FROM object_roots UNION SELECT 'pg_catalog.pg_proc'::pg_catalog.regclass,oid FROM funcs UNION SELECT 'pg_catalog.pg_class'::pg_catalog.regclass,oid FROM rels) GROUP BY d.classid,d.objid,d.objsubid,d.refclassid,d.refobjid,d.refobjsubid,d.deptype ORDER BY d.classid,d.objid,d.objsubid,d.refclassid,d.refobjid,d.refobjsubid,pg_catalog.ascii(d.deptype::pg_catalog.text)"),
      'types':(512,"SELECT t.oid::pg_catalog.int8,t.typnamespace::pg_catalog.int8,t.typname,t.typowner::pg_catalog.int8,t.typtype,t.typbasetype::pg_catalog.int8,t.typtypmod,t.typcollation::pg_catalog.int8,t.typnotnull,t.typdefault,t.typacl,t.typrelid::pg_catalog.int8,t.typelem::pg_catalog.int8 FROM pg_catalog.pg_type t WHERE t.oid IN (SELECT atttypid FROM pg_catalog.pg_attribute WHERE attrelid IN (SELECT oid FROM rels) AND attnum>0 UNION SELECT prorettype FROM pg_catalog.pg_proc WHERE oid IN (SELECT oid FROM funcs)) ORDER BY t.oid"),
      'extensions':(128,"SELECT e.oid::pg_catalog.int8,e.extname,e.extversion,e.extowner::pg_catalog.int8,e.extnamespace::pg_catalog.int8 FROM pg_catalog.pg_extension e WHERE e.oid IN (SELECT refobjid FROM pg_catalog.pg_depend WHERE refclassid='pg_catalog.pg_extension'::pg_catalog.regclass AND (classid,objid) IN (SELECT 'pg_catalog.pg_proc'::pg_catalog.regclass,oid FROM funcs UNION SELECT 'pg_catalog.pg_type'::pg_catalog.regclass,atttypid FROM pg_catalog.pg_attribute WHERE attrelid IN (SELECT oid FROM rels))) ORDER BY e.oid")}


def section_sql(limit,query):
    return "SELECT pg_catalog.jsonb_build_object('count',(SELECT pg_catalog.count(*) FROM q),'limit',"+str(limit)+",'rows',coalesce((SELECT pg_catalog.jsonb_agg(CASE WHEN pg_catalog.octet_length(pg_catalog.convert_to(v::pg_catalog.text,'UTF8'))<=32768 THEN v ELSE pg_catalog.jsonb_build_object('oversize',true) END) FROM (SELECT pg_catalog.to_jsonb(q) AS v FROM q LIMIT "+str(limit+1)+") x),'[]'::pg_catalog.jsonb)) FROM (SELECT 1) sentinel"


def trigger_sql(query):
    # Separate fixed count/key projections never consume captured identifiers.
    # MATERIALIZED/CASE describe the source contract, not a native cost proof.
    predicate='t.tgrelid IN (SELECT oid FROM rels)'
    refusal="pg_catalog.jsonb_build_object('status','refused','reason',reason,'count',n,'limit',2048,'byteLimit',2097152,'serializedUTF8Bytes',bytes)"
    return """(WITH trigger_count AS MATERIALIZED (
 SELECT pg_catalog.count(*) AS n FROM pg_catalog.pg_trigger t WHERE """+predicate+"""),
 trigger_keys AS MATERIALIZED (
 SELECT t.oid::pg_catalog.int8 AS oid FROM pg_catalog.pg_trigger t WHERE """+predicate+""" ORDER BY t.oid LIMIT 2049),
 trigger_rows AS MATERIALIZED (
 SELECT pg_catalog.to_jsonb(q) AS v FROM ("""+query+""" LIMIT 2049) q),
 trigger_checks AS MATERIALIZED (
 SELECT (SELECT n FROM trigger_count) AS n,
 (SELECT pg_catalog.count(*) FROM trigger_keys) AS nk,
 (SELECT pg_catalog.count(*) FROM trigger_rows) AS nr,
 coalesce((SELECT pg_catalog.bool_and(pg_catalog.octet_length(pg_catalog.convert_to(v::pg_catalog.text,'UTF8'))<=32768) FROM trigger_rows),true) AS row_ok,
 coalesce((SELECT pg_catalog.bool_and(NOT (v OPERATOR(pg_catalog.->>) 'expression_oversize')::pg_catalog.bool) FROM trigger_rows),true) AS expression_ok),
 trigger_payload AS MATERIALIZED (
 SELECT n,nk,nr,row_ok,expression_ok,CASE WHEN n<=2048 AND nk=n AND nr=n AND row_ok AND expression_ok THEN
 pg_catalog.jsonb_build_object('count',n,'limit',2048,
 'keys',coalesce((SELECT pg_catalog.jsonb_agg(oid ORDER BY oid) FROM trigger_keys),'[]'::pg_catalog.jsonb),
 'rows',coalesce((SELECT pg_catalog.jsonb_agg(v ORDER BY (v OPERATOR(pg_catalog.->>) 'oid')::pg_catalog.int8) FROM trigger_rows),'[]'::pg_catalog.jsonb))::pg_catalog.text
 ELSE NULL::pg_catalog.text END AS serialized FROM trigger_checks),
 trigger_measured AS MATERIALIZED (
 SELECT *,pg_catalog.octet_length(pg_catalog.convert_to(serialized,'UTF8')) AS bytes FROM trigger_payload),
 trigger_decision AS (
 SELECT *,CASE WHEN n>2048 THEN 'count' WHEN nk<>n OR nr<>n THEN 'cardinality'
 WHEN NOT row_ok THEN 'row' WHEN NOT expression_ok THEN 'expression'
 WHEN bytes>2097152 THEN 'bytes' ELSE NULL::pg_catalog.text END AS reason FROM trigger_measured)
 SELECT CASE WHEN reason IS NOT NULL THEN """+refusal+""" ELSE
 pg_catalog.jsonb_build_object('status','complete','count',n,'limit',2048,'byteLimit',2097152,
 'serializedUTF8Bytes',bytes,'serialized',serialized) END FROM trigger_decision)"""


def trigger_payload(entry):
    require(type(entry) is dict,'trigger-entry-type')
    if entry.get('status')=='refused':
        require(len(canonical(entry))<=4096,'trigger-refusal-bound')
        same({'status','reason','count','limit','byteLimit','serializedUTF8Bytes'},set(entry),'trigger-refusal-fields')
        require(entry['reason'] in ['count','cardinality','row','expression','bytes'],'trigger-refusal-reason')
        require(type(entry['count']) is int and entry['count']>=0,'trigger-refusal-count')
        same(2048,entry['limit'],'trigger-refusal-limit');same(2097152,entry['byteLimit'],'trigger-refusal-byte-limit')
        size=entry['serializedUTF8Bytes']
        require(size is None or (type(size) is int and size>=0),'trigger-refusal-size')
        require(False,'trigger-producer-refusal')
    same('complete',entry.get('status'),'trigger-status')
    same({'status','count','limit','byteLimit','serializedUTF8Bytes','serialized'},set(entry),'trigger-entry-fields')
    require(type(entry['count']) is int and 0<=entry['count']<=2048,'trigger-count-bound')
    same(2048,entry['limit'],'trigger-limit');same(2097152,entry['byteLimit'],'trigger-byte-limit')
    require(type(entry['serialized']) is str,'trigger-serialized-type')
    try:raw=entry['serialized'].encode('UTF8')
    except UnicodeError:raise ValueError('trigger-serialized-utf8')
    # Measure the decoded string before parsing. The outer escaped wire still
    # passes independently through the unchanged aggregate transport bound.
    require(len(raw)<=2097152,'trigger-serialized-bound')
    same(len(raw),entry['serializedUTF8Bytes'],'trigger-serialized-size')
    try:payload=loads(raw)
    except json.JSONDecodeError:raise ValueError('trigger-payload-json')
    require(type(payload) is dict,'trigger-payload-type')
    same({'count','limit','keys','rows'},set(payload),'trigger-payload-fields')
    same(entry['count'],payload['count'],'trigger-payload-count');same(2048,payload['limit'],'trigger-payload-limit')
    keys=payload['keys'];rows=payload['rows']
    require(type(keys) is list and type(rows) is list,'trigger-payload-lists')
    require(len(keys)==entry['count'] and len(rows)==entry['count'],'trigger-cardinality')
    for key in keys:positive(key,'trigger-key-type')
    same(sorted(set(keys)),keys,'trigger-key-order-unique')
    require(all(type(row) is dict and 'oid' in row for row in rows),'trigger-row-oid-shape')
    equal(keys,[row['oid'] for row in rows],'trigger-row-keys')
    return {'count':payload['count'],'limit':payload['limit'],'rows':rows}


DEPENDENCY_FIELDS=('classid','objid','objsubid','refclassid','refobjid','refobjsubid','deptype')


def dependency_sql(query):
    # Fixed source paths preserve the full projected multiset. No captured SQL.
    predicate="(d.classid,d.objid) IN (SELECT classid,objid FROM object_roots UNION SELECT 'pg_catalog.pg_proc'::pg_catalog.regclass,oid FROM funcs UNION SELECT 'pg_catalog.pg_class'::pg_catalog.regclass,oid FROM rels)"
    group='d.classid,d.objid,d.objsubid,d.refclassid,d.refobjid,d.refobjsubid,d.deptype'
    order='d.classid,d.objid,d.objsubid,d.refclassid,d.refobjid,d.refobjsubid,pg_catalog.ascii(d.deptype::pg_catalog.text)'
    key_query="SELECT d.classid::pg_catalog.int8,d.objid::pg_catalog.int8,d.objsubid,d.refclassid::pg_catalog.int8,d.refobjid::pg_catalog.int8,d.refobjsubid,d.deptype::pg_catalog.text AS deptype,pg_catalog.count(*) AS multiplicity FROM pg_catalog.pg_depend d WHERE "+predicate+' GROUP BY '+group+' ORDER BY '+order+' LIMIT 8193'
    key_order='k.classid,k.objid,k.objsubid,k.refclassid,k.refobjid,k.refobjsubid,pg_catalog.ascii(k.deptype::pg_catalog.text)'
    row_order='r.classid,r.objid,r.objsubid,r.refclassid,r.refobjid,r.refobjsubid,pg_catalog.ascii(r.deptype::pg_catalog.text)'
    return """(WITH dependency_raw AS MATERIALIZED (
 SELECT pg_catalog.count(*) AS n FROM pg_catalog.pg_depend d WHERE """+predicate+"""),
 dependency_unique AS MATERIALIZED (
 SELECT pg_catalog.count(*) AS u FROM (SELECT 1 FROM pg_catalog.pg_depend d WHERE """+predicate+' GROUP BY '+group+""" ) full_groups),
 dependency_keys AS MATERIALIZED (
 """+key_query+"""),
 dependency_rows AS MATERIALIZED (
 """+query+""" LIMIT 8193),
 dependency_checks AS (
 SELECT (SELECT n FROM dependency_raw) AS n,(SELECT u FROM dependency_unique) AS u,
 (SELECT pg_catalog.count(*) FROM dependency_keys) AS nk,(SELECT pg_catalog.count(*) FROM dependency_rows) AS nr,
 coalesce((SELECT pg_catalog.sum(multiplicity) FROM dependency_keys),0) AS km,
 coalesce((SELECT pg_catalog.sum(multiplicity) FROM dependency_rows),0) AS rm),
 dependency_decision AS (
 SELECT *,n<=8192 AND u<=8192 AND nk=u AND nr=u AND km=n AND rm=n AS complete FROM dependency_checks)
 SELECT pg_catalog.jsonb_build_object('status',CASE WHEN complete THEN 'complete' ELSE 'refused' END,
 'rawCount',n,'uniqueCount',u,'rawLimit',8192,'uniqueLimit',8192,
 'keys',CASE WHEN complete THEN coalesce((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
 'tuple',pg_catalog.jsonb_build_array(k.classid,k.objid,k.objsubid,k.refclassid,k.refobjid,k.refobjsubid,k.deptype),
 'multiplicity',k.multiplicity) ORDER BY """+key_order+""" ) FROM dependency_keys k),'[]'::pg_catalog.jsonb) ELSE '[]'::pg_catalog.jsonb END,
 'rows',CASE WHEN complete THEN coalesce((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) ORDER BY """+row_order+""" ) FROM dependency_rows r),'[]'::pg_catalog.jsonb) ELSE '[]'::pg_catalog.jsonb END)
 FROM dependency_decision)"""


def dependency_key(value):
    require(type(value) is list and len(value)==7,'dependency-key-shape')
    for index in [0,1,3,4]:
        require(type(value[index]) is int and 0<value[index]<=4294967295,'dependency-key-oid')
    for index in [2,5]:
        require(type(value[index]) is int and -2147483648<=value[index]<=2147483647,'dependency-key-subid')
    require(type(value[6]) is str and value[6] in ['n','a','i','P','S','e','x'],'dependency-key-code')
    return tuple(value)


def dependency_multiplicity(value):
    require(type(value) is int and value>0,'dependency-multiplicity')
    return value


def dependency_payload(entry):
    require(type(entry) is dict,'dependency-entry-type')
    same({'status','rawCount','uniqueCount','rawLimit','uniqueLimit','keys','rows'},set(entry),'dependency-entry-fields')
    same('complete',entry['status'],'dependency-status')
    same(8192,entry['rawLimit'],'dependency-raw-limit');same(8192,entry['uniqueLimit'],'dependency-unique-limit')
    raw=entry['rawCount'];unique=entry['uniqueCount']
    require(type(raw) is int and type(unique) is int and 0<=unique<=raw<=8192,'dependency-count-bounds')
    require(type(entry['keys']) is list and type(entry['rows']) is list,'dependency-lists')
    require(len(entry['keys'])==unique and len(entry['rows'])==unique,'dependency-cardinality')
    keys=[];key_counts=[];row_keys=[];row_counts=[];rows=[]
    for item in entry['keys']:
        require(type(item) is dict,'dependency-manifest-item')
        same({'tuple','multiplicity'},set(item),'dependency-manifest-fields')
        keys.append(dependency_key(item['tuple']));key_counts.append(dependency_multiplicity(item['multiplicity']))
    for row in entry['rows']:
        require(type(row) is dict,'dependency-row-type')
        same(set(DEPENDENCY_FIELDS)|{'multiplicity'},set(row),'dependency-row-fields')
        key=dependency_key([row[name] for name in DEPENDENCY_FIELDS]);row_keys.append(key)
        row_counts.append(dependency_multiplicity(row['multiplicity']))
        rows.append(dict(zip(DEPENDENCY_FIELDS,key)))
    require(keys==sorted(set(keys)) and row_keys==sorted(set(row_keys)),'dependency-key-order-unique')
    require(sum(key_counts)==raw and sum(row_counts)==raw
            and typed(list(zip(keys,key_counts)),list(zip(row_keys,row_counts))),'dependency-counted-manifest')
    # The unchanged generic guards receive unique seven-field tuples only after
    # the dedicated wire consumer has accounted for every raw occurrence.
    return {'count':len(rows),'limit':8192,'rows':rows}


def catalogue_sql(expected):
    # Each section has a full count and limit-one sentinel, never a partial success.
    fields=[]
    for name,(limit,query) in sections(expected).items():
        fields += [hextext(name),trigger_sql(query) if name=='triggers' else dependency_sql(query) if name=='dependencies' else '(WITH q AS ('+query+') '+section_sql(limit,query)+')']
    return '('+catalogue_ctes()+'SELECT pg_catalog.jsonb_build_object('+','.join(fields)+'))'


def validate_catalogue(value,reference,inventory_rows,definitions):
    require(type(value) is dict,'catalogue-object')
    same(set(sections()),set(value),'catalogue-section-set')
    triggers=trigger_payload(value['triggers'])
    dependencies=dependency_payload(value['dependencies'])
    for name,(limit,_) in sections().items():
        section=triggers if name=='triggers' else dependencies if name=='dependencies' else value[name]
        same({'count','limit','rows'},set(section),'catalogue-section-shape')
        same(limit,section['limit'],'catalogue-section-limit')
        require(type(section['count']) is int and 0<=section['count']<=limit,'catalogue-section-overflow')
        require(type(section['rows']) is list and len(section['rows'])==section['count'],'catalogue-limit-one')
        require(len({canonical(row) for row in section['rows']})==len(section['rows']),'catalogue-duplicate-row')
        for row in section['rows']:
            require(type(row) is dict and 'oversize' not in row and len(canonical(row))<=32768,'catalogue-row-bound')
            same(set(ROW_FIELDS[name].split()),set(row),'catalogue-row-fields-'+name)
            if 'expression_oversize' in row:same(False,row['expression_oversize'],'catalogue-expression-bound')
            for key,item in row.items():
                if key in BOOLEAN_FIELDS:require(type(item) is bool,'catalogue-boolean-field')
                if key in OID_FIELDS:require(type(item) is int and item>=(0 if key in ZERO_OIDS else 1),'catalogue-oid-field')
                if key in EXPRESSION_FIELDS or (key=='definition' and name!='functions'):
                    require(item is None or (type(item) is str and len(item.encode('UTF8'))<=8192),'catalogue-expression-length')
    allowed={x['oid']:x['schema']+'.'+x['name'] for x in inventory_rows}
    for row in value['relations']['rows']:
        positive(row['oid'],'structural-positive-oid')
        require(allowed.get(row['oid'])==row['nspname']+'.'+row['relname'],'structural-fixed-allowlist')
    roots=value['roots']['rows'];same(set(ROOTS),{x['name'] for x in roots},'catalogue-six-roots')
    same(6,len(roots),'catalogue-six-root-count')
    for x in roots:positive(x['oid'],'catalogue-root-oid')
    require(all(allowed[x['oid']]==x['name'] for x in roots),'catalogue-root-inventory')
    relation_ids=[x['oid'] for x in value['relations']['rows']]
    require(len(relation_ids)==len(set(relation_ids)) and {x['oid'] for x in roots}<=set(relation_ids),'catalogue-root-relation-closure')
    same(set(ROLES),{x['name'] for x in value['role_names']['rows']},'catalogue-named-roles')
    same(5,len(value['role_names']['rows']),'catalogue-named-role-count')
    for x in value['role_names']['rows']:positive(x['oid'],'catalogue-role-oid')
    role_rows=value['roles']['rows'];role_ids=[]
    for x in role_rows:
        positive(x['oid'],'catalogue-positive-role');role_ids.append(x['oid'])
        require(type(x['rolname']) is str,'catalogue-role-name')
        for key in ['rolsuper','rolbypassrls','rolinherit','rolcanlogin']:require(type(x[key]) is bool,'catalogue-role-boolean')
    require(len(role_ids)==len(set(role_ids)),'catalogue-role-duplicate')
    require({x['oid'] for x in value['role_names']['rows']}<=set(role_ids),'catalogue-role-closure')
    for x in value['rights']['rows']:
        positive(x['role_oid'],'catalogue-public-not-role');positive(x['table_oid'],'catalogue-right-table')
        require(x['role_oid'] in role_ids and x['table_oid'] in {r['oid'] for r in roots},'catalogue-right-closure')
        for key in ['rolsuper','rolbypassrls','schema_usage','schema_create','table_select','table_insert']:require(type(x[key]) is bool,'catalogue-right-boolean')
    same({(r,t['oid']) for r in role_ids for t in roots},{(x['role_oid'],x['table_oid']) for x in value['rights']['rows']},'catalogue-right-product')
    same(len(role_ids)*6,len(value['rights']['rows']),'catalogue-right-count')
    function_ids=[x['oid'] for x in value['functions']['rows']]
    same(len(function_ids),len(set(function_ids)),'catalogue-function-duplicate')
    for row in triggers['rows']:
        require(row['tgrelid'] in relation_ids and row['tgfoid'] in function_ids,'trigger-relation-function-membership')
    for x in value['function_rights']['rows']:
        positive(x['role_oid'],'catalogue-public-not-function-role')
        require(x['role_oid'] in role_ids and x['function_oid'] in function_ids,'catalogue-function-right-closure')
    same({(r,f) for r in role_ids for f in function_ids},{(x['role_oid'],x['function_oid']) for x in value['function_rights']['rows']},'catalogue-function-right-product')
    same(len(role_ids)*len(function_ids),len(value['function_rights']['rows']),'catalogue-function-right-count')
    for row in value['functions']['rows']:
        require(type(row['reviewed']) is bool,'definition-reviewed-boolean')
        require(type(row['identity']) is str and '\x00' not in row['identity'],'definition-identity-type')
        fingerprints=row['fingerprints']
        same({'oid','identity','bodyBytes','bodySHA256','definitionBytes','definitionSHA256','configCount','configBytes','configSHA256'},set(fingerprints),'definition-fingerprint-fields')
        same(row['oid'],fingerprints['oid'],'definition-fingerprint-oid');same(row['identity'],fingerprints['identity'],'definition-fingerprint-identity')
        for key in ['bodyBytes','configCount','configBytes']:require(type(fingerprints[key]) is int and fingerprints[key]>=0,'definition-fingerprint-length')
        for key in ['bodySHA256','configSHA256']:require(type(fingerprints[key]) is str and re.fullmatch('[a-f0-9]{64}',fingerprints[key]) is not None,'definition-fingerprint-hash')
        if row['prokind'] in ['f','p','w']:
            require(type(fingerprints['definitionBytes']) is int and fingerprints['definitionBytes']>=0,'definition-render-length')
            require(type(fingerprints['definitionSHA256']) is str and re.fullmatch('[a-f0-9]{64}',fingerprints['definitionSHA256']) is not None,'definition-render-hash')
        else:require(fingerprints['definitionBytes'] is None and fingerprints['definitionSHA256'] is None,'definition-opaque-kind')
        if not row['reviewed']:same(None,row['definition_data'],'unreviewed-definition-no-wire')
        else:
            data=row['definition_data'];require(type(data) is dict,'reviewed-definition-data')
            same({'body','definition','config'},set(data),'reviewed-definition-fields')
            require(row['identity'] in definitions and typed(data,{key:definitions[row['identity']][key] for key in ['body','definition','config']}),'reviewed-definition-exact-oracle')
    for name in ['columns','defaults']:
        counts={}
        for x in value[name]['rows']:
            oid=x['attrelid' if name=='columns' else 'adrelid'];positive(oid,'catalogue-column-relation');counts[oid]=counts.get(oid,0)+1
        require(all(n<=256 for n in counts.values()),'catalogue-column-bound')
    return {'sourceClosureComplete':False,'fixtureLaunchable':False,'reason':'ROOT must review actual captured graph, explicit source ledger and opaque leaf/version disposition. pg_depend is not complete source closure.'}


# Fixed projection contract. Native PostgreSQL parsing and source closure are unproved.
ROW_FIELDS={
 'roots':'name oid',
 'relations':'oid nspname relname nspowner relowner relkind relpersistence relrowsecurity relforcerowsecurity relacl partition_bound partition_key expanded_acl',
 'columns':'attrelid attnum attname atttypid atttypmod attcollation attnotnull attidentity attgenerated attisdropped attacl formatted_type expanded_acl',
 'defaults':'oid adrelid adnum expression expression_oversize',
 'constraints':'oid conname contype conrelid confrelid conkey confkey condeferrable condeferred convalidated connoinherit conparentid definition expression_oversize',
 'indexes':'indexrelid indrelid indkey indisunique indnullsnotdistinct indisprimary indisexclusion indimmediate indisvalid indisready definition expression predicate',
 'triggers':'oid tgname tgrelid tgfoid tgenabled tgisinternal tgconstraint tgconstrrelid tgparentid definition expression_oversize',
 'policies':'oid polname polrelid polpermissive polcmd polroles using_expression check_expression',
 'rewrites':'oid rulename ev_class ev_type ev_enabled is_instead definition',
 'inheritance':'inhrelid inhparent inhseqno inhdetachpending',
 'role_names':'name oid',
 'roles':'oid rolname rolsuper rolbypassrls rolinherit rolcanlogin',
 'memberships':'roleid member grantor admin_option inherit_option set_option',
 'rights':'role_oid table_oid relowner rolsuper rolbypassrls schema_usage schema_create table_select table_insert column_rights',
 'function_rights':'role_oid function_oid execute schema_usage',
 'default_acl':'oid defaclrole defaclnamespace defaclobjtype defaclacl expanded_acl',
 'functions':'oid pronamespace proname proowner prolang prokind prosecdef provolatile proisstrict proleakproof proparallel prorettype proretset proacl expanded_acl identity fingerprints reviewed definition_data',
 'dependencies':'classid objid objsubid refclassid refobjid refobjsubid deptype',
 'types':'oid typnamespace typname typowner typtype typbasetype typtypmod typcollation typnotnull typdefault typacl typrelid typelem',
 'extensions':'oid extname extversion extowner extnamespace'}

BOOLEAN_FIELDS=set('relrowsecurity relforcerowsecurity attnotnull attisdropped expression_oversize condeferrable condeferred convalidated connoinherit indisunique indnullsnotdistinct indisprimary indisexclusion indimmediate indisvalid indisready tgisinternal polpermissive is_instead inhdetachpending rolsuper rolbypassrls rolinherit rolcanlogin admin_option inherit_option set_option schema_usage schema_create table_select table_insert execute prosecdef proisstrict proleakproof proretset typnotnull'.split())
OID_FIELDS=set('oid nspowner relowner attrelid atttypid attcollation adrelid conrelid confrelid conparentid indexrelid indrelid tgrelid tgfoid tgconstraint tgconstrrelid tgparentid polrelid ev_class inhrelid inhparent roleid member grantor role_oid table_oid function_oid defaclrole defaclnamespace pronamespace proowner prolang prorettype classid objid refclassid refobjid typnamespace typowner typbasetype typcollation typrelid typelem extowner extnamespace'.split())
ZERO_OIDS=set('attcollation confrelid conparentid tgconstraint tgconstrrelid tgparentid defaclnamespace typbasetype typcollation typrelid typelem'.split())
EXPRESSION_FIELDS=set('expression predicate using_expression check_expression partition_bound partition_key typdefault proargdefaults'.split())
