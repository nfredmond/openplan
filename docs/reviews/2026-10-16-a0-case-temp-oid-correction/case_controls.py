#!/usr/bin/python3
"""Real case/cleanup composition. Only Popen is inert; replies remain synthetic."""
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
        self.data=self.getvalue();super().close()


def probe(out, subject, scenario):
    out.mkdir(mode=0o700)
    sys.path.insert(0,str(subject))
    for name in ['controller','journal','policy','cases','fixture']:sys.modules.pop(name,None)
    import controller, journal, policy
    root=out/'state'
    name=scenario.get('case','limited');mutation=scenario.get('mutation')
    stage='mutation-'+mutation if mutation else 'case-'+name
    for directory in [root/'stages'/stage/'controller',root/'stages/observe',root/'stages/allocate']:
        directory.mkdir(mode=0o700,parents=True,exist_ok=True)
    plan=json.loads((prepare.ROOT/'plan.json').read_text())
    old=prepare.OLD.parent/(prepare.OLD.name+'-r3')/'stages/observe/controller'
    descriptor=(old/'request-006/stdout.bin').read_bytes()
    identity=dict(json.loads((old/'request-007/stdout.bin').read_text()),oid=5,database=plan['database'])
    scope={'synthetic':'same original scope'}
    journal.record(root/'stages/observe/observed.json',{'native':identity,'container':json.loads(descriptor),'originalScope':scope})
    journal.record(root/'stages/allocate/target.json',identity)
    pin={'sha256':'a'*64,'owner':'postgres','definer':True,'volatility':'v','config':[policy.PATH],'acl':[]}
    functions={key:dict(pin) for key in [policy.FINISH,policy.VALIDATOR]}
    controller.ROOT=root
    obj=controller.Controller(stage,plan,{'functionPins':functions})
    seen=[];calls=[];case_inputs=[];counts={'scope':0,'definitions':0,'snapshot':0}
    original=journal.subprocess
    class Process:
        def __init__(self,argv,stdin,stdout,stderr,env):
            assert env=={'PATH':'/usr/bin:/bin','HOME':'/home/nathaniel','LANG':'C.UTF-8'},'case-child-environment-differs'
            request=sorted(obj.t.root.glob('request-*'))[-1]
            intent=json.loads((request/'intent.json').read_text())
            assert intent['environment']==env and intent['argv']==argv,'case-request-intent-differs'
            assert (request/'input.bin').is_file(),'case-input-not-retained-before-dispatch'
            self.argv=argv;self.stdin=Pipe();self.stdout=stdout;self.stderr=stderr;self.pid=82000+len(calls);calls.append(argv)
        def wait(self,timeout):
            if self.argv[:2]==['/usr/bin/docker','inspect']:
                self.stdout.write(descriptor);return 0
            assert self.argv in [obj.argv(obj.db),obj.argv('postgres')],'case-command-scope-differs'
            sql=self.stdin.data.decode()
            request=sorted(obj.t.root.glob('request-*'))[-1]
            assert (request/'input.bin').read_bytes()==self.stdin.data,'case-journal-query-differs'
            code=0
            if "'applicationName'" in sql:
                assert "'oid',(SELECT oid::pg_catalog.int8 FROM pg_database" in sql,'case-native-main-cast-missing'
                seen.append('native');response=identity
            elif "'databases'" in sql:
                counts['scope']+=1;seen.append('scope')
                response={'synthetic':'changed scope'} if scenario.get('fault')=='scope' and counts['scope']==2 else scope
            elif 'SELECT json_object_agg(oid::' in sql:
                counts['definitions']+=1;seen.append('definitions');response=copy.deepcopy(functions)
                if scenario.get('fault')=='definition' and counts['definitions']==2:response[policy.FINISH]['sha256']='b'*64
            elif 'CREATE TEMP TABLE a0_snapshot' in sql:
                counts['snapshot']+=1;seen.append('snapshot')
                response={'synthetic':'changed snapshot' if scenario.get('fault')=='snapshot' and counts['snapshot']==2 else 'same snapshot'}
            elif "'caseBackend'" in sql:
                seen.append('case');case_inputs.append(sql)
                assert 'public.finish_assistant_provider_turn(' in sql and 'public.valid_assistant_native_limit_receipt(' in sql,'case-production-calls-missing'
                assert 'ROLLBACK;' in sql and "'rollback'" in sql,'case-same-backend-rollback-construction-missing'
                if name=='shadow':
                    assert 'CREATE DOMAIN pg_temp.jsonb AS pg_catalog.text;' in sql and 'CREATE DOMAIN pg_temp.uuid AS pg_catalog.text;' in sql,'case-shadow-construction-missing'
                cast="'caseTempSchema',pg_my_temp_schema()::pg_catalog.int8" in sql
                schema=scenario.get('schema',0)
                # Synthetic type behavior is selected from the ACTUAL generated projection.
                value=schema if cast else str(schema)
                if 'responseSchema' in scenario:value=scenario['responseSchema']
                backend=scenario.get('backend',777)
                output='t\n'+json.dumps({'caseBackend':backend})+'\n'+json.dumps({'caseTempSchema':value})+'\n'
                if mutation:
                    assert mutation=='validator-accept-all' and 'RETURN true;' in sql,'expected-fault-construction-missing'
                    self.stderr.write(b'ERROR: a0-assert:scope-userId\n');code=1
                else:output+=json.dumps({'rollback':True},separators=(',',':'))+'\n'
                self.stdout.write(output.encode());return code
            elif "'backendGone'" in sql:
                seen.append('absence')
                if scenario.get('error') is None:
                    assert 'WHERE pid=777' in sql,'case-cleanup-wrong-backend'
                    assert 'relnamespace='+str(scenario.get('schema',0)) in sql and 'typnamespace='+str(scenario.get('schema',0)) in sql,'case-cleanup-wrong-schema'
                response={'backendGone':True,'relationsGone':True,'typesGone':True}
                if scenario.get('fault') in response:response[scenario['fault']]=False
            else:raise AssertionError('unrecognized-case-query')
            self.stdout.write((json.dumps(response)+'\n').encode());return 0
    journal.subprocess=types.SimpleNamespace(Popen=Process,PIPE=-1)
    error=None
    try:
        try:obj.case(name,mutation)
        except ValueError as caught:error=str(caught)
    finally:journal.subprocess=original;sys.path.remove(str(subject))
    receipt=obj.path/'case.json'
    detail={'scenario':scenario['name'],'error':error,'queries':seen,'sqlRequests':len(seen),
        'PopenCalls':len(calls),'caseReceipt':receipt.exists(),'nativeOperations':0,
        'evidence':'synthetic replies through inert Popen; no native pg_my_temp_schema observation'}
    prepare.write(out/'result.json',detail)
    assert len(case_inputs)==1,'case-query-not-reached'
    assert "'caseBackend',pg_backend_pid()" in case_inputs[0],'case-backend-projection-differs'
    expected=scenario.get('error')
    if expected:
        assert error==expected and not receipt.exists(),scenario['oracle']
    else:
        if error=='case-native-session-custody':raise AssertionError('case-temp-oid-readback-not-reached')
        assert error is None,'case-unexpected-error:'+str(error)
        assert 'absence' in seen,'case-absence-readback-not-reached'
        assert counts['snapshot']==2,'case-target-readback-not-reached'
        assert counts['definitions']==2,'case-definition-readback-not-reached'
        assert counts['scope']==2,'case-scope-readback-not-reached'
        assert seen==['native','scope','definitions','snapshot','case','absence','snapshot','definitions','scope'],'case-readback-order-differs'
        assert receipt.exists(),'case-final-receipt-missing'
        saved=json.loads(receipt.read_text())
        assert saved['observedExpectedFailure']==bool(mutation),'case-expected-failure-receipt-differs'
    assert len(case_inputs)==1,'case-query-not-reached'
    return detail


def trial(subject,out):
    out.mkdir(mode=0o700)
    # Raw strings stay invalid even if they resemble a legitimate zero OID.
    scenarios=[
        {'name':'raw-zero','responseSchema':'0','error':'case-native-session-custody','oracle':'case-raw-zero-not-refused'},
        {'name':'bool-temp','responseSchema':False,'error':'case-native-session-custody','oracle':'case-bool-temp-not-refused'},
        {'name':'negative-temp','schema':-1,'error':'case-native-session-custody','oracle':'case-negative-temp-not-refused'},
        {'name':'bool-backend','backend':True,'error':'case-native-session-custody','oracle':'case-bool-backend-not-refused'},
        {'name':'zero-backend','backend':0,'error':'case-native-session-custody','oracle':'case-zero-backend-not-refused'},
        {'name':'string-backend','backend':'777','error':'case-native-session-custody','oracle':'case-string-backend-not-refused'},
        {'name':'numeric-zero'},
        {'name':'shadow-positive','case':'shadow','schema':888},
        {'name':'shadow-zero','case':'shadow','schema':0,'error':'case-shadow-temp-schema','oracle':'case-shadow-zero-not-refused'},
        {'name':'expected-failure-numeric-zero','case':'scope-userId','mutation':'validator-accept-all'},
        {'name':'expected-failure-raw-zero','case':'scope-userId','mutation':'validator-accept-all','responseSchema':'0','error':'case-native-session-custody','oracle':'case-expected-failure-raw-zero-not-refused'},
    ]
    for key in ['backendGone','relationsGone','typesGone']:
        scenarios.append({'name':'not-'+key,'fault':key,'error':'post-case-native-session-absence','oracle':'case-'+key+'-not-refused'})
    for label,error in [('snapshot','rollback-state'),('definition','definition-sha-public.finish_assistant_provider_turn(pg_catalog.uuid,pg_catalog.uuid,pg_catalog.uuid,pg_catalog.uuid,pg_catalog.text,pg_catalog.jsonb,pg_catalog.jsonb,pg_catalog.text)'),('scope','rollback-state')]:
        scenarios.append({'name':'changed-'+label,'fault':label,'error':error,'oracle':'case-'+label+'-restoration-not-refused'})
    rows=[probe(out/s['name'],subject,s) for s in scenarios]
    prepare.write(out/'result.json',{'rows':rows,'nativeOperations':0,'PopenOnlyInert':True})
    print('PASS ordinary and expected-failure case cleanup, type/session/zero guards and all readbacks')


def main():
    os.umask(0o077)
    if len(sys.argv)==4 and sys.argv[1]=='--trial':trial(Path(sys.argv[2]),Path(sys.argv[3]));return
    tag=sys.argv[1] if len(sys.argv)==2 else 'trial-01'
    assert tag in ['trial-01','trial-02']
    root=prepare.ROOT/('case-controls-'+tag);root.mkdir(mode=0o700)
    text=(prepare.SOURCE/'controller.py').read_text()
    absence=next(line for line in text.splitlines() if line.strip().startswith('gone=json.loads(self.sql('))
    faults={
        'cast-removed':("'caseTempSchema',pg_my_temp_schema()::pg_catalog.int8","'caseTempSchema',pg_my_temp_schema()",'case-temp-oid-readback-not-reached'),
        'string-normalized':("            p.require(type(fields.get('caseBackend'))", "            fields['caseTempSchema']=int(fields['caseTempSchema'])\n            p.require(type(fields.get('caseBackend'))",'case-raw-zero-not-refused'),
        'bool-temp':("type(fields.get('caseTempSchema')) is int","isinstance(fields.get('caseTempSchema'),int)",'case-bool-temp-not-refused'),
        'negative-temp':("fields['caseTempSchema'] >= 0","fields['caseTempSchema'] >= -1",'case-negative-temp-not-refused'),
        'bool-backend':("type(fields.get('caseBackend')) is int","isinstance(fields.get('caseBackend'),int)",'case-bool-backend-not-refused'),
        'zero-backend':("fields['caseBackend'] > 0","fields['caseBackend'] >= 0",'case-zero-backend-not-refused'),
        'backend-projection':("'caseBackend',pg_backend_pid()","'caseBackend',pg_my_temp_schema()",'case-backend-projection-differs'),
        'shadow-zero':("p.require(name != 'shadow' or fields['caseTempSchema'] > 0,'case-shadow-temp-schema')",'pass','case-shadow-zero-not-refused'),
        'absence-readback':(absence,"            gone={'backendGone':True,'relationsGone':True,'typesGone':True}",'case-absence-readback-not-reached'),
        'absence-guard':("p.same({'backendGone':True,'relationsGone':True,'typesGone':True},gone,'post-case-native-session-absence')",'pass','case-backendGone-not-refused'),
        'target-readback':('p.unchanged(before,self.snapshot())','pass','case-target-readback-not-reached'),
        'definition-readback':('p.installed(self.definitions(),definitions)','pass','case-definition-readback-not-reached'),
        'scope-readback':("            self.original_scope()\n        p.same(expected_failure", "            pass\n        p.same(expected_failure",'case-scope-readback-not-reached'),
        'wrong-backend':("str(fields['caseBackend'])","str(fields['caseBackend']+1)",'case-cleanup-wrong-backend'),
        'wrong-schema':("str(fields['caseTempSchema'])","str(fields['caseTempSchema']+1)",'case-cleanup-wrong-schema'),
    }
    # Only the case occurrence changes where race cleanup shares an expression.
    rows=[]
    retained=[]
    if tag=='trial-02':
        old=prepare.ROOT/'case-controls-trial-01'
        for name in list(faults)[:6]:retained.append(json.loads((old/name/'receipt.json').read_text()))
        faults={k:v for k,v in faults.items() if k not in list(faults)[:6]}
    for name,fault in [('baseline',None),('harmless-comment',None),*faults.items(),('restored',None)]:
        directory=root/name;directory.mkdir(mode=0o700);subject=directory/'subject';subject.mkdir(mode=0o700)
        for file in prepare.RUNTIME:
            path=subject/file;path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
            path.write_bytes((prepare.SOURCE/file).read_bytes());path.chmod(0o600)
        path=subject/'controller.py';original=path.read_bytes()
        originals={n:{'sha256':prepare.sha(subject/n),'mode':oct((subject/n).stat().st_mode&0o777)} for n in prepare.RUNTIME}
        if fault:
            assert fault[0] in text,(name,'anchor missing')
            path.write_text(text.replace(fault[0],fault[1],1))
        elif name=='harmless-comment':path.write_bytes(original+b'\n# Harmless case-session control comment.\n')
        (directory/'executed-controller.py').write_bytes(path.read_bytes())
        prepare.write(directory/'executed-subject.json',{n:prepare.sha(subject/n) for n in prepare.RUNTIME})
        with (directory/'stdout.log').open('xb') as out,(directory/'stderr.log').open('xb') as err:
            try:
                process=subprocess.run([sys.executable,'-B',str(Path(__file__).resolve()),'--trial',str(subject),str(directory/'state')],stdout=out,stderr=err,timeout=45,
                    env={'PATH':'/usr/bin:/bin','HOME':str(prepare.ROOT/'home'),'LANG':'C.UTF-8','PYTHONDONTWRITEBYTECODE':'1'})
            finally:path.write_bytes(original)
        restored={n:{'sha256':prepare.sha(subject/n),'mode':oct((subject/n).stat().st_mode&0o777)} for n in prepare.RUNTIME}
        assert restored==originals,'case-source-restoration-failed'
        if fault:
            assert process.returncode==1 and 'AssertionError: '+fault[2] in (directory/'stderr.log').read_text(),(name,(directory/'stderr.log').read_text()[-2000:])
            outcome='KILLED'
        else:
            assert process.returncode==0,(name,(directory/'stderr.log').read_text()[-2000:]);outcome='SURVIVED' if name=='harmless-comment' else 'PASS'
        row={'trial':name,'outcome':outcome,'exitCode':process.returncode,'assertion':fault[2] if fault else None,
            'restored':restored,'stdoutSHA256':prepare.sha(directory/'stdout.log'),'stderrSHA256':prepare.sha(directory/'stderr.log')}
        prepare.write(directory/'receipt.json',row);rows.append(row)
    if tag=='trial-02':
        prepare.write(prepare.ROOT/'case-controls-result.json',{'rows':[rows[0],rows[1],*retained,*rows[2:]],'priorAcceptedFaults':6,'currentTrials':len(rows),'failedInitialUnit':'backend-projection wrong intended assertion; no kill','nativeOperations':0})
    prepare.write(root/'result.json',{'rows':rows,'nativeOperations':0,
        'blind':'Synthetic replies selected from generated SQL cannot establish parsing, native OID values, cast execution, temporary schemas, RLS, rollback or actual restoration.'})
    print(json.dumps({'trials':len(rows),'namedFaults':len(faults),'harmlessSurvivors':1,'restoration':'exact','nativeOperations':0}))


if __name__=='__main__':main()
