"""Future finite inert controls. Actual NEW transport, real private files and pipes."""
import copy
import hashlib
import importlib
import json
import os
from pathlib import Path
from types import SimpleNamespace
import sys

HERE=Path(__file__).resolve().parent
ROOT=Path('/home/nathaniel/.local/state/openplan/a0-post18-fixture-preparation-20261016')
RUNTIME=ROOT/'runtime'
NAMES=('catalogue.py','catalogue_policy.py','catalogue_transport.py')


def check(value,name):
    if not value:raise AssertionError(name)


def refuses(call,reason,name):
    try:call()
    except ValueError as error:
        check(str(error)==reason,name+':wrong-refusal:'+str(error));return
    check(False,name)


def failure(call):
    try:call()
    except BaseException as error:return type(error).__name__+':'+str(error)
    return None


def killed(value,expected):return value=='AssertionError:'+expected


def raises(error):raise error


def modules():
    for name in ('catalogue','catalogue_policy','catalogue_transport'):sys.modules.pop(name,None)
    importlib.invalidate_caches()
    return importlib.import_module('catalogue')


class Pipe:
    def __init__(self,fd,process,label):self.fd=fd;self.process=process;self.label=label;self.closed=False
    def fileno(self):return self.fd
    def close(self):
        if not self.closed:
            os.close(self.fd);self.closed=True
            if self.label=='input':self.process.done=True


class Selector:
    def __init__(self,surface):self.surface=surface;self.keys={}
    def __enter__(self):return self
    def __exit__(self,*args):self.keys.clear()
    def register(self,pipe,event,data):
        check(pipe.fileno() not in self.keys,'duplicate-selector-fd')
        self.keys[pipe.fileno()]=SimpleNamespace(fd=pipe.fileno(),fileobj=pipe,data=data)
    def unregister(self,pipe):return self.keys.pop(pipe.fileno())
    def get_map(self):return self.keys
    def select(self,timeout):
        result=[]
        for key in list(self.keys.values()):
            process=key.fileobj.process
            if key.data=='input' or process.pending[key.data] or process.done:result.append((key,0))
        check(result,'inert-selector-stalled')
        return result


class Process:
    def __init__(self,surface,argv,kwargs):
        self.surface=surface;self.argv=argv;self.pid=90000+len(surface.processes);self.done=False
        surface.processes.append(self)
        self.phase=False;self.received=b'';self.body=b'';self.pending={'stdout':b'','stderr':b''}
        self.others=[]
        for label in ('input','stdout','stderr'):
            readfd,writefd=os.pipe();os.set_blocking(readfd,False);os.set_blocking(writefd,False)
            owned=writefd if label=='input' else readfd;other=readfd if label=='input' else writefd
            setattr(self,'stdin' if label=='input' else label,Pipe(owned,self,label));self.others.append(other)
            surface.ends[owned]=(self,label,other)
        p=surface.c.p
        check(kwargs=={'stdin':-1,'stdout':-1,'stderr':-1,'env':p.manager_env() if argv==p.manager_argv() else {'PATH':'/usr/bin:/bin','HOME':'/nonexistent','LANG':'C.UTF-8'},'close_fds':True},'inert-clean-popen')
        if argv==p.manager_argv():
            check(len(surface.processes)==1,'manager-first-before-native')
            row={'Id':p.UNIT+'.service','InvocationID':'1'*32,'MainPID':os.getpid(),'ControlGroup':surface.entry()['controlGroup'],
                'ActiveState':'active','SubState':'running','RuntimeMaxUSec':'3min','MemoryMax':'536870912',
                'MemorySwapMax':'0','CPUQuotaPerSecUSec':'500ms','TasksMax':'64'}
            if surface.fault=='manager-pid':row['MainPID']=os.getpid()+1
            self.pending['stdout']=''.join(k+'='+str(v)+'\n' for k,v in row.items()).encode()
        elif argv==p.inspect_argv():self.pending['stdout']=p.canonical(surface.container)
        elif argv==p.absence_argv():self.pending['stdout']=b'/nonexistent\n' if surface.fault=='credential-path' else b''
        elif argv==p.sql_argv():
            self.number=surface.sql_count;surface.sql_count+=1
        else:check(False,'unexpected-inert-command')
        if surface.direct is not None:self.pending=copy.deepcopy(surface.direct)

    def accept(self,raw):
        self.received+=raw
        if not hasattr(self,'number'):check(False,'helper-unexpected-input')
        p=self.surface.c.p
        if not self.phase:
            if len(self.received)<len(p.PRELUDE.encode()):return
            # Set phase first so cleanup cannot replace the original assertion.
            self.phase=True
            check(self.received==p.PRELUDE.encode(),'readiness-prelude-composition')
            check('READ ONLY;\nSET LOCAL' in self.received.decode() and '\nSELECT json_build_object' in self.received.decode(),'fresh-line-prelude')
            identity={'database':p.TARGET,'oid':6227945,'systemIdentifier':'7683856985084612646',
                'sessionRole':'supabase_admin','currentRole':'supabase_admin','adminSuperuser':True,'postgresSuperuser':False,
                'scs':'on','clientEncoding':'UTF8','serverEncoding':'UTF8','readOnly':'on',
                'pid':80000+self.number,'sessionOid':16384,'currentOid':16384,'postgresOid':16445,'version':'170006'}
            if self.surface.fault=='off':identity['scs']='off'
            if self.surface.fault=='bool-pid':identity['pid']=True
            self.pending['stdout']=p.canonical(identity)
            if self.surface.fault=='ambiguous-ack':self.pending['stdout']+=b'{}\n'
            return
        if not self.body:
            path=self.surface.attempt/('request-'+str(len(self.surface.processes)).zfill(3))
            intent=json.loads((path/'dependent-intent.json').read_bytes())
            check(intent['backendPID']==80000+self.number and intent['retry']=='FORBIDDEN','durable-dependent-intent')
        self.body+=raw;self.surface.body_sends+=1
        if not self.body.endswith(b'ROLLBACK;\n'):return
        text=self.body.decode();check(text.startswith('SELECT json_build_object('),'fixed-dependent-select')
        check('CREATE ' not in text and 'DO $' not in text and 'nextval(' not in text,'select-only-composition')
        # Independent structural oracle from accepted R, not the renderer's output.
        for label,row in self.surface.expected['map'].items():
            if label=='__pg_sequences__':continue
            schema,name=label.split('.');quoted='"'+schema.replace('"','""')+'"."'+name.replace('"','""')+'"'
            needle=('FROM ONLY '+quoted+' t') if set(row)=={'count','digest'} else ('FROM '+quoted+' s')
            check(text.count(needle)==1,'fixed-full-map-projection')
        check("md5(to_jsonb(t)::pg_catalog.text),'' ORDER BY md5(to_jsonb(t)::pg_catalog.text)" in text,'retained-row-digest-projection')
        check("'log_cnt',s.log_cnt,'is_called',s.is_called" in text,'full-sequence-projection')
        check("'cardinality',cardinality(statements)" in text and "'utf8hex',encode(convert_to(statements[1],'UTF8'),'hex')" in text,'exact-history-projection')
        if self.number==1:
            for projection in ['t.tgisinternal','c.condeferrable','a.attgenerated','p.polwithcheck','m.member','rolbypassrls','d.defaclacl','p.proconfig','p.prosrc','e.extversion']:
                check(projection in text,'fixed-catalogue-projection')
            check('rolpassword' not in text and 'rolconfig' not in text,'no-role-secret-projection')
            if self.surface.fault=='unknown-definition':
                check('AS reviewed,CASE WHEN EXISTS (' in text,'unreviewed-definition-wire-guard')
                check("ELSE NULL END AS definition_data" in text,'unreviewed-definition-wire-guard')
                check(".prosrc,'UTF8')),'hex')=reviewed.body_sha" in text and 'END=reviewed.definition_sha' in text and 'IS NOT DISTINCT FROM reviewed.config' in text,'unreviewed-definition-wire-guard')
                check('INERT_UNREVIEWED_BODY' not in text and 'INERT_UNREVIEWED_CONFIG' not in text,'unreviewed-definition-wire-guard')
        value=self.surface.value(self.number)
        self.pending['stdout']+=p.canonical(value)

    def poll(self):return 0 if self.done else None
    def wait(self,timeout):
        check(self.done,'inert-wait-before-eof')
        if self.surface.fault=='unknown-terminal':raise TimeoutError('inert-unknown-terminal')
        return 0


class Surface:
    def __init__(self,c,attempt,expected,fault=None,direct=None):
        self.c=c;self.attempt=attempt;self.expected=expected;self.fault=fault;self.direct=direct
        self.ends={};self.processes=[];self.sql_count=0;self.body_sends=0
        self.container={'Id':c.p.CONTAINER,'Image':'sha256:ca7871b587ca2c401ac0f325df6249c9aa0d25647ded34631158efc51176767f',
            'Name':'/supabase_db_openplan-restore-target-2026091050','Project':'openplan-restore-target-2026091050',
            'NetworkID':'a095943e3f3c26f3c41fb1df0054bf455c210eafc17a5f650e48e35b2bd2b154','Running':True,'Paused':False,'Restarting':False}
        self.inventory=[]
        for index,(label,value) in enumerate(sorted(expected['map'].items())):
            if label=='__pg_sequences__':continue
            schema,name=label.split('.');self.inventory.append({'oid':100000+index,'schema':schema,'name':name,'kind':'S' if set(value)=={'last_value','log_cnt','is_called'} else 'r'})
        self.nonroot=next(i for i,x in enumerate(self.inventory) if x['kind']=='r' and x['schema']+'.'+x['name'] not in c.p.ROOTS)

    def entry(self):return {'pid':os.getpid(),'uid':os.getuid(),'uids':[os.getuid()]*4,'invocation':'1'*32,
        'controlGroup':'/inert/'+self.c.p.UNIT+'.service','resources':{'memoryMax':536870912,'swapMax':0,'cpuMax':'50000 100000','tasksMax':64}}

    def catalogue(self):
        p=self.c.p;value={name:{'count':0,'limit':limit,'rows':[]} for name,(limit,_) in p.sections().items()}
        def setrows(name,rows):value[name].update(count=len(rows),rows=rows)
        roots=[{'name':x['schema']+'.'+x['name'],'oid':x['oid']} for x in self.inventory if x['schema']+'.'+x['name'] in p.ROOTS]
        setrows('roots',roots);setrows('role_names',[{'name':name,'oid':200000+i} for i,name in enumerate(p.ROLES)])
        relations=[]
        for root in roots:
            schema,name=root['name'].split('.')
            relations.append({'oid':root['oid'],'nspname':schema,'relname':name,'nspowner':200000,'relowner':200000,
                'relkind':'r','relpersistence':'p','relrowsecurity':True,'relforcerowsecurity':False,'relacl':None,
                'partition_bound':None,'partition_key':None,'expanded_acl':[]})
        setrows('relations',relations)
        setrows('roles',[{'oid':200000+i,'rolname':name,'rolsuper':name=='supabase_admin','rolbypassrls':False,'rolinherit':True,'rolcanlogin':False} for i,name in enumerate(p.ROLES)])
        rights=[]
        for role in value['roles']['rows']:
            for root in roots:rights.append({'role_oid':role['oid'],'table_oid':root['oid'],'relowner':200000,
                'rolsuper':role['rolsuper'],'rolbypassrls':False,'schema_usage':True,'schema_create':False,'table_select':True,'table_insert':False,'column_rights':[]})
        setrows('rights',rights)
        # Reviewed definition data uses the independent retained raw027 oracle.
        identity,known=next(iter(self.expected['definitions'].items()))
        known_data={key:copy.deepcopy(known[key]) for key in ['body','definition','config']}
        known_row={'oid':400002,'pronamespace':2200,'proname':identity.split('(')[0],'proowner':200001,'prolang':13563,'prokind':'f',
            'prosecdef':known['definer'],'provolatile':known['volatility'],'proisstrict':False,'proleakproof':False,'proparallel':'u',
            'prorettype':3802,'proretset':False,'proacl':None,'expanded_acl':copy.deepcopy(known['acl']),'identity':identity,
            'fingerprints':{'oid':400002,'identity':identity,'bodyBytes':len(known['body'].encode()),'bodySHA256':p.digest(known['body'].encode()),
                'definitionBytes':len(known['definition'].encode()),'definitionSHA256':known['sha256'],'configCount':len(known['config']),
                'configBytes':len(p.canonical(known['config'])),'configSHA256':p.digest(p.canonical(known['config']))},
            'reviewed':True,'definition_data':known_data}
        setrows('functions',[known_row])
        if self.fault in ['unknown-definition','raw-unknown-definition']:
            raw_body='INERT_UNREVIEWED_BODY';raw_config=['inert=INERT_UNREVIEWED_CONFIG']
            fingerprints={'oid':400000,'identity':'inert.unknown()',
                'bodyBytes':len(raw_body),'bodySHA256':p.digest(raw_body.encode()),'definitionBytes':len(raw_body),
                'definitionSHA256':p.digest(raw_body.encode()),'configCount':1,
                'configBytes':len(p.canonical(raw_config)),'configSHA256':p.digest(p.canonical(raw_config))}
            row={'oid':400000,'pronamespace':400001,'proname':'unknown','proowner':200000,'prolang':13563,'prokind':'f',
                'prosecdef':False,'provolatile':'s','proisstrict':False,'proleakproof':False,'proparallel':'u',
                'prorettype':16,'proretset':False,'proacl':None,'expanded_acl':[],'identity':'inert.unknown()',
                'fingerprints':fingerprints,'reviewed':False,'definition_data':None}
            if self.fault=='raw-unknown-definition':row['definition_data']={'body':raw_body,'definition':raw_body,'config':raw_config}
            else:check(raw_body.encode() not in p.canonical(row) and b'INERT_UNREVIEWED_CONFIG' not in p.canonical(row),'unknown-projected-no-raw')
            setrows('functions',[known_row,row])
        setrows('function_rights',[{'role_oid':role['oid'],'function_oid':f['oid'],'execute':False,'schema_usage':True} for role in value['roles']['rows'] for f in value['functions']['rows']])
        if self.fault=='missing-section':del value['triggers']
        if self.fault=='row-field':value['roles']['rows'][0]['surprise']=False
        if self.fault=='public-role':value['rights']['rows'][0]['role_oid']=0
        if self.fault=='rights-subset':value['rights']['rows'].pop();value['rights']['count']-=1
        if self.fault=='function-rights-subset':value['function_rights']['rows'].pop();value['function_rights']['count']-=1
        if self.fault=='section-overflow':setrows('extensions',[{'oid':300000+i,'extname':'inert'+str(i),'extversion':'0','extowner':200000,'extnamespace':2200} for i in range(129)])
        if self.fault=='oversize-row':setrows('extensions',[{'oversize':True}])
        return value

    def value(self,number):
        expected=self.expected;p=self.c.p
        value={key:copy.deepcopy(expected[key]) for key in ['map','history','exact']}
        value.update(inventory=copy.deepcopy(self.inventory),functions=copy.deepcopy(expected['definitions']),scope=self.c.SCOPE_SHA)
        if self.fault=='map-digest':
            label=next(x for x,y in value['map'].items() if type(y) is dict and set(y)=={'count','digest'})
            value['map'][label]['digest']='f'*32
        if self.fault=='sequence':
            label=next(x for x,y in value['map'].items() if type(y) is dict and 'log_cnt' in y);value['map'][label]['log_cnt']+=1
        if self.fault=='history':value['history']['count']=420
        if self.fault=='exact-history':value['exact']['rows'][0]['cardinality']=2
        if self.fault=='functions':value['functions']={}
        if self.fault=='scope':value['scope']='f'*64
        if self.fault=='kind':value['inventory'][self.nonroot]['kind']='v'
        if self.fault=='bool-oid':value['inventory'][self.nonroot]['oid']=True
        if self.fault=='inventory-subset':value['inventory'].pop()
        if self.fault=='duplicate-inventory':value['inventory'][self.nonroot]=copy.deepcopy(value['inventory'][1 if self.nonroot==0 else 0])
        if self.fault=='inventory-before' and number==1:value['inventory'][self.nonroot]['oid']+=1000000
        if self.fault=='inventory-after' and number==2:value['inventory'][self.nonroot]['oid']+=1000000
        if number==1:value.update(catalogue=self.catalogue(),absence={k:True for k in ['actors','workspaces','project','connection','turn','member']})
        if self.fault=='absence' and number==1:value['absence']['actors']=False
        return value

    def __enter__(self):
        j=self.c.j
        self.old=(j.subprocess.Popen,j.selectors.DefaultSelector,os.read,os.write,j.self_identity)
        original_read,original_write=self.old[2:4]
        def read(fd,size):
            if fd not in self.ends:return original_read(fd,size)
            process,label,other=self.ends[fd]
            check(label!='input','inert-read-direction')
            raw=process.pending[label][:min(size,4096)]
            if raw:
                count=original_write(other,raw);process.pending[label]=process.pending[label][count:]
                return original_read(fd,min(size,count))
            check(process.done,'inert-eof-before-close');return b''
        def write(fd,raw):
            count=original_write(fd,raw)
            if fd in self.ends:
                process,label,other=self.ends[fd];check(label=='input','inert-write-direction')
                process.accept(original_read(other,count))
            return count
        j.subprocess.Popen=lambda argv,**kwargs:Process(self,argv,kwargs)
        j.selectors.DefaultSelector=lambda:Selector(self)
        os.read=read;os.write=write;j.self_identity=self.entry
        return self

    def __exit__(self,*args):
        j=self.c.j;j.subprocess.Popen,j.selectors.DefaultSelector,os.read,os.write,j.self_identity=self.old
        for process in self.processes:
            for key in ['stdin','stdout','stderr']:
                pipe=getattr(process,key,None)
                if pipe is not None:pipe.close()
            for fd in process.others:os.close(fd)


FAULTS=[
 ('manager-pid','manager-entry-binding','manager-refusal'),('credential-path','credential-directory-must-be-absent','credential-refusal'),
 ('off','native-scs','off-refusal'),('bool-pid','native-positive-pid','pid-refusal'),('ambiguous-ack','phase-ambiguous','ack-refusal'),
 ('map-digest','retained-post18-full-map','map-refusal'),('sequence','retained-post18-full-map','sequence-refusal'),
 ('history','full421-history','history-refusal'),('exact-history','exact-original18-history','exact-history-refusal'),
 ('functions','full-actual027-functions','functions-refusal'),('scope','original-protected-scope','scope-refusal'),
 ('kind','inventory-kind','kind-refusal'),('bool-oid','inventory-positive-oid','oid-refusal'),
 ('inventory-subset','inventory-cardinality','inventory-subset-refusal'),('duplicate-inventory','inventory-exact-labels','inventory-duplicate-refusal'),
 ('inventory-before','current-inventory-before-catalogue','inventory-before-refusal'),('inventory-after','current-inventory-before-after','inventory-after-refusal'),
 ('missing-section','catalogue-section-set','section-refusal'),('row-field','catalogue-row-fields-roles','row-field-refusal'),
 ('public-role','catalogue-oid-field','public-role-refusal'),('rights-subset','catalogue-right-product','rights-refusal'),('function-rights-subset','catalogue-function-right-product','function-rights-refusal'),
 ('section-overflow','catalogue-section-overflow','overflow-refusal'),('oversize-row','catalogue-row-bound','row-bound-refusal'),
 ('absence','requested-absence','absence-refusal'),('raw-unknown-definition','unreviewed-definition-no-wire','unreviewed-definition-refusal')]


MUTANTS=[
 ('catalogue_policy.py',"equal(reference,current,'retained-post18-full-map')","equal(reference,reference,'retained-post18-full-map')",'map-digest','map-refusal'),
 ('catalogue.py',"p.identity(row);identities.append(row);return row","identities.append(row);return row",'off','off-refusal'),
 ('catalogue_policy.py',"require(row['kind']=='S' if required=='S' else row['kind'] in ['r','p'],'inventory-kind')","require(True,'inventory-kind')",'kind','kind-refusal'),
 ('catalogue.py',"p.equal(outputs[0]['inventory'],outputs[1]['inventory'],'current-inventory-before-catalogue')","pass # deliberate missing current-before comparison",'inventory-before','inventory-before-refusal'),
 ('catalogue.py',"p.equal(outputs[0]['inventory'],outputs[2]['inventory'],'current-inventory-before-after')","pass # deliberate missing current-after comparison",'inventory-after','inventory-after-refusal'),
 ('catalogue_policy.py',"require(type(section['count']) is int and 0<=section['count']<=limit,'catalogue-section-overflow')","require(type(section['count']) is int and section['count']>=0,'catalogue-section-overflow')",'section-overflow','overflow-refusal'),
 ('catalogue_policy.py',"same(set(ROW_FIELDS[name].split()),set(row),'catalogue-row-fields-'+name)","pass # deliberate missing projection fields",'row-field','row-field-refusal'),
 ('catalogue_policy.py',"same({(r,t['oid']) for r in role_ids for t in roots},{(x['role_oid'],x['table_oid']) for x in value['rights']['rows']},'catalogue-right-product')\n    same(len(role_ids)*6,len(value['rights']['rows']),'catalogue-right-count')","pass # deliberate missing complete rights product and cardinality",'rights-subset','rights-refusal'),
 ('catalogue_policy.py',"same({(r,f) for r in role_ids for f in function_ids},{(x['role_oid'],x['function_oid']) for x in value['function_rights']['rows']},'catalogue-function-right-product')\n    same(len(role_ids)*len(function_ids),len(value['function_rights']['rows']),'catalogue-function-right-count')","pass # deliberate missing function rights product and cardinality",'function-rights-subset','function-rights-refusal'),
 ('catalogue.py',"p.equal(expected['history'],value['history'],'full421-history')","pass # deliberate missing history comparison",'history','history-refusal'),
 ('catalogue.py',"p.equal(expected['exact'],value['exact'],'exact-original18-history')","pass # deliberate missing exact history comparison",'exact-history','exact-history-refusal'),
 ('catalogue.py',"p.equal(expected['definitions'],value['functions'],'full-actual027-functions')","pass # deliberate missing functions comparison",'functions','functions-refusal'),
 ('catalogue.py',"p.same(SCOPE_SHA,value['scope'],'original-protected-scope')","pass # deliberate missing protected scope comparison",'scope','scope-refusal'),
 ('catalogue.py',"p.equal({k:True for k in ['actors','workspaces','project','connection','turn','member']},value['absence'],'requested-absence')","pass # deliberate missing requested absence comparison",'absence','absence-refusal')]


def campaign(c,parent,expected,fault=None):
    attempt=c.j.begin(parent,'capture',{'tier':'INERT_SUPPLIED_NATIVE_SURFACE','fault':fault})
    with Surface(c,attempt,expected,fault) as surface:
        run=lambda:c.capture({'uid':os.getuid()},{},expected,attempt)
        if fault and fault!='unknown-definition':
            _,reason,label=next(x for x in FAULTS if x[0]==fault);refuses(run,reason,label)
            if fault in ['manager-pid','credential-path','off','bool-pid','ambiguous-ack']:check(surface.body_sends==0,'dependent-sent-after-refusal')
        else:
            run();complete=c.read(attempt/'complete.json')
            check(complete['sourceClosureComplete'] is False and complete['fixtureLaunchable'] is False,'fixture-remains-held')
            check(len(surface.processes)==7 and surface.sql_count==3,'fixed-request-count')
            check(complete['priorPhysicalKindOrOIDEquivalence']=='UNPROVED','prior-kind-proof-limit')
            if fault=='unknown-definition':check(complete['unresolvedFunctionOIDs']==[400000],'unknown-function-remains-unresolved')


def main():
    os.umask(0o077);sys.path.insert(0,str(RUNTIME))
    base={name:(RUNTIME/name).read_bytes() for name in NAMES};root=ROOT/'pure-controls';root.mkdir(mode=0o700)
    c=modules();expected=c.authority(c.read(ROOT/'catalogue-bindings.json'));results=[]
    reader=[(lambda:None,False),(lambda:raises(AssertionError('named')),True),
        (lambda:refuses(lambda:raises(ValueError('other')),'expected','named'),False),
        (lambda:raises(ValueError('named')),False),(lambda:raises(IndexError('named')),False),
        (lambda:raises(json.JSONDecodeError('named','x',0)),False)]
    for call,wanted in reader:check(killed(failure(call),'named') is wanted,'exact-reader-control')
    def fresh(name):path=root/name;path.mkdir(mode=0o700);return path
    # The first source mutation must survive. No bytecode is loaded or written.
    try:
        path=RUNTIME/'catalogue.py';path.write_bytes(base['catalogue.py']+b'\n# harmless source annotation\n')
        campaign(modules(),fresh('harmless'),expected);results.append({'name':'harmless','outcome':'SURVIVED'})
    finally:
        for name,raw in base.items():(RUNTIME/name).write_bytes(raw)
    campaign(modules(),fresh('baseline'),expected);results.append({'name':'baseline','outcome':'accepted-inert'})
    campaign(modules(),fresh('unknown-definition'),expected,'unknown-definition')
    results.append({'name':'unknown-definition','outcome':'metadata-only-inert'})
    for fault,reason,label in FAULTS:
        campaign(modules(),fresh('fault-'+fault),expected,fault);results.append({'name':fault,'reason':reason,'outcome':'refused-inert'})
    for index,(name,anchor,replacement,fault,label) in enumerate(MUTANTS):
        check(base[name].decode().count(anchor)==1,'unique-mutation-anchor-'+str(index))
        try:
            (RUNTIME/name).write_bytes(base[name].replace(anchor.encode(),replacement.encode(),1))
            actual=failure(lambda:campaign(modules(),fresh('mutant-'+str(index)),expected,fault))
            check(killed(actual,label),'wrong-mutation-outcome-'+str(index)+':'+str(actual))
            results.append({'name':'mutant-'+str(index),'outcome':'KILLED','exactFailure':actual})
        finally:
            for filename,raw in base.items():(RUNTIME/filename).write_bytes(raw)
            check(all((RUNTIME/filename).read_bytes()==raw for filename,raw in base.items()),'exact-finally-restoration')
    c=modules();campaign(c,fresh('restored'),expected)
    # Direct transport stream boundaries still use supplied Popen plus real FDs.
    for name,direct,reason in [('stdout-cap',{'stdout':b'x'*65,'stderr':b''},'transport-output-bound'),
                               ('stderr-refusal',{'stdout':b'','stderr':b'x'},'transport-unknown-stderr')]:
        path=fresh(name)
        with Surface(c,path,expected,direct=direct):refuses(lambda:c.j.Transport(path).run(c.p.inspect_argv(),limit=64),reason,name+'-refusal')
    path=fresh('unknown-terminal')
    with Surface(c,path,expected,fault='unknown-terminal',direct={'stdout':b'','stderr':b''}) as surface:
        actual=failure(lambda:c.j.Transport(path).run(c.p.inspect_argv(),limit=64))
        check(actual=='TimeoutError:inert-unknown-terminal','unknown-terminal-original-failure')
        terminal=c.read(path/'request-001/terminal.json')
        check(terminal['classification']=='UNKNOWN_NO_REPLAY' and terminal['returncode'] is None and len(surface.processes)==1,'unknown-terminal-fenced')
    stream_mutants=[("p.require(counts[key.data] <= bound, 'transport-output-bound')",'stdout-cap',{'stdout':b'x'*65,'stderr':b''},'transport-output-bound'),
        ("p.same(0,counts['stderr'],'transport-unknown-stderr')",'stderr-refusal',{'stdout':b'','stderr':b'x'},'transport-unknown-stderr')]
    for index,(anchor,name,direct,reason) in enumerate(stream_mutants):
        raw=base['catalogue_transport.py'];check(raw.decode().count(anchor)==1,'unique-stream-anchor')
        try:
            (RUNTIME/'catalogue_transport.py').write_bytes(raw.replace(anchor.encode(),b'pass # deliberate missing stream refusal',1))
            c=modules();path=fresh('stream-mutant-'+str(index))
            with Surface(c,path,expected,direct=direct):
                actual=failure(lambda:refuses(lambda:c.j.Transport(path).run(c.p.inspect_argv(),limit=64),reason,name+'-refusal'))
            check(killed(actual,name+'-refusal'),'wrong-stream-mutant-outcome:'+str(actual))
            results.append({'name':'stream-mutant-'+str(index),'outcome':'KILLED','exactFailure':actual})
        finally:
            for filename,raw in base.items():(RUNTIME/filename).write_bytes(raw)
    c=modules()
    bindings=c.read(ROOT/'catalogue-bindings.json');changed=copy.deepcopy(bindings)
    authority_path=c.p.DECISION/'actual-post18-map.json'
    changed['external'][str(authority_path)]['sha256']='f'*64
    refuses(lambda:c.pinned(authority_path,changed['external'][str(authority_path)]),'external-byte-pin','external-authority-refusal')
    anchor="p.same(descriptor['sha256'],p.digest(raw),'external-byte-pin')"
    check(base['catalogue.py'].decode().count(anchor)==1,'unique-authority-anchor')
    try:
        (RUNTIME/'catalogue.py').write_bytes(base['catalogue.py'].replace(anchor.encode(),b'pass # deliberate missing external descriptor hash',1))
        c=modules();actual=failure(lambda:refuses(lambda:c.pinned(authority_path,changed['external'][str(authority_path)]),'external-byte-pin','external-authority-refusal'))
        check(killed(actual,'external-authority-refusal'),'wrong-authority-mutant-outcome:'+str(actual))
        results.append({'name':'authority-mutant','outcome':'KILLED','exactFailure':actual})
    finally:
        for filename,raw in base.items():(RUNTIME/filename).write_bytes(raw)
    c=modules();campaign(c,fresh('finally-restored'),expected)
    definition_mutants=[
        ('projection',"def function_projection(expected):\n    reviewed=definition_predicate('p',expected)","def function_projection(expected):\n    reviewed='TRUE'",'unknown-definition','unreviewed-definition-wire-guard'),
        ('consumer',"if not row['reviewed']:same(None,row['definition_data'],'unreviewed-definition-no-wire')","if not row['reviewed']:pass # deliberate unreviewed raw acceptance",'raw-unknown-definition','unreviewed-definition-refusal')]
    for name,anchor,replacement,fault,label in definition_mutants:
        raw=base['catalogue_policy.py'];check(raw.decode().count(anchor)==1,'unique-definition-anchor')
        try:
            (RUNTIME/'catalogue_policy.py').write_bytes(raw.replace(anchor.encode(),replacement.encode(),1))
            actual=failure(lambda:campaign(modules(),fresh('definition-mutant-'+name),expected,fault))
            check(killed(actual,label),'wrong-definition-mutant-outcome:'+str(actual))
            results.append({'name':'definition-mutant-'+name,'outcome':'KILLED','exactFailure':actual})
        finally:
            for filename,raw in base.items():(RUNTIME/filename).write_bytes(raw)
    c=modules();campaign(c,fresh('definition-finally-restored'),expected,'unknown-definition')
    denies=[]
    original=c.j.subprocess.Popen
    try:
        c.j.subprocess.Popen=lambda *a,**k:(_ for _ in ()).throw(AssertionError('Popen-before-admission'))
        refuses(c.ready,'MISSINGROOTADMISSION','missing-root-admission');denies.append('MISSINGROOTADMISSION before Popen')
    finally:c.j.subprocess.Popen=original
    c.j.record(root/'results.json',{'tier':'INERT_ONLY','cases':results,'readerControls':len(reader),'admission':denies,
        'restoredSHA256':{name:hashlib.sha256(raw).hexdigest() for name,raw in base.items()},
        'nativeDispatches':0,'blind':['PostgreSQL parser/catalogue truth/permission semantics','PLpgSQL and dynamic SQL closure','prior ordinary kind/OID equivalence','concurrent identical drop/recreate','Auth/RLS/fixture/provider behavior']})
    print(json.dumps({'inertCases':len(results),'readerControls':len(reader),'nativeDispatches':0}))


if __name__=='__main__':main()
