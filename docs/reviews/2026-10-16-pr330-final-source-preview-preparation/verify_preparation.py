"""Small pure binding controls. No native command, controller stage, or account call."""
import ast
import copy
import hashlib
import json
import os
from pathlib import Path
import resource
import sys

HERE = Path(__file__).resolve().parent
DURABLE = Path('/home/nathaniel/.local/state/openplan/pr330-final-source-preview-20261016')
TEMPLATES = DURABLE/'templates'
ROOT = Path('/dev/shm/openplan-pr330-final-source-preview-20261016')
HEAD = '607ee0895a79457181eda1d2ebbda1de4f2a4d40'
TREE = 'bed283ab0c937ead65378a2e9d26c177ceee6938'
OLD_HEAD = 'f0cbeddff5ae3fc37e0dd8b91c02601429d977a6'
OLD_TREE = 'a13c491da3ad3ba5b237ca5fa8802b236c4ef27b'


def require(value, reason):
    if not value:
        raise ValueError(reason)


def sha(path):
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1048576), b''):
            h.update(block)
    return h.hexdigest()


def read(name):
    return json.loads((TEMPLATES/name).read_text())


def reject(call, reason):
    try:
        call()
    except ValueError as error:
        require(str(error) == reason, 'unexpected-refusal-code')
        return
    raise ValueError('missing-refusal:'+reason)


def policy(text):
    values = {}
    exec(compile(text, '<sealed-policy-stand-in>', 'exec'), values)
    return values


def policy_consumer(values):
    plan, envs, kong, app = (read(n) for n in
        ['plan-private.json', 'envs-private.json', 'kong-private.json', 'app-env-private.json'])
    optional = read('configured-source-private.json')['values']
    values['target_name'](plan['target'])
    reject(lambda: values['target_name']('openplan_pr330_preview_'+'a'*24), 'target:valid')
    reject(lambda: values['target_name']('openplan_pr330_final_'+'a'*23), 'target:valid')
    values['configuration'](plan, envs, kong, app, optional)
    for key, value, failure in [
        ('OPENPLAN_COMMIT_SHA', OLD_HEAD, 'configuration:appHead'),
        ('NEXT_PUBLIC_APP_URL', 'http://127.74.19.13:3587', 'configuration:webOrigin'),
        ('NEXT_PUBLIC_SUPABASE_URL', 'http://127.74.19.13:29952', 'configuration:appOrigin')]:
        changed = {**app, key: value}
        reject(lambda: values['configuration'](plan, envs, kong, changed, optional), failure)
    # The actual environment strings stay private. Alter the URI path only.
    changed = copy.deepcopy(envs)
    changed['rest']['PGRST_DB_URI'] = changed['rest']['PGRST_DB_URI'].replace(plan['target'], 'openplan_pr330_preview_'+'a'*24)
    reject(lambda: values['configuration'](plan, changed, kong, app, optional), 'configuration:endpoints')
    command = ['docker', 'exec', '-i', values['DB_ID'], 'pg_restore', '-U', 'supabase_admin',
               '-d', plan['target'], '--jobs=1', '--exit-on-error', '--single-transaction']
    values['safe_parent_command'](command, plan['target'])
    changed = command.copy(); changed[8] = 'openplan_pr330_preview_'+'a'*24
    reject(lambda: values['safe_parent_command'](changed, plan['target']), 'command:allowed')


def app_predicates(text):
    """Run the actual two Git-identity predicates with stand-in command output."""
    tree = ast.parse(text)
    app_head = next(n.value.value for n in tree.body if isinstance(n, ast.Assign) and
        any(isinstance(t, ast.Name) and t.id == 'APP_HEAD' for t in n.targets))
    function = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'app_check')
    statements = function.body[2:5]
    require(isinstance(statements[0], ast.Assign) and len(statements) == 3, 'app-predicate-shape')
    for actual_head, actual_tree, refusal in [(HEAD, TREE, None), (OLD_HEAD, TREE, 'app-head'),
                                              (HEAD, OLD_TREE, 'app-tree')]:
        values = {'APP_HEAD': app_head, 'CANDIDATE': Path('/stand-in'), 'require': require,
            'command': lambda argv: (actual_tree if argv[-1] == 'HEAD:openplan' else actual_head).encode()}
        code = compile(ast.Module(body=statements, type_ignores=[]), '<actual-app-predicates>', 'exec')
        call = lambda: exec(code, values)
        if refusal:
            reject(call, refusal)
        else:
            call()


def upgrade_consumer(text):
    tree = ast.parse(text)
    nodes = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in {'literal', 'upgrade_sql'}]
    require(len(nodes) == 2, 'upgrade-function-census')
    values = {'read': read, 'OUT': TEMPLATES, 'sha': sha,
        'TARGET': read('plan-private.json')['target'],
        'MIG_SHA': 'b129f80e37aa9be71069683acd42df3fb6fdb94078ed0458f20b6e9c5155a41b',
        'FUNCTION': 'public.commit_project_portfolio_import_v2(uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb)',
        'p': type('Pure', (), {'exact': policy((TEMPLATES/'policy.py').read_text())['exact']})}
    # TARGET is read from the exact controller, rather than the test plan.
    values['TARGET'] = next(n.value.value for n in tree.body if isinstance(n, ast.Assign) and
        any(isinstance(t, ast.Name) and t.id == 'TARGET' for t in n.targets))
    exec(compile(ast.Module(body=nodes, type_ignores=[]), '<actual-upgrade-consumer>', 'exec'), values)
    statement = values['upgrade_sql']()
    require("current_database()<>'"+read('plan-private.json')['target']+"'" in statement, 'upgrade-target-binding')
    require("<>419" in statement and "<>420" in statement and "20261017000017" in statement,
            'upgrade-history-binding')
    return hashlib.sha256(statement.encode()).hexdigest()


def capacity_consumer(text):
    values = {'__name__': 'pure_capacity_stand_in'}
    exec(compile(text, '<sealed-capacity-stand-in>', 'exec'), values)
    source = read('source-files.json')
    require(values['SOURCE_BYTES'] == source['trackedBytes'], 'capacity-source-bytes')
    high = 100*1024**3
    budget = values['capacity_check'](high, high, high)
    raw = source['trackedBytes']+3*1024**3+512*1024**2
    require(budget['durableRequired'] == raw+raw//100+256*1024**2, 'capacity-source-reservation')
    reject(lambda: values['capacity_check'](10*1024**3-1, high, high), 'original-headroom-floor')
    reject(lambda: values['capacity_check'](high, 8*1024**3-1, high), 'original-headroom-floor')
    reject(lambda: values['capacity_check'](high, high, budget['durableRequired']-1), 'durable-archive-budget')
    return budget


def mutation(name, text, consumer, before, after, failure):
    baseline = hashlib.sha256(text.encode()).hexdigest()
    consumer(text)
    consumer(text+'\n# Harmless preparation note.\n')
    require(before in text, 'mutation-anchor')
    specimen = text.replace(before, after, 1)
    try:
        reject(lambda: consumer(specimen), failure)
    finally:
        # Only the in-memory specimen changes. Both actual copies stay exact.
        require(hashlib.sha256(text.encode()).hexdigest() == baseline, 'mutation-restoration')
    return {'subject': name, 'sha256': baseline, 'harmless': 'SURVIVED', 'fault': failure,
            'faultDetected': True, 'restored': True, 'scope': 'pure consumer, no native CLI'}


def main():
    os.umask(0o077)
    # Mechanical controls cannot launch a native child or contact an endpoint.
    def audit(event, arguments):
        if event in {'subprocess.Popen', 'os.system', 'os.exec', 'socket.connect', 'socket.bind'}:
            raise ValueError('forbidden-control-effect')
    sys.addaudithook(audit)
    address_limit = resource.getrlimit(resource.RLIMIT_AS)[0]
    require(0 < address_limit <= 1024**3, 'control-memory-bound')
    sys.audit('openplan.harmless-preparation-note')
    reject(lambda: sys.audit('subprocess.Popen', None, None, None, None), 'forbidden-control-effect')
    require(not ROOT.exists() and not ROOT.is_symlink(), 'working-root-absent')
    require(not (DURABLE/'admission.json').exists() and not (DURABLE/'journal').exists(), 'operation-empty')
    require(not any((DURABLE/'execution').iterdir()), 'execution-empty')
    packet = json.loads((DURABLE/'packet.json').read_text())
    require(packet['head'] == HEAD and packet['appTree'] == TREE and packet['executionBlocked'], 'packet-source')
    require((HERE/'packet.json').read_bytes() == (DURABLE/'packet.json').read_bytes(), 'public-private-packet')
    for name, expected in packet['sealed'].items():
        path = TEMPLATES/name
        require(path.is_file() and not path.is_symlink() and sha(path) == expected['sha256'] and
                path.stat().st_mode & 0o777 == expected['mode'], 'runtime-input-seal')
    edges = 0
    for name in ['private-bindings.json', 'template-binding.json', 'binding-private.json']:
        mapping = read(name)
        if name == 'binding-private.json':
            require(all(mapping[k] == HEAD for k in ['appHead', 'helperHead', 'producer']), 'binding-source')
            mapping = mapping['files']
        for target, expected in mapping.items():
            require(sha(TEMPLATES/target) == expected, 'internal-hash-edge'); edges += 1
    source = read('source-files.json')
    require(source['head'] == HEAD and source['appTree'] == TREE and source['fileCount'] == len(source['files'])
        and source['trackedBytes'] == sum(v['bytes'] for v in source['files'].values()), 'source-inventory')
    require(len(read('migrations.json')) == 420 and all(source['files'][n]['sha256'] == h
        for n, h in read('migrations.json').items()), 'migrations')
    for path in [DURABLE, *DURABLE.rglob('*')]:
        require(not path.is_symlink() and path.stat().st_mode & 0o777 == (0o700 if path.is_dir() else 0o600), 'private-mode')
    text = (TEMPLATES/'policy.py').read_text()
    controls = [mutation('policy-target-prefix', text, lambda s: policy_consumer(policy(s)),
        "r'openplan_pr330_final_[0-9a-f]{24}'", "r'openplan_pr330_preview_[0-9a-f]{24}'", 'target:valid')]
    controls.append(mutation('policy-source-head', text, lambda s: policy_consumer(policy(s)),
        'appHead=HEAD,gtfs=', "appHead=app['OPENPLAN_COMMIT_SHA'],gtfs=", 'missing-refusal:configuration:appHead'))
    app_text = (TEMPLATES/'app_binding_v1.py').read_text()
    controls.append(mutation('app-head-predicate', app_text, app_predicates,
        'require(head == APP_HEAD,', 'require(True,', 'missing-refusal:app-head'))
    controls.append(mutation('app-tree-predicate', app_text, app_predicates,
        "== '"+TREE+"', 'app-tree')", "!= 'deliberately-absent', 'app-tree')", 'missing-refusal:app-tree'))
    helper_text = (TEMPLATES/'helper.py').read_text()
    for name in ['helper.py', 'policy.py']:
        require(sha(TEMPLATES/name) in app_text, 'inline-app-helper-seal')
    require(sha(TEMPLATES/'observer_transport.py') in helper_text, 'inline-helper-transport-seal')
    require(sha(TEMPLATES/'observer.py') in (TEMPLATES/'observer_transport.py').read_text(), 'inline-observer-seal')
    require(sha(TEMPLATES/'app_binding_v1.py') in (TEMPLATES/'attest_start_v1.py').read_text(), 'inline-attestor-seal')
    controls.append(mutation('upgrade-target-consumer', helper_text, upgrade_consumer,
        "TARGET = '"+packet['targetProposal']+"'", "TARGET = 'openplan_pr330_preview_"+'a'*24+"'", 'upgrade-target-binding'))
    memory_text = (TEMPLATES/'memory_storage.py').read_text()
    controls.append(mutation('capacity-final-source-bytes', memory_text, capacity_consumer,
        'SOURCE_BYTES = '+str(source['trackedBytes']), 'SOURCE_BYTES = 528310488', 'capacity-source-bytes'))
    sys.path.insert(0, str(TEMPLATES))
    import memory_storage as memory
    import storage_stage as storage
    try:
        storage.admission()
    except FileNotFoundError as error:
        require(Path(error.filename) == DURABLE/'admission.json', 'admission-refusal-path')
    else:
        raise ValueError('missing-admission-refusal')
    require(memory.SOURCE_BYTES == source['trackedBytes'] and memory.HEAD == HEAD and memory.TREE == TREE, 'memory-source-binding')
    high = 100*1024**3
    budget = memory.capacity_check(high, high, high)
    require(budget['durableRequired'] == (source['trackedBytes']+3*1024**3+512*1024**2)*101//100+256*1024**2,
            'source-capacity-consumer')
    reject(lambda: memory.capacity_check(10*1024**3-1, high, high), 'original-headroom-floor')
    reject(lambda: memory.capacity_check(high, high, budget['durableRequired']-1), 'durable-archive-budget')
    # Bind the protected source/config references without querying their databases.
    pure = policy((TEMPLATES/'policy.py').read_text())
    anchor = read('source-binding-private.json')
    pure['source_fingerprint'](anchor, anchor['snapshot'])
    configured = read('configured-source-private.json')
    config_path = Path(pure['CONFIG_SOURCE'])
    require(config_path.is_file() and not config_path.is_symlink() and config_path.stat().st_mode & 0o077 == 0,
            'configured-source-file')
    pure['configured_source'](configured, config_path.read_bytes(), read('app-env-private.json'))
    referenced = read('input-bindings-private.json')
    require(all(sha(Path(n)) == h for n, h in referenced.items()), 'retained-input-reference')
    # Compare private credentials only in memory, then publish equality booleans.
    prior = Path('/home/nathaniel/.local/state/openplan/pr330-memory-preview-20261015-r2/templates')
    oldapp = json.loads((prior/'app-env-private.json').read_text()); app = read('app-env-private.json')
    changed_app_keys = {'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_APP_URL', 'OPENPLAN_COMMIT_SHA'}
    require(all(app[k] == v for k, v in oldapp.items() if k not in changed_app_keys), 'unchanged-app-values')
    oldenvs = json.loads((prior/'envs-private.json').read_text()); envs = read('envs-private.json')
    changed_env_keys = {'PGRST_DB_URI', 'GOTRUE_DB_DATABASE_URL', 'GOTRUE_SITE_URL', 'GOTRUE_URI_ALLOW_LIST',
                        'API_EXTERNAL_URL', 'GOTRUE_JWT_ISSUER', 'DATABASE_URL'}
    require(all(envs[kind][k] == v for kind, env in oldenvs.items() for k, v in env.items()
                if k not in changed_env_keys), 'unchanged-helper-values')
    # Read normal-user availability. No reservation changes or cleanup occur.
    disk = os.statvfs(DURABLE); tmpfs = os.statvfs('/dev/shm')
    available = int(next(x.split()[1] for x in Path('/proc/meminfo').read_text().splitlines()
                         if x.startswith('MemAvailable:')))*1024
    capacity = {'memAvailable': available, 'normalUserDiskAvailable': disk.f_bavail*disk.f_frsize,
        'tmpfsAvailable': tmpfs.f_bavail*tmpfs.f_frsize, 'durableRequired': budget['durableRequired'],
        'memoryRequiredBeforeAllocation': 10*1024**3+512*1024**2+2*1024**3+source['trackedBytes'],
        'freshParentAdmissionRequired': True, 'previewAdmitted': False}
    try:
        memory.capacity_check(available, capacity['tmpfsAvailable'], capacity['normalUserDiskAvailable'])
        capacity['observation'] = 'floors met at this read only'
    except ValueError as error:
        capacity['observation'] = str(error)
    result = {'preparationOnly': True, 'runtimeSeals': len(packet['sealed']), 'internalHashEdges': edges,
        'controls': controls, 'sourceFiles': source['fileCount'], 'sourceBytes': source['trackedBytes'],
        'capacity': capacity, 'nativeCalls': 0, 'operatingStages': 0,
        'additionalInlineHashEdges': 5, 'addressSpaceLimitBytes': address_limit,
        'effectFenceHarmlessSurvived': True, 'effectFenceNativeEventRefused': True,
        'protectedSourceAnchorMatched': True, 'configuredSourceBytesMatched': True,
        'retainedInputReferencesMatched': len(referenced), 'unchangedPrivateValuesMatched': True,
        'workingRootAbsent': True, 'admissionAbsent': True, 'journalAbsent': True, 'executionEmpty': True,
        'realAdmissionReaderRefusedMissingFile': True, 'parentShellEntrypointExecuted': False,
        'maximumResidentKiB': resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
        'blindCategories': ['native database and Docker state', 'source checkout and dependency installation',
            'actual build, namespace, manager and resource behavior', 'listener and HTTP readiness',
            'browser, artifact usability and missing-column transport', 'hosted, practitioner and release acceptance']}
    for destination in [DURABLE/'records/controls.json', HERE/'controls.json']:
        with destination.open('x') as stream:
            json.dump(result, stream, indent=2); stream.write('\n')
    print(json.dumps({k: result[k] for k in ['preparationOnly', 'runtimeSeals', 'internalHashEdges',
        'sourceFiles', 'sourceBytes', 'nativeCalls', 'operatingStages', 'maximumResidentKiB']}))


if __name__ == '__main__':
    try:
        main()
    except BaseException as error:
        # Never print an input object or raw exception containing private values.
        print(json.dumps({'preparationOnly': True, 'failedType': type(error).__name__}))
        raise SystemExit(1)
