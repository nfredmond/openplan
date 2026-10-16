"""Read cached image-save streams; retain only allowlisted static source bytes.

No extraction, container operations, downloads, SQL, or runtime config reads.
The caller moves this process into its own capped cgroup before invoking main.
"""
import argparse
import fcntl
import gzip
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import subprocess
import tarfile

ROOT = Path('/home/nathaniel/.local/state/openplan/pr330-418-official-static-source-completion-20261016')
LOCK = Path('/home/nathaniel/.local/state/openplan/compiler-repair-checks-20261015.lock')
CGROUP = Path('/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/app.slice/app-t3code.slice/app-t3code-agents.slice/app-t3code-agents-5c20cce6687d.slice/openplan-official-static-20261016')
MAX_FILE = 8 * 1024 * 1024
MAX_TOTAL = 128 * 1024 * 1024


def digest(data):
    return hashlib.sha256(data).hexdigest()


def normalized(name):
    p = PurePosixPath(name)
    if p.is_absolute() or '..' in p.parts:
        raise ValueError('unsafe archive path')
    return str(p)


def selected(kind, path):
    if kind == 'pg':
        return (path.startswith('docker-entrypoint-initdb.d/') or
                path in {'usr/local/bin/docker-entrypoint.sh', 'usr/local/bin/docker-entrypoint',
                         'etc/postgresql.schema.sql', 'etc/migrations'} or
                (path.startswith(('etc/postgresql/', 'etc/postgresql-custom/')) and
                 (path.endswith(('.conf', '.sample', '.sql', '.sh')) or path.endswith('/pg_ident.conf'))))
    if kind == 'auth':
        return (path.startswith(('usr/local/etc/auth/', 'usr/local/etc/gotrue/', 'auth/migrations/')) and
                path.endswith(('.sql', '.go', '.sh', '.md', '.json'))) or path in {'usr/local/bin/migrate', 'usr/local/bin/migrate.sh'}
    if kind == 'storage':
        return (path.startswith(('app/migrations/', 'app/dist/internal/database/migrations/',
                                 'app/dist/start/', 'app/node_modules/postgres-migrations/')) and
                path.endswith(('.sql', '.js', '.json', '.map', '.md', '.ts'))) or path in {
                    'app/package.json', 'app/pnpm-lock.yaml', 'app/dist/config.js', 'app/dist/config.js.map',
                    'app/dist/internal/database/pool.js', 'app/dist/internal/database/pool.js.map',
                    'app/dist/scripts/migrate-call.js','app/dist/scripts/migrate-call.js.map',
                    'usr/local/bin/docker-entrypoint.sh'}
    raise ValueError('unknown source kind')


def interesting(path):
    return any(s in path.lower() for s in ('entrypoint', 'migration', 'postgresql', 'gotrue', '/auth', 'migrate', 'storage'))


class HashedReader:
    def __init__(self, stream):
        self.stream = stream
        self.hash = hashlib.sha256()
        self.size = 0

    def read(self, size=-1):
        data = self.stream.read(size)
        self.hash.update(data)
        self.size += len(data)
        return data


class PrefixReader:
    def __init__(self, prefix, stream):
        self.prefix, self.stream = prefix, stream

    def read(self, size=-1):
        if size < 0:
            result, self.prefix = self.prefix + self.stream.read(), b''
            return result
        result, self.prefix = self.prefix[:size], self.prefix[size:]
        return result + self.stream.read(size-len(result))


def parse_layer(stream, kind):
    nodes, whiteouts, sightings = {}, [], []
    count = total = 0
    with tarfile.open(fileobj=stream, mode='r|*') as archive:
        for item in archive:
            count += 1
            if count > 500000:
                raise ValueError('layer member bound')
            path = normalized(item.name)
            if PurePosixPath(path).name.startswith('.wh.'):
                whiteouts.append(path)
                continue
            if (interesting(path) and (item.issym() or selected(kind, path) or item.isdir())) or path.startswith('var/lib/postgresql/data/') or path in ('usr/local/bin/auth','usr/local/bin/gotrue'):
                sightings.append({'path':path, 'type':item.type.decode('ascii'), 'mode':item.mode,
                                  'bytes':item.size, 'link':item.linkname if item.issym() or item.islnk() else None})
            # Keep metadata for every member: an unselected regular file may
            # replace an ancestor of a selected source directory in a later layer.
            node = {'type':item.type.decode('ascii'), 'mode':item.mode, 'link':item.linkname,
                    'bytes':item.size}
            if item.isfile() and selected(kind, path):
                if item.size > MAX_FILE:
                    raise ValueError('source file bound: '+path)
                node['data'] = archive.extractfile(item).read()
                total += len(node['data'])
                if total > MAX_TOTAL:
                    raise ValueError('layer source byte bound')
            nodes[path] = node
    return {'nodes':nodes, 'whiteouts':whiteouts, 'sightings':sightings, 'members':count}


def apply_layer(state, layer):
    # Whiteouts affect lower layers, never entries introduced by this layer.
    for path in layer['whiteouts']:
        parent, name = str(PurePosixPath(path).parent), PurePosixPath(path).name
        if name == '.wh..wh..opq':
            prefix = '' if parent == '.' else parent+'/'
            for key in list(state):
                if key.startswith(prefix) and key != parent:
                    del state[key]
        else:
            victim = str(PurePosixPath(parent)/name[4:])
            for key in list(state):
                if key == victim or key.startswith(victim+'/'):
                    del state[key]
    for path, node in layer['nodes'].items():
        if node['type'] != '5':
            for key in list(state):
                if key.startswith(path+'/'):
                    del state[key]
        state[path] = node


def resolve(state, path):
    path = normalized(path.lstrip('/'))
    chain = []
    for _ in range(40):
        parts = PurePosixPath(path).parts
        for index in range(1, len(parts)+1):
            prefix = '/'.join(parts[:index])
            node = state.get(prefix)
            if node and node['type'] in ('1', '2'):
                target = node['link']
                base = '' if target.startswith('/') or node['type'] == '1' else '/'.join(parts[:index-1])
                raw = '/'.join(filter(None, (base, target.lstrip('/'), '/'.join(parts[index:]))))
                clean = []
                for part in raw.split('/'):
                    if part == '..':
                        if not clean:
                            raise ValueError('link escapes image root')
                        clean.pop()
                    elif part not in ('', '.'):
                        clean.append(part)
                chain.append({'path':prefix, 'target':target, 'mode':node['mode'], 'type':node['type']})
                path = '/'.join(clean)
                break
        else:
            return {'requested':path if not chain else chain[0]['path'], 'resolved':path,
                    'chain':chain, 'exists':path in state}
    raise ValueError('image symlink cycle')


def private_json(path, value):
    with open(path, 'x', opener=lambda p,f:os.open(p,f,0o600)) as handle:
        json.dump(value, handle, indent=2, sort_keys=True)
        handle.write('\n')
        handle.flush()
        os.fsync(handle.fileno())


def capture(kind, image, out):
    out.mkdir(mode=0o700)
    metadata = json.loads(subprocess.check_output(['docker','image','inspect',image,'--format',
        '{"id":{{json .Id}},"tags":{{json .RepoTags}},"digests":{{json .RepoDigests}},"entrypoint":{{json (index .Config "Entrypoint")}},"command":{{json (index .Config "Cmd")}},"architecture":{{json .Architecture}},"layers":{{json .RootFS.Layers}}}']))
    if metadata['id'] != image:
        raise ValueError('image ID mismatch')
    private_json(out/'image.json', metadata)
    child = subprocess.Popen(['docker','image','save',image], stdout=subprocess.PIPE,
                             stderr=(out/'save.stderr').open('xb'))
    layers, configs, manifests, raw_hashes, descriptors = {}, {}, None, {}, {}
    total_sources = 0
    try:
        with tarfile.open(fileobj=child.stdout, mode='r|') as archive:
            for item in archive:
                path = normalized(item.name)
                if not item.isfile():
                    continue
                reader = HashedReader(archive.extractfile(item))
                prefix = reader.read(min(512, item.size))
                is_blob = path.startswith('blobs/sha256/')
                if path.endswith('/layer.tar') or (is_blob and not prefix.lstrip().startswith(b'{')):
                    layer_stream = PrefixReader(prefix, reader)
                    if prefix.startswith(b'\x1f\x8b'):
                        layer_stream = gzip.GzipFile(fileobj=layer_stream, mode='rb')
                    uncompressed = HashedReader(layer_stream)
                    layer = parse_layer(uncompressed, kind)
                    while uncompressed.read(1024*1024):
                        pass
                    layer['diffId'] = 'sha256:'+uncompressed.hash.hexdigest()
                    total_sources += sum(len(n.get('data', b'')) for n in layer['nodes'].values())
                    if total_sources > MAX_TOTAL:
                        raise ValueError('archive source byte bound')
                    layers[path] = layer
                elif path == 'manifest.json' or is_blob or path.endswith('.json'):
                    if item.size > 4*1024*1024:
                        raise ValueError('JSON metadata bound')
                    obj = json.loads(prefix + reader.read())
                    if path == 'manifest.json':
                        manifests = obj
                    elif isinstance(obj, dict) and obj.get('schemaVersion') == 2:
                        descriptors[path] = {k:v for k,v in obj.items() if k in ('schemaVersion','mediaType','config','layers','manifests')}
                    elif isinstance(obj, dict) and 'rootfs' in obj:
                        # No history, credentials, arbitrary labels, or raw image config retained.
                        cfg = obj.get('config', {})
                        configs[path] = {'diffIds':obj['rootfs']['diff_ids'],
                            'defaults':{k:v for k,v in (line.split('=',1) for line in cfg.get('Env',[]) if '=' in line)
                                        if k in ('PGDATA','PG_MAJOR','PG_VERSION','PATH')},
                            'labels':{k:v for k,v in (cfg.get('Labels') or {}).items()
                                      if k in ('org.opencontainers.image.source','org.opencontainers.image.revision','org.opencontainers.image.version')}}
                while reader.read(1024*1024):
                    pass
                if reader.size != item.size:
                    raise ValueError('short outer member')
                sha = reader.hash.hexdigest()
                if is_blob and path.rsplit('/',1)[1] != sha:
                    raise ValueError('blob digest mismatch')
                raw_hashes[path] = {'sha256':sha,'bytes':reader.size}
        if child.wait(timeout=30) != 0:
            raise ValueError('docker save failed')
    except BaseException:
        child.terminate()
        child.wait(timeout=30)
        raise
    if not manifests or len(manifests) != 1:
        raise ValueError('expected single image manifest')
    manifest = manifests[0]
    config = configs[manifest['Config']]
    if any(path not in layers for path in manifest['Layers']):
        raise ValueError('missing manifest layer')
    private_json(out/'archive-index.json', {'manifest':manifest,'configWhitelist':config,
                                          'descriptors':descriptors,'rawHashes':raw_hashes})
    image_path = 'blobs/sha256/'+image.removeprefix('sha256:')
    image_manifest = descriptors.get(image_path)
    if image_manifest and 'manifests' in image_manifest:
        children = [d for d in image_manifest['manifests'] if d.get('platform',{}).get('architecture')==metadata['architecture']]
        if len(children) != 1:
            raise ValueError('ambiguous platform manifest')
        image_manifest = descriptors['blobs/sha256/'+children[0]['digest'].split(':')[1]]
    if image_manifest:
        if image_manifest['config']['digest'] != 'sha256:'+raw_hashes[manifest['Config']]['sha256']:
            raise ValueError('image manifest/config mismatch')
        if [d['digest'] for d in image_manifest['layers']] != ['sha256:'+raw_hashes[p]['sha256'] for p in manifest['Layers']]:
            raise ValueError('image manifest/layer mismatch')
    elif raw_hashes[manifest['Config']]['sha256'] != image.removeprefix('sha256:'):
        raise ValueError('unbound image identity')
    if config['diffIds'] != metadata['layers']:
        raise ValueError('inspect/config diffID mismatch')
    state, receipts = {}, []
    for index, path in enumerate(manifest['Layers']):
        layer = layers[path]
        if layer['diffId'] != config['diffIds'][index]:
            raise ValueError('layer diffID mismatch')
        for node in layer['nodes'].values():
            node['layer'] = index
        apply_layer(state, layer)
        receipts.append({'index':index,'archivePath':path,**raw_hashes[path],
                         'diffId':layer['diffId'],'members':layer['members'],'whiteouts':layer['whiteouts'],
                         'sourceSightings':layer['sightings']})
    source = out/'sources'
    source.mkdir(mode=0o700)
    files = {}
    for path,node in sorted(state.items()):
        if 'data' not in node:
            continue
        target = source/path
        missing = []
        parent = target.parent
        while parent != source:
            missing.append(parent)
            parent = parent.parent
        for directory in reversed(missing):
            directory.mkdir(mode=0o700, exist_ok=True)
        with target.open('xb') as handle:
            handle.write(node['data'])
        files[path] = {k:v for k,v in node.items() if k != 'data'} | {'sha256':digest(node['data'])}
    links = {p:{k:v for k,v in n.items() if k!='data'} for p,n in state.items()
             if n['type'] in ('1','2') and p.startswith(('etc/','usr/local/bin/','docker-entrypoint-initdb.d/'))}
    private_json(out/'capture.json', {'image':metadata,'configWhitelist':config,'manifest':manifest,
                                    'layers':receipts,'files':files,'links':links,
                                    'resolutions':{p:resolve(state,p) for p in
                                        (['usr/local/bin/docker-entrypoint.sh','etc/migrations','etc/postgresql.schema.sql',
                                          'var/lib/postgresql/data','etc/postgresql/postgresql.conf','etc/postgresql/pg_hba.conf'] if kind=='pg' else [])},
                                    'collectorSha256':digest(Path(__file__).read_bytes()),
                                    'cgroup':{x:(CGROUP/x).read_text().strip() for x in ('memory.max','memory.swap.max','memory.peak','memory.events')},
                                    'claim':'cached official image static bytes only; no operating acceptance'})
    print(json.dumps({'kind':kind,'image':image,'files':len(files),'sourceBytes':sum(x['bytes'] for x in files.values()),'captureSha256':digest((out/'capture.json').read_bytes())}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('kind', choices=['pg','auth','storage'])
    parser.add_argument('image')
    parser.add_argument('trial')
    args = parser.parse_args()
    os.umask(0o077)
    if not args.trial.replace('-','').isalnum():
        raise ValueError('trial path')
    (CGROUP/'cgroup.procs').write_text(str(os.getpid()))
    if (CGROUP/'memory.max').read_text().strip() != '1073741824' or (CGROUP/'memory.swap.max').read_text().strip() != '0':
        raise ValueError('runner cgroup boundary')
    with LOCK.open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        capture(args.kind, args.image, ROOT/args.trial)
