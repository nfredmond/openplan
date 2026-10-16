#!/usr/bin/python3
"""Counterfactuals for manager environment and three preceding setup seams. No native transport or SQL parser."""
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import types

import prepare


def split_values(text):
    """Split this builder's finite SQL argument grammar, preserving quoted JSON."""
    parts=[];start=0;level=0;quoted=False;i=0
    while i<len(text):
        ch=text[i]
        if ch=="'":
            if quoted and i+1<len(text) and text[i+1]=="'":i+=2;continue
            quoted=not quoted
        elif not quoted:
            if ch=='(':level+=1
            elif ch==')':level-=1
            elif ch==',' and level==0:parts.append(text[start:i].strip());start=i+1
        i+=1
    assert not quoted and level==0,'Finite SQL argument grammar changed'
    parts.append(text[start:].strip());return parts


def unquote(text):
    assert text.startswith("'") and text.endswith("'"),'Expected generated SQL literal'
    return text[1:-1].replace("''", "'")


def insert(text):
    match=re.fullmatch(r'INSERT INTO public\.\w+\(([^)]+)\) VALUES\((.*)\);',text)
    assert match,'Expected finite INSERT shape'
    columns=match[1].split(',');values=split_values(match[2]);assert len(columns)==len(values)
    return dict(zip(columns,values))


def provider_check(plan,fixture,cases):
    claude=(prepare.REPO/'openplan/supabase/migrations/20261011000001_assistant_claude_connections.sql').read_text()
    opencode=(prepare.REPO/'openplan/supabase/migrations/20261011000002_assistant_opencode_connections.sql').read_text()
    assert 'FOREIGN KEY(connection_id,user_id,workspace_id,project_id,provider,auth_mode)' in claude
    assert 'REFERENCES public.assistant_provider_connections(id,user_id,workspace_id,project_id,provider,expected_auth_mode)' in claude
    rows=[]
    for provider,mode,source in [('claude','claude_subscription',claude),('opencode','opencode_api',opencode)]:
        pattern=re.search(r'assistant_provider_'+provider+r"_model CHECK \(provider<>'"+provider+r"' OR model_id ~ '([^']+)'\)",source)[1]
        assert "provider='"+provider+"' AND expected_auth_mode='"+mode+"'" in source
        selected=fixture.provider_plan(plan,provider)
        statements=fixture.provider_seed(plan,provider).splitlines()
        assert len(statements)==2
        connection,turn=map(insert,statements)
        ctuple=[unquote(connection[k]) for k in ['id','user_id','workspace_id','project_id','provider','expected_auth_mode']]
        ttuple=[unquote(turn[k]) for k in ['connection_id','user_id','workspace_id','project_id','provider','auth_mode']]
        assert ctuple==ttuple,'P2-2 provider connection tuple differs'
        assert ctuple[4]==provider and ctuple[5]==mode,'P2-2 connection auth mode differs from retained schema'
        assert re.fullmatch(pattern,unquote(turn['model_id'])),'P2-2 provider model violates retained constraint'
        assert unquote(turn['id'])!=plan['fixture']['turn'] and ctuple[0]!=plan['fixture']['connection'],'P2-2 provider fixture reused Codex identity'
        full_seed=fixture.seed(plan)
        assert fixture.provider_seed(plan,provider) in full_seed,'P2-2 provider rows missing from emitted seed'
        body=cases.body(provider+'-refusal',plan)
        assert not re.search(r'\b(UPDATE|ALTER|DROP|DISABLE)\b',body),'P2-2 refusal changes schema or Codex setup'
        match=re.search(r'SELECT pg_temp\.expect_state\((.*)\);',body)
        args=split_values(match[1]);statement=unquote(args[0])
        call=re.fullmatch(r'SELECT public\.finish_assistant_provider_turn\((.*)\)',statement)
        values=split_values(call[1]);i=selected['fixture']
        assert unquote(values[0])==unquote(turn['id'])==i['turn'],'P2-2 finish turn differs from seeded provider turn'
        assert unquote(values[1])==unquote(turn['attempt_id'])==i['attempt'],'P2-2 finish attempt differs'
        assert values[2]=='NULL' and unquote(values[3])==ctuple[0],'P2-2 finish caller connection differs'
        assert unquote(values[4])==unquote(connection['token_hash']),'P2-2 finish caller token differs'
        assert unquote(args[1])=='22023','P2-2 expected refusal weakened'
        assert "WHERE id="+fixture.literal(i['turn']) in body,'P2-2 validator selects another turn'
        report=fixture.receipt(selected)
        assert report['provider']=='codex' and report['model']==unquote(turn['model_id']) and report['authMode']==mode
        assert 'public.valid_assistant_native_limit_receipt(' in body
        rows.append({'provider':provider,'model':unquote(turn['model_id']),'compositeTupleMatches':True,
                     'callerMatches':True,'preparedSQLSTATE':'22023','nativeReached':False})
    return rows


class Pipe(io.BytesIO):
    def close(self):
        self.data=self.getvalue();super().close()


def integration(out,subject,plan,controller,journal,policy,mode='success'):
    root=out/mode;root.mkdir(mode=0o700)
    (root/'admissions').mkdir(mode=0o700)
    journal.record(root/'plan.json',plan)
    binding=root/'bindings';prepare.bindings(binding,subject)
    admission={'stage':'observe','packageSHA256':prepare.sha(binding/'package-pins.json'),
        'planSHA256':prepare.sha(root/'plan.json'),'predecessorSHA256':None,
        'sourceCommit':policy.SOURCE,'appTree':policy.TREE,'memoryBytes':1073741824,
        'swapBytes':0,'cpuPercent':50,'independentReviewSHA256':'b'*64}
    journal.record(root/'admissions/observe.json',admission)
    controller.ROOT=root;controller.BINDINGS=binding;controller.LOCK=root/'inert-compiler.lock'
    events=[];original=journal.subprocess
    original_native=controller.Controller.native;original_observed=controller.Controller.observed
    def native(self,**kwargs):return self.t.run(['inert-native-boundary'])
    def observed(self):return self.t.run(['inert-observation-boundary'])
    controller.Controller.native=native;controller.Controller.observed=observed
    class Process:
        def __init__(self,argv,stdin,stdout,stderr,env):
            manager=argv[0]=='/usr/bin/systemd-run'
            namespace=root/'stages/observe'/('manager' if manager else 'controller')
            request=sorted(namespace.glob('request-*'))[-1]
            intent=json.loads((request/'intent.json').read_text())
            assert intent.get('environment')==env,'manager-environment-intent-mismatch'
            assert (request/'input.bin').is_file() and (request/'stdout.bin').is_file() and (request/'stderr.bin').is_file(),'manager-request-custody-missing'
            base={'PATH':'/usr/bin:/bin','HOME':'/home/nathaniel','LANG':'C.UTF-8'}
            if manager:
                assert env.get('XDG_RUNTIME_DIR')=='/run/user/'+str(os.getuid()),'manager-user-bus-location-missing'
                assert env==dict(base,XDG_RUNTIME_DIR='/run/user/'+str(os.getuid())),'manager-environment-not-exclusive'
            else:
                assert env==base,'ordinary-environment-not-exclusive'
            journal.record(root/('process-env-%03d.json'%(len(events)+1)),{'manager':manager,'environment':env,'intentSHA256':prepare.sha(request/'intent.json')})
            self.argv=argv;self.stdin=Pipe();self.stdout=stdout;self.stderr=stderr
            self.pid=90000+len(events);events.append(argv)
            if argv[0]=='/usr/bin/systemd-run':
                stdout.write(b'inert manager boundary\n')
            elif argv[0]=='/usr/bin/git':
                if 'HEAD:openplan' in argv:stdout.write((policy.TREE+'\n').encode())
                elif any('workers/planner_agent_connector' in x and ':' in x for x in argv):stdout.write(b'228ce912b1cf63dba408445422dc6e2b690d91f4\n')
            else:assert argv[0] in ['inert-native-boundary','inert-observation-boundary'],'Unadmitted inert transport request'
        def wait(self,timeout):
            if self.argv[0]=='/usr/bin/systemd-run':
                stage=root/'stages/observe'
                assert (stage/'manager/request-001/returned-process.json').is_file(),'P2-1 manager identity missing before child'
                saved=sys.argv
                try:
                    sys.argv=[str(subject/'controller.py'),'--run','observe']
                    controller.main()
                finally:sys.argv=saved
                if mode=='lost-ack':raise TimeoutError('inert lost manager acknowledgement')
            return 1 if mode=='child-failure' and self.argv[0]=='/usr/bin/git' else 0
    journal.subprocess=types.SimpleNamespace(Popen=Process,PIPE=-1)
    try:
        error=None
        try:controller.launch('observe')
        except (FileExistsError,TimeoutError,ValueError) as caught:error=caught
        stage=root/'stages/observe'
        if mode=='success':
            if isinstance(error,FileExistsError) and Path(error.filename)==stage/'manager/request-001':
                raise AssertionError('P2-1 composed manager/child request namespace collided')
            if error:raise error
            assert (stage/'complete.json').exists(),'P2-1 child completion missing'
            assert (stage/'manager-terminal.json').exists(),'P2-1 manager ACK missing'
            assert (stage/'manager/request-001').is_dir() and (stage/'controller/request-001').is_dir(),'P2-1 durable namespaces missing'
            for parent in [stage/'manager',stage/'controller']:
                for request in parent.glob('request-*'):
                    for name in ['intent.json','returned-process.json','input.bin','stdout.bin','stderr.bin','exit.json']:
                        assert (request/name).is_file(),'P2-1 missing request custody '+name
                    receipt=json.loads((request/'exit.json').read_text())
                    assert receipt['stdoutSHA256']==prepare.sha(request/'stdout.bin') and receipt['stderrSHA256']==prepare.sha(request/'stderr.bin')
        else:
            assert isinstance(error,TimeoutError if mode=='lost-ack' else ValueError),'P2-1 expected inert failure not observed'
            assert (stage/'complete.json').exists()==(mode=='lost-ack')
            assert not (stage/'manager-terminal.json').exists(),'P2-1 failed manager acquired ACK'
            count=len(events)
            try:controller.launch('observe')
            except FileExistsError:pass
            else:raise AssertionError('P2-1 failed stage retried')
            # Successor cannot consume a child completion without manager ACK.
            try:controller.ready('allocate')
            except FileNotFoundError:pass
            else:raise AssertionError('P2-1 successor admitted after missing ACK')
            assert len(events)==count,'P2-1 retry reached transport'
        return {'managerLocation':'derived current uid; no inherited location/config/auth','mode':mode,'inertRequests':len(events),'realTransportClass':journal.Transport.__name__,
                'nativeTransports':0,'managerAndChildComposed':True}
    finally:
        journal.subprocess=original;controller.Controller.native=original_native;controller.Controller.observed=original_observed


def binding_check(out,subject,controller):
    root=out/'binding-controls';root.mkdir(mode=0o700)
    binding=root/'bindings';prepare.bindings(binding,subject);controller.BINDINGS=binding
    expected=controller.sources()
    path=binding/'inventory.json';before=path.read_bytes();mode=path.stat().st_mode&0o777
    observed=None
    try:
        path.write_bytes(before+b'\n')
        try:controller.sources()
        except ValueError as error:observed=str(error)
        assert observed=='binding-pin:inventory.json','Binding hash refusal missing'
    finally:path.write_bytes(before)
    assert controller.sources()==expected and path.stat().st_mode&0o777==mode
    backup=root/'inventory-original.json';os.replace(path,backup)
    observed=None
    try:
        path.symlink_to(backup)
        try:controller.sources()
        except ValueError as error:observed=str(error)
        assert observed=='binding-symlink','Binding symlink refusal missing'
    finally:
        # Atomically restore our exact file over our deliberate inert symlink.
        os.replace(backup,path)
    assert controller.sources()==expected and path.read_bytes()==before and path.stat().st_mode&0o777==mode
    return {'hashFaultRefused':True,'symlinkFaultRefused':True,'restoredSHA256':prepare.sha(path)}


def shadow_check(out,subject,plan,controller,journal,cases,fixture,policy):
    root=out/'shadow';root.mkdir(mode=0o700);(root/'stages').mkdir(mode=0o700)
    stage=root/'stages/observe';stage.mkdir(mode=0o700);(stage/'controller').mkdir(mode=0o700)
    controller.ROOT=root
    obj=controller.Controller('observe',plan,{})
    pins={'f':{'sha256':'a'*64,'owner':'postgres','definer':True,'volatility':'v','config':[policy.PATH],'acl':[]}}
    obj.native=lambda:None;obj.original_scope=lambda:None;obj.installed=lambda:pins
    obj.snapshot=lambda:{'inert':'unchanged'};obj.definitions=lambda:pins
    original=journal.subprocess;inputs=[]
    class Process:
        def __init__(self,argv,stdin,stdout,stderr,env):
            assert env=={'PATH':'/usr/bin:/bin','HOME':'/home/nathaniel','LANG':'C.UTF-8'},'ordinary-environment-not-exclusive'
            assert argv==['inert-case-sql'];self.stdin=Pipe();self.pid=95000;self.stdout=stdout
        def wait(self,timeout):
            text=self.stdin.data.decode();inputs.append(text)
            value='t\n'+json.dumps({'caseBackend':777})+'\n'+json.dumps({'caseTempSchema':888 if 'pg_my_temp_schema()::pg_catalog.int8' in text else '888'})+'\n'+json.dumps({'rollback':True},separators=(',',':')) if 'caseBackend' in text else json.dumps({'backendGone':True,'relationsGone':True,'typesGone':True})
            self.stdout.write((value+'\n').encode());return 0
    journal.subprocess=types.SimpleNamespace(Popen=Process,PIPE=-1)
    obj.sql=lambda text:obj.t.run(['inert-case-sql'],(obj.identity_guard(obj.db)+text).encode()).decode()
    try:obj.case('shadow')
    finally:journal.subprocess=original
    sql=inputs[0]
    assert 'CREATE DOMAIN pg_temp.jsonb AS pg_catalog.text;' in sql and 'CREATE DOMAIN pg_temp.uuid AS pg_catalog.text;' in sql,'P2-3 shadows removed'
    assert 'public.valid_assistant_native_limit_receipt(' in sql and 'public.finish_assistant_provider_turn(' in sql,'P2-3 production calls removed'
    caller=[sql,fixture.seed(plan),* [cases.body(x,plan) for x in cases.CASES],
            *[(subject/'sql'/x).read_text() for x in ['assertions.sql','post_rollback.sql']],
            *[(subject/x).read_text() for x in ['controller.py','fixture.py','cases.py']],
            cases.mutation_sql('validator-accept-all',(prepare.REPO/controller.SQL18).read_text()),
            policy.FINISH,policy.VALIDATOR]
    for value in caller:
        for match in re.finditer(r'::\s*([A-Za-z_][A-Za-z0-9_.]*)',value):
            assert match[1].startswith(('pg_catalog.','public.')),'P2-3 unqualified caller cast '+match[1]
        assert not re.search(r'\b(?:res|rep|saved|value)\s+jsonb\b|\b(?:fail|observed|label)\s+text\b|RETURNS\s+(?:void|boolean)\b',value),'P2-3 unqualified caller declaration'
    assert fixture.jsql({'owned':True}).endswith('::pg_catalog.jsonb'),'P2-3 receipt cast is not catalog JSONB'
    for signature in [policy.FINISH,policy.VALIDATOR]:
        assert all(x.startswith(('pg_catalog.','public.')) for x in signature.split('(',1)[1][:-1].split(',')),'P2-3 signature types unqualified'
    assert 'SET search_path' not in obj.identity_guard(obj.db),'P2-3 caller search path hides shadows'
    return {'actualCaseMethodComposed':True,'generatedCasesAudited':len(cases.CASES),'nativeSQLParsed':False,'nativeFunctionsReached':False}


def trial(subject,out):
    sys.path.insert(0,str(subject))
    import controller,journal,cases,fixture,policy
    out.mkdir(mode=0o700)
    plan=json.loads((prepare.ROOT/'plan.json').read_text())
    result={'providers':provider_check(plan,fixture,cases),'bindings':binding_check(out,subject,controller)}
    result['parentChild']=[integration(out,subject,plan,controller,journal,policy,mode) for mode in ['success','lost-ack','child-failure']]
    result['shadow']=shadow_check(out,subject,plan,controller,journal,cases,fixture,policy)
    prepare.write(out/'result.json',result)
    print('PASS environment and three preceding composed preparation seams; no native execution')


def main():
    os.umask(0o077)
    if len(sys.argv)==4 and sys.argv[1]=='--trial':
        trial(Path(sys.argv[2]),Path(sys.argv[3]));return
    tag=sys.argv[1] if len(sys.argv)==2 else 'trial-01'
    assert re.fullmatch(r'trial-[0-9]{2}',tag),'Expected new trial name'
    root=prepare.ROOT/('controls-'+tag);root.mkdir(mode=0o700)
    faults={
        'missing-bus-location':('journal.py',"environment['XDG_RUNTIME_DIR'] = '/run/user/'+str(os.getuid())",'pass','manager-user-bus-location-missing'),
        'manager-location-not-selected':('controller.py','transport.run(argv,timeout=480,manager=True)','transport.run(argv,timeout=480)','manager-user-bus-location-missing'),
        'wrong-user-location':('journal.py',"environment['XDG_RUNTIME_DIR'] = '/run/user/'+str(os.getuid())","environment['XDG_RUNTIME_DIR'] = '/run/user/'+str(os.getuid()+1)",'manager-user-bus-location-missing'),
        'manager-extra-auth':('journal.py',"environment['XDG_RUNTIME_DIR'] = '/run/user/'+str(os.getuid())","environment['XDG_RUNTIME_DIR'] = '/run/user/'+str(os.getuid()); environment['PROVIDER_AUTH_CANARY']='synthetic-forbidden'",'manager-environment-not-exclusive'),
        'ordinary-location-leak':('journal.py','if manager:','if True:','ordinary-environment-not-exclusive'),
        'inherited-environment':('journal.py','env=environment)','env=dict(environment, **{k:v for k,v in os.environ.items() if k not in environment}))','manager-environment-intent-mismatch'),
        'environment-not-journaled':('journal.py',"'environment': environment,","'removedEnvironment': environment,",'manager-environment-intent-mismatch'),
        'binding-hash':('controller.py',"p.same(expected,j.sha(path),'binding-pin:'+name)",'pass','Binding hash refusal missing'),
        'binding-symlink':('controller.py',"p.require(not path.is_symlink(), 'binding-symlink')",'pass','Binding symlink refusal missing'),
        'child-namespace':('controller.py',"self.t=j.Transport(self.path/'controller')","self.t=j.Transport(self.path/'manager')",'P2-1 composed manager/child request namespace collided'),
        'manager-ack':('controller.py',"j.record(path/'manager-terminal.json',{'status':'terminal','stage':stage})",'pass','P2-1 manager ACK missing'),
        'provider-tuple':('fixture.py',"{literal(selected['authMode'])},{literal(provider)});", "{literal(selected['authMode'])},{literal('codex')});",'P2-2 provider connection tuple differs'),
        'claude-model':('fixture.py',"selected['model']='claude-owned' if provider=='claude' else 'owned-model'","selected['model']='owned-model'",'P2-2 provider model violates retained constraint'),
        'claude-mode':('fixture.py',"selected['authMode']='claude_subscription' if provider=='claude' else 'opencode_api'","selected['authMode']='chatgpt' if provider=='claude' else 'opencode_api'",'P2-2 connection auth mode differs from retained schema'),
        'provider-caller-token':('cases.py',"expect(finish(selected),'22023',name)","expect(finish(selected,token=L(plan['tokenHash'])),'22023',name)",'P2-2 finish caller token differs'),
        'caller-jsonb':('fixture.py',"+'::pg_catalog.jsonb'","+'::jsonb'",'P2-3 unqualified caller cast jsonb'),
        'caller-variable':('cases.py','res pg_catalog.jsonb; rep pg_catalog.jsonb;','res jsonb; rep pg_catalog.jsonb;','P2-3 unqualified caller declaration'),
        'caller-signature':('policy.py','valid_assistant_native_limit_receipt(pg_catalog.jsonb,public.','valid_assistant_native_limit_receipt(jsonb,public.','P2-3 signature types unqualified')}
    rows=[]
    mutations=[('baseline',None),('harmless-journal',('journal.py',None)),('harmless-controller',('controller.py',None)),('harmless-fixture',('fixture.py',None)),('harmless-caller',('cases.py',None))]+[(name,value) for name,value in faults.items()]+[('restored',None)]
    for name,fault in mutations:
        directory=root/name;directory.mkdir(mode=0o700);subject=directory/'subject';subject.mkdir(mode=0o700)
        for file in prepare.RUNTIME:
            path=subject/file;path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
            path.write_bytes((prepare.SOURCE/file).read_bytes());path.chmod(0o600)
        originals={n:{'sha256':prepare.sha(subject/n),'mode':oct((subject/n).stat().st_mode&0o777)} for n in prepare.RUNTIME}
        changed=None
        if fault:
            changed=subject/fault[0];before=changed.read_bytes()
            if fault[1] is None:changed.write_bytes(before+b'\n# Harmless source comment.\n')
            else:
                assert before.decode().count(fault[1])==1,(name,'mutation anchor')
                changed.write_text(before.decode().replace(fault[1],fault[2],1))
            with (directory/'mutated-input.py').open('xb') as retained:
                retained.write(changed.read_bytes())
        prepare.write(directory/'executed-subject.json',
                      {n:{'sha256':prepare.sha(subject/n),'mode':oct((subject/n).stat().st_mode&0o777)} for n in prepare.RUNTIME})
        with (directory/'stdout.log').open('xb') as stdout,(directory/'stderr.log').open('xb') as stderr:
            try:
                process=subprocess.run([sys.executable,'-B',str(Path(__file__).resolve()),'--trial',str(subject),str(directory/'state')],stdout=stdout,stderr=stderr,timeout=60,
                    env={'PATH':'/usr/bin:/bin','HOME':str(prepare.ROOT/'home'),'PYTHONDONTWRITEBYTECODE':'1','DBUS_SESSION_BUS_ADDRESS':'unix:path=/synthetic-forbidden/bus','XDG_RUNTIME_DIR':'/synthetic-forbidden/runtime','PGPASSWORD':'synthetic-forbidden-not-a-credential','DOCKER_HOST':'synthetic-forbidden','PROVIDER_AUTH_CANARY':'synthetic-forbidden'})
            finally:
                if changed:changed.write_bytes(before)
        restored={n:{'sha256':prepare.sha(subject/n),'mode':oct((subject/n).stat().st_mode&0o777)} for n in prepare.RUNTIME};assert restored==originals,'Exact source restoration failed'
        expected=faults.get(name)
        log=(directory/'stderr.log').read_text()
        if expected:
            assert process.returncode==1 and 'AssertionError: '+expected[3] in log,(name,'Not the intended assertion',log[-1000:])
            outcome='KILLED'
        else:
            assert process.returncode==0,(name,log[-2000:]);outcome='SURVIVED' if fault else 'PASS'
        row={'trial':name,'outcome':outcome,'exitCode':process.returncode,'assertion':expected[3] if expected else None,'restoredSHA256':restored,
             'stdoutSHA256':prepare.sha(directory/'stdout.log'),'stderrSHA256':prepare.sha(directory/'stderr.log')}
        prepare.write(directory/'receipt.json',row);rows.append(row)
    prepare.write(root/'result.json',{'rows':rows,'nativeTransports':0,'nativeSQLParsed':False,
        'blind':['Environment capture cannot establish runtime directory ownership, socket availability, bus authentication, manager behavior or installed process success. No bus/socket/manager is contacted.','Inert Popen boundary is not systemd, Docker, Git or PostgreSQL execution.','Finite generated INSERT audit covers the named provider FK/mode/model/caller fields, not all retained schema or PostgreSQL semantics.','Catalog-qualified caller source is not proof of native compilation or production function reach.']})
    print(json.dumps({'trials':len(rows),'harmlessSurvivors':4,'intendedFaults':len(faults),'restoration':'exact','nativeTransports':0}))


if __name__=='__main__':main()
