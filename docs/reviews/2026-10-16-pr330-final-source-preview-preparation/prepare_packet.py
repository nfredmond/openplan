"""Prepare one successor of reviewed R2. Never call an operating controller."""
import ast
import difflib
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
OLD_PUBLIC = Path('/home/nathaniel/.t3/worktrees/openplan/t3-e33fc359/docs/reviews/2026-10-15-pr330-memory-preview-final-binding-r2')
OLD = Path('/home/nathaniel/.local/state/openplan/pr330-memory-preview-20261015-r2')
DURABLE = Path('/home/nathaniel/.local/state/openplan/pr330-final-source-preview-20261016')
ROOT = '/dev/shm/openplan-pr330-final-source-preview-20261016'
HEAD = '607ee0895a79457181eda1d2ebbda1de4f2a4d40'
TREE = 'bed283ab0c937ead65378a2e9d26c177ceee6938'


def require(value, reason):
    if not value:
        raise ValueError(reason)


def sha(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(1048576), b''):
            h.update(block)
    return h.hexdigest()


def put(path, data):
    with path.open('xb') as stream:
        stream.write(data.encode() if isinstance(data, str) else data)
    path.chmod(0o600)


def encode(value):
    return json.dumps(value, indent=2)+'\n'


def inventory(old):
    """Hash commit blobs directly, without staging or following tracked links."""
    rows = subprocess.check_output(['git', 'ls-tree', '-r', '-z', HEAD], cwd=REPO).split(b'\0')
    cached = {v['gitBlob']: v for v in old['files'].values()}
    entries = {}
    process = subprocess.Popen(['git', 'cat-file', '--batch'], cwd=REPO,
                               stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    try:
        for row in filter(None, rows):
            metadata, rawname = row.split(b'\t', 1)
            mode, kind, oid = metadata.decode().split()
            require(kind == 'blob' and mode in {'100644', '100755', '120000'}, 'tracked-kind')
            name = rawname.decode()
            if oid in cached:
                item = {**cached[oid], 'gitMode': mode}
            else:
                process.stdin.write((oid+'\n').encode()); process.stdin.flush()
                returned, blobkind, length = process.stdout.readline().decode().split()
                require(returned == oid and blobkind == 'blob', 'blob-response')
                remaining = int(length); h = hashlib.sha256(); link = b''
                while remaining:
                    block = process.stdout.read(min(remaining, 1048576))
                    require(bool(block), 'blob-short-read')
                    h.update(block); remaining -= len(block)
                    if mode == '120000':
                        link += block
                require(process.stdout.read(1) == b'\n', 'blob-delimiter')
                item = {'gitMode': mode, 'bytes': int(length), 'sha256': h.hexdigest(), 'gitBlob': oid}
                if mode == '120000':
                    item['target'] = link.decode()
            entries[name] = item
        process.stdin.close()
        require(process.wait() == 0, 'blob-exit')
    finally:
        if process.poll() is None:
            process.terminate(); process.wait()
    return {'head': HEAD, 'appTree': TREE, 'files': entries,
            'trackedBytes': sum(x['bytes'] for x in entries.values()), 'fileCount': len(entries)}


def main():
    os.umask(0o077)
    require(subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=REPO).decode().strip() == HEAD, 'source-head')
    require(subprocess.check_output(['git', 'rev-parse', 'HEAD:openplan'], cwd=REPO).decode().strip() == TREE, 'source-app-tree')
    require(not Path(ROOT).exists() and not Path(ROOT).is_symlink(), 'working-root-absent')
    require(not any((DURABLE/'templates').iterdir()), 'prepare-once')
    packet = json.loads((OLD_PUBLIC/'packet.json').read_text())
    originals = {}
    for name, expected in packet['sealed'].items():
        path = OLD/'templates'/name
        require(path.is_file() and not path.is_symlink() and
                path.stat().st_mode & 0o777 == expected['mode'] and sha(path) == expected['sha256'], 'reviewed-input-seal')
        originals[name] = path.read_bytes()
    source = inventory(json.loads(originals['source-files.json']))
    target = 'openplan_pr330_final_'+secrets.token_hex(12)
    names = {kind: 'openplan-pr330-final-20261016-'+kind for kind in packet['names']}
    replacements = [(packet['head'], HEAD), (packet['appTree'], TREE),
        (packet['root'], ROOT), (str(OLD), str(DURABLE)),
        (packet['targetProposal'], target), ('openplan_pr330_preview_', 'openplan_pr330_final_'),
        ('127.74.19.13', '127.74.19.14'), ('29952', '29953'), ('3587', '3588'),
        ('openplan-pr330-memory-f0cbeddff-r2-', 'openplan-pr330-final-607ee0895-'),
        ('openplan-pr330-memory-r2-preserved-web-observer', 'openplan-pr330-final-preserved-web-observer'),
        ('pr330-memory-preview-20261015-r2', 'pr330-final-source-preview-20261016'),
        ('/home/nathaniel/.t3/worktrees/openplan/t3-d8a9134b', str(REPO))]
    replacements += [(packet['names'][kind], names[kind]) for kind in names]

    def rebound(text):
        for old, new in replacements:
            text = text.replace(old, new)
        return text

    generated = {'operation-files.sha256', 'binding-private.json', 'private-bindings.json',
                 'template-binding.json', 'source-files.json'}
    rebound_names = {'plan-private.json', 'acl-private.json', 'envs-private.json', 'app-env-private.json',
        'app-v1.env', 'kong-private.json', 'helper.py', 'policy.py', 'app_binding_v1.py',
        'attest_start_v1.py', 'observer.py', 'observer_transport.py', 'run_stage.sh',
        'journal.py', 'memory_storage.py', 'storage_stage.py'}
    for name, data in originals.items():
        if name not in generated:
            put(DURABLE/'templates'/name, rebound(data.decode()) if name in rebound_names else data)
    templates = DURABLE/'templates'

    def rewrite(name, value):
        (templates/name).write_text(value)

    rewrite('source-files.json', encode(source))
    memory = (templates/'memory_storage.py').read_text().replace('SOURCE_BYTES = 528310488', 'SOURCE_BYTES = '+str(source['trackedBytes']))
    rewrite('memory_storage.py', memory)
    # This successor protects the consumed f0 DB and small immutable receipts too.
    protected = json.loads(originals['protected-databases.json'])
    protected.append(packet['targetProposal'])
    rewrite('protected-databases.json', encode(sorted(set(protected))))
    preservation = json.loads(originals['preservation-files.json'])
    protected_paths = [OLD/'templates'/n for n in packet['sealed']]
    protected_paths += [OLD/'packet.json', OLD/'runtime-inputs.sha256', OLD/'parent_recipe.sh']
    protected_paths += [OLD/'receipts'/n for n in ['service-receipts-private.json', 'target-identity.json',
        'runtime-start-attestation.json', 'post-journey-result.json']]
    protected_paths += [OLD/'build-record/archive-ready.json']
    for path in protected_paths:
        preservation[str(path)] = {'mode': path.stat().st_mode & 0o777, 'sha256': sha(path)}
    rewrite('preservation-files.json', encode(preservation))
    # Resolve internal hash edges in their existing dependency order.
    observer = sha(templates/'observer.py')
    transport = (templates/'observer_transport.py').read_text().replace(
        hashlib.sha256(originals['observer.py']).hexdigest(), observer)
    rewrite('observer_transport.py', transport)
    helper = (templates/'helper.py').read_text().replace(
        hashlib.sha256(originals['observer_transport.py']).hexdigest(), sha(templates/'observer_transport.py'))
    rewrite('helper.py', helper)
    app = (templates/'app_binding_v1.py').read_text()
    for name in ['helper.py', 'policy.py']:
        app = app.replace(hashlib.sha256(originals[name]).hexdigest(), sha(templates/name))
    rewrite('app_binding_v1.py', app)
    attestor = (templates/'attest_start_v1.py').read_text().replace(
        hashlib.sha256(originals['app_binding_v1.py']).hexdigest(), sha(templates/'app_binding_v1.py'))
    rewrite('attest_start_v1.py', attestor)
    binding = json.loads(originals['binding-private.json'])
    for key in ['appHead', 'helperHead', 'producer']:
        binding[key] = HEAD
    binding['files'] = {name: sha(templates/name) for name in binding['files']}
    rewrite('binding-private.json', encode(binding))
    private = json.loads(originals['private-bindings.json'])
    rewrite('private-bindings.json', encode({name: sha(templates/name) for name in private}))
    rewrite('template-binding.json', encode({name: sha(templates/name) for name in ['helper.py', 'policy.py']}))
    # All private scripts are data files and run through an explicit interpreter.
    # run_stage.sh therefore needs no executable bit.
    sealed = {p.name: {'sha256': sha(p), 'mode': p.stat().st_mode & 0o777} for p in sorted(templates.iterdir())}
    put(templates/'operation-files.sha256', ''.join(v['sha256']+'  '+ROOT+'/'+n+'\n' for n, v in sealed.items()))
    sealed['operation-files.sha256'] = {'sha256': sha(templates/'operation-files.sha256'), 'mode': 0o600}
    migrations = json.loads(originals['migrations.json'])
    require(len(migrations) == 420 and all(source['files'][n]['sha256'] == h for n, h in migrations.items()), 'migrations-420')
    dump = Path('/home/nathaniel/.local/state/openplan/gtfs-managed-ingestion-proof-20261009/project-geography-preview-final-20261015/source-private.dump')
    require(dump.is_file() and not dump.is_symlink() and dump.stat().st_size == 16232305 and
        sha(dump) == '181caa01d5ebe66b50da9dcba1242b225e75cfdc8bd0fe03e3c4a9ae86e4d398', 'retained-dump-bytes')
    anchor = json.loads(originals['source-binding-private.json'])
    require(anchor['sha256'] == '82fda3004c8dd5d3f1e26eb179e11d1da159eb79a33253a636de37ef68213547', 'source-anchor')
    source_check = subprocess.check_output(['git', 'diff', '--name-only', packet['head'], HEAD, '--', 'openplan'], cwd=REPO).decode().splitlines()
    result = {'head': HEAD, 'appTree': TREE, 'targetProposal': target, 'targetAllocated': False,
        'root': ROOT, 'durable': str(DURABLE), 'api': 'http://127.74.19.14:29953', 'web': 'http://127.74.19.14:3588',
        'names': names, 'sealed': sealed, 'migrationFiles': migrations, 'sourceFiles': source['fileCount'],
        'sourceBytes': source['trackedBytes'], 'sourceInventorySHA256': sha(templates/'source-files.json'),
        'operatingStages': 0, 'candidateCreated': False, 'executionBlocked': True,
        'bindingState': 'final source bound; new independent review and fresh parent capacity admission required',
        'reviewedR2PacketSHA256': sha(OLD_PUBLIC/'packet.json'), 'priorR2PrivateInputsMatched': len(originals),
        'appPathsChangedSinceR2': source_check}
    put(DURABLE/'packet.json', encode(result)); put(HERE/'packet.json', encode(result))
    put(DURABLE/'runtime-inputs.sha256', ''.join(v['sha256']+'  '+str(templates/n)+'\n' for n, v in sealed.items()))
    recipe = rebound((OLD_PUBLIC/'parent_recipe.sh.in').read_text())
    recipe = recipe.replace('__PACKET_SHA__', sha(DURABLE/'packet.json')).replace('__PRIVATE_LIST_SHA__', sha(DURABLE/'runtime-inputs.sha256'))
    put(DURABLE/'parent_recipe.sh', recipe); put(HERE/'parent_recipe.sh', recipe)
    provenance = {'baselinePublic': str(OLD_PUBLIC), 'baselinePrivate': str(OLD),
        'baselinePacketSHA256': sha(OLD_PUBLIC/'packet.json'), 'copiedSealedNames': sorted(originals),
        'unmodifiedInputs': [n for n in originals if n in sealed and sha(templates/n) == hashlib.sha256(originals[n]).hexdigest()],
        'protectedF0Files': len(protected_paths), 'dumpBytes': dump.stat().st_size, 'dumpSHA256': sha(dump),
        'sourceAnchorSHA256': anchor['sha256'], 'rawIncidentHistoryRead': False, 'nativeCalls': 0}
    put(DURABLE/'records/input-provenance.json', encode(provenance)); put(HERE/'input-provenance.json', encode(provenance))
    (HERE/'templates').mkdir()
    for name in sorted(rebound_names | {'source_binding.py'}):
        if name.endswith('.py') or name.endswith('.sh'):
            text = (templates/name).read_text()
            ast.parse(text) if name.endswith('.py') else None
            put(HERE/'templates'/name, text)
            put(HERE/(name+'.patch'), ''.join(difflib.unified_diff(originals[name].decode().splitlines(True),
                text.splitlines(True), fromfile='reviewed-r2/'+name, tofile='final-source/'+name, n=0)))
    print(json.dumps({'preparedOnly': True, 'runtimeFiles': len(sealed), 'sourceFiles': source['fileCount'],
                      'sourceBytes': source['trackedBytes'], 'migrations': len(migrations), 'operatingStages': 0}))


if __name__ == '__main__':
    try:
        main()
    except BaseException as error:
        # Private input values never enter diagnostics, including validation errors.
        print(json.dumps({'preparedOnly': True, 'failedType': type(error).__name__}))
        raise SystemExit(1)
