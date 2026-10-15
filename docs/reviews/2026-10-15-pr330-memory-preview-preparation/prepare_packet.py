"""Preparation only. Copies sealed inputs, never invokes an operating stage."""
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
DURABLE = Path('/home/nathaniel/.local/state/openplan/pr330-memory-preview-20261015')
ROOT = '/dev/shm/openplan-pr330-preview-20261015'
V6 = Path('/home/nathaniel/.local/state/openplan/project-portfolio-skip-preview-20261015-v6')
OLDPUBLIC = REPO/'docs/reviews/2026-10-15-portfolio-skip-preview-v6-active-helper-fix'
HEAD = '72b119cc99980889d05a9599a6d1b7e428389eee'
OLDHEAD = '49e3fa2004c1336ffa36c134a8f21bcc2d72d327'
TREE = 'c89e9ec4eeddfc973641e8683df7bc9d38113838'


def sha(path):
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for b in iter(lambda:stream.read(1048576),b''):
            h.update(b)
    return h.hexdigest()


def put(name, value):
    p = DURABLE/'templates'/name
    with p.open('xb') as stream:
        stream.write(value.encode() if isinstance(value,str) else value)
    p.chmod(0o600)


def js(name, value):
    put(name,json.dumps(value,indent=2)+'\n')


def replace_function(text, name, body):
    node = next(x for x in ast.parse(text).body if isinstance(x,ast.FunctionDef) and x.name==name)
    lines = text.splitlines(True)
    return ''.join(lines[:node.lineno-1])+body.rstrip()+'\n'+''.join(lines[node.end_lineno:])


def main():
    os.umask(0o077)
    assert subprocess.check_output(['git','rev-parse','HEAD'],cwd=REPO).decode().strip()==HEAD
    manifest = json.loads((OLDPUBLIC/'manifest.json').read_text())
    originals = {name:(V6/name).read_bytes() for name in manifest['files']}
    assert all(hashlib.sha256(data).hexdigest()==manifest['files'][name] for name,data in originals.items())
    target = 'openplan_pr330_preview_'+secrets.token_hex(12)
    oldtarget = json.loads(originals['plan-private.json'])['target']
    plan = json.loads(originals['plan-private.json'])
    oldnames = plan['names'].copy()
    names = {k:'openplan-pr330-memory-20261015-'+k for k in oldnames}
    def rebound(text):
        for old,new in [(str(V6),ROOT),(OLDHEAD,HEAD),(oldtarget,target),
                        ('127.74.19.11','127.74.19.13'),('29949','29952'),('3586','3587'),
                        ('openplan_project_portfolio_preview_','openplan_pr330_preview_'),
                        ('project-portfolio-skip-preview-20261015-v6','pr330-memory-preview-20261015'),
                        ('openplan-portfolio-v6-preserved-web-observer','openplan-pr330-memory-preserved-web-observer'),
                        ('openplan-portfolio-skip-preview-49e3fa200-v6-','openplan-pr330-memory-72b119cc9-')]:
            text = text.replace(old,new)
        for kind,old in oldnames.items():
            text = text.replace(old,names[kind])
        return text
    generated = {'helper.py','policy.py','app_binding_v1.py','attest_start_v1.py','observer.py',
                 'observer_transport.py','run_stage.sh','plan-private.json','envs-private.json',
                 'kong-private.json','binding-private.json','private-bindings.json','template-binding.json',
                 'app-env-private.json','app-v1.env','acl-private.json'}
    # Historical inventories and frozen source/expectations are copied unchanged.
    for name,data in originals.items():
        if name not in generated:
            put(name,data)
    put('v6-packet-inventory-before.json',(DURABLE/'records/v6-inventory-before.json').read_bytes())
    for name in ['plan-private.json','envs-private.json','kong-private.json','app-env-private.json','app-v1.env','acl-private.json']:
        put(name,rebound(originals[name].decode()))
    dbs=json.loads(originals['protected-databases.json'])
    dbs += [oldtarget,'openplan_pr330_native_32e91518d541497fbe62e201',
            'openplan_jurisdiction_native_3d281df106064b8cbb9e0c82_up']
    # Replace only our fresh copy, not the original sealed bytes.
    p=DURABLE/'templates/protected-databases.json'
    p.write_text(json.dumps(sorted(set(dbs)),indent=2)+'\n')
    policy=rebound(originals['policy.py'].decode())
    # p.ROOT remains the memory working root, not DURABLE/PURPOSE.
    policy=policy.replace("ROOT = '/home/nathaniel/.local/state/openplan/' + PURPOSE",'ROOT = '+repr(ROOT))
    put('policy.py',policy)
    put('observer.py',rebound(originals['observer.py'].decode()))
    transport=rebound(originals['observer_transport.py'].decode()).replace(
        sha(V6/'observer.py'),sha(DURABLE/'templates/observer.py'))
    put('observer_transport.py',transport)
    helper=rebound(originals['helper.py'].decode()).replace(sha(V6/'observer_transport.py'),sha(DURABLE/'templates/observer_transport.py'))
    # CAPTURE_INPUTS is retained metadata, and must not migrate into /dev/shm.
    helper=helper.replace("OUT.parent/'project-map-integration-20261015/", "Path('/home/nathaniel/.local/state/openplan')/'project-map-integration-20261015/")
    loc="    web=protected_web()"
    helper=helper.replace(loc,"    p.files(read('v6-packet-inventory-before.json'),packet_inventory(Path("+repr(str(V6))+")))\n"+loc)
    helper=helper.replace("    pinned_files();retained_dump();source_check();unchanged_inputs();free_ports();fresh_target()",
        "    import memory_storage\n    memory_storage.observe_capacity()\n    pinned_files();retained_dump();source_check();unchanged_inputs();free_ports();fresh_target()")
    put('helper.py',helper)
    put('memory_storage.py',(HERE/'memory_storage.py').read_bytes())
    app=rebound(originals['app_binding_v1.py'].decode())
    app=app.replace("SOURCE_REPO = Path('/home/nathaniel/.t3/worktrees/openplan/t3-9eeec4ad')",'SOURCE_REPO = Path('+repr(str(REPO))+')')
    start=app.index('HELPERS = ');end=app.index('\nGiB',start)
    app=app[:start]+'HELPERS = '+repr({n:sha(DURABLE/'templates'/n) for n in ['helper.py','policy.py']})+app[end:]
    app=app.replace("'upgrade-expectations.json', 'attest_start_v1.py'", "'upgrade-expectations.json', 'attest_start_v1.py', 'memory_storage.py'")
    app=app.replace("    return {'availableMemory': available, 'freeDisk': free}",
        "    import memory_storage\n    total = memory_storage.observe_capacity()\n    return {'availableMemory': available, 'freeDisk': free, 'memoryStorage': total}")
    app=app.replace("'--tmpfs', '/run', '--bind', str(CANDIDATE)",
        "'--tmpfs', '/run', '--dir', '/dev/shm', '--bind', str(ROOT), str(ROOT), '--bind', str(CANDIDATE)")
    app=app.replace('0 < quota <= 2*period','0 < quota <= period//2')
    app=app.replace("    # The API is already occupied", "    import memory_storage\n    memory_storage.startup_archive()\n    # The API is already occupied")
    # Fail closed on the actual app tree as well as the root commit.
    app=app.replace("    require(head == APP_HEAD, 'app-head')", "    require(head == APP_HEAD, 'app-head')\n    require(command(['/usr/bin/git','-C',str(CANDIDATE),'rev-parse','HEAD:openplan']).decode().strip() == "+repr(TREE)+", 'app-tree')")
    put('app_binding_v1.py',app)
    att=rebound(originals['attest_start_v1.py'].decode()).replace(sha(V6/'app_binding_v1.py'),sha(DURABLE/'templates/app_binding_v1.py'))
    put('attest_start_v1.py',att)
    runner=rebound(originals['run_stage.sh'].decode())
    runner=runner.replace('active-check|checkout) controller=app_binding_v1.py; memory=512M ;;',
        'active-check) controller=app_binding_v1.py; memory=512M ;;\n  checkout) controller=app_binding_v1.py; memory=1G ;;')
    runner=runner.replace('--dev /dev --proc /proc \\', '--dev /dev --proc /proc --dir /dev/shm \\')
    put('run_stage.sh',runner);(DURABLE/'templates/run_stage.sh').chmod(0o700)
    binding=json.loads(originals['binding-private.json'])
    for key in ['appHead','helperHead','producer']:
        binding[key]=HEAD
    binding['files']['memory_storage.py']=''
    binding['files']={n:sha(DURABLE/'templates'/n) for n in binding['files']}
    js('binding-private.json',binding)
    binding=json.loads(originals['private-bindings.json'])
    binding['v6-packet-inventory-before.json']='';binding['memory_storage.py']=''
    js('private-bindings.json',{n:sha(DURABLE/'templates'/n) for n in binding})
    js('template-binding.json',{n:sha(DURABLE/'templates'/n) for n in ['helper.py','policy.py']})
    sealed={p.name:{'sha256':sha(p),'mode':p.stat().st_mode&511} for p in sorted((DURABLE/'templates').iterdir())}
    put('operation-files.sha256',''.join(v['sha256']+'  '+ROOT+'/'+n+'\n' for n,v in sealed.items()))
    sealed['operation-files.sha256']={'sha256':sha(DURABLE/'templates/operation-files.sha256'),'mode':0o600}
    for n in ['helper.py','policy.py','observer.py','observer_transport.py','app_binding_v1.py','attest_start_v1.py','run_stage.sh']:
        text=(DURABLE/'templates'/n).read_text()
        (HERE/'templates').mkdir(exist_ok=True)
        (HERE/'templates'/n).write_text(text)
        (HERE/(n+'.patch')).write_text(''.join(difflib.unified_diff(originals[n].decode().splitlines(True),text.splitlines(True),fromfile='retained-v6/'+n,tofile='memory/'+n,n=0)))
    migrations=json.loads(originals['migrations.json'])
    assert len(migrations)==420
    assert all(sha(REPO/n)==value for n,value in migrations.items())
    source={'head':HEAD,'appTree':TREE,'targetProposal':target,'targetAllocated':False,'root':ROOT,
            'durable':str(DURABLE),'api':'http://127.74.19.13:29952','web':'http://127.74.19.13:3587',
            'names':names,'sealed':sealed,'migrationFiles':migrations,
            'baselineFiles':manifest['files'],'operatingStages':0,'candidateCreated':False,
            'executionBlocked':True,'bindingState':'pre-correction; final accepted source rebind required'}
    (DURABLE/'records/packet.json').write_text(json.dumps(source,indent=2)+'\n')
    # Public fields contain hashes and identifiers, never the copied environments.
    (HERE/'packet.json').write_text(json.dumps(source,indent=2)+'\n')
    print(json.dumps({'preparedOnly':True,'sealedFiles':len(sealed),'migrations':420,'operatingStages':0}))


if __name__=='__main__':
    main()
