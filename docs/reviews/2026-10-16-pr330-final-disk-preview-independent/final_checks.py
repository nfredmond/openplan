"""Final local integrity, stage-plan and review-unit readback. No stage runs."""
import ast
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import types

sys.path.insert(0,str(Path(__file__).parent))
import review_checks as r


def plan_check(storage, app):
    allocate = next(n for n in ast.parse(storage).body if isinstance(n,ast.FunctionDef) and n.name == 'allocate')
    calls = [ast.unparse(n) for n in ast.walk(allocate) if isinstance(n,ast.Call)]
    r.require('m.observe_capacity()' in calls,'allocation-capacity-composed')
    for name,before,after in [('build','space = headroom()','write_once('),
        ('start','admitted_archive = memory_storage.startup_archive()','os.execve(')]:
        fn = next(n for n in ast.parse(app).body if isinstance(n,ast.FunctionDef) and n.name == name)
        text = ast.unparse(fn)
        r.require(before in text and text.index(before) < text.index(after), 'stage-boundary-order')


def resource_check(values):
    r.require(values['memory.max'] == str(1024**3) and values['memory.swap.max'] == '0'
        and values['memory.swap.current'] == '0','pure-unit-memory')
    quota,period = map(int,values['cpu.max'].split())
    r.require(period > 0 and 0 < quota <= period//2,'pure-unit-cpu')


def main():
    os.umask(0o077)
    source = r.NEW/'templates'
    storage = (source/'storage_stage.py').read_text(); app = (source/'app_binding_v1.py').read_text()
    plan_check(storage,app); plan_check(storage+'\n# Harmless plan note.\n',app)
    r.reject(lambda:plan_check(storage.replace('capacity=m.observe_capacity()','capacity={}'),app), 'allocation-capacity-composed')
    r.reject(lambda:plan_check(storage,app.replace('space = headroom()','space = {}')), 'stage-boundary-order')
    recipe = (r.PUBLIC/'parent_recipe.sh').read_text()
    embedded = recipe.split("<<'PY'\n",1)[1].split('\nPY\n',1)[0]
    tree = ast.parse(embedded)
    expr = next(n.value.value for n in ast.walk(tree) if isinstance(n,ast.Assign)
        and any(isinstance(t,ast.Name) and t.id == 'required' for t in n.targets))
    stages = ast.literal_eval(expr)
    r.require(set(stages) == {'allocate','preflight','restore','upgrade','services','active-check',
        'checkout','build','archive','start','attest','post-journey'}, 'parent-stage-census')
    r.require(stages['build'] == ['receipts/execution/checkout-ready.json'] and
        stages['start'] == ['build-record/archive-ready.json','receipts/execution/build-result.json'], 'parent-predecessors')
    for path in [r.PUBLIC/'parent_recipe.sh',source/'run_stage.sh']:
        result = subprocess.run(['/bin/sh','-n',str(path)],capture_output=True,timeout=5)
        r.require(result.returncode == 0,'shell-syntax')
    saved = {n:sys.modules.get(n) for n in ['journal','memory_storage']}
    try:
        for name in saved:
            module = types.ModuleType(name)
            module.__dict__.update(r.namespace((source/(name+'.py')).read_text()))
            sys.modules[name] = module
        ns = r.namespace(storage)
        try: ns['admission']()
        except FileNotFoundError as error:
            r.require(Path(error.filename) == r.NEW/'admission.json','actual-missing-admission-path')
        else: raise ValueError('actual-missing-admission-not-refused')
    finally:
        for name,value in saved.items():
            if value is None: sys.modules.pop(name,None)
            else: sys.modules[name] = value
    # Retain the failed own specimen before restoring it. This never touches a
    # parent template, packet, old packet, donor or prospective working root.
    failed = r.OWN/'owner-rerun/templates'
    retained = r.OWN/'failed-02-specimen'; retained.mkdir(mode=0o700)
    restored = []
    for name,expected in r.read(r.NEW/'packet.json')['sealed'].items():
        if r.sha(failed/name) != expected['sha256']:
            shutil.copyfile(failed/name,retained/name)
            shutil.copyfile(source/name,failed/name); restored.append(name)
    packet = r.read(r.NEW/'packet.json')
    for name,expected in packet['sealed'].items():
        r.require(r.sha(source/name) == r.sha(failed/name) == expected['sha256'],'final-runtime-seal')
    r.require(r.snapshot(r.OLD) == r.read(r.NEW/'records/old-packet-before.json'), 'final-old-preservation')
    r.require(not Path(packet['root']).exists() and not Path(packet['root']).is_symlink() and
        not (r.NEW/'admission.json').exists() and not (r.NEW/'journal').exists(), 'final-no-operation')
    group = Path('/sys/fs/cgroup')/Path('/proc/self/cgroup').read_text().split('0::',1)[1].strip().lstrip('/')
    values = {n:(group/n).read_text().strip() for n in ['memory.max','memory.swap.max','memory.swap.current','memory.peak','cpu.max','memory.events']}
    resource_check(values); resource_check({**values,'note':'harmless'})
    r.reject(lambda:resource_check({**values,'memory.swap.max':'1'}),'pure-unit-memory')
    r.reject(lambda:resource_check({**values,'cpu.max':'50001 100000'}),'pure-unit-cpu')
    result = {'sourceCommit':r.SUBJECT,'stagePredecessors':stages,'shellSyntax':True,
        'planCommentSurvived':True,'planFaults':['allocation-capacity-composed','stage-boundary-order'],
        'actualAdmissionFileAbsentRefusal':True,'reviewUnitResources':values,
        'resourceMetadataCommentSurvived':True,'resourceMetadataFaults':['pure-unit-memory','pure-unit-cpu'],
        'failedOwnSpecimenRetainedAndRestored':restored,'runtimeSealsMatched':42,
        'old70EntriesMatched':True,'workingAdmissionJournalAbsent':True,
        'driverSHA256':r.sha(Path(__file__)),'reviewDriverSHA256':r.sha(Path(__file__).parent/'review_checks.py'),
        'networkDeviation':{'source':'npm update notifier during required direction check',
            'request':'GET https://registry.npmjs.org/npm','status':200,'observedFetchMilliseconds':486,
            'authorized':False},'operatingStages':0}
    r.put('final-check.json',result)
    print(json.dumps({'finalChecksFinished':True,'operatingStages':0}))


if __name__ == '__main__': main()
