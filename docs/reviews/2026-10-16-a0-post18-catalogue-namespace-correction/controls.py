"""Focused future inert namespace controls. No old campaign or subject import."""
import copy
import hashlib
import importlib
import json
import os
from pathlib import Path
import re
import sys
from types import SimpleNamespace

ROOT=Path('/home/nathaniel/.local/state/openplan/a0-post18-catalogue-namespace-correction-20261016')
RUNTIME=ROOT/'runtime'
NAMES=('catalogue.py','catalogue_policy.py','catalogue_transport.py')
NAMESPACE='SET LOCAL search_path TO pg_catalog, public, pg_temp;'


def check(value,label):
    if not value:raise AssertionError(label)


def failure(call):
    try:call()
    except BaseException as error:return type(error).__name__+':'+str(error)
    return None


def killed(value,label):return value=='AssertionError:'+label


def raises(error):raise error


def refuses(call,reason,label):
    try:call()
    except ValueError as error:
        check(str(error)==reason,label+':wrong-refusal:'+str(error));return
    check(False,label)


def modules():
    for name in ('catalogue','catalogue_policy','catalogue_transport'):sys.modules.pop(name,None)
    importlib.invalidate_caches()
    return importlib.import_module('catalogue')


def qualification(sql):
    # Lexical construction oracle only. This is not a PostgreSQL parser.
    stripped=re.sub(r"'(?:''|[^'])*'",'STRING',sql)
    stripped=re.sub(r'"(?:""|[^"])*"','IDENTIFIER',stripped)
    constructs={'coalesce','case','exists','in','not','and','or','as','from','where','on','values','operator'}
    aliases={'root_names','rels','object_roots','fn_roots','funcs','role_names','role_roots','roles','reviewed'}
    for name in re.findall(r'(?<![a-zA-Z0-9_.])([a-zA-Z_][a-zA-Z_0-9]*(?:\.[a-zA-Z_][a-zA-Z_0-9]*)?)\s*\(',stripped):
        if name.lower() in constructs|aliases:continue
        check(name.startswith('pg_catalog.'),'namespace-projection-helper')
    check(re.search(r'::(?:text|jsonb|json|int8|oid|regclass|regprocedure|uuid|name)(?![a-zA-Z_0-9.])',stripped) is None,'namespace-built-in-cast')


def composition(prefix,body,number):
    text=prefix.decode()
    check(text.count(NAMESPACE)==1,'namespace-required')
    check('\n'+NAMESPACE+'\n' in text,'namespace-fresh-line')
    check(text.index(NAMESPACE)<text.index('SELECT '),'namespace-before-identity')
    check("'namespaceReady',pg_catalog.current_setting('search_path') OPERATOR(pg_catalog.=) 'pg_catalog, public, pg_temp'" in text,'namespace-attestation-composition')
    check("(pg_catalog.current_schemas(false))[1:2] OPERATOR(pg_catalog.=) ARRAY['pg_catalog','public']::pg_catalog.name[]" in text,'namespace-effective-prefix')
    qualification(text)
    if body is None:return
    text=body.decode()
    exports=re.findall(r"'definition'\s*,\s*([a-zA-Z_][a-zA-Z_0-9]*(?:\.[a-zA-Z_][a-zA-Z_0-9]*)?)\(p\.oid\)",text)
    check(len(exports)==(2 if number==1 else 1),'namespace-export-count')
    # Deliberately supplied unsafe-prefix counterfactual, not an inference about
    # actual resolution after our SET. Explicit qualification is the contract.
    resolver=lambda name:'REVIEWED_BUILTIN' if name=='pg_catalog.pg_get_functiondef' else 'INERT_PUBLIC_SHADOW_DEFINITION'
    check(resolver(exports[0])=='REVIEWED_BUILTIN','namespace-exporter-full027')
    if number==1:check(resolver(exports[1])=='REVIEWED_BUILTIN','namespace-exporter-catalogue')
    check("pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.pg_get_functiondef(p.oid),'UTF8'))" in text,'namespace-gate-and-payload-same-function')
    qualification(text)
    check('INERT_PUBLIC_SHADOW_DEFINITION' not in text,'namespace-counterfactual-no-raw')


class Pipe:
    def __init__(self,fd,process,label):self.fd=fd;self.process=process;self.label=label;self.closed=False
    def fileno(self):return self.fd
    def close(self):
        if not self.closed:
            os.close(self.fd);self.closed=True
            if self.label=='input':self.process.done=True


class Selector:
    def __init__(self):self.keys={}
    def __enter__(self):return self
    def __exit__(self,*args):self.keys.clear()
    def register(self,pipe,event,data):self.keys[pipe.fileno()]=SimpleNamespace(fd=pipe.fileno(),fileobj=pipe,data=data)
    def unregister(self,pipe):return self.keys.pop(pipe.fileno())
    def get_map(self):return self.keys
    def select(self,timeout):
        ready=[(key,0) for key in self.keys.values() if key.data=='input' or key.fileobj.process.pending[key.data] or key.fileobj.process.done]
        check(ready,'inert-selector-stalled');return ready


class Process:
    def __init__(self,surface,argv,kwargs):
        self.surface=surface;self.pid=90000+len(surface.processes);surface.processes.append(self)
        self.done=False;self.phase=False;self.received=b'';self.body=b'';self.pending={'stdout':b'','stderr':b''};self.others=[]
        for label in ['input','stdout','stderr']:
            readfd,writefd=os.pipe();os.set_blocking(readfd,False);os.set_blocking(writefd,False)
            owned,other=(writefd,readfd) if label=='input' else (readfd,writefd)
            setattr(self,'stdin' if label=='input' else label,Pipe(owned,self,label));self.others.append(other);surface.ends[owned]=(self,label,other)
        p=surface.c.p
        expected_env=p.manager_env() if argv==p.manager_argv() else {'PATH':'/usr/bin:/bin','HOME':'/nonexistent','LANG':'C.UTF-8'}
        check(kwargs=={'stdin':-1,'stdout':-1,'stderr':-1,'env':expected_env,'close_fds':True},'inert-clean-popen')
        if argv==p.manager_argv():
            check(len(surface.processes)==1,'inert-manager-first')
            row={'Id':p.UNIT+'.service','InvocationID':'2'*32,'MainPID':os.getpid(),'ControlGroup':surface.entry()['controlGroup'],
                'ActiveState':'active','SubState':'running','RuntimeMaxUSec':'3min','MemoryMax':'536870912','MemorySwapMax':'0','CPUQuotaPerSecUSec':'500ms','TasksMax':'64'}
            self.pending['stdout']=''.join(k+'='+str(v)+'\n' for k,v in row.items()).encode()
        elif argv==p.inspect_argv():self.pending['stdout']=p.canonical(surface.container)
        elif argv==p.absence_argv():pass
        elif argv==p.sql_argv():self.number=surface.sql_count;surface.sql_count+=1
        else:check(False,'unexpected-inert-command')

    def accept(self,raw):
        self.received+=raw;p=self.surface.c.p
        check(hasattr(self,'number'),'helper-unexpected-input')
        if not self.phase:
            if len(self.received)<len(p.PRELUDE.encode()):return
            # Preserve original named assertions if composition fails during write.
            self.phase=True
            check(self.received==p.PRELUDE.encode(),'inert-prelude-boundary')
            composition(self.received,None,self.number)
            row={'database':p.TARGET,'oid':6227945,'systemIdentifier':'7683856985084612646',
                'sessionRole':'supabase_admin','currentRole':'supabase_admin','adminSuperuser':True,'postgresSuperuser':False,
                'scs':'on','clientEncoding':'UTF8','serverEncoding':'UTF8','readOnly':'on','version':'170006',
                'pid':80000+self.number,'sessionOid':16384,'currentOid':16384,'postgresOid':16445,'namespaceReady':not self.surface.bad_ack}
            self.pending['stdout']=p.canonical(row);return
        if not self.body:
            request=self.surface.attempt/('request-'+str(len(self.surface.processes)).zfill(3))
            intent=json.loads((request/'dependent-intent.json').read_bytes())
            check(intent['backendPID']==80000+self.number and intent['retry']=='FORBIDDEN','durable-dependent-intent')
        self.body+=raw;self.surface.body_writes+=1
        if not self.body.endswith(b'ROLLBACK;\n'):return
        composition(p.PRELUDE.encode(),self.body,self.number)
        # Supplied counterfactual resolver: qualified builtin returns retained
        # definition. A public/bare exporter would instead select the harmless
        # INERT_PUBLIC_SHADOW_DEFINITION label. The construction oracle above
        # refuses it; this is not native PostgreSQL name-resolution evidence.
        self.pending['stdout']+=p.canonical(self.surface.value(self.number))

    def poll(self):return 0 if self.done else None
    def wait(self,timeout):check(self.done,'inert-wait-before-eof');return 0


class Surface:
    def __init__(self,c,attempt,expected,bad_ack=False):
        self.c=c;self.attempt=attempt;self.expected=expected;self.bad_ack=bad_ack
        self.processes=[];self.ends={};self.sql_count=0;self.body_writes=0
        self.container={'Id':c.p.CONTAINER,'Image':'sha256:ca7871b587ca2c401ac0f325df6249c9aa0d25647ded34631158efc51176767f',
            'Name':'/supabase_db_openplan-restore-target-2026091050','Project':'openplan-restore-target-2026091050',
            'NetworkID':'a095943e3f3c26f3c41fb1df0054bf455c210eafc17a5f650e48e35b2bd2b154','Running':True,'Paused':False,'Restarting':False}
        self.inventory=[]
        for i,(label,value) in enumerate(sorted(expected['map'].items())):
            if label=='__pg_sequences__':continue
            schema,name=label.split('.');self.inventory.append({'oid':100000+i,'schema':schema,'name':name,'kind':'S' if 'log_cnt' in value else 'r'})

    def entry(self):return {'pid':os.getpid(),'uid':os.getuid(),'uids':[os.getuid()]*4,'invocation':'2'*32,
        'controlGroup':'/inert/'+self.c.p.UNIT+'.service','resources':{'memoryMax':536870912,'swapMax':0,'cpuMax':'50000 100000','tasksMax':64}}

    def catalogue(self):
        p=self.c.p;value={name:{'count':0,'limit':limit,'rows':[]} for name,(limit,_) in p.sections().items()}
        def rows(name,items):value[name].update(count=len(items),rows=items)
        roots=[{'name':x['schema']+'.'+x['name'],'oid':x['oid']} for x in self.inventory if x['schema']+'.'+x['name'] in p.ROOTS]
        rows('roots',roots);rows('role_names',[{'name':name,'oid':200000+i} for i,name in enumerate(p.ROLES)])
        roles=[{'oid':200000+i,'rolname':name,'rolsuper':name=='supabase_admin','rolbypassrls':False,'rolinherit':True,'rolcanlogin':False} for i,name in enumerate(p.ROLES)];rows('roles',roles)
        rows('relations',[{'oid':x['oid'],'nspname':x['name'].split('.')[0],'relname':x['name'].split('.')[1],
            'nspowner':200000,'relowner':200000,'relkind':'r','relpersistence':'p','relrowsecurity':True,'relforcerowsecurity':False,
            'relacl':None,'partition_bound':None,'partition_key':None,'expanded_acl':[]} for x in roots])
        rows('rights',[{'role_oid':role['oid'],'table_oid':table['oid'],'relowner':200000,'rolsuper':role['rolsuper'],
            'rolbypassrls':False,'schema_usage':True,'schema_create':False,'table_select':True,'table_insert':False,'column_rights':[]} for role in roles for table in roots])
        return value

    def value(self,number):
        x=self.expected
        result={'map':copy.deepcopy(x['map']),'inventory':copy.deepcopy(self.inventory),'history':copy.deepcopy(x['history']),
            'exact':copy.deepcopy(x['exact']),'functions':copy.deepcopy(x['definitions']),'scope':self.c.SCOPE_SHA}
        if number==1:result.update(catalogue=self.catalogue(),absence={key:True for key in ['actors','workspaces','project','connection','turn','member']})
        return result

    def __enter__(self):
        j=self.c.j;self.old=(j.subprocess.Popen,j.selectors.DefaultSelector,os.read,os.write,j.self_identity)
        original_read,original_write=self.old[2:4]
        def read(fd,size):
            if fd not in self.ends:return original_read(fd,size)
            process,label,other=self.ends[fd];check(label!='input','inert-read-direction')
            raw=process.pending[label][:min(size,4096)]
            if raw:
                count=original_write(other,raw);process.pending[label]=process.pending[label][count:];return original_read(fd,min(size,count))
            check(process.done,'inert-eof-before-close');return b''
        def write(fd,raw):
            count=original_write(fd,raw)
            if fd in self.ends:
                process,label,other=self.ends[fd];check(label=='input','inert-write-direction');process.accept(original_read(other,count))
            return count
        j.subprocess.Popen=lambda argv,**kwargs:Process(self,argv,kwargs)
        j.selectors.DefaultSelector=Selector;os.read=read;os.write=write;j.self_identity=self.entry
        return self

    def __exit__(self,*args):
        j=self.c.j;j.subprocess.Popen,j.selectors.DefaultSelector,os.read,os.write,j.self_identity=self.old
        for process in self.processes:
            for key in ['stdin','stdout','stderr']:
                pipe=getattr(process,key,None)
                if pipe is not None:pipe.close()
            for fd in process.others:os.close(fd)


def campaign(c,parent,expected,bad_ack=False):
    attempt=c.j.begin(parent,'capture',{'tier':'INERT_NAMESPACE_COUNTERFACTUAL_ONLY','native':False})
    with Surface(c,attempt,expected,bad_ack) as surface:
        call=lambda:c.capture({'uid':os.getuid()},{},expected,attempt)
        if bad_ack:
            refuses(call,'native-namespaceReady','namespace-ack-refusal');check(surface.body_writes==0,'namespace-no-dependent-send')
        else:
            call();complete=c.read(attempt/'complete.json')
            check(complete['sourceClosureComplete'] is False and complete['fixtureLaunchable'] is False,'namespace-fixture-held')
            check(surface.sql_count==3 and len(surface.processes)==7,'namespace-three-captures')


def mutations(base):
    policy=base['catalogue_policy.py'].decode()
    prelude=next(line for line in policy.splitlines() if line.startswith('PRELUDE='))
    literal=NAMESPACE+'\\n'
    return [
        ('full027-export','catalogue_policy.py',"'definition',pg_catalog.pg_get_functiondef(p.oid),'owner'","'definition',public.pg_get_functiondef(p.oid),'owner'",'namespace-exporter-full027',False),
        ('catalogue-export','catalogue_policy.py',"'definition',pg_catalog.pg_get_functiondef(p.oid),'config'","'definition',pg_get_functiondef(p.oid),'config'",'namespace-exporter-catalogue',False),
        ('projection-helper','catalogue_policy.py',"'result',pg_catalog.pg_get_function_result(p.oid),'sha256'","'result',pg_get_function_result(p.oid),'sha256'",'namespace-projection-helper',False),
        ('envelope-helper','catalogue.py',"return ('SELECT pg_catalog.json_build_object('","return ('SELECT json_build_object('",'namespace-projection-helper',False),
        ('built-in-cast','catalogue.py',"p.hextext(i['project'])+'::pg_catalog.uuid'","p.hextext(i['project'])+'::uuid'",'namespace-built-in-cast',False),
        ('namespace-omission','catalogue_policy.py',literal,'','namespace-required',False),
        ('namespace-order','catalogue_policy.py',prelude,prelude.replace(literal,'')+'+"'+literal+'"','namespace-before-identity',False),
        ('namespace-newline','catalogue_policy.py','\\n'+literal,literal,'namespace-fresh-line',False),
        ('namespace-ack','catalogue.py','p.identity(row);identities.append(row);return row','identities.append(row);return row','namespace-ack-refusal',True)]


def main():
    os.umask(0o077);sys.path.insert(0,str(RUNTIME));base={name:(RUNTIME/name).read_bytes() for name in NAMES}
    root=ROOT/'namespace-controls';root.mkdir(mode=0o700)
    def fresh(name):path=root/name;path.mkdir(mode=0o700);return path
    c=modules();expected=c.authority(c.read(ROOT/'catalogue-bindings.json'))
    reader=[(lambda:None,False),(lambda:raises(AssertionError('named')),True),
        (lambda:refuses(lambda:raises(ValueError('other')),'expected','named'),False),
        (lambda:raises(ValueError('named')),False),(lambda:raises(IndexError('named')),False),
        (lambda:raises(json.JSONDecodeError('named','x',0)),False)]
    for call,wanted in reader:check(killed(failure(call),'named') is wanted,'namespace-exact-reader')
    results=[]
    try:
        (RUNTIME/'catalogue_policy.py').write_bytes(base['catalogue_policy.py']+b'\n# harmless namespace source annotation\n')
        campaign(modules(),fresh('harmless'),expected);results.append({'name':'harmless','outcome':'SURVIVED'})
    finally:
        for name,raw in base.items():(RUNTIME/name).write_bytes(raw)
    campaign(modules(),fresh('baseline'),expected);results.append({'name':'baseline','outcome':'accepted-inert'})
    campaign(modules(),fresh('false-ack'),expected,True);results.append({'name':'false-ack','outcome':'refused-inert'})
    for name,filename,anchor,replacement,label,bad_ack in mutations(base):
        check(base[filename].decode().count(anchor)==1,'namespace-unique-anchor-'+name)
        try:
            (RUNTIME/filename).write_bytes(base[filename].replace(anchor.encode(),replacement.encode(),1))
            actual=failure(lambda:campaign(modules(),fresh(name),expected,bad_ack))
            check(killed(actual,label),'namespace-wrong-mutant-outcome-'+name+':'+str(actual))
            results.append({'name':name,'outcome':'KILLED','exactFailure':actual})
        finally:
            for filename,raw in base.items():(RUNTIME/filename).write_bytes(raw)
            check(all((RUNTIME/filename).read_bytes()==raw for filename,raw in base.items()),'namespace-exact-restoration')
    c=modules();campaign(c,fresh('restored'),expected)
    original=c.j.subprocess.Popen
    try:
        c.j.subprocess.Popen=lambda *a,**k:raises(AssertionError('Popen-before-admission'))
        refuses(c.ready,'MISSINGROOTADMISSION','namespace-missing-admission')
    finally:c.j.subprocess.Popen=original
    c.j.record(root/'results.json',{'tier':'INERT_COMPOSITION_ONLY','cases':results,'readerControls':6,
        'restoredSHA256':{name:hashlib.sha256(raw).hexdigest() for name,raw in base.items()},'nativeDispatches':0,
        'inheritedCampaignReplayed':False,'sourceClosureComplete':False,'fixtureLaunchable':False,
        'blind':['PostgreSQL parser/name resolution/conditional wire semantics','old caller search_path and native rendering equivalence','explicit temp/current visibility and identical recreation','actual structure/role/defaultACL/permission closure','Auth/RLS/fixture/provider behavior']})
    print(json.dumps({'focusedCases':len(results),'readerControls':6,'nativeDispatches':0,'oldCampaignReplayed':False}))


if __name__=='__main__':main()
