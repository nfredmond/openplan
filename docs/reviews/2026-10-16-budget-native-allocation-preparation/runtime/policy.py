"""Allocation-only prospective rules. Installed state and authority require fresh root review."""
import hashlib
import json
import re

SOURCE = '3f3639f54243f40dfe7ff093dbb7f4e982a18cbc'
APP = '44e638d6d79378042343bf5b18408f09ee991d57'
TARGET = 'openplan_budget_native_9c47bd610f2a49e8a35c706d'
CONTAINER = 'a4181e334bb0da63e213aaea5966d163e24faab58ddb3e6122665b3c41042cce'
IMAGE = 'sha256:ca7871b587ca2c401ac0f325df6249c9aa0d25647ded34631158efc51176767f'
PROJECT = 'openplan-restore-target-2026091050'
NETWORK = 'supabase_network_' + PROJECT
NETWORK_ID = 'a095943e3f3c26f3c41fb1df0054bf455c210eafc17a5f650e48e35b2bd2b154'
ALLOCATE_UNIT = 'openplan-budget-settings-allocation-v1'
PREFIX = ['/usr/bin/docker', 'exec', '-i', CONTAINER]
ENV = {'PATH': '/usr/bin:/bin', 'HOME': '/nonexistent', 'LANG': 'C.UTF-8'}
SCOPE_SCHEMA = 'budget-protected-catalog-v2'
NATIVE_ENV = ['/usr/bin/env', '-i', 'PATH=/usr/bin:/bin', 'LANG=C.UTF-8',
    'HOME=/nonexistent', 'PGPASSFILE=/nonexistent/openplan-budget-catalog-v2-20261016.pgpass',
    'PGSERVICEFILE=/nonexistent/openplan-budget-catalog-v2-20261016.pg_service.conf',
    'PGCONNECT_TIMEOUT=5']
MANAGER_FIELDS = ('Id', 'InvocationID', 'MainPID', 'ControlGroup', 'ActiveState',
    'SubState', 'RuntimeMaxUSec', 'MemoryMax', 'MemorySwapMax',
    'CPUQuotaPerSecUSec', 'TasksMax')


def require(value, reason):
    if not value:
        raise ValueError(reason)


def same(expected, actual, reason):
    require(typed_equal(expected, actual), reason)


def typed_equal(expected, actual):
    if type(expected) is not type(actual):
        return False
    if type(expected) is dict:
        return set(expected) == set(actual) and all(typed_equal(v, actual[k]) for k, v in expected.items())
    if type(expected) is list:
        return len(expected) == len(actual) and all(typed_equal(x, y) for x, y in zip(expected, actual))
    return expected == actual


def positive(value, reason):
    require(type(value) is int and value > 0, reason)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def canonical(value):
    return (json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True)+'\n').encode()


def hash_text(value, reason):
    require(type(value) is str and re.fullmatch('[a-f0-9]{64}', value), reason)


def container(row):
    for key, expected in {'Id': CONTAINER, 'Image': IMAGE,
                          'Name': '/supabase_db_'+PROJECT, 'Project': PROJECT,
                          'NetworkID': NETWORK_ID, 'Running': True,
                          'Paused': False, 'Restarting': False}.items():
        same(expected, row.get(key), 'container-'+key)


def native(row, expected, database):
    same(database, row.get('database'), 'native-database')
    for key in ('oid', 'pid', 'sessionOid', 'currentOid', 'postgresOid'):
        positive(row.get(key), 'native-positive-'+key)
    require(type(row.get('systemIdentifier')) is str and
            re.fullmatch('[1-9][0-9]{9,29}', row['systemIdentifier']), 'native-system')
    for key, value in {'sessionRole': 'supabase_admin', 'currentRole': 'supabase_admin',
                       'adminSuperuser': True, 'postgresSuperuser': False,
                       'applicationName': 'budget-target-history', 'version': '170006'}.items():
        same(value, row.get(key), 'native-'+key)
    for key in ('systemIdentifier', 'oid', 'sessionOid', 'currentOid', 'postgresOid'):
        if key in expected:
            same(expected[key], row.get(key), 'native-pin-'+key)


def resource(row):
    for key, value in {'memoryMax': 536870912, 'swapMax': 0,
                       'cpuMax': '50000 100000', 'tasksMax': 64}.items():
        same(value, row.get(key), 'resource-'+key)


def admission(row, stage, package_sha, plan_sha, parent_sha, now):
    for key, value in {'schema': 2, 'stage': stage, 'source': SOURCE, 'app': APP,
                       'target': TARGET, 'packageSHA256': package_sha,
                       'planSHA256': plan_sha, 'predecessorSHA256': parent_sha,
                       'exclusive': True, 'nativeOperationGranted': True}.items():
        same(value, row.get(key), 'admission-'+key)
    positive(row.get('uid'), 'admission-uid')
    for key in ('reviewSHA256', 'publicationSHA256', 'windowSHA256', 'inputSHA256'):
        hash_text(row.get(key), 'admission-'+key)
    require(type(row.get('notBefore')) is int and type(row.get('notAfter')) is int and
            row['notBefore'] <= now < row['notAfter'] and
            0 < row['notAfter']-row['notBefore'] <= 600, 'admission-window')
    same('root-published-exclusive-budget-operation', row.get('authority'), 'admission-authority')


def argv(kind, database=TARGET):
    require(kind == 'sql' and database in ('postgres', TARGET), 'allocation-fixed-sql-database')
    common = ['-h', '/var/run/postgresql', '-p', '5432', '-w', '-U', 'supabase_admin']
    return PREFIX+NATIVE_ENV+['psql', '-XqAt']+common+['-d', database, '-v', 'ON_ERROR_STOP=1']


def absence_argv():
    return PREFIX+['/usr/bin/env', '-i', 'PATH=/usr/bin:/bin', 'LANG=C.UTF-8',
                   '/usr/bin/find', '-P', '/', '-mindepth', '1', '-maxdepth', '1',
                   '-name', 'nonexistent', '-print']


def settings(row):
    require(type(row) is dict and set(row) == {'rows', 'digest'}, 'scope-settings-fields')
    require(type(row.get('rows')) is int and row['rows'] >= 0, 'scope-settings-count')
    require(type(row.get('digest')) is str and re.fullmatch('[a-f0-9]{32}', row['digest']),
            'scope-settings-digest')
    if row['rows'] == 0:
        same('d41d8cd98f00b204e9800998ecf8427e', row['digest'], 'scope-zero-settings-digest')


def scope(row):
    require(type(row) is dict and set(row) == {
        'scopeSchema', 'databases', 'roles', 'memberships', 'globalSettings'}, 'scope-v2-fields')
    same(SCOPE_SCHEMA, row.get('scopeSchema'), 'scope-v2-version')
    databases = row.get('databases')
    require(type(databases) is list and bool(databases), 'scope-v2-databases')
    names, oids = [], []
    for database in databases:
        require(type(database) is dict and set(database) == {
            'name', 'oid', 'owner', 'acl', 'settings'}, 'scope-database-fields')
        name = database.get('name')
        require(type(name) is str and bool(name) and chr(0) not in name and name != TARGET,
                'scope-database-name')
        positive(database.get('oid'), 'scope-database-oid')
        positive(database.get('owner'), 'scope-database-owner')
        acl = database.get('acl')
        require(acl is None or (type(acl) is list and all(type(x) is str for x in acl)),
                'scope-database-acl')
        settings(database.get('settings'))
        names.append(name)
        oids.append(database['oid'])
    require(len(names) == len(set(names)) and len(oids) == len(set(oids)), 'scope-database-unique')
    # SQL owns PostgreSQL name ordering. Full equality preserves the captured order.
    for key in ('roles', 'memberships', 'globalSettings'):
        require(type(row.get(key)) is str and re.fullmatch('[a-f0-9]{32}', row[key]),
                'scope-global-digest')


def same_scope(expected, actual, reason):
    scope(expected)
    scope(actual)
    same(expected, actual, reason)


def manager_argv(unit):
    require(unit == ALLOCATE_UNIT, 'manager-fixed-owned-unit')
    return ['/usr/bin/systemctl', '--user', 'show', unit+'.service', '--no-pager',
            '--property='+','.join(MANAGER_FIELDS)]


def manager_env():
    import os
    uid = os.getuid()
    positive(uid, 'manager-local-uid')
    return {'PATH': '/usr/bin:/bin', 'HOME': '/home/nathaniel', 'LANG': 'C.UTF-8',
            'XDG_RUNTIME_DIR': '/run/user/'+str(uid),
            'DBUS_SESSION_BUS_ADDRESS': 'unix:path=/run/user/'+str(uid)+'/bus'}


def duration_us(value):
    # Finite systemctl duration spellings only; no infinity, duplicate units or rounding.
    require(type(value) is str and bool(value), 'manager-duration')
    units = {'us': 1, 'ms': 1000, 's': 1000000, 'min': 60000000, 'h': 3600000000}
    total, seen = 0, set()
    for token in value.split(' '):
        match = re.fullmatch(r'([0-9]+)(?:\.([0-9]{1,6}))?(us|ms|s|min|h)', token)
        require(match is not None and match[3] not in seen, 'manager-duration-token')
        seen.add(match[3])
        scale = units[match[3]]
        fraction = match[2] or ''
        numerator = int(match[1])*10**len(fraction)+(int(fraction) if fraction else 0)
        require(numerator*scale % 10**len(fraction) == 0, 'manager-duration-precision')
        total += numerator*scale//10**len(fraction)
    return total


def manager_properties(raw):
    require(type(raw) is bytes and 0 < len(raw) <= 16384, 'manager-raw-bound')
    fields = {}
    for line in raw.decode('ascii').splitlines():
        require('=' in line, 'manager-property-line')
        key, value = line.split('=', 1)
        require(key in MANAGER_FIELDS and key not in fields, 'manager-property-unique')
        fields[key] = value
    same(set(MANAGER_FIELDS), set(fields), 'manager-property-set')
    for key in ('MainPID', 'MemoryMax', 'MemorySwapMax', 'TasksMax'):
        text = fields[key]
        require(re.fullmatch('0|[1-9][0-9]*', text) is not None, 'manager-integer-'+key)
        fields[key] = int(text)
    for key in ('RuntimeMaxUSec', 'CPUQuotaPerSecUSec'):
        fields[key] = duration_us(fields[key])
    return fields


def manager_binding(properties, entry, unit, runtime):
    same(unit+'.service', properties.get('Id'), 'manager-unit')
    require(type(entry) is dict and set(entry) == {
        'pid', 'uid', 'uids', 'invocation', 'controlGroup', 'resources'}, 'manager-entry-fields')
    positive(entry.get('pid'), 'manager-entry-pid')
    positive(entry.get('uid'), 'manager-entry-uid')
    same([entry['uid']]*4, entry.get('uids'), 'manager-kernel-uids')
    invocation = entry.get('invocation')
    require(type(invocation) is str and re.fullmatch('[a-f0-9]{32}', invocation)
            and invocation != '0'*32, 'manager-entry-invocation')
    group = entry.get('controlGroup')
    require(type(group) is str and group.startswith('/') and group != '/'
            and chr(10) not in group and '..' not in group.split('/'), 'manager-entry-cgroup')
    resource(entry.get('resources'))
    same(entry['pid'], properties.get('MainPID'), 'manager-main-pid')
    same(invocation, properties.get('InvocationID'), 'manager-invocation')
    same(group, properties.get('ControlGroup'), 'manager-control-group')
    same('active', properties.get('ActiveState'), 'manager-active')
    same('running', properties.get('SubState'), 'manager-running')
    same(runtime*1000000, properties.get('RuntimeMaxUSec'), 'manager-runtime')
    for key, expected in {'MemoryMax':536870912, 'MemorySwapMax':0,
                          'CPUQuotaPerSecUSec':500000, 'TasksMax':64}.items():
        same(expected, properties.get(key), 'manager-resource-'+key)

CATALOG = {'systemIdentifier': '7683856985084612646', 'oid': 5,
           'sessionOid': 10, 'currentOid': 10, 'postgresOid': 16384}
SCOPE_SHA = '6b662207002833fc5b9dee820cc628d0313689810d42f1f977e731a4f2435c65'
IDENTITY_KEYS = set(('database','oid','systemIdentifier','pid','sessionRole','currentRole',
    'sessionOid','currentOid','postgresOid','adminSuperuser','postgresSuperuser','applicationName','version'))
PROPERTY_KEYS = set(('database','oid','owner','ownerOid','encoding','collate','ctype',
    'localeProvider','icuLocale','icuRules','collationVersion','actualCollationVersion',
    'tablespaceName','tablespaceOid','allowConnections','connectionLimit','isTemplate',
    'acl','effectiveAcl','settings'))


def fields(row, expected, reason):
    require(type(row) is dict and set(row) == set(expected), reason)


def oid(value, reason):
    require(type(value) is int and 0 < value <= 4294967295, reason)


def identity(row, expected, database):
    fields(row, IDENTITY_KEYS, 'identity-complete-fields')
    native(row, expected, database)
    for key in ('oid','sessionOid','currentOid','postgresOid'):
        oid(row[key], 'identity-oid-'+key)


def names(row, protected, *, after=False):
    require(type(row) is list and all(type(x) is str and bool(x) for x in row), 'catalog-names-type')
    require(len(row) == len(set(row)), 'catalog-names-unique')
    expected = [x['name'] for x in protected['databases']]
    same(set(expected) | ({TARGET} if after else set()), set(row), 'catalog-exact-name-difference')
    same(len(expected)+(1 if after else 0), len(row), 'catalog-exact-name-count')
    if not after:
        require(TARGET not in row, 'allocation-known-name-absent')


def profile(row):
    fields(row, ('creator','owner','databaseOwnerRole','tablespace','permissions','template'), 'profile-fields')
    fields(row['creator'], ('name','oid','superuser','canLogin','createdb'), 'profile-creator-fields')
    for key,value in {'name':'supabase_admin','oid':10,'superuser':True,'canLogin':True}.items():
        same(value, row['creator'][key], 'profile-creator-'+key)
    require(type(row['creator']['createdb']) is bool, 'profile-creator-createdb-type')
    same({'name':'postgres','oid':16384,'superuser':False}, row['owner'], 'profile-owner')
    same({'name':'pg_database_owner','oid':6171,'superuser':False,'canLogin':False},
         row['databaseOwnerRole'], 'profile-built-in-database-owner')
    fields(row['tablespace'], ('name','oid'), 'profile-tablespace-fields')
    same('pg_default', row['tablespace']['name'], 'profile-tablespace-name')
    oid(row['tablespace']['oid'], 'profile-tablespace-oid')
    same({'canSetOwner':True,'canCreateInTablespace':True}, row['permissions'], 'profile-permissions')
    t = row['template']
    fields(t, (PROPERTY_KEYS-{'database','effectiveAcl'}) | {'name'}, 'profile-template-fields')
    same('template0', t['name'], 'profile-template-name')
    same(True, t['isTemplate'], 'profile-template-is-template')
    same(None, t['icuRules'], 'profile-template-rules-null')
    same(None, t['collationVersion'], 'profile-template-stored-version-null')
    for key in ('oid','ownerOid','tablespaceOid'):
        oid(t[key], 'profile-template-oid-'+key)
    for key in ('owner','encoding','collate','ctype','localeProvider','tablespaceName'):
        require(type(t[key]) is str and bool(t[key]), 'profile-template-text-'+key)
    for key in ('icuLocale','actualCollationVersion'):
        require(t[key] is None or type(t[key]) is str, 'profile-template-nullable-'+key)
    require(type(t['allowConnections']) is bool and type(t['connectionLimit']) is int, 'profile-template-flags')
    require(t['acl'] is None or (type(t['acl']) is list and all(type(x) is str for x in t['acl'])), 'profile-template-acl')
    settings(t['settings'])


def acl_rows(owner, schema=False):
    pairs = [(0,'USAGE'),(owner,'CREATE'),(owner,'USAGE')] if schema else [
        (0,'CONNECT'),(0,'TEMPORARY'),(owner,'CONNECT'),(owner,'CREATE'),(owner,'TEMPORARY')]
    return [{'grantorOid':owner,'granteeOid':grantee,'privilege':right,'isGrantable':False}
            for grantee,right in pairs]


def properties(row, actual_oid, lookup):
    oid(actual_oid, 'target-actual-positive-oid')
    fields(row, PROPERTY_KEYS, 'target-property-fields')
    expected = {'database':TARGET,'oid':actual_oid,'owner':'postgres','ownerOid':16384,
        'encoding':'UTF8','collate':'C','ctype':'C','localeProvider':'c',
        'icuLocale':None,'icuRules':None,'collationVersion':None,'actualCollationVersion':None,
        'tablespaceName':'pg_default','tablespaceOid':lookup['tablespace']['oid'],
        'allowConnections':True,'connectionLimit':-1,'isTemplate':False,'acl':None,
        'effectiveAcl':acl_rows(16384),'settings':{'rows':0,'digest':'d41d8cd98f00b204e9800998ecf8427e'}}
    same(expected, row, 'target-prospective-properties')


def inventory(row, lookup, catalog_oid):
    fields(row, ('schemas','relations','routines','extensions'), 'empty-inventory-fields')
    same(0, row['relations'], 'empty-relations')
    same(0, row['routines'], 'empty-routines')
    require(type(row['schemas']) is list and len(row['schemas']) == 1, 'empty-only-public-schema')
    r = row['schemas'][0]
    fields(r, ('name','oid','owner','ownerOid','acl','aclType','aclDimensions','aclCardinality','effectiveAcl'), 'schema-fields')
    oid(r['oid'], 'schema-actual-oid')
    same('public', r['name'], 'schema-name')
    same('pg_database_owner', r['owner'], 'schema-owner-name')
    same(lookup['databaseOwnerRole']['oid'], r['ownerOid'], 'schema-owner-oid')
    require(type(r['acl']) is list and len(r['acl']) == 2 and all(type(x) is str for x in r['acl']),
            'schema-raw-two-nonnull-entries')
    same('aclitem[]', r['aclType'], 'schema-acl-sql-type')
    same('[1:2]', r['aclDimensions'], 'schema-acl-dimensions')
    same(2, r['aclCardinality'], 'schema-acl-cardinality')
    same(acl_rows(lookup['databaseOwnerRole']['oid'], True), r['effectiveAcl'], 'schema-exact-effective-acl')
    oid(catalog_oid, 'target-pg-catalog-actual-oid')
    require(type(row['extensions']) is list and len(row['extensions']) == 1, 'empty-only-plpgsql')
    e = row['extensions'][0]
    fields(e, ('name','oid','version','namespace','namespaceOid','owner','ownerOid','relocatable'), 'extension-fields')
    oid(e['oid'], 'extension-actual-oid')
    same({'name':'plpgsql','oid':e['oid'],'version':'1.0','namespace':'pg_catalog',
          'namespaceOid':catalog_oid,'owner':'supabase_admin','ownerOid':10,'relocatable':False},
         e, 'extension-prospective-properties')


def unique_object(pairs):
    result = {}
    for key,value in pairs:
        require(key not in result, 'envelope-duplicate-key')
        result[key] = value
    return result


def envelopes(raw, count):
    require(type(raw) is bytes, 'envelope-bytes')
    values = [json.loads(line, object_pairs_hook=unique_object) for line in raw.splitlines() if line.strip()]
    same(count, len(values), 'allocation-exact-envelope-count')
    return values


def acknowledgement(pre, ack, before):
    fields(pre, ('phase','identity','profile','scope','names'), 'create-before-fields')
    same('create-before', pre['phase'], 'create-before-phase')
    identity(pre['identity'], CATALOG, 'postgres')
    profile(pre['profile'])
    same(before['profile'], pre['profile'], 'create-fresh-profile')
    same_scope(before['scope'], pre['scope'], 'create-fresh-full-scope')
    names(pre['names'], before['scope'])
    same(before['names'], pre['names'], 'create-fresh-names')
    fields(ack, ('phase','identity','properties'), 'create-ack-fields')
    same('create-ack', ack['phase'], 'actual-create-ack-phase')
    identity(ack['identity'], CATALOG, 'postgres')
    same(pre['identity'], ack['identity'], 'create-ack-same-backend')
    actual_oid = ack['properties'].get('oid') if type(ack['properties']) is dict else None
    oid(actual_oid, 'actual-create-ack-positive-oid')
    require(actual_oid not in {x['oid'] for x in before['scope']['databases']}, 'create-ack-new-oid')
    properties(ack['properties'], actual_oid, before['profile'])
    return actual_oid
