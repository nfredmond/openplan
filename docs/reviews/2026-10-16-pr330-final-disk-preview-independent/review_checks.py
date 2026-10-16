"""Bounded independent file review. Never dispatch a subject operating stage."""
import ast
import copy
import difflib
import hashlib
import json
import os
from pathlib import Path
import resource
import shutil
import subprocess
import sys
import types
from urllib.parse import urlsplit, unquote

REPO = Path('/home/nathaniel/.t3/worktrees/openplan/t3-eb933bba')
PUBLIC = REPO/'docs/reviews/2026-10-16-pr330-final-disk-preview-preparation'
OWN = Path('/home/nathaniel/.local/state/openplan/pr330-final-disk-preview-independent-20261016')
NEW = Path('/home/nathaniel/.local/state/openplan/pr330-final-disk-preview-20261016')
OLD = Path('/home/nathaniel/.local/state/openplan/pr330-final-source-preview-20261016')
HEAD = '607ee0895a79457181eda1d2ebbda1de4f2a4d40'
SUBJECT = 'dd02eeec2f03417932f3a185d0da25b3cbfa836c'
TREE = 'bed283ab0c937ead65378a2e9d26c177ceee6938'


def require(ok, code):
    if not ok:
        raise ValueError(code)


def sha(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(1048576), b''):
            h.update(block)
    return h.hexdigest()


def read(path):
    return json.loads(Path(path).read_bytes())


def put(name, value):
    path = OWN/name
    with path.open('x') as stream:
        json.dump(value, stream, indent=2); stream.write('\n')


def git(*args):
    return subprocess.check_output(['/usr/bin/git', '-c', 'core.packedGitWindowSize=1m',
        '-c', 'core.packedGitLimit=16m', *args], cwd=REPO)


def namespace(text):
    ns = {'__name__': 'independent_specimen'}
    exec(compile(text, '<independent-specimen>', 'exec'), ns)
    return ns


def reject(call, code):
    try:
        call()
    except ValueError as error:
        require(str(error) == code, 'wrong-refusal')
    else:
        raise ValueError('missing-refusal:'+code)


def graph(templates):
    count = 0
    for name in ['private-bindings.json', 'template-binding.json', 'binding-private.json']:
        mapping = read(templates/name)
        if name == 'binding-private.json':
            require(all(mapping[k] == HEAD for k in ['appHead','helperHead','producer']), 'graph-source')
            mapping = mapping['files']
        for target, expected in mapping.items():
            require(sha(templates/target) == expected, 'graph-hash-edge'); count += 1
    pairs = [('app_binding_v1.py','helper.py'), ('app_binding_v1.py','policy.py'),
        ('helper.py','observer_transport.py'), ('observer_transport.py','observer.py'),
        ('attest_start_v1.py','app_binding_v1.py')]
    for consumer, target in pairs:
        require(sha(templates/target) in (templates/consumer).read_text(), 'graph-inline-edge')
    return count, len(pairs)


def snapshot(root):
    rows = {}
    for p in [root, *sorted(root.rglob('*'))]:
        row = {'mode':p.lstat().st_mode & 0o777}
        if p.is_symlink(): row['target'] = os.readlink(p)
        elif p.is_dir(): row['kind'] = 'directory'
        else:
            require(p.is_file(), 'snapshot-special')
            row.update(bytes=p.stat().st_size, sha256=sha(p))
        rows[str(p.relative_to(root))] = row
    return rows


def readback():
    packet = read(NEW/'packet.json'); old = read(OLD/'packet.json')
    require((PUBLIC/'packet.json').read_bytes() == (NEW/'packet.json').read_bytes(), 'packet-copy')
    require(packet['head'] == HEAD and packet['appTree'] == TREE and packet['storage'] == 'disk'
        and packet['executionBlocked'] is True and packet['operatingStages'] == 0, 'packet-identity')
    require(git('rev-parse', HEAD+':openplan').decode().strip() == TREE, 'git-app-tree')
    require(git('show', '-s', '--format=%P', SUBJECT).decode().strip() == HEAD, 'commit-parent')
    changed = git('diff-tree','--no-commit-id','--name-only','-r',SUBJECT).decode().splitlines()
    require(all(n.startswith(str(PUBLIC.relative_to(REPO))+'/') for n in changed), 'commit-scope')
    pins = read(PUBLIC/'verification.json')
    for name, expected in pins['publicFilePins'].items():
        require(sha(PUBLIC/name) == expected, 'public-pin')
    require(sha(NEW/'packet.json') == pins['privatePacketSHA256'] and
        sha(NEW/'runtime-inputs.sha256') == pins['privateListSHA256'], 'outer-pin')
    require((NEW/'parent_recipe.sh').read_bytes() == (PUBLIC/'parent_recipe.sh').read_bytes(), 'recipe-copy')
    require(len(packet['sealed']) == 42, 'seal-census')
    changed_runtime = []
    for name, expected in packet['sealed'].items():
        p = NEW/'templates'/name
        require(p.is_file() and not p.is_symlink() and p.stat().st_mode & 0o777 == expected['mode'] == 0o600
            and sha(p) == expected['sha256'], 'runtime-seal')
        require(sha(OLD/'templates'/name) == old['sealed'][name]['sha256'], 'old-seal')
        if sha(p) != sha(OLD/'templates'/name): changed_runtime.append(name)
    for line in (NEW/'runtime-inputs.sha256').read_text().splitlines():
        h, name = line.split('  ',1)
        require(Path(name).parent == NEW/'templates' and sha(name) == h, 'runtime-list')
    for line in (NEW/'templates/operation-files.sha256').read_text().splitlines():
        h, name = line.split('  ',1)
        require(Path(name).parent == Path(packet['root']) and sha(NEW/'templates'/Path(name).name) == h, 'operation-list')
    require(len((NEW/'runtime-inputs.sha256').read_text().splitlines()) == 42 and
        len((NEW/'templates/operation-files.sha256').read_text().splitlines()) == 41, 'list-census')
    patches = []
    for path in (PUBLIC/'templates').iterdir():
        require(path.read_bytes() == (NEW/'templates'/path.name).read_bytes(), 'public-template-copy')
        delta = ''.join(difflib.unified_diff((OLD/'templates'/path.name).read_text().splitlines(True),
            path.read_text().splitlines(True),fromfile='accepted-memory/'+path.name,tofile='disk/'+path.name,n=0))
        require(delta == (PUBLIC/(path.name+'.patch')).read_text(), 'published-diff')
        patches.append(path.name)
    for p in (NEW/'templates').glob('*.py'): ast.parse(p.read_text())
    edges = graph(NEW/'templates')
    before = read(NEW/'records/old-packet-before.json')
    require(before == read(NEW/'records/old-packet-after.json') == snapshot(OLD) and len(before) == 70, 'old-70-preserved')
    preserve = read(NEW/'templates/preservation-files.json'); oldpreserve = read(OLD/'templates/preservation-files.json')
    added = {str(OLD/n):{'mode':v['mode'],'sha256':v['sha256']} for n,v in before.items() if 'sha256' in v}
    require(preserve == {**oldpreserve, **added}, 'preservation-exact-addition')
    for name, expected in preserve.items():
        p = Path(name)
        require(p.is_file() and not p.is_symlink() and p.stat().st_mode & 0o777 == expected['mode']
            and sha(p) == expected['sha256'], 'protected-file')
    source = read(NEW/'templates/source-files.json')
    require((NEW/'templates/source-files.json').read_bytes() == (OLD/'templates/source-files.json').read_bytes(), 'source-unchanged')
    files = source['files']; actual = {}
    for row in filter(None,git('ls-tree','-r','-z',HEAD).split(b'\0')):
        meta,name = row.split(b'\t',1); mode,kind,oid = meta.decode().split()
        require(kind == 'blob', 'git-kind'); actual[name.decode()] = (mode,oid)
    require(set(actual) == set(files) and all(actual[n] == (v['gitMode'],v['gitBlob']) for n,v in files.items()), 'git-source-map')
    require(source['head'] == HEAD and source['appTree'] == TREE and source['fileCount'] == len(files) == 17445
        and source['trackedBytes'] == sum(v['bytes'] for v in files.values()) == 528937508, 'source-totals')
    require(files['.agents/skills']['gitMode'] == '120000' and files['.agents/skills']['target'] == '../.claude/skills', 'source-link')
    migrations = read(NEW/'templates/migrations.json')
    require(migrations == packet['migrationFiles'] and len(migrations) == 420, 'migration-set')
    for name, expected in migrations.items():
        require(hashlib.sha256(git('cat-file','blob',HEAD+':'+name)).hexdigest() == files[name]['sha256'] == expected, 'actual-migration')
    replacements = [(old['root'],packet['root']),(str(OLD),str(NEW)),(old['targetProposal'],packet['targetProposal']),
        ('openplan_pr330_final_','openplan_pr330_disk_'),('127.74.19.14','127.74.19.15'),('29953','29954'),('3588','3589'),
        ('openplan-pr330-final-607ee0895-','openplan-pr330-disk-607ee0895-'),
        ('openplan-pr330-final-preserved-web-observer','openplan-pr330-disk-preserved-web-observer'),
        ('pr330-final-source-preview-20261016','pr330-final-disk-preview-20261016'),
        ('/home/nathaniel/.t3/worktrees/openplan/t3-439a9ccf','/home/nathaniel/.local/state/openplan/pr330-final-disk-preview-worktree-20261016')]
    replacements += [(old['names'][k],packet['names'][k]) for k in old['names']]
    for name in ['plan-private.json','acl-private.json','envs-private.json','app-env-private.json','app-v1.env','kong-private.json']:
        text = (OLD/'templates'/name).read_text()
        for a,b in replacements: text = text.replace(a,b)
        require(text == (NEW/'templates'/name).read_text(), 'exact-private-rebinding')
    protected = read(NEW/'templates/protected-databases.json')
    require(protected == read(OLD/'templates/protected-databases.json') and packet['targetProposal'] not in protected, 'protected-db-cohort')
    policy = namespace((NEW/'templates/policy.py').read_text())
    plan,envs,kong,app = [read(NEW/'templates'/n) for n in ['plan-private.json','envs-private.json','kong-private.json','app-env-private.json']]
    policy['target_name'](plan['target'])
    require(plan['target'] == packet['targetProposal'] and plan['root'] == packet['root'] and plan['names'] == packet['names'], 'namespace-plan')
    policy['configuration'](plan,envs,kong,app,read(NEW/'templates/configured-source-private.json')['values'])
    policy['native_rest_uri'](envs['rest']['PGRST_DB_URI'])
    policy['source_fingerprint'](*(lambda x:(x,x['snapshot']))(read(NEW/'templates/source-binding-private.json')))
    configured = read(NEW/'templates/configured-source-private.json')
    policy['configured_source'](configured,Path(policy['CONFIG_SOURCE']).read_bytes(),app)
    refs = read(NEW/'templates/input-bindings-private.json')
    require(all(sha(p) == h for p,h in refs.items()), 'retained-references')
    dump = Path('/home/nathaniel/.local/state/openplan/gtfs-managed-ingestion-proof-20261009/project-geography-preview-final-20261015/source-private.dump')
    require(dump.stat().st_size == 16232305 and sha(dump) == '181caa01d5ebe66b50da9dcba1242b225e75cfdc8bd0fe03e3c4a9ae86e4d398', 'dump')
    # Compare known private secret literals against the complete new public tree.
    # A short SQL role/password collision is allowed only where every matching
    # line already exists in the corresponding predecessor public artifact.
    values = set()
    def collect(obj):
        if isinstance(obj,dict):
            for k,v in obj.items():
                if isinstance(v,str) and any(x in k.upper() for x in ['KEY','SECRET','PASSWORD','TOKEN']) and v and v not in {'true','false'}: values.add(v)
                collect(v)
        elif isinstance(obj,list):
            for v in obj: collect(v)
    collect(app); collect(envs); collect(kong)
    for kind,key in policy['URI_KEYS'].items(): values.add(unquote(urlsplit(envs[kind][key]).password))
    predecessor_public = Path('/home/nathaniel/.t3/worktrees/openplan/t3-439a9ccf/docs/reviews/2026-10-16-pr330-final-source-preview-preparation')
    collisions = 0
    for path in PUBLIC.rglob('*'):
        if not path.is_file(): continue
        text = path.read_text()
        for value in values:
            if value not in text: continue
            oldpath = predecessor_public/path.relative_to(PUBLIC)
            oldtext = oldpath.read_text() if oldpath.is_file() else ''
            for line in text.splitlines():
                if value in line:
                    require(len(value) < 16 and line in oldtext.splitlines(), 'public-secret-context')
                    collisions += 1
    require(not Path(packet['root']).exists() and not Path(packet['root']).is_symlink() and
        not (NEW/'admission.json').exists() and not (NEW/'journal').exists(), 'operating-absent')
    return {'subjectCommit':SUBJECT,'sourceHead':HEAD,'appTree':TREE,'publicPins':len(pins['publicFilePins']),
        'privateInputs':42,'changedRuntimeNames':sorted(changed_runtime),'publicControllerDiffs':sorted(patches),
        'dictionaryEdges':edges[0],'inlineEdges':edges[1],'oldEntriesPreserved':70,'protectedFiles':len(preserve),
        'sourceFiles':17445,'sourceBytes':528937508,'sourceMapMatchesGit':True,'migrationBlobsRehashed':420,
        'otherSourceSHA256':'unchanged sealed inventory; not independently rehashed',
        'privateConfigurationMechanicalMatch':True,'protectedCohortUnchanged':True,'knownSecretLiteralsScreened':len(values),
        'inheritedShortLiteralLineCollisions':collisions,'dumpMatched':True,'retainedReferences':len(refs),
        'workingAdmissionJournalAbsent':True,'operatingStages':0}


def owner_controls():
    # Adapt only driver destinations. Subject templates remain byte-identical.
    root = OWN/'owner-rerun'; root.mkdir(mode=0o700)
    shutil.copytree(NEW/'templates',root/'templates')
    shutil.copyfile(NEW/'packet.json',root/'packet.json')
    source = (PUBLIC/'check_controls.py').read_text()
    adapted = source.replace("HERE = Path(__file__).resolve().parent", 'HERE = Path('+repr(str(root))+')').replace(
        'DURABLE = Path('+repr(str(NEW))+')', 'DURABLE = Path('+repr(str(root))+')')
    require(source != adapted, 'driver-adapter')
    (OWN/'adapted-owner-controls.py').write_text(adapted)
    ns = namespace(adapted); ns['main']()
    result = read(root/'controls-02.json')
    require(result['harmlessSurvivors'] == 2 and result['namedFaults'] == 15, 'owner-control-count')
    put('owner-adapter.json',{'sourceSHA256':hashlib.sha256(source.encode()).hexdigest(),
        'adapterSHA256':hashlib.sha256(adapted.encode()).hexdigest(),
        'changes':['HERE output directory','DURABLE copied input and synthetic fixture directory'],
        'subjectTemplateBytesUnchanged':all(sha(root/'templates'/n) == v['sha256'] for n,v in read(NEW/'packet.json')['sealed'].items())})
    return result


def supplemental():
    templates = OWN/'supplement-04/templates'
    templates.parent.mkdir(mode=0o700)
    shutil.copytree(NEW/'templates',templates)
    trials = []
    graph(templates)
    target = templates/'memory_storage.py'; original = target.read_bytes()
    target.write_bytes(original+b'\n# Harmless independent note.\n')
    # Harmless code text changes its hash, so update each referencing seal in the
    # private fixture for the hash-graph survivor. Real inputs remain untouched.
    binding = templates/'binding-private.json'; oldbinding = binding.read_bytes()
    private = templates/'private-bindings.json'; oldprivate = private.read_bytes()
    privatevalue = read(private); privatevalue['memory_storage.py'] = sha(target); private.write_text(json.dumps(privatevalue))
    value = read(binding); value['files']['memory_storage.py'] = sha(target); binding.write_text(json.dumps(value))
    graph(templates); trials.append({'name':'graph-consistent-comment','result':'SURVIVED'})
    target.write_bytes(original+b'\n# Unsealed changed bytes.\n')
    reject(lambda:graph(templates),'graph-hash-edge'); trials.append({'name':'graph-stale-dictionary','refusal':'graph-hash-edge'})
    target.write_bytes(original); binding.write_bytes(oldbinding); private.write_bytes(oldprivate); graph(templates)
    attestor = templates/'attest_start_v1.py'; original_attestor = attestor.read_bytes()
    attestor.write_text(original_attestor.decode().replace(sha(templates/'app_binding_v1.py'),'0'*64))
    # Keep the dictionary pin consistent to isolate the inline edge.
    binding_value = read(binding); binding_value['files']['attest_start_v1.py'] = sha(attestor); binding.write_text(json.dumps(binding_value))
    reject(lambda:graph(templates),'graph-inline-edge'); trials.append({'name':'graph-stale-inline','refusal':'graph-inline-edge'})
    attestor.write_bytes(original_attestor); binding.write_bytes(oldbinding); graph(templates)
    memory = namespace(original.decode()); check = memory['capacity_check']; GiB = 1024**3; raw = 528937508+3*GiB+GiB//2
    initial = check(12*GiB,100*GiB,100*GiB)
    require(initial['durableRequired'] == 8885373578, 'independent-disk-total')
    staged_cases = [0,1,528937508,raw,raw+GiB,20*GiB]
    for staged in staged_cases:
        budget = check(12*GiB,100*GiB,100*GiB,staged)
        expected = max(0,raw-staged)+max(raw,staged)+max(raw,staged)//100+GiB//4
        require(budget['memoryRequired'] == 12*GiB and budget['durableRequired'] == expected,'phase-budget')
        reject(lambda:check(12*GiB-1,100*GiB,100*GiB,staged),'disk-memory-total-budget')
        boundary = max(8*GiB,expected)
        check(12*GiB,boundary,boundary,staged)
        reject(lambda:check(12*GiB,boundary-1,boundary,staged),
            'disk-headroom-floor' if boundary == 8*GiB else 'disk-combined-budget')
    # Execute actual pure argv/environment builders and resource validator, with
    # import-only stubs. No stage, native command or kernel namespace runs.
    saved = {n:sys.modules.get(n) for n in ['journal','source_binding']}
    try:
        for n in saved: sys.modules[n] = types.ModuleType(n)
        text = (templates/'app_binding_v1.py').read_text(); app = namespace(text)
        def composition(ns):
            for phase in ['build','start']:
                argv = ns['confined_argv'](phase)
                root = str(ns['ROOT']); candidate = str(ns['CANDIDATE']); run = str(ns['RUN'])
                require(argv.index('--ro-bind',argv.index('--dev')) < argv.index('--bind'), 'npm-seals-before-writes')
                triples = [tuple(argv[i:i+3]) for i in range(len(argv)-2)]
                require(('--ro-bind',root,root) in triples and ('--bind',candidate,candidate) in triples and
                    ('--bind',run,run) in triples and ('--ro-bind',str(ns['DEPS']),str(ns['DEPS'])) in triples,
                    'npm-mount-composition')
                require(('--unshare-net' in argv) == (phase == 'build'), 'npm-network-composition')
                require(ns['environment']({},phase)['NODE_OPTIONS'] == '--max-old-space-size='+('6144' if phase == 'build' else '320'), 'heap-caps')
        composition(app); composition(namespace(text+'\n# Harmless composition note.\n'))
        trials.append({'name':'composition-comment','result':'SURVIVED'})
        reject(lambda:composition(namespace(text.replace("'--ro-bind', str(ROOT), str(ROOT)","'--bind', str(ROOT), str(ROOT)"))), 'npm-seals-before-writes')
        trials.append({'name':'writable-controller-root','refusal':'npm-seals-before-writes'})
        composition(namespace(text))
        observed = {'memory.max':str(10*GiB),'memory.swap.max':'0','memory.swap.current':'0',
            'cpu.max':'50000 100000','memory.peak':str(8*GiB),'memory.events':'\n'.join(k+' 0' for k in ['low','high','max','oom','oom_kill','oom_group_kill'])}
        app['budget'](observed,'build')
        reject(lambda:app['budget']({**observed,'memory.swap.current':'1'},'build'),'cgroup-memory')
        reject(lambda:app['budget']({**observed,'memory.peak':str(10*GiB+1)},'build'),'cgroup-peak')
        reject(lambda:app['budget']({**observed,'cpu.max':'50001 100000'},'build'),'cgroup-cpu-bound')
    finally:
        for n,v in saved.items():
            if v is None: sys.modules.pop(n,None)
            else: sys.modules[n] = v
    require(all(sha(templates/n) == v['sha256'] for n,v in read(NEW/'packet.json')['sealed'].items()),'private-restoration')
    return {'trials':trials,'stagedBytesCases':staged_cases,'memoryRequiredEveryPhase':12*GiB,
        'initialCombinedDiskBytes':initial['durableRequired'],'exactThresholdAndOneByteBelowChecked':True,
        'actualPureArgvEnvironmentBudgetFunctions':True,'resourceMetadataRefusals':['cgroup-memory','cgroup-peak','cgroup-cpu-bound'],
        'restoredPrivateCopies':True,'kernelEvidence':False,'operatingStages':0}


def main():
    os.umask(0o077)
    # The audit fence permits only local object reads and the exact read-only
    # mount observation. It also prohibits writes outside the review's own root.
    def audit(event,args):
        if event == 'subprocess.Popen':
            argv = args[1]
            require(argv[0] in ['/usr/bin/git','/usr/bin/findmnt'], 'forbidden-process')
            if argv[0] == '/usr/bin/git':
                require(any(x in argv for x in ['rev-parse','show','diff-tree','ls-tree','cat-file']), 'forbidden-git')
        if event in ['socket.connect','socket.bind','os.system','os.exec']: raise ValueError('forbidden-effect')
        if event == 'open':
            path,mode,flags = args
            if isinstance(path,(str,bytes)) and flags & (os.O_WRONLY|os.O_RDWR|os.O_CREAT|os.O_TRUNC):
                require(Path(os.fsdecode(path)).resolve().is_relative_to(OWN), 'outside-owned-write')
    sys.addaudithook(audit)
    sys.audit('openplan.harmless-review')
    reject(lambda:sys.audit('socket.connect',None,None),'forbidden-effect')
    if sys.argv[1:] != ['--supplement-only']:
        put('readback-result.json',readback())
        put('controls-result.json',owner_controls())
    put('supplement-result.json',supplemental())
    put('completion.json',{'subjectCommit':SUBJECT,'operatingStages':0,'resourceUsageMaxResidentKiB':resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
        'effectFenceHarmlessSurvived':True,'effectFenceSocketRefused':True})
    print(json.dumps({'independentChecksFinished':True,'operatingStages':0}))


if __name__ == '__main__':
    try: main()
    except BaseException as error:
        print(json.dumps({'failedType':type(error).__name__,'safeCode':str(error) if type(error) is ValueError else None}))
        raise
