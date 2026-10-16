"""Targeted image sources and Auth build metadata, never image binary execution."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sys

ROOT=Path('/home/nathaniel/.local/state/openplan/pr330-official-runner-source-closure-20261016')
CGROUP=Path('/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/app.slice/openplan-runner-source-closure-20261016')
PRIOR=Path('/home/nathaniel/.t3/worktrees/openplan/t3-f66fb95c/docs/reviews/2026-10-16-pr330-418-official-static-source-completion/collect.py')


def apply_layer(state,layer):
    # Prune lower descendants once per layer. Same-layer entries follow whiteouts.
    roots=set()
    opaque=set()
    for path in layer['whiteouts']:
        parent,name=path.rsplit('/',1) if '/' in path else ('',path)
        if name=='.wh..wh..opq':opaque.add(parent)
        else:roots.add((parent+'/' if parent else '')+name[4:])
    replacement={p for p,n in layer['nodes'].items() if n['type']!='5'}
    for path in list(state):
        parts=path.split('/')
        ancestors={'/'.join(parts[:i]) for i in range(1,len(parts))}
        if path in roots or ancestors&roots or ancestors&opaque or '' in opaque or ancestors&replacement:
            del state[path]
    state.update(layer['nodes'])


def varstring(data,at):
    size=shift=0
    for _ in range(10):
        value=data[at];at+=1
        size|=(value&127)<<shift
        if value<128:break
        shift+=7
    else:raise ValueError('buildinfo varint bound')
    if size>1024*1024 or at+size>len(data):raise ValueError('buildinfo string bound')
    return data[at:at+size],at+size


def build_metadata(data):
    at=data.find(b'\xff Go buildinf:')
    if at<0 or not data[at+15]&2:raise ValueError('inline Go buildinfo absent')
    version,end=varstring(data,at+32)
    module,end=varstring(data,end)
    lines=module.decode('utf8','replace').splitlines()
    keep=[]
    for line in lines:
        if line.startswith(('path\t','mod\t','build\tvcs','build\tGOOS=','build\tGOARCH=','build\tCGO_ENABLED=')) or line.startswith('dep\tgithub.com/gobuffalo/pop/v6\t'):
            keep.append(line)
    symbols={k:v for k,v in re.findall(r'(github\.com/supabase/auth/[A-Za-z0-9_./]+(?:Version|VersionHash|VersionBranch))=([A-Za-z0-9_.+/-]{1,120})',module.decode('utf8','replace'))}
    old=Path('/home/nathaniel/.local/state/openplan/pr330-418-official-static-source-completion-20261016/auth-03/sources/usr/local/etc/auth/migrations')
    embedded=[{'name':p.name,'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),
               'completeSqlOccurrences':data.count(p.read_bytes()),
               'filenamePresent':p.name.encode() in data} for p in sorted(old.iterdir())]
    return {'binarySha256':hashlib.sha256(data).hexdigest(),'bytes':len(data),
            'goVersion':version.decode(),'buildInfoOffset':at,'whitelistedModuleLines':keep,
            'versionSymbols':symbols,'sqlBytePresence':embedded,
            'binaryExecuted':False,'binaryRetained':False}


def local_graph(base):
    seen={};external={};todo=['dist/scripts/migrate-call.js']
    while todo:
        rel=todo.pop()
        if rel in seen:continue
        p=base/rel
        text=p.read_text()
        refs=re.findall(r'\brequire\(["\']([^"\']+)["\']\)',text)
        seen[rel]=refs
        for ref in refs:
            if ref.startswith('.'):
                target=p.parent/ref
                target=target if target.suffix=='.js' else (Path(str(target)+'.js') if Path(str(target)+'.js').exists() else target/'index.js')
                target=Path(os.path.normpath(target))
                todo.append(str(target.relative_to(base)))
            else:external.setdefault(ref,[]).append(rel)
    return seen,external


def main(kind,trial):
    os.umask(0o077)
    (CGROUP/'cgroup.procs').write_text(str(os.getpid()))
    if [(CGROUP/k).read_text().strip() for k in ['memory.max','memory.swap.max','cpu.max']]!=['1073741824','0','50000 100000']:
        raise ValueError('source runner capacity differs')
    spec=importlib.util.spec_from_file_location('prior_readonly_collector',PRIOR)
    prior=importlib.util.module_from_spec(spec);spec.loader.exec_module(prior)
    prior.ROOT=ROOT;prior.CGROUP=CGROUP;prior.MAX_FILE=64*1024*1024
    metadata=[]
    if kind=='auth':
        selected={'usr/local/bin/auth'}
        image='sha256:b252efb680be37d4a8bf77c210cf0439c19b63a4b51929233a65dd101d25bdab'
    elif kind=='storage':
        base=Path('/home/nathaniel/.local/state/openplan/pr330-418-official-static-source-completion-20261016/storage-01/sources/app')
        graph,external=local_graph(base)
        selected={'app/'+p+suffix for p in graph for suffix in ('','.map')}
        packages={'pino','thread-stream','pg-listen','dotenv','lru-cache','@isaacs/ttlcache','pg','pg-pool','jose','postgres-migrations','sql-template-strings'}
        # Every nonbuiltin direct dependency's package manifest identifies the
        # cached entrypoint; source bytes stay limited to reviewed hot paths.
        packages|={('/'.join(p.split('/')[:2]) if p.startswith('@') else p.split('/')[0]) for p in external if not p.startswith('node:') and p not in {'crypto','stream','path','tls','util','fs'}}
        selected|={'app/node_modules/'+p+'/package.json' for p in packages}
        selected|={'app/node_modules/'+p for p in ['dotenv/lib/main.js','pino/pino.js','pino/file.js','pino/lib/transport.js','pino/lib/worker.js','pino/lib/tools.js','thread-stream/index.js','thread-stream/lib/worker.js','pg-listen/index.js','pg-listen/dist/index.js','pg/lib/client.js','pg/lib/index.js','pg/lib/connection.js','pg-pool/index.js','lru-cache/dist/commonjs/index.js','lru-cache/dist/commonjs/index.min.js','@isaacs/ttlcache/index.js']}
        image='sha256:1dbe962d9862ef12e20357f9d7ba5431989c1daf4a556d6cb20ee4efd1c57320'
        # An additional pass can request just entrypoint/side-effect corrections.
        if trial=='storage-entrypoints-01':
            selected={'app/node_modules/'+p for p in ['pg-listen/index.js','lru-cache/dist/commonjs/index.min.js','pino/lib/tools.js','pino/lib/proto.js','pino/lib/symbols.js','pino/lib/constants.js']}
        if trial=='storage-factory-boundary-01':
            selected={'app/node_modules/'+p for p in ['pino/lib/worker-pipeline.js','pino/lib/transport-stream.js','thread-stream/lib/indexes.js']}
        (ROOT/(trial+'-requested.json')).write_text(json.dumps({'paths':sorted(selected),'localGraph':graph,'external':external},indent=2)+'\n')
    else:raise ValueError('unknown source component')
    prior.selected=lambda _,path:path in selected
    prior.interesting=lambda path:path in selected
    last_state={}
    def merge(state,layer):
        node=layer['nodes'].get('usr/local/bin/auth')
        if node and 'data' in node:
            data=node.pop('data')
            metadata.append(build_metadata(data))
        apply_layer(state,layer)
        last_state.clear();last_state.update(state)
    prior.apply_layer=merge
    # The old collector's source hash is retained in its receipt; this driver
    # hash additionally binds the deliberately narrower path selection/merge.
    with prior.LOCK.open('a') as lock:
        prior.fcntl.flock(lock,prior.fcntl.LOCK_EX)
        prior.capture(kind,image,ROOT/trial)
    factory={p:({'exists':True,'type':last_state[p]['type'],'mode':last_state[p]['mode'],'bytes':last_state[p]['bytes']} if p in last_state else {'exists':False}) for p in ['app/.env','app/.env.local','app/.env.production']}
    prior.private_json(ROOT/trial/'driver.json',{'driverSha256':prior.digest(Path(__file__).read_bytes()),'priorCollectorSha256':prior.digest(PRIOR.read_bytes()),'requestedPaths':sorted(selected),'authBuildMetadata':metadata,'factoryEnvPathMetadataOnly':factory})


if __name__=='__main__':main(sys.argv[1],sys.argv[2])
