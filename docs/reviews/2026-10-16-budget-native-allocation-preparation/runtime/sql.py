"""Four fixed allocation phases. No operator SQL, restore or migration path."""
import policy as p

IDENTITY = """SELECT jsonb_build_object('database',current_database(),
 'oid',(SELECT oid::int8 FROM pg_database WHERE datname=current_database()),
 'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()),
 'pid',pg_backend_pid(),'sessionRole',session_user,'currentRole',current_user,
 'sessionOid',(SELECT oid::int8 FROM pg_roles WHERE rolname=session_user),
 'currentOid',(SELECT oid::int8 FROM pg_roles WHERE rolname=current_user),
 'postgresOid',(SELECT oid::int8 FROM pg_roles WHERE rolname='postgres'),
 'adminSuperuser',(SELECT rolsuper FROM pg_roles WHERE rolname=session_user),
 'postgresSuperuser',(SELECT rolsuper FROM pg_roles WHERE rolname='postgres'),
 'applicationName',current_setting('application_name'),'version',current_setting('server_version_num'))"""
SCOPE_SCHEMA = 'budget-protected-catalog-v2'
CATALOG_BEGIN = """BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path=pg_catalog;
SET LOCAL application_name='budget-target-history';
SET LOCAL standard_conforming_strings=on;
SET LOCAL statement_timeout='15s';
SET LOCAL lock_timeout='3s';
SET LOCAL idle_in_transaction_session_timeout='10s';
SET LOCAL work_mem='16MB';
"""
SETTINGS_SUMMARY = """SELECT pg_catalog.jsonb_build_object(
 'rows',pg_catalog.count(*)::int8,
 'digest',pg_catalog.md5(coalesce(pg_catalog.string_agg(
 pg_catalog.md5(pg_catalog.jsonb_build_object('row',pg_catalog.to_jsonb(s),
 'setconfigType',pg_catalog.pg_typeof(s.setconfig)::text,
 'setconfigDimensions',pg_catalog.array_dims(s.setconfig))::text),
 '' ORDER BY s.setrole),'')))
 FROM pg_catalog.pg_db_role_setting s WHERE s.setdatabase=d.oid"""
SCOPE = """SELECT jsonb_build_object('scopeSchema','budget-protected-catalog-v2',
 'databases',(SELECT jsonb_agg(jsonb_build_object(
 'name',datname,'oid',oid::int8,'owner',datdba::int8,'acl',datacl,
 'settings',("""+SETTINGS_SUMMARY+""")) ORDER BY datname)
 FROM pg_database d WHERE datname<>'openplan_budget_native_9c47bd610f2a49e8a35c706d'),
 'roles',(SELECT md5(string_agg(md5(to_jsonb(r)::text),'' ORDER BY oid)) FROM pg_authid r),
 'memberships',(SELECT md5(coalesce(string_agg(md5(to_jsonb(m)::text),'' ORDER BY roleid,member,grantor),'')) FROM pg_auth_members m),
 'globalSettings',(SELECT md5(coalesce(string_agg(md5(to_jsonb(s)::text),'' ORDER BY setrole),'')) FROM pg_db_role_setting s WHERE setdatabase=0))"""
CATALOG_NAMES = "SELECT coalesce(jsonb_agg(datname ORDER BY datname),'[]') FROM pg_database"

def literal(value):
    p.require(type(value) is str and '\0' not in value, 'sql-literal')
    return "'"+value.replace("'", "''")+"'"


def guard(identity, database=p.TARGET):
    p.positive(identity['oid'], 'guard-oid')
    for key in ('sessionOid', 'currentOid', 'postgresOid'):
        p.positive(identity[key], 'guard-'+key)
    checks = ["current_database()<>"+literal(database),
        "(SELECT oid::int8 FROM pg_database WHERE datname=current_database())<>"+str(identity['oid']),
        "(SELECT system_identifier::text FROM pg_control_system())<>"+literal(identity['systemIdentifier']),
        "session_user<>'supabase_admin'", "current_user<>'supabase_admin'",
        "(SELECT oid::int8 FROM pg_roles WHERE rolname=session_user)<>"+str(identity['sessionOid']),
        "(SELECT oid::int8 FROM pg_roles WHERE rolname=current_user)<>"+str(identity['currentOid']),
        "(SELECT oid::int8 FROM pg_roles WHERE rolname='postgres')<>"+str(identity['postgresOid']),
        "NOT (SELECT rolsuper FROM pg_roles WHERE rolname=session_user)",
        "(SELECT rolsuper FROM pg_roles WHERE rolname='postgres')",
        "current_setting('standard_conforming_strings')<>'on'",
        "current_setting('server_version_num')<>'170006'"]
    return "DO $identity$ BEGIN IF "+' OR '.join(checks)+" THEN RAISE EXCEPTION 'native-same-backend-identity'; END IF; END $identity$;\n"



def acl(expression):
    return """SELECT coalesce(jsonb_agg(jsonb_build_object('grantorOid',x.grantor::int8,
 'granteeOid',x.grantee::int8,'privilege',x.privilege_type,'isGrantable',x.is_grantable)
 ORDER BY x.grantor,x.grantee,x.privilege_type COLLATE \"C\"),'[]'::jsonb)
 FROM aclexplode("""+expression+") x"


DB_BASE = """'oid',d.oid::int8,'owner',pg_get_userbyid(d.datdba),'ownerOid',d.datdba::int8,
 'encoding',pg_encoding_to_char(d.encoding),'collate',d.datcollate,'ctype',d.datctype,
 'localeProvider',d.datlocprovider::text,'icuLocale',d.datlocale,'icuRules',d.daticurules,
 'collationVersion',d.datcollversion,'actualCollationVersion',pg_database_collation_actual_version(d.oid),
 'tablespaceName',(SELECT spcname FROM pg_tablespace WHERE oid=d.dattablespace),
 'tablespaceOid',d.dattablespace::int8,'allowConnections',d.datallowconn,
 'connectionLimit',d.datconnlimit,'isTemplate',d.datistemplate,'acl',d.datacl,
 'settings',("""+SETTINGS_SUMMARY+")"


def db_properties(name, *, template=False):
    key = 'name' if template else 'database'
    effective = '' if template else ", 'effectiveAcl',("+acl("coalesce(d.datacl,acldefault('d',d.datdba))")+")"
    return "SELECT jsonb_build_object('"+key+"',d.datname,"+DB_BASE+effective+") FROM pg_database d WHERE d.datname="+literal(name)


PROFILE = """SELECT jsonb_build_object(
 'creator',(SELECT jsonb_build_object('name',rolname,'oid',oid::int8,'superuser',rolsuper,
 'canLogin',rolcanlogin,'createdb',rolcreatedb) FROM pg_roles WHERE rolname='supabase_admin'),
 'owner',(SELECT jsonb_build_object('name',rolname,'oid',oid::int8,'superuser',rolsuper) FROM pg_roles WHERE rolname='postgres'),
 'databaseOwnerRole',(SELECT jsonb_build_object('name',rolname,'oid',oid::int8,'superuser',rolsuper,
 'canLogin',rolcanlogin) FROM pg_roles WHERE rolname='pg_database_owner'),
 'tablespace',(SELECT jsonb_build_object('name',spcname,'oid',oid::int8) FROM pg_tablespace WHERE spcname='pg_default'),
 'permissions',jsonb_build_object('canSetOwner',pg_has_role('supabase_admin','postgres','SET'),
 'canCreateInTablespace',has_tablespace_privilege('supabase_admin','pg_default','CREATE')),
 'template',("""+db_properties('template0',template=True)+"))"

PROPERTIES = db_properties(p.TARGET)
INVENTORY = """SELECT jsonb_build_object(
 'schemas',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',n.nspname,'oid',n.oid::int8,
 'owner',pg_get_userbyid(n.nspowner),'ownerOid',n.nspowner::int8,'acl',n.nspacl,
 'aclType',pg_typeof(n.nspacl)::text,'aclDimensions',array_dims(n.nspacl),
 'aclCardinality',cardinality(n.nspacl),'effectiveAcl',("""+acl('n.nspacl')+"""))
 ORDER BY n.nspname COLLATE "C"),'[]'::jsonb) FROM pg_namespace n
 WHERE left(n.nspname,3)<>'pg_' AND n.nspname<>'information_schema'),
 'relations',(SELECT count(*)::int8 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE left(n.nspname,3)<>'pg_' AND n.nspname<>'information_schema'),
 'routines',(SELECT count(*)::int8 FROM pg_proc c JOIN pg_namespace n ON n.oid=c.pronamespace
 WHERE left(n.nspname,3)<>'pg_' AND n.nspname<>'information_schema'),
 'extensions',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',e.extname,'oid',e.oid::int8,
 'version',e.extversion,'namespace',n.nspname,'namespaceOid',n.oid::int8,
 'owner',pg_get_userbyid(e.extowner),'ownerOid',e.extowner::int8,'relocatable',e.extrelocatable)
 ORDER BY e.extname COLLATE "C"),'[]'::jsonb)
 FROM pg_extension e LEFT JOIN pg_namespace n ON n.oid=e.extnamespace))"""

# This single literal is the only write command. It remains outside BEGIN/DO/functions.
CREATE = """CREATE DATABASE openplan_budget_native_9c47bd610f2a49e8a35c706d
 WITH OWNER postgres TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER libc
 LC_COLLATE 'C' LC_CTYPE 'C' TABLESPACE pg_default
 ALLOW_CONNECTIONS true CONNECTION LIMIT -1 IS_TEMPLATE false;
"""
SESSION = """SET search_path=pg_catalog;
SET application_name='budget-target-history';
SET standard_conforming_strings=on;
SET statement_timeout='60s';
SET lock_timeout='3s';
SET idle_in_transaction_session_timeout='10s';
SET work_mem='16MB';
"""


def object_select(phase, values):
    pairs = [literal('phase'),literal(phase)]
    for key, query in values:
        pairs.extend([literal(key),'('+query+')'])
    return 'SELECT jsonb_build_object('+','.join(pairs)+');\n'


def before(catalog):
    return (CATALOG_BEGIN+guard(catalog,'postgres')+object_select('before', [
        ('identity',IDENTITY),('profile',PROFILE),('scope',SCOPE),('names',CATALOG_NAMES)])+'ROLLBACK;\n').encode()


def create(catalog, expected):
    # Comparisons run in the same backend immediately before the one top-level CREATE.
    checks = []
    for key,query in [('profile',PROFILE),('scope',SCOPE),('names',CATALOG_NAMES)]:
        encoded = p.canonical(expected[key]).decode().strip()
        checks.append('('+query+') IS DISTINCT FROM '+literal(encoded)+'::jsonb')
    fresh = "DO $fresh$ BEGIN IF "+' OR '.join(checks)+" THEN RAISE EXCEPTION 'allocation-fresh-precreate-profile-scope-absence'; END IF; END $fresh$;\n"
    return (SESSION+guard(catalog,'postgres')+fresh+object_select('create-before',[
        ('identity',IDENTITY),('profile',PROFILE),('scope',SCOPE),('names',CATALOG_NAMES)])+
        CREATE+object_select('create-ack',[('identity',IDENTITY),('properties',PROPERTIES)])).encode()


def target(actual_oid):
    p.oid(actual_oid, 'target-builder-actual-positive-oid')
    identity = dict(p.CATALOG, oid=actual_oid)
    return (CATALOG_BEGIN+guard(identity,p.TARGET)+object_select('target',[
        ('identity',IDENTITY),('properties',PROPERTIES),('inventory',INVENTORY),
        ('pgCatalogOid',"SELECT oid::int8 FROM pg_namespace WHERE nspname='pg_catalog'")])+'ROLLBACK;\n').encode()


def after(catalog):
    return (CATALOG_BEGIN+guard(catalog,'postgres')+object_select('after',[
        ('identity',IDENTITY),('profile',PROFILE),('scope',SCOPE),('names',CATALOG_NAMES),
        ('properties',PROPERTIES)])+'ROLLBACK;\n').encode()
