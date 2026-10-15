"""Read-only preparation accounting. Does not admit an operating stage."""
import ast
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import urllib.request

HERE=Path(__file__).resolve().parent
REPO=HERE.parents[2]
PRIVATE=Path('/home/nathaniel/.local/state/openplan/pr330-memory-preview-20261015')
V6=Path('/home/nathaniel/.local/state/openplan/project-portfolio-skip-preview-20261015-v6')


def sha(path):
    h=hashlib.sha256()
    with path.open('rb') as stream:
        for b in iter(lambda:stream.read(1048576),b''):
            h.update(b)
    return h.hexdigest()


def main():
    os.umask(0o077)
    # Reuse the unchanged V6 file/mode inventory reader without importing mains.
    tree=ast.parse((V6/'helper.py').read_text())
    nodes=[n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name in {'sha','packet_inventory'}]
    scope={'Path':Path,'os':os,'hashlib':hashlib}
    exec(compile(ast.Module(body=nodes,type_ignores=[]),'retained-inventory-reader','exec'),scope)
    before=json.loads((PRIVATE/'records/v6-inventory-before.json').read_text())
    after=scope['packet_inventory'](V6)
    (PRIVATE/'records/v6-inventory-after.json').write_text(json.dumps(after,sort_keys=True,indent=2)+'\n')
    differences=[n for n in sorted(set(before)|set(after)) if before.get(n)!=after.get(n)]
    original=json.loads((HERE/'packet.json').read_text())
    current={n:sha(PRIVATE/'templates'/n) for n in original['sealed']}
    # Explicitly inventory provisional hash mismatches. No final seal is asserted.
    draft_drift=[n for n,v in original['sealed'].items() if current[n]!=v['sha256']]
    syntaxes=[]
    for path in sorted(HERE.glob('*.py'))+sorted((HERE/'templates').glob('*.py')):
        ast.parse(path.read_text());syntaxes.append(str(path.relative_to(HERE)))
    shell=[]
    for path in sorted((HERE/'templates').glob('*.sh'))+[HERE/'parent_recipe.sh']:
        result=subprocess.run(['/bin/sh','-n',str(path)],capture_output=True)
        shell.append({'path':str(path.relative_to(HERE)),'exit':result.returncode})
    gate=subprocess.run(['/bin/sh',str(HERE/'parent_recipe.sh'),'0'*40,'build'],capture_output=True)
    (PRIVATE/'records/parent-refusal.stderr').write_bytes(gate.stderr)
    mount=json.loads(subprocess.check_output(['/usr/bin/findmnt','-J','-T','/dev/shm','-o','TARGET,FSTYPE,OPTIONS']))
    available=int(next(x.split()[1] for x in Path('/proc/meminfo').read_text().splitlines()
        if x.startswith('MemAvailable:')))*1024
    total=528230211+3*1024**3+1024**3//2
    required=total+total//100+1024**3//4
    same={}
    for name in ['src/app/api/health/route.ts','src/lib/ops/migration-manifest.ts','next.config.ts']:
        def blob(head):
            return subprocess.check_output(['git','show',head+':openplan/'+name],cwd=REPO)
        old=blob('49e3fa2004c1336ffa36c134a8f21bcc2d72d327');new=blob(original['head'])
        same[name]={'sameBytes':old==new,'sha256':hashlib.sha256(new).hexdigest()}
    # Known-value scanner reads values only privately and emits no secret value.
    envs=json.loads((V6/'envs-private.json').read_text());app=json.loads((V6/'app-env-private.json').read_text())
    values={v for e in [*envs.values(),app] for k,v in e.items() if len(v)>12 and
        any(x in k for x in ['KEY','SECRET','PASSWORD','DATABASE_URL','DB_URI'])}
    public_files=[p for p in HERE.rglob('*') if p.is_file()]
    leaked=[]
    for path in public_files:
        text=path.read_text()
        if any(v in text for v in values):
            leaked.append(str(path.relative_to(HERE)))
    result={'preparedOnly':True,'executionBlocked':True,'sourceBinding':'pre-correction',
        'head':original['head'],'appTree':original['appTree'],'v6Entries':len(before),
        'v6Preserved':not differences,'v6Differences':differences,
        'v6BeforeSHA256':sha(PRIVATE/'records/v6-inventory-before.json'),
        'v6AfterSHA256':sha(PRIVATE/'records/v6-inventory-after.json'),
        'memoryRootExists':Path(original['root']).exists(),'candidateCreated':False,
        'capacity':{'rootfsFree':shutil.disk_usage(PRIVATE).free,'memoryFree':shutil.disk_usage('/dev/shm').free,
            'availableMemory':available,'durableRequired':required,'mount':mount,
            'durableAdmitted':shutil.disk_usage(PRIVATE).free>=required},
        'draftHashMismatches':draft_drift,'finalOperatingSealAccepted':False,
        'pythonParsed':syntaxes,'shellSyntax':shell,'parentGateExit':gate.returncode,
        'healthManifestSameAsV6':same,'knownValueLeaks':leaked,
        'databaseObservations':0,'applicationBuilds':0,'applicationServices':0,'browserSessions':0,
        'blindCategories':['no database/helper/process preservation acquisition',
            'no actual tmpfs application/native-addon execution or archive recovery',
            'known-value scan cannot exclude unknown secrets','no final corrected source binding or seal acceptance']}
    (PRIVATE/'records/preparation-audit.json').write_text(json.dumps(result,indent=2)+'\n')
    (HERE/'preparation-audit.json').write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps({'v6Preserved':result['v6Preserved'],'v6Entries':len(before),
        'source':'pre-correction','durableAdmitted':result['capacity']['durableAdmitted'],
        'parentGateExit':gate.returncode,'draftHashMismatches':draft_drift,'knownValueLeaks':leaked}))


if __name__=='__main__':
    main()
