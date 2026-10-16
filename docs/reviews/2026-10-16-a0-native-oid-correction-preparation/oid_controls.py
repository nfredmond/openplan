#!/usr/bin/python3
"""Exercise real native query construction through real transport and inert Popen."""
import copy
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import types

import prepare


class Pipe(io.BytesIO):
    def close(self):
        self.data=self.getvalue()
        super().close()


def trial(subject, out):
    sys.path.insert(0,str(subject))
    import controller, journal, policy
    out.mkdir(mode=0o700)
    old=Path('/home/nathaniel/.local/state/openplan/a0-usage-limit-native-wrapper-20261016-r3/stages/observe/controller')
    raw=(old/'request-007/stdout.bin').read_bytes()
    assert prepare.sha(old/'request-007/stdout.bin')=='98037722bca388ec99cc548a35841057e5db13629b0126120a398d936121b908'
    old_input=(old/'request-007/input.bin').read_bytes()
    descriptor=(old/'request-006/stdout.bin').read_bytes()
    original=json.loads(raw)
    assert type(original['oid']) is str
    # Explicit synthetic fixture, never a conversion in production policy.
    numeric=dict(original,oid=5)
    plan=json.loads((prepare.ROOT/'plan.json').read_text())
    original_subprocess=journal.subprocess
    rows=[]

    def probe(name, response, expected=None, *, target=False, module=controller, old_query=False):
        root=out/name;root.mkdir(mode=0o700)
        (root/'stages/observe/controller').mkdir(mode=0o700,parents=True)
        module.ROOT=root
        obj=module.Controller('observe',plan,{})
        if target:
            obj.observation={'native':numeric}
            obj.target={'oid':5}
            obj.observation['container']=json.loads(descriptor)
        inputs=[]
        class Process:
            def __init__(self,argv,stdin,stdout,stderr,env):
                assert env=={'PATH':'/usr/bin:/bin','HOME':'/home/nathaniel','LANG':'C.UTF-8'},'identity-child-environment-not-exclusive'
                self.argv=argv;self.stdin=Pipe();self.stdout=stdout;self.pid=91000+len(inputs)
                request=sorted(obj.t.root.glob('request-*'))[-1]
                intent=json.loads((request/'intent.json').read_text())
                assert intent['argv']==argv and intent['environment']==env,'identity-intent-environment-differs'
                assert (request/'input.bin').is_file(),'identity-input-before-dispatch-missing'
            def wait(self,timeout):
                if self.argv[:2]==['/usr/bin/docker','inspect']:
                    self.stdout.write(descriptor)
                else:
                    assert self.argv==obj.argv(obj.db if target else 'postgres'),'identity-command-scope-differs'
                    data=self.stdin.data;inputs.append(data)
                    assert b"'oid',(SELECT oid::pg_catalog.int8 FROM pg_database WHERE datname=current_database())" in data or old_query,'generated-query-oid-cast-missing'
                    if not target:
                        expected_input=old_input if old_query else old_input.replace(b'SELECT oid FROM pg_database',b'SELECT oid::pg_catalog.int8 FROM pg_database')
                        assert data==expected_input,'identity-query-other-bytes-changed'
                    else:
                        assert b"current_database()<>"+prepare_literal(obj.db) in data,'identity-target-database-missing'
                        assert b'(SELECT oid FROM pg_database WHERE datname=current_database())<>5' in data,'identity-target-pin-missing'
                    self.stdout.write(response)
                return 0
        journal.subprocess=types.SimpleNamespace(Popen=Process,PIPE=-1)
        try:
            try:value=obj.native(catalog=not target)
            except ValueError as error:
                assert str(error)==expected,(name,'wrong-policy-refusal',str(error),expected)
                outcome={'refusal':str(error)}
            else:
                assert expected is None,'identity-'+name+'-not-refused'
                outcome={'accepted':True,'oidType':type(value['oid']).__name__}
            assert len(inputs)==1,'actual-native-query-not-reached'
            rows.append(dict(name=name,actualControllerNative=True,actualSQL=True,realTransport=True,
                subprocess='inert Popen',responseEvidence='captured failed r3 bytes' if response==raw else 'synthetic JSON fixture',**outcome))
        finally:journal.subprocess=original_subprocess

    def encoded(value):return (json.dumps(value)+'\n').encode()
    # Reproduce the original builder and raw response, with unchanged strict policy.
    old_module=types.ModuleType('recorded_r3_controller');old_module.__file__=str(subject/'controller.py')
    old_source=(prepare.OLD.parent/(prepare.OLD.name+'-r3')/'templates/controller.py').read_text()
    exec(compile(old_source,old_module.__file__,'exec'),old_module.__dict__)
    probe('original-r3-raw-string',raw,'native-oid',module=old_module,old_query=True)
    # The repaired query must still refuse the actual captured string.
    probe('corrected-raw-string',raw,'native-oid')
    probe('synthetic-numeric',encoded(numeric))
    probe('synthetic-harmless-field',encoded(dict(numeric,note='harmless')))
    for name,oid in [('string','5'),('boolean',True),('zero',0)]:
        probe(name,encoded(dict(numeric,oid=oid)),'native-oid')
    selected=dict(numeric,database=plan['database'])
    probe('target-numeric',encoded(selected),target=True)
    probe('wrong-positive',encoded(dict(selected,oid=6)),'native-oid-pin',target=True)
    prepare.write(out/'result.json',{'rows':rows,'nativeOperations':0,
        'blind':'Captured responses and inert Popen establish construction and policy only. No PostgreSQL parser, cast execution, Docker, subject manager, role or live identity is exercised.'})
    print('PASS actual native/query/transport composition; captured refusal separate from synthetic numeric success')


def prepare_literal(value):
    return ("'"+value.replace("'","''")+"'").encode()


def main():
    os.umask(0o077)
    if len(sys.argv)==4 and sys.argv[1]=='--trial':
        trial(Path(sys.argv[2]),Path(sys.argv[3]));return
    root=prepare.ROOT/'oid-controls-trial-01';root.mkdir(mode=0o700)
    faults={
        'remove-query-cast':('controller.py','SELECT oid::pg_catalog.int8 FROM pg_database','SELECT oid FROM pg_database','generated-query-oid-cast-missing'),
        'coerce-string':('policy.py',"require(type(value.get('oid')) is int and value['oid'] > 0, 'native-oid')","value['oid']=int(value['oid']); require(type(value.get('oid')) is int and value['oid'] > 0, 'native-oid')",'identity-original-r3-raw-string-not-refused'),
        'accept-boolean':('policy.py',"type(value.get('oid')) is int and value['oid'] > 0","isinstance(value.get('oid'), int) and value['oid'] > 0",'identity-boolean-not-refused'),
        'accept-zero':('policy.py',"type(value.get('oid')) is int and value['oid'] > 0","type(value.get('oid')) is int and value['oid'] >= 0",'identity-zero-not-refused'),
        'omit-oid-pin':('policy.py',"same(oid, value.get('oid'), 'native-oid-pin')",'pass','identity-wrong-positive-not-refused'),
    }
    rows=[]
    for name,fault in [('baseline',None),('harmless-controller',('controller.py',None)),('harmless-policy',('policy.py',None)),*faults.items(),('restored',None)]:
        directory=root/name;directory.mkdir(mode=0o700);subject=directory/'subject';subject.mkdir(mode=0o700)
        for file in prepare.RUNTIME:
            path=subject/file;path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
            path.write_bytes((prepare.SOURCE/file).read_bytes());path.chmod(0o600)
        original={n:{'sha256':prepare.sha(subject/n),'mode':oct((subject/n).stat().st_mode&0o777)} for n in prepare.RUNTIME}
        changed=None
        if fault:
            changed=subject/fault[0];before=changed.read_bytes()
            if fault[1] is None:changed.write_bytes(before+b'\n# Harmless identity control comment.\n')
            else:
                assert before.decode().count(fault[1])==1,(name,'anchor')
                changed.write_text(before.decode().replace(fault[1],fault[2],1))
            (directory/'mutated-input.py').write_bytes(changed.read_bytes())
        prepare.write(directory/'executed-subject.json',{n:prepare.sha(subject/n) for n in prepare.RUNTIME})
        with (directory/'stdout.log').open('xb') as out,(directory/'stderr.log').open('xb') as err:
            try:
                process=subprocess.run([sys.executable,'-B',str(Path(__file__).resolve()),'--trial',str(subject),str(directory/'state')],stdout=out,stderr=err,timeout=40,
                    env={'PATH':'/usr/bin:/bin','HOME':str(prepare.ROOT/'home'),'PYTHONDONTWRITEBYTECODE':'1','DBUS_SESSION_BUS_ADDRESS':'unix:path=/inert-canary','PGPASSWORD':'inert-canary','DOCKER_HOST':'inert-canary'})
            finally:
                if changed:changed.write_bytes(before)
        restored={n:{'sha256':prepare.sha(subject/n),'mode':oct((subject/n).stat().st_mode&0o777)} for n in prepare.RUNTIME}
        assert restored==original,'identity-exact-restoration-failed'
        expected=faults.get(name)
        if expected:
            assert process.returncode==1 and 'AssertionError: '+expected[3] in (directory/'stderr.log').read_text(),(name,(directory/'stderr.log').read_text()[-2000:])
            outcome='KILLED'
        else:
            assert process.returncode==0,(name,(directory/'stderr.log').read_text()[-2000:])
            outcome='SURVIVED' if fault else 'PASS'
        row={'trial':name,'outcome':outcome,'exitCode':process.returncode,'assertion':expected[3] if expected else None,'restored':restored,
            'stdoutSHA256':prepare.sha(directory/'stdout.log'),'stderrSHA256':prepare.sha(directory/'stderr.log')}
        prepare.write(directory/'receipt.json',row);rows.append(row)
    prepare.write(root/'result.json',{'rows':rows,'actualNativeQueryConstruction':True,'nativeOperations':0,
        'blind':'No live SQL, cast, role, manager or Docker execution; parent diagnostic pins are a separate native evidence tier.'})
    print(json.dumps({'trials':len(rows),'harmlessSurvivors':2,'namedFaults':len(faults),'restored':'exact','nativeOperations':0}))


if __name__=='__main__':main()
