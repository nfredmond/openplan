"""HELD focused dependency controls. Supplied Popen, real pipe/journal FDs only."""
import copy
import hashlib
import importlib
import json
import os
from pathlib import Path
import sys
from types import SimpleNamespace

HERE=Path(__file__).resolve().parent
ROOT=Path('/home/nathaniel/.local/state/openplan/a0-catalogue-dependency-multiset-correction-20261016')
RUNTIME=ROOT/'runtime'
NAMES=('catalogue.py','catalogue_policy.py','catalogue_transport.py')
TEST_UNIT='openplan-a0-catalogue-dependency-multiset-TEST-01-20261016'
FIELDS=('classid','objid','objsubid','refclassid','refobjid','refobjsubid','deptype')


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


def emit(path,value):
    raw=(json.dumps(value,sort_keys=True,indent=2)+'\n').encode()
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'wb') as out:out.write(raw);out.flush();os.fsync(out.fileno())
    fd=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY);os.fsync(fd);os.close(fd)


def modules():
    for name in ('catalogue','catalogue_policy','catalogue_transport'):sys.modules.pop(name,None)
    importlib.invalidate_caches()
    if str(RUNTIME) not in sys.path:sys.path.insert(0,str(RUNTIME))
    return importlib.import_module('catalogue')


def supplied(groups=None):
    # Independent literal K/multiset data. Never loaded from failed2215/2191.
    if groups is None:groups=[((1259,700001,-1,1255,300001,0,'P'),3),((1259,700001,-1,1255,300001,0,'a'),4),((1259,700001,-1,1255,300001,0,'n'),5)]
    return {'status':'complete','rawCount':sum(n for _,n in groups),'uniqueCount':len(groups),'rawLimit':8192,'uniqueLimit':8192,
        'keys':[{'tuple':list(k),'multiplicity':n} for k,n in groups],
        'rows':[dict(zip(FIELDS,k),multiplicity=n) for k,n in groups]}


def malformed(case):
    value=supplied();reason=None
    if case=='raw-over':value=supplied([((1259,700001,0,1255,300001,0,'n'),8193)]);reason='dependency-count-bounds'
    elif case=='counts-bool':value=supplied([((1259,700001,0,1255,300001,0,'n'),1)]);value['rawCount']=True;reason='dependency-count-bounds'
    elif case=='unique-bool':value=supplied([((1259,700001,0,1255,300001,0,'n'),1)]);value['uniqueCount']=True;reason='dependency-count-bounds'
    elif case=='raw-limit':value['rawLimit']=8193;reason='dependency-raw-limit'
    elif case=='unique-limit':value['uniqueLimit']=True;reason='dependency-unique-limit'
    elif case=='unique-count':value['uniqueCount']=2;reason='dependency-cardinality'
    elif case=='missing-key':value['keys'].pop();reason='dependency-cardinality'
    elif case=='extra-key':value['keys'].append(copy.deepcopy(value['keys'][0]));reason='dependency-cardinality'
    elif case=='duplicate-key':value['keys'][1]=copy.deepcopy(value['keys'][0]);reason='dependency-key-order-unique'
    elif case=='order':value['keys'].reverse();value['rows'].reverse();reason='dependency-key-order-unique'
    elif case=='manifest-fields':value['keys'][0]['extra']='INERT_EXTRA';reason='dependency-manifest-fields'
    elif case=='row-fields':value['rows'][0]['extra']='INERT_EXTRA';reason='dependency-row-fields'
    elif case=='outer-fields':value['extra']='INERT_EXTRA';reason='dependency-entry-fields'
    elif case=='key-oid-bool':value=supplied([((1,700001,0,1255,300001,0,'n'),1)]);value['keys'][0]['tuple'][0]=True;reason='dependency-key-oid'
    elif case=='key-oid-range':value=supplied([((4294967296,700001,0,1255,300001,0,'n'),1)]);reason='dependency-key-oid'
    elif case=='subid-bool':value=supplied([((1259,700001,1,1255,300001,0,'n'),1)]);value['keys'][0]['tuple'][2]=True;value['rows'][0]['objsubid']=True;reason='dependency-key-subid'
    elif case=='subid-range':value=supplied([((1259,700001,2147483648,1255,300001,0,'n'),1)]);reason='dependency-key-subid'
    elif case=='multiplicity-bool':value=supplied([((1259,700001,0,1255,300001,0,'n'),1)]);value['keys'][0]['multiplicity']=True;value['rows'][0]['multiplicity']=True;reason='dependency-multiplicity'
    elif case=='multiplicity-zero':value['rows'][0]['multiplicity']=0;reason='dependency-multiplicity'
    elif case=='code':value=supplied([((1259,700001,0,1255,300001,0,'?'),1)]);reason='dependency-key-code'
    elif case=='row-sum':value['rows'][0]['multiplicity']+=1;reason='dependency-counted-manifest'
    elif case=='key-sum':value['keys'][0]['multiplicity']+=1;reason='dependency-counted-manifest'
    elif case=='manifest':value['keys'][0]['multiplicity']+=1;value['keys'][1]['multiplicity']-=1;reason='dependency-counted-manifest'
    elif case=='refused':value=supplied([]);value['status']='refused';reason='dependency-status'
    check(reason is not None,'dependency-known-inert-case');return value,reason


def composition(prefix,body,number):
    text=prefix.decode();check('\nSET LOCAL search_path TO pg_catalog, public, pg_temp;\n' in text,'dependency-namespace-freshline')
    check(text.index('SET LOCAL search_path')<text.index('SELECT '),'dependency-namespace-before-identity')
    if body is None or number!=1:return
    sql=body.decode()
    # Normative literal expectations are independent of subject helper output.
    predicate="(d.classid,d.objid) IN (SELECT classid,objid FROM object_roots UNION SELECT 'pg_catalog.pg_proc'::pg_catalog.regclass,oid FROM funcs UNION SELECT 'pg_catalog.pg_class'::pg_catalog.regclass,oid FROM rels)"
    group='d.classid,d.objid,d.objsubid,d.refclassid,d.refobjid,d.refobjsubid,d.deptype'
    order='d.classid,d.objid,d.objsubid,d.refclassid,d.refobjid,d.refobjsubid,pg_catalog.ascii(d.deptype::pg_catalog.text)'
    projection="SELECT d.classid::pg_catalog.int8,d.objid::pg_catalog.int8,d.objsubid,d.refclassid::pg_catalog.int8,d.refobjid::pg_catalog.int8,d.refobjsubid,d.deptype::pg_catalog.text AS deptype,pg_catalog.count(*) AS multiplicity FROM pg_catalog.pg_depend d WHERE "+predicate+' GROUP BY '+group+' ORDER BY '+order+' LIMIT 8193'
    literals={
        'dependency-sql-raw':'dependency_raw AS MATERIALIZED (\n SELECT pg_catalog.count(*) AS n FROM pg_catalog.pg_depend d WHERE '+predicate+')',
        'dependency-sql-unique':'dependency_unique AS MATERIALIZED (\n SELECT pg_catalog.count(*) AS u FROM (SELECT 1 FROM pg_catalog.pg_depend d WHERE '+predicate+' GROUP BY '+group+' ) full_groups)',
        'dependency-sql-keys':'dependency_keys AS MATERIALIZED (\n '+projection+')',
        'dependency-sql-rows':'dependency_rows AS MATERIALIZED (\n '+projection+')',
        'dependency-sql-decision':'dependency_decision AS (\n SELECT *,n<=8192 AND u<=8192 AND nk=u AND nr=u AND km=n AND rm=n AS complete FROM dependency_checks)',
        'dependency-sql-key-order':'k.multiplicity) ORDER BY k.classid,k.objid,k.objsubid,k.refclassid,k.refobjid,k.refobjsubid,pg_catalog.ascii(k.deptype::pg_catalog.text) ) FROM dependency_keys k)',
        'dependency-sql-row-order':'pg_catalog.to_jsonb(r) ORDER BY r.classid,r.objid,r.objsubid,r.refclassid,r.refobjid,r.refobjsubid,pg_catalog.ascii(r.deptype::pg_catalog.text) ) FROM dependency_rows r)',
    }
    for label,literal in literals.items():check(sql.count(literal)==1,label)
    check('pg_catalog.pg_get_functiondef(p.oid)' in sql,'dependency-definition-continuity')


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
        self.c=c;self.attempt=attempt;self.expected=expected;self.bad_ack=bad_ack;self.dependency_entry=supplied()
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
        inner='{"count":0,"limit":2048,"keys":[],"rows":[]}'
        value['triggers']={'status':'complete','count':0,'limit':2048,'byteLimit':2097152,'serializedUTF8Bytes':len(inner.encode()),'serialized':inner}
        value['dependencies']=copy.deepcopy(self.dependency_entry)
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



def run_capture(c,parent,expected,value):
    attempt=c.j.begin(parent,'capture',{'tier':'INERT_DEPENDENCY_MULTISET_ONLY','native':False})
    with Surface(c,attempt,expected) as surface:
        surface.dependency_entry=copy.deepcopy(value)
        c.capture({'uid':os.getuid()},{},expected,attempt)
        complete=c.read(attempt/'complete.json')
        check(complete['sourceClosureComplete'] is False and complete['fixtureLaunchable'] is False,'dependency-held-complete')
        check(surface.sql_count==3 and len(surface.processes)==7,'dependency-seven-command-footprint')


def restore(base):
    for name,raw in base.items():
        path=RUNTIME/name
        with path.open('wb') as out:out.write(raw);out.flush();os.fsync(out.fileno())
        path.chmod(0o600)


def restored(base):
    result={}
    for name,raw in base.items():
        path=RUNTIME/name;check(path.read_bytes()==raw and path.stat().st_mode&0o777==0o600,'dependency-finally-restored')
        result[name]={'sha256':hashlib.sha256(raw).hexdigest(),'mode':0o600}
    return result


def readers():
    label='dependency-reader-exact'
    pairs=[(None,False),('AssertionError:'+label,True),('AssertionError:'+label+':wrong-refusal:OTHER',False),
        ('ValueError:'+label,False),('IndexError:'+label,False),('JSONDecodeError:'+label,False)]
    for actual,want in pairs:check(killed(actual,label)is want,'dependency-exact-reader')
    return [{'actual':a,'accepted':w} for a,w in pairs]


def import_intent():
    # A later exact finite runner must durably record this control entry first.
    # It owns actual resource/NB-lock/net/mount guards; none exists by assumption.
    path=ROOT/'pure-control-entry.json';grant=ROOT/'root-pure-window-grant.json'
    for p in [path,grant]:
        st=p.lstat();check(not p.is_symlink() and p.is_file() and st.st_uid==os.getuid() and st.st_mode&0o777==0o600,'dependency-pure-entry-custody')
    row=json.loads(path.read_bytes());check(row['unit']==TEST_UNIT and row['controlSHA256']==hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),'dependency-exact-pure-entry')
    check(row['grantSHA256']==hashlib.sha256(grant.read_bytes()).hexdigest(),'dependency-exact-pure-grant-reference')
    emit(ROOT/'subject-import-intent.json',{'entrySHA256':hashlib.sha256(path.read_bytes()).hexdigest(),'pid':os.getpid(),'uid':os.getuid(),
        'runtime':{n:hashlib.sha256((RUNTIME/n).read_bytes()).hexdigest() for n in NAMES},'native':False,'purpose':'BEFORE_FIRST_NEW_SUBJECT_IMPORT'})


def main():
    os.umask(0o077);import_intent()
    parent=ROOT/'dependency-controls';parent.mkdir(mode=0o700)
    base={n:(RUNTIME/n).read_bytes() for n in NAMES};plan=json.loads((HERE/'mutation-plan.json').read_bytes())
    old_modules={n:sys.modules.get(n) for n in ('catalogue','catalogue_policy','catalogue_transport')};old_path=list(sys.path);results=[]
    try:
        c=modules();check(c.ROOT==ROOT and c.p.UNIT=='openplan-a0-catalogue-dependency-multiset-20261016','dependency-new-native-binding')
        expected=c.authority(c.read(ROOT/'catalogue-bindings.json'))
        # First selected observation is a deliberate harmless source survivor.
        (RUNTIME/'catalogue_policy.py').write_bytes(base['catalogue_policy.py']+b'\n# harmless dependency annotation\n')
        folder=parent/'harmless';folder.mkdir(mode=0o700)
        try:run_capture(modules(),folder,expected,supplied());results.append({'name':'harmless','outcome':'SURVIVED'})
        finally:restore(base);emit(folder/'restoration.json',restored(base))
        for name,value in [('empty',supplied([])),('multiplicity-over-two',supplied()),('raw-and-unique-8192',supplied([((1259,700000+i,0,1255,300001,0,'n'),1) for i in range(8192)]))]:
            folder=parent/name;folder.mkdir(mode=0o700);run_capture(modules(),folder,expected,value);results.append({'name':name,'outcome':'ACCEPTED_SUPPLIED'})
        for case in ['raw-over','counts-bool','unique-bool','raw-limit','unique-limit','unique-count','missing-key','extra-key','duplicate-key','order',
            'manifest-fields','row-fields','outer-fields','key-oid-bool','key-oid-range','subid-bool','subid-range','multiplicity-bool','multiplicity-zero',
            'code','row-sum','key-sum','manifest','refused']:
            folder=parent/('intact-'+case);folder.mkdir(mode=0o700);value,reason=malformed(case)
            refuses(lambda:run_capture(modules(),folder,expected,value),reason,'dependency-intact-'+case)
            results.append({'name':case,'outcome':'REFUSED_EXACT','reason':reason})
        for item in plan:
            folder=parent/item['name'];folder.mkdir(mode=0o700);source=base[item['file']].decode()
            check(source.count(item['anchor'])==1,'dependency-unique-anchor-'+item['name'])
            (RUNTIME/item['file']).write_text(source.replace(item['anchor'],item['replacement'],1))
            try:
                c=modules()
                if item['case']=='sql':call=lambda:run_capture(c,folder,expected,supplied())
                else:
                    value,reason=malformed(item['case'])
                    call=lambda:refuses(lambda:run_capture(c,folder,expected,value),reason,item['expected'])
                actual=failure(call);emit(folder/'outcome.json',{'actual':actual,'expected':'AssertionError:'+item['expected']})
                check(killed(actual,item['expected']),'dependency-mutant-outcome-'+item['name']+':'+str(actual))
                results.append({'name':item['name'],'outcome':'KILLED','failure':actual})
            finally:restore(base);emit(folder/'restoration.json',restored(base))
        folder=parent/'restored';folder.mkdir(mode=0o700);run_capture(modules(),folder,expected,supplied())
        emit(parent/'results.json',{'tier':'SUPPLIED_PROCESS_REAL_FD_ONLY','cases':results,'readers':readers(),'restored':restored(base),
            'nativeDispatches':0,'oldCampaignReplayed':False,'sourceClosureComplete':False,'fixtureLaunchable':False})
    except BaseException as error:
        emit(parent/'partial-failure.json',{'type':type(error).__name__,'message':str(error),'completed':results,'status':'STOP_ROOT_DECISION_NO_RETRY'});raise
    finally:
        restore(base);emit(parent/'final-restoration.json',restored(base));sys.path[:]=old_path
        for name,module in old_modules.items():
            if module is None:sys.modules.pop(name,None)
            else:sys.modules[name]=module


if __name__=='__main__':main()
