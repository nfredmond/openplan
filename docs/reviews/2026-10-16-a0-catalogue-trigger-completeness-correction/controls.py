"""Focused future trigger controls. Supplied processes, real FDs, no native dispatch."""
import copy
import hashlib
import importlib
import json
import os
from pathlib import Path
import sys
from types import SimpleNamespace

HERE=Path(__file__).resolve().parent
ROOT=Path('/home/nathaniel/.local/state/openplan/a0-catalogue-trigger-completeness-correction-20261016')
RUNTIME=ROOT/'runtime'
NAMES=('catalogue.py','catalogue_policy.py','catalogue_transport.py')


def check(value,label):
    if not value:raise AssertionError(label)


def failure(call):
    try:call()
    except BaseException as error:return type(error).__name__+':'+str(error)
    return None


def killed(value,label):return value=='AssertionError:'+label


def refuses(call,reason,label):
    try:call()
    except ValueError as error:
        check(str(error)==reason,label+':wrong-refusal:'+str(error));return
    check(False,label)


def modules():
    for name in ('catalogue','catalogue_policy','catalogue_transport'):sys.modules.pop(name,None)
    importlib.invalidate_caches()
    if str(RUNTIME) not in sys.path:sys.path.insert(0,str(RUNTIME))
    return importlib.import_module('catalogue')


def payload(n,relation=400001):
    # Independent supplied object set. These are not missing installed records.
    keys=list(range(90000000,90000000+n))
    rows=[{'oid':key,'tgname':'INERT_TRIGGER_'+str(i),'tgrelid':relation,'tgfoid':300001,'tgenabled':'O',
        'tgisinternal':i%2==0,'tgconstraint':0,'tgconstrrelid':0,'tgparentid':0,
        'definition':"INERT structural 'quote' \\ Unicode \u03bb LF\n TAB\t CR\r C0\x01",'expression_oversize':False} for i,key in enumerate(keys)]
    return {'count':n,'limit':2048,'keys':keys,'rows':rows}


def wire(inner):
    text=json.dumps(inner,ensure_ascii=False,separators=(',',':'))
    return {'status':'complete','count':inner['count'],'limit':2048,'byteLimit':2097152,
        'serializedUTF8Bytes':len(text.encode('UTF8')),'serialized':text}


def entry(n,relation=400001):return wire(payload(n,relation))


def composition(prefix,body,number):
    text=prefix.decode()
    check('\nSET LOCAL search_path TO pg_catalog, public, pg_temp;\n' in text,'trigger-namespace-freshline')
    check(text.index('SET LOCAL search_path')<text.index('SELECT '),'trigger-namespace-before-identity')
    if body is None or number!=1:return
    sql=body.decode()
    tests={
        'trigger-sql-key-projection':'SELECT t.oid::pg_catalog.int8 AS oid FROM pg_catalog.pg_trigger t WHERE t.tgrelid IN (SELECT oid FROM rels) ORDER BY t.oid LIMIT 2049)',
        'trigger-sql-row-projection':'FROM pg_catalog.pg_trigger t WHERE t.tgrelid IN (SELECT oid FROM rels) ORDER BY t.oid LIMIT 2049) q)',
        'trigger-sql-full-count':'SELECT pg_catalog.count(*) AS n FROM pg_catalog.pg_trigger t WHERE t.tgrelid IN (SELECT oid FROM rels)',
        'trigger-sql-count-cardinality':'CASE WHEN n<=2048 AND nk=n AND nr=n AND row_ok AND expression_ok THEN',
        'trigger-sql-row-bound':"pg_catalog.octet_length(pg_catalog.convert_to(v::pg_catalog.text,'UTF8'))<=32768",
        'trigger-sql-byte-measure':"pg_catalog.octet_length(pg_catalog.convert_to(serialized,'UTF8')) AS bytes",
        'trigger-sql-byte-gate':"WHEN bytes>2097152 THEN 'bytes'",
        'trigger-sql-string-export':"'serializedUTF8Bytes',bytes,'serialized',serialized",
    }
    for label,literal in tests.items():check(literal in sql,label)
    check('pg_catalog.pg_get_functiondef(p.oid)' in sql and "'definition',pg_get_functiondef" not in sql,'trigger-qualified-definition-continuity')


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
        elif argv==p.inspect_argv():self.pending['stdout']=surface.inspect_wire()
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
        function={'oid':300001,'pronamespace':300002,'proname':'inert_unknown','proowner':200000,'prolang':300003,
            'prokind':'f','prosecdef':False,'provolatile':'v','proisstrict':False,'proleakproof':False,'proparallel':'u',
            'prorettype':300004,'proretset':False,'proacl':None,'expanded_acl':[],'identity':'public.inert_unknown()',
            'fingerprints':{'oid':300001,'identity':'public.inert_unknown()','bodyBytes':17,'bodySHA256':'1'*64,
                'definitionBytes':17,'definitionSHA256':'2'*64,'configCount':1,'configBytes':17,'configSHA256':'3'*64},
            'reviewed':False,'definition_data':None}
        rows('functions',[function])
        rows('function_rights',[{'role_oid':r['oid'],'function_oid':300001,'execute':True,'schema_usage':True} for r in roles])
        value['triggers']=entry(1239,roots[0]['oid'])
        return value

    def inspect_wire(self):
        raw=self.c.p.canonical(self.container)
        return raw+b' '*getattr(self,'inspect_padding',0)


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


def run_capture(c,parent,expected):
    attempt=c.j.begin(parent,'capture',{'tier':'INERT_TRIGGER_PROTOCOL_ONLY','native':False})
    with Surface(c,attempt,expected) as surface:
        c.capture({'uid':os.getuid()},{},expected,attempt)
        complete=c.read(attempt/'complete.json')
        check(complete['sourceClosureComplete'] is False and complete['fixtureLaunchable'] is False,'trigger-fixture-held')
        check(surface.sql_count==3 and len(surface.processes)==7,'trigger-seven-command-footprint')


def byte_entry(size):
    value=entry(0);text=value['serialized'];check(len(text.encode())<=size,'inert-byte-padding-range')
    value['serialized']=text+' '*(size-len(text.encode()))
    value['serializedUTF8Bytes']=size
    return value


def invalid(case):
    value=payload(1);expected=None
    if case=='count':return entry(2049),'trigger-count-bound'
    if case=='bytes':return byte_entry(2097153),'trigger-serialized-bound'
    if case=='size':
        result=wire(value);result['serializedUTF8Bytes']-=1;return result,'trigger-serialized-size'
    if case=='duplicate-json':
        result=wire(value);result['serialized']=result['serialized'].replace('{','{"count":1,',1)
        result['serializedUTF8Bytes']=len(result['serialized'].encode());return result,'duplicate-json-key'
    if case=='fields':value['extra']='INERT_EXTRA';expected='trigger-payload-fields'
    elif case=='inner-count':value['count']=2;expected='trigger-payload-count'
    elif case=='cardinality':value['keys']=[];value['rows']=[];expected='trigger-cardinality'
    elif case=='key-type':value['keys']=[True];value['rows'][0]['oid']=True;expected='trigger-key-type'
    elif case=='key-order':
        value=payload(2);value['keys'].reverse();value['rows'].reverse();expected='trigger-key-order-unique'
    elif case=='missing':value['rows']=[];expected='trigger-cardinality'
    elif case=='duplicate-row':
        value=payload(2);value['rows'][1]=copy.deepcopy(value['rows'][0]);expected='trigger-row-keys'
    elif case=='duplicate-key':
        value=payload(2);value['keys'][1]=value['keys'][0];value['rows'][1]=copy.deepcopy(value['rows'][0]);expected='trigger-key-order-unique'
    elif case=='row-keys':value['rows'][0]['oid']+=1;expected='trigger-row-keys'
    elif case=='refused':return {'status':'refused','reason':'count','count':2049,'limit':2048,'byteLimit':2097152,'serializedUTF8Bytes':None},'trigger-producer-refusal'
    elif case=='count-bool':
        result=wire(value);result['count']=True;return result,'trigger-count-bound'
    elif case=='bad-json':
        result=wire(value);result['serialized']='{';result['serializedUTF8Bytes']=1;return result,'trigger-payload-json'
    result=wire(value)
    if case=='inner-count':result['count']=1
    check(expected is not None,'inert-invalid-case-name')
    return result,expected


def scenario(c,case,parent,expected,label):
    if case=='sql':return run_capture(c,parent,expected)
    if case=='membership':
        surface=Surface(c,parent,expected);value=surface.catalogue()
        inner=payload(1,99999999);value['triggers']=wire(inner)
        return refuses(lambda:c.p.validate_catalogue(value,expected['map'],surface.inventory,expected['definitions']),
            'trigger-relation-function-membership',label)
    value,reason=invalid(case)
    return refuses(lambda:c.p.trigger_payload(value),reason,label)


def intact(c,parent,expected):
    outcomes=[]
    for n in [0,128,129,1239,2048]:
        result=c.p.trigger_payload(entry(n));check(result['count']==n and len(result['rows'])==n,'trigger-finite-count-'+str(n))
        outcomes.append({'name':'count-'+str(n),'outcome':'ACCEPTED_SUPPLIED'})
    for size in [2097152]:
        check(c.p.trigger_payload(byte_entry(size))['count']==0,'trigger-exact-byte-limit')
    for case in ['count','bytes','size','duplicate-json','fields','inner-count','cardinality','key-type','key-order',
                 'missing','duplicate-row','duplicate-key','row-keys','refused','count-bool','bad-json','membership']:
        scenario(c,case,parent,expected,'trigger-intact-'+case);outcomes.append({'name':case,'outcome':'REFUSED_EXACT'})
    surface=Surface(c,parent,expected);base=surface.catalogue();relation=base['roots']['rows'][0]['oid']
    # Independent row/expression lengths exercise the unchanged generic guards.
    for size in [32768,32769]:
        inner=payload(1,relation);row=inner['rows'][0]
        row['tgname']=''
        fixed=len((json.dumps(row,sort_keys=True,separators=(',',':'),ensure_ascii=True)+'\n').encode())
        row['tgname']='X'*(size-fixed)
        check(len((json.dumps(row,sort_keys=True,separators=(',',':'),ensure_ascii=True)+'\n').encode())==size,'inert-row-byte-oracle')
        cat=copy.deepcopy(base);cat['triggers']=wire(inner)
        call=lambda:c.p.validate_catalogue(cat,expected['map'],surface.inventory,expected['definitions'])
        if size==32768:call()
        else:refuses(call,'catalogue-row-bound','trigger-row-over-limit')
    for size in [8192,8193]:
        inner=payload(1,relation);inner['rows'][0]['definition']='X'*size
        cat=copy.deepcopy(base);cat['triggers']=wire(inner)
        call=lambda:c.p.validate_catalogue(cat,expected['map'],surface.inventory,expected['definitions'])
        if size==8192:call()
        else:refuses(call,'catalogue-expression-length','trigger-expression-over-limit')
    # No raw unreviewed source/config may reach a fake supplied capture either.
    cat=copy.deepcopy(base);cat['functions']['rows'][0]['definition_data']={'body':'INERT_UNKNOWN_BODY','definition':'INERT_UNKNOWN_DEFINITION','config':['INERT_UNKNOWN_CONFIG']}
    refuses(lambda:c.p.validate_catalogue(cat,expected['map'],surface.inventory,expected['definitions']),
        'unreviewed-definition-no-wire','trigger-unreviewed-raw-refusal')
    # The preparse limit must win even against malformed oversized supplied JSON.
    value=byte_entry(2097153);value['serialized']='!'+value['serialized'][1:]
    refuses(lambda:c.p.trigger_payload(value),'trigger-serialized-bound','trigger-bound-before-parse')
    # Actual streamed FD reads enforce the original aggregate bound, including
    # bytes outside the inner serialized trigger string.
    for size in [8388608,8388609]:
        folder=parent/('wire-'+str(size));folder.mkdir(mode=0o700)
        with Surface(c,folder,expected) as supplied:
            supplied.inspect_padding=size-len(c.p.canonical(supplied.container))
            transport=c.j.Transport(folder)
            call=lambda:transport.run(c.p.inspect_argv(),timeout=15,limit=8388609)
            if size==8388608:check(len(call())==size,'trigger-aggregate-exact-limit')
            else:refuses(call,'transport-output-bound','trigger-aggregate-over-limit')
    return outcomes


def readers():
    label='trigger-reader-exact';wrong='AssertionError:'+label+':wrong-refusal:INERT_OTHER_REASON'
    values=[(None,False),('AssertionError:'+label,True),(wrong,False),('ValueError:'+label,False),
        ('IndexError:'+label,False),('JSONDecodeError:'+label,False)]
    for actual,want in values:check(killed(actual,label) is want,'trigger-exact-reader')
    return [{'actual':actual,'accepted':want} for actual,want in values]


def restore(base):
    for name,raw in base.items():
        path=RUNTIME/name
        with path.open('wb') as out:out.write(raw);out.flush();os.fsync(out.fileno())
        path.chmod(0o600)


def restored(base):
    values={}
    for name,raw in base.items():
        path=RUNTIME/name
        check(path.read_bytes()==raw and path.stat().st_mode&0o777==0o600,'trigger-finally-source-restoration')
        values[name]={'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'mode':path.stat().st_mode&0o777}
    return values


def fixture_pins(expected):
    return {key:hashlib.sha256(value if type(value) is bytes else
        json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=True).encode()).hexdigest()
        for key,value in expected.items()}


def main():
    os.umask(0o077)
    parent=ROOT/'trigger-controls';parent.mkdir(mode=0o700)
    base={name:(RUNTIME/name).read_bytes() for name in NAMES}
    plan=json.loads((HERE/'mutation-plan.json').read_bytes())
    results=[]
    try:
        for item in plan:
            check(base[item['file']].decode().count(item['anchor'])==1,'trigger-unique-anchor-'+item['name'])
        c=modules();expected=c.authority(c.read(ROOT/'catalogue-bindings.json'));expected_pins=fixture_pins(expected)
        c.j.record(parent/'fixture-before.json',expected_pins)
        # Missing root native admission refuses before any process construction.
        old_popen=c.j.subprocess.Popen
        def forbidden(*args,**kwargs):raise AssertionError('trigger-native-popen-forbidden')
        c.j.subprocess.Popen=forbidden
        try:refuses(c.ready,'MISSINGROOTADMISSION','trigger-no-native-admission')
        finally:c.j.subprocess.Popen=old_popen
        source=base['catalogue_policy.py']+b'\n# harmless trigger source note\n'
        (RUNTIME/'catalogue_policy.py').write_bytes(source)
        folder=parent/'harmless';folder.mkdir(mode=0o700)
        try:
            c=modules()
            actual=failure(lambda:run_capture(c,folder,expected));check(actual is None,'trigger-harmless-survivor')
            results.append({'name':'harmless','outcome':'SURVIVED','failure':actual})
        finally:
            restore(base)
            check(fixture_pins(expected)==expected_pins,'trigger-fixture-restoration')
            with (folder/'restoration.json').open('x') as out:
                json.dump(restored(base),out,sort_keys=True);out.flush();os.fsync(out.fileno())
        c=modules();folder=parent/'intact';folder.mkdir(mode=0o700)
        intact_results=intact(c,folder,expected)
        for item in plan:
            folder=parent/item['name'];folder.mkdir(mode=0o700)
            text=base[item['file']].decode().replace(item['anchor'],item['replacement'])
            (RUNTIME/item['file']).write_text(text)
            try:
                c=modules()
                actual=failure(lambda:scenario(c,item['case'],folder,expected,item['expected']))
                c.j.record(folder/'outcome.json',{'actual':actual,'expected':'AssertionError:'+item['expected']})
                check(killed(actual,item['expected']),'trigger-mutant-outcome-'+item['name'])
                results.append({'name':item['name'],'outcome':'KILLED','failure':actual})
            finally:
                restore(base)
                check(fixture_pins(expected)==expected_pins,'trigger-fixture-restoration')
                with (folder/'restoration.json').open('x') as out:
                    json.dump(restored(base),out,sort_keys=True)
                    out.flush();os.fsync(out.fileno())
        reader_results=readers();c=modules()
        check(fixture_pins(expected)==expected_pins,'trigger-fixture-restoration')
        c.j.record(parent/'fixture-after.json',fixture_pins(expected))
        c.j.record(parent/'results.json',{'cases':results,'intact':intact_results,'readers':reader_results,
            'namedMutants':len(plan),'nativeDispatches':0,'oldCampaignReplayed':False,'sourceClosureComplete':False,'fixtureLaunchable':False})
        print(json.dumps({'focusedNamedMutants':len(plan),'harmless':'SURVIVED','intactRefusals':17,'readers':len(reader_results),'nativeDispatches':0}))
    except BaseException as error:
        with (parent/'partial-failure.json').open('x') as out:
            json.dump({'type':type(error).__name__,'message':str(error),'casesCompleted':results,'status':'STOP_ROOT_DECISION'},out,sort_keys=True)
            out.flush();os.fsync(out.fileno())
        raise
    finally:
        restore(base)
        with (parent/'final-restoration.json').open('x') as out:
            json.dump(restored(base),out,sort_keys=True);out.flush();os.fsync(out.fileno())


if __name__=='__main__':main()

