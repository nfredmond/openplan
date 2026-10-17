"""Fresh supplied catalogue model. It asserts no installed catalogue truth."""
import copy
import hashlib
import json
import os
from pathlib import Path

ROOT = '/home/nathaniel/.local/state/openplan/a0-catalogue-protected-scope-amendment-20261017'
UNIT = 'openplan-a0-catalogue-protected-scope-amendment-20261017'
TARGET = 'openplan_a0_limit_c730358675ac8bb47ac15fdd'
SYSTEM = '7683856985084612646'
INV = '31415926535897932384626433832795'
PID = 710001
OLD = '450162489323f8e76e68614e7411001098892984e38d265ae6f2ed2e03bc7371'
NEW = '8203352a0f6ac515705897681157bb2ce316545e7c755d34e88ce9a24027d4a9'
RECORD = 'baa3c0895d6a6170728c9042538be91d316f38880b961dbf11100cee6af715a6'
LIMITS = {'roots': 6, 'relations': 32, 'columns': 8192, 'defaults': 8192,
          'constraints': 256, 'indexes': 256, 'triggers': 2048, 'policies': 128,
          'rewrites': 128, 'inheritance': 128, 'role_names': 5, 'roles': 128,
          'memberships': 128, 'rights': 768, 'function_rights': 8192,
          'default_acl': 128, 'functions': 64, 'dependencies': 8192,
          'types': 512, 'extensions': 128}
ROOT_TABLES = ('auth.users', 'public.workspaces', 'public.workspace_members',
               'public.projects', 'public.assistant_provider_connections',
               'public.assistant_provider_turns')
ROLE_NAMES = ('supabase_admin', 'postgres', 'service_role', 'authenticated', 'anon')


def check(value, message):
    if not value:
        raise AssertionError(message)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def wire(value):
    return (json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True,
                       allow_nan=False) + '\n').encode('ascii')


def load(path):
    return json.loads(Path(path).read_bytes())


def retained(config):
    values = {name: load(item['path']) for name, item in config['retainedAuthorityData'].items()}
    return {'map': values['map']['snapshot'], 'history': values['history'],
            'exact': values['exact'], 'functions': values['definitions']}


def inventory(reference):
    rows = []
    for number, (label, value) in enumerate(sorted(reference.items())):
        if label == '__pg_sequences__':
            continue
        schema, name = label.split('.')
        rows.append({'oid': 7201000 + number, 'schema': schema, 'name': name,
                     'kind': 'S' if set(value) == {'last_value', 'log_cnt', 'is_called'} else 'r'})
    check(len(rows) == 382, 'fixture-independent-inventory-count')
    return rows


def catalogue(inv):
    result = {name: {'count': 0, 'limit': limit, 'rows': []} for name, limit in LIMITS.items()}
    def rows(name, values):
        result[name].update(count=len(values), rows=values)
    roots = [{'name': x['schema'] + '.' + x['name'], 'oid': x['oid']}
             for x in inv if x['schema'] + '.' + x['name'] in ROOT_TABLES]
    check(len(roots) == 6, 'fixture-independent-six-roots')
    roles = [{'oid': 720000 + i, 'rolname': name, 'rolsuper': name == 'supabase_admin',
              'rolbypassrls': False, 'rolinherit': True, 'rolcanlogin': False}
             for i, name in enumerate(ROLE_NAMES)]
    rows('roots', roots)
    rows('role_names', [{'name': r['rolname'], 'oid': r['oid']} for r in roles])
    rows('roles', roles)
    rows('relations', [{'oid': r['oid'], 'nspname': r['name'].split('.')[0],
                        'relname': r['name'].split('.')[1], 'nspowner': 720000,
                        'relowner': 720000, 'relkind': 'r', 'relpersistence': 'p',
                        'relrowsecurity': True, 'relforcerowsecurity': False,
                        'relacl': None, 'partition_bound': None, 'partition_key': None,
                        'expanded_acl': []} for r in roots])
    rows('rights', [{'role_oid': r['oid'], 'table_oid': t['oid'], 'relowner': 720000,
                    'rolsuper': r['rolsuper'], 'rolbypassrls': False, 'schema_usage': True,
                    'schema_create': False, 'table_select': True, 'table_insert': False,
                    'column_rights': []} for r in roles for t in roots])
    inner = '{"count":0,"limit":2048,"keys":[],"rows":[]}'
    result['triggers'] = {'status': 'complete', 'count': 0, 'limit': 2048,
                          'byteLimit': 2097152, 'serializedUTF8Bytes': len(inner.encode('utf-8')),
                          'serialized': inner}
    result['dependencies'] = {'status': 'complete', 'rawCount': 0, 'uniqueCount': 0,
                              'rawLimit': 8192, 'uniqueLimit': 8192, 'keys': [], 'rows': []}
    return result


def body(expected, inv, request, wrong_scope=False):
    value = copy.deepcopy(expected)
    value['inventory'] = copy.deepcopy(inv)
    value['scope'] = OLD if wrong_scope else NEW
    if request == 5:
        value['catalogue'] = catalogue(inv)
        value['absence'] = {name: True for name in ('actors', 'workspaces', 'project',
                                                   'connection', 'turn', 'member')}
    return value


def identity(request):
    return {'database': TARGET, 'oid': 6227945, 'systemIdentifier': SYSTEM,
            'sessionRole': 'supabase_admin', 'currentRole': 'supabase_admin',
            'adminSuperuser': True, 'postgresSuperuser': False, 'scs': 'on',
            'clientEncoding': 'UTF8', 'serverEncoding': 'UTF8', 'readOnly': 'on',
            'namespaceReady': True, 'version': '170006', 'pid': 730000 + request,
            'sessionOid': 10, 'currentOid': 10, 'postgresOid': 16384}


def manager_wire():
    values = {'Id': UNIT + '.service', 'InvocationID': INV, 'MainPID': PID,
              'ControlGroup': '/INERT_A0/' + UNIT + '.service', 'ActiveState': 'active',
              'SubState': 'running', 'RuntimeMaxUSec': '180s', 'MemoryMax': 536870912,
              'MemorySwapMax': 0, 'CPUQuotaPerSecUSec': '500ms', 'TasksMax': 64}
    return ''.join(key + '=' + str(value) + '\n' for key, value in values.items()).encode('ascii')


def container():
    return {'Id': 'a4181e334bb0da63e213aaea5966d163e24faab58ddb3e6122665b3c41042cce',
            'Image': 'sha256:ca7871b587ca2c401ac0f325df6249c9aa0d25647ded34631158efc51176767f',
            'Name': '/supabase_db_openplan-restore-target-2026091050',
            'Project': 'openplan-restore-target-2026091050',
            'NetworkID': 'a095943e3f3c26f3c41fb1df0054bf455c210eafc17a5f650e48e35b2bd2b154',
            'Running': True, 'Paused': False, 'Restarting': False}


def argv(request):
    unit = UNIT + '.service'
    if request == 1:
        return ['/usr/bin/systemctl', '--user', 'show', unit, '--no-pager',
                '--property=Id,InvocationID,MainPID,ControlGroup,ActiveState,SubState,RuntimeMaxUSec,MemoryMax,MemorySwapMax,CPUQuotaPerSecUSec,TasksMax']
    if request in (2, 7):
        fmt = '{"Id":{{json .Id}},"Image":{{json .Image}},"Name":{{json .Name}},"Project":{{json (index .Config.Labels "com.supabase.cli.project")}},"NetworkID":{{json (index .NetworkSettings.Networks "supabase_network_openplan-restore-target-2026091050").NetworkID}},"Running":{{json .State.Running}},"Paused":{{json .State.Paused}},"Restarting":{{json .State.Restarting}}}'
        return ['/usr/bin/docker', 'inspect', '--format', fmt, container()['Id']]
    prefix = ['/usr/bin/docker', 'exec', '-i', container()['Id'], '/usr/bin/env', '-i',
              'PATH=/usr/bin:/bin', 'LANG=C.UTF-8']
    if request == 3:
        return prefix + ['/usr/bin/find', '-P', '/', '-mindepth', '1', '-maxdepth', '1',
                         '-name', 'nonexistent', '-print']
    return prefix + ['HOME=/nonexistent', 'PGPASSFILE=/nonexistent/' + UNIT + '.pgpass',
                     'PGSERVICEFILE=/nonexistent/' + UNIT + '.pg_service.conf',
                     'PGCONNECT_TIMEOUT=5', 'psql', '-XqAt', '-h', '/var/run/postgresql',
                     '-p', '5432', '-w', '-U', 'supabase_admin', '-d', TARGET,
                     '-v', 'ON_ERROR_STOP=1']


def environment(request):
    if request == 1:
        return {'PATH': '/usr/bin:/bin', 'HOME': '/home/nathaniel', 'LANG': 'C.UTF-8',
                'XDG_RUNTIME_DIR': '/run/user/1000', 'DBUS_SESSION_BUS_ADDRESS': 'unix:path=/run/user/1000/bus'}
    return {'PATH': '/usr/bin:/bin', 'HOME': '/nonexistent', 'LANG': 'C.UTF-8'}
