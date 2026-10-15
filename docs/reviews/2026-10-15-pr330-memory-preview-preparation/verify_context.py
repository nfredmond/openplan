"""Actual namespace/npm stand-in. No application, database, or listener."""
import ast
import hashlib
import json
import os
from pathlib import Path
import subprocess
import types
import uuid

HERE=Path(__file__).resolve().parent
PRIVATE=Path('/home/nathaniel/.local/state/openplan/pr330-memory-preview-20261015')
VIRTUAL='/dev/shm/openplan-pr330-preview-20261015'


def load_app(text):
    m=types.ModuleType('app_fixture');m.__file__=str(HERE/'templates/app_binding_v1.py')
    exec(compile(text,m.__file__,'exec'),m.__dict__)
    return m


def main():
    os.umask(0o077)
    root=PRIVATE/'fixtures'/('context-'+uuid.uuid4().hex);root.mkdir(mode=0o700)
    (root/'app').mkdir(mode=0o700)
    for n in ['home','npm-cache','cache','tmp']:
        (root/n).mkdir(mode=0o700)
    (root/'app/package.json').write_text(json.dumps({'name':'private-context-stand-in','version':'0.0.0',
        'scripts':{'probe':'node probe.cjs'}}))
    (root/'app/probe.cjs').write_text("process.stdout.write(JSON.stringify({cwd:process.cwd(),path:process.env.PATH,heap:process.env.NODE_OPTIONS})+'\\n');\n")
    env={'PATH':'/usr/bin:/bin','HOME':VIRTUAL+'/home','TMPDIR':'/tmp',
         'npm_config_cache':VIRTUAL+'/npm-cache','XDG_CACHE_HOME':VIRTUAL+'/cache',
         'NODE_OPTIONS':'--max-old-space-size=320','NEXT_TELEMETRY_DISABLED':'1'}
    prefix=['/usr/bin/bwrap','--die-with-parent','--new-session','--unshare-pid','--unshare-ipc',
        '--unshare-uts','--unshare-cgroup','--ro-bind','/','/','--dev','/dev','--proc','/proc',
        '--tmpfs','/run','--dir','/dev/shm','--bind',str(root),VIRTUAL,
        '--bind',str(root/'tmp'),'/tmp','--unshare-net','--chdir',VIRTUAL+'/app']
    command=prefix+['/usr/bin/npm','--silent','run','probe']
    result=subprocess.run(command,env=env,capture_output=True,timeout=20)
    (root/'positive.stdout').write_bytes(result.stdout);(root/'positive.stderr').write_bytes(result.stderr)
    assert result.returncode==0, 'stand-in npm execution failed'
    value=json.loads(result.stdout)
    assert value['cwd']==VIRTUAL+'/app' and value['heap']==env['NODE_OPTIONS']
    # Run the retained npm PATH derivation function against this stand-in cwd.
    tree=ast.parse((HERE/'templates/attest_start_v1.py').read_text())
    nodes=[n for n in tree.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and
        t.id=='NPM_SOURCES' for t in n.targets) or isinstance(n,ast.FunctionDef) and n.name=='npm_child_path']
    app=types.SimpleNamespace(APP=Path(VIRTUAL+'/app'),sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest(),
        require=lambda v,r:None if v else (_ for _ in ()).throw(ValueError(r)))
    scope={'a':app,'Path':Path}
    exec(compile(ast.Module(body=nodes,type_ignores=[]),'npm-path-stand-in','exec'),scope)
    assert value['path']==scope['npm_child_path']('/usr/bin:/bin'), 'actual npm child PATH differs'
    # Harmless comment survives actual Node parsing and npm execution.
    original=(root/'app/probe.cjs').read_bytes()
    try:
        (root/'app/probe.cjs').write_bytes(original+b'// harmless comment\n')
        harmless=subprocess.run(command,env=env,capture_output=True,timeout=20)
        assert harmless.returncode==0 and json.loads(harmless.stdout)==value
    finally:
        (root/'app/probe.cjs').write_bytes(original)
    assert (root/'app/probe.cjs').read_bytes()==original
    # Binding before the writable /dev namespace cannot create the destination.
    bad=prefix.copy();index=bad.index('--bind');binding=bad[index:index+3];del bad[index:index+3]
    index=bad.index('--dev');bad[index:index]=binding
    broken=subprocess.run(bad+['/usr/bin/npm','--silent','run','probe'],env=env,capture_output=True,timeout=20)
    (root/'broken.stdout').write_bytes(broken.stdout);(root/'broken.stderr').write_bytes(broken.stderr)
    assert broken.returncode!=0 and b"Can't mkdir /dev/shm/openplan-pr330-preview-20261015: Read-only file system" in broken.stderr, 'early memory bind did not refuse'
    text=(HERE/'templates/app_binding_v1.py').read_text();m=load_app(text)
    observed={'memory.max':str(10*1024**3),'memory.swap.max':'0','memory.swap.current':'0',
        'cpu.max':'50000 100000','memory.events':'low 0\nhigh 0\nmax 0\noom 0\noom_kill 0\noom_group_kill 0\n',
        'memory.peak':'1'}
    assert m.budget(observed,'build')==observed
    fault={**observed,'cpu.max':'100000 100000'}
    try:
        m.budget(fault,'build')
    except ValueError as e:
        assert str(e)=='cgroup-cpu-bound'
    else:
        raise AssertionError('CPU fault accepted')
    mutant=load_app(text.replace('quota <= period//2','quota <= 2*period'))
    assert mutant.budget(fault,'build')==fault, 'CPU mutation did not reach removed bound'
    rows={'preparedOnly':True,'actualStandIn':True,'actualApplication':False,
        'harmless':'survived','mountOrderingFault':'early memory bind: mkdir Read-only file system',
        'npmPath':'actual stand-in child matches retained derivation',
        'CPU50Fault':'named refusal; old permissive predicate accepts the fault',
        'restored':(root/'app/probe.cjs').read_bytes()==original,
        'privateFixture':str(root),'outputSHA256':hashlib.sha256(result.stdout).hexdigest(),
        'blindCategories':['source bind uses a disk-backed private fixture inside a new namespace',
            'does not execute a real host tmpfs candidate or prove native addon loading',
            'no build, application startup, listener, database or browser']}
    (PRIVATE/'records/context.json').write_text(json.dumps(rows,indent=2)+'\n')
    (HERE/'context.json').write_text(json.dumps(rows,indent=2)+'\n')
    print(json.dumps({'standIn':'pass','restored':rows['restored']}))


if __name__=='__main__':
    main()
