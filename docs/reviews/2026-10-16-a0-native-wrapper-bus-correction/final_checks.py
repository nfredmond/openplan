#!/usr/bin/python3
"""Check retained custody, prepared inputs and refusal without subject transports."""
import importlib.util
import json
import os
from pathlib import Path
import sys
import types

import prepare
import run_private


def limits_check(out):
    expected={'memory.max':'1073741824','memory.swap.max':'0','cpu.max':'50000 100000'}
    def probe(module):
        assert module.require_limits(expected)==expected
        rows=[]
        for key in expected:
            fault=dict(expected);fault[key]='MISSING'
            try:module.require_limits(fault)
            except SystemExit as error:
                assert str(error).startswith('MISSING_BOUNDED_PARENT:')
            else:raise AssertionError('bounded-parent-missing-limit-not-refused')
            rows.append(key)
        return rows
    path=out/'runner-subject.py';original=Path(run_private.__file__).read_bytes()
    with path.open('xb') as stream:stream.write(original)
    path.chmod(0o600)
    mode=path.stat().st_mode&0o777
    rows=[]
    for name in ['baseline','harmless','guard-omitted','restored']:
        try:
            if name=='harmless':path.write_bytes(original+b'\n# Harmless private runner comment.\n')
            elif name=='guard-omitted':
                anchor="if values!={'memory.max':'1073741824','memory.swap.max':'0','cpu.max':'50000 100000'}:"
                assert original.decode().count(anchor)==1
                path.write_text(original.decode().replace(anchor,'if False:',1))
            with (out/(name+'-runner-input.py')).open('xb') as retained:retained.write(path.read_bytes())
            namespace=types.ModuleType('bounded_parent_subject')
            namespace.__file__=str(path)
            exec(compile(path.read_text(),str(path),'exec'),namespace.__dict__)
            try:probe(namespace)
            except AssertionError as error:
                assert name=='guard-omitted' and str(error)=='bounded-parent-missing-limit-not-refused'
                outcome='KILLED'
            else:
                assert name!='guard-omitted';outcome='SURVIVED' if name=='harmless' else 'PASS'
            rows.append({'trial':name,'outcome':outcome})
        finally:path.write_bytes(original)
        assert path.read_bytes()==original and path.stat().st_mode&0o777==mode
    prepare.write(out/'runner-controls.json',{'rows':rows,'restoredSHA256':prepare.sha(path),'restoredMode':oct(mode),
                  'blind':'Pure limit-value refusal only. Actual test cgroup is checked separately; no cgroup or manager mutation.'})
    return rows


def verify_pins(directory):
    pins=json.loads((directory/'evidence-pins.json').read_text())
    for name,expected in pins['public'].items():
        path=directory/name
        assert path.stat().st_size==expected['bytes'] and prepare.sha(path)==expected['sha256'],name
    root=Path(pins['privateRoot']);manifest=pins['privateManifest']
    assert prepare.sha(root/manifest['path'])==manifest['sha256']
    files=json.loads((root/manifest['path']).read_text())
    assert len(files)==manifest['entries']
    for name,expected in files.items():
        path=root/name
        assert not path.is_symlink() and path.is_file(),name
        assert path.stat().st_size==expected['bytes'] and prepare.sha(path)==expected['sha256'],name
        assert oct(path.stat().st_mode&0o777)==expected['mode'],name
    for name,expected in pins['selectedPrivateEvidence'].items():assert prepare.sha(root/name)==expected,name
    return {'public':len(pins['public']),'private':len(files),'selectedPrivate':len(pins['selectedPrivateEvidence'])}


def main():
    os.umask(0o077)
    out=prepare.ROOT/'final-trial02';out.mkdir(mode=0o700)
    resource=run_private.limits()
    syntax=[]
    for path in [*Path(__file__).parent.glob('*.py'),*prepare.SOURCE.glob('*.py')]:
        compile(path.read_text(),str(path),'exec');syntax.append(str(path))
    pins={'r2':verify_pins(prepare.REPO/'docs/reviews/2026-10-16-a0-native-wrapper-corrections'),
          'review':verify_pins(prepare.REVIEW)}
    sys.path.insert(0,str(prepare.ROOT/'templates'))
    import controller,journal,policy
    controller.cgroup()
    package=controller.sources()
    plan=json.loads((prepare.ROOT/'plan.json').read_text())
    for root in [prepare.OLD,prepare.OLD.parent/(prepare.OLD.name+'-r2')]:
        old=json.loads((root/'plan.json').read_text())
        assert plan['database']!=old['database']
        assert set(plan['fixture'].values()).isdisjoint(old['fixture'].values())
    assert len(set(plan['fixture'].values()))==len(plan['fixture'])
    prepare.emit_sql(out/'rebuilt-sql',prepare.ROOT/'templates')
    sql=json.loads((prepare.ROOT/'prepared-sql/pins.json').read_text())
    for name,value in sql['files'].items():
        assert prepare.sha(out/'rebuilt-sql'/name)==value['sha256']
        assert (out/'rebuilt-sql'/name).read_bytes()==(prepare.ROOT/'prepared-sql'/name).read_bytes()
    calls=[];original=journal.subprocess
    def forbidden(*args,**kwargs):
        calls.append(True);raise AssertionError('subject-external-transport-forbidden')
    journal.subprocess=types.SimpleNamespace(Popen=forbidden,PIPE=-1)
    try:
        try:controller.launch('observe')
        except ValueError as error:assert str(error)=='MISSING_ROOT_ADMISSION:observe'
        else:raise AssertionError('Missing root admission was accepted')
    finally:journal.subprocess=original
    assert not calls
    assert not (prepare.ROOT/'admissions').exists() and not (prepare.ROOT/'stages').exists()
    controls=json.loads((prepare.ROOT/'controls-trial-02/result.json').read_text())
    rows=limits_check(out)
    preservation={}
    for name,root in json.loads((prepare.ROOT/'protected-roots.json').read_text()).items():
        after=prepare.inventory(Path(root));before=json.loads((prepare.ROOT/(name+'-before.json')).read_text())
        after_path=prepare.ROOT/(name+'-after-trial02.json')
        prepare.write(after_path,after)
        assert before==after,name+' private bytes/modes/entries changed'
        preservation[name]={'entries':len(after),'beforeSHA256':prepare.sha(prepare.ROOT/(name+'-before.json')),
                            'afterSHA256':prepare.sha(after_path),'exact':True}
    result={'pins':pins,'syntaxFiles':len(syntax),'limits':resource,'runnerControls':rows,
            'preservation':preservation,'rebuiltSQL':len(sql['files']),'composedTrials':len(controls['rows']),
            'packageSHA256':package,'planSHA256':prepare.sha(prepare.ROOT/'plan.json'),
            'appTree':policy.TREE,'connectorTree':'228ce912b1cf63dba408445422dc6e2b690d91f4',
            'SQL18SHA256':prepare.sha(prepare.REPO/controller.SQL18),
            'refusal':'MISSING_ROOT_ADMISSION:observe','subjectTransportCalls':len(calls),
            'nativeStagesExecuted':0,'databaseAllocated':False,'freshIndependentReview':'REQUIRED'}
    prepare.write(out/'result.json',result)
    print(json.dumps({'pinsMatched':True,'protectedPrivateRoots':len(preservation),'rebuiltSQL':len(sql['files']),
                      'composedTrials':len(controls['rows']),'refusal':result['refusal'],'nativeStagesExecuted':0}))


if __name__=='__main__':main()
