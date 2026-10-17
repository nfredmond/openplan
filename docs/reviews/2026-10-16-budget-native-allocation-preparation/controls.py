"""Prepared inert allocation controls. No native transport, manager or SQL execution."""
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import threading

NAMES = ('controller.py','policy.py','sql.py','journal.py')
INV = '11111111111111111111111111111111'
SUPPLIED_OID = 42424242


def need(value,reason):
    if not value:
        raise AssertionError(reason)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def put(path,data):
    path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    with path.open('xb') as stream:
        os.fchmod(stream.fileno(),0o600)
        stream.write(data)


def wire(value):
    return (json.dumps(value,sort_keys=True,separators=(',',':'))+'\n').encode()


def load(path,name):
    spec = importlib.util.spec_from_file_location(name,path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def fixture(c,folder,selected):
    p,j,s = c.p,c.j,c.s
    scope = json.loads(c.SCOPE.read_bytes())
    identity = dict(p.CATALOG,database='postgres',pid=7001,sessionRole='supabase_admin',
        currentRole='supabase_admin',adminSuperuser=True,postgresSuperuser=False,
        applicationName='budget-target-history',version='170006')
    template = {'name':'template0','oid':4,'owner':'supabase_admin','ownerOid':10,
        'encoding':'UTF8','collate':'C','ctype':'C','localeProvider':'c','icuLocale':None,
        'icuRules':None,'collationVersion':None,'actualCollationVersion':None,
        'tablespaceName':'pg_default','tablespaceOid':1663,'allowConnections':False,
        'connectionLimit':-1,'isTemplate':True,'acl':None,
        'settings':{'rows':0,'digest':'d41d8cd98f00b204e9800998ecf8427e'}}
    profile = {'creator':{'name':'supabase_admin','oid':10,'superuser':True,'canLogin':True,'createdb':False},
        'owner':{'name':'postgres','oid':16384,'superuser':False},
        'databaseOwnerRole':{'name':'pg_database_owner','oid':6171,'superuser':False,'canLogin':False},
        'tablespace':{'name':'pg_default','oid':1663},
        'permissions':{'canSetOwner':True,'canCreateInTablespace':True},'template':template}
    properties = {'database':p.TARGET,'oid':SUPPLIED_OID,'owner':'postgres','ownerOid':16384,
        'encoding':'UTF8','collate':'C','ctype':'C','localeProvider':'c','icuLocale':None,
        'icuRules':None,'collationVersion':None,'actualCollationVersion':None,
        'tablespaceName':'pg_default','tablespaceOid':1663,'allowConnections':True,
        'connectionLimit':-1,'isTemplate':False,'acl':None,
        'effectiveAcl':p.acl_rows(16384),'settings':{'rows':0,'digest':'d41d8cd98f00b204e9800998ecf8427e'}}
    inventory = {'schemas':[{'name':'public','oid':2200,'owner':'pg_database_owner','ownerOid':6171,
        'acl':['pg_database_owner=UC/pg_database_owner','=U/pg_database_owner'],
        'aclType':'aclitem[]','aclDimensions':'[1:2]','aclCardinality':2,
        'effectiveAcl':p.acl_rows(6171,True)}],'relations':0,'routines':0,
        'extensions':[{'name':'plpgsql','oid':13500,'version':'1.0','namespace':'pg_catalog',
        'namespaceOid':11,'owner':'supabase_admin','ownerOid':10,'relocatable':False}]}
    names = [x['name'] for x in scope['databases']]
    before = {'phase':'before','identity':identity,'profile':profile,'scope':scope,'names':names}
    pre = copy.deepcopy(before);pre['phase']='create-before'
    ack = {'phase':'create-ack','identity':copy.deepcopy(identity),'properties':copy.deepcopy(properties)}
    target = {'phase':'target','identity':dict(identity,database=p.TARGET,oid=SUPPLIED_OID,pid=7002),
        'properties':copy.deepcopy(properties),'inventory':inventory,'pgCatalogOid':11}
    after = copy.deepcopy(before);after.update(phase='after',names=sorted(names+[p.TARGET]),properties=copy.deepcopy(properties))
    if selected=='missing-ack':ack=None
    elif selected=='missing-oid':ack['properties'].pop('oid')
    elif selected=='bool-oid':ack['properties']['oid']=True
    elif selected=='owner-profile':before['profile']=copy.deepcopy(profile);before['profile']['owner']['superuser']=True
    elif selected=='zero-acl-entry':
        inventory['schemas'][0]['acl'].append('supabase_admin=/pg_database_owner')
        inventory['schemas'][0].update(aclCardinality=3,aclDimensions='[1:3]')
    elif selected=='present-name':before['names']=names+[p.TARGET]
    elif selected=='scope-change':before['scope']=copy.deepcopy(scope);before['scope']['databases'][0]['owner']+=1
    elif selected=='property-mismatch':
        for row in (ack,target,after):row['properties']['collate']='en_US.UTF-8'
    elif selected=='ack-backend':ack['identity']['pid']=7003
    elif selected=='null-schema-acl':inventory['schemas'][0]['acl']=None
    elif selected=='public-create':inventory['schemas'][0]['effectiveAcl'].append({'grantorOid':6171,'granteeOid':0,'privilege':'CREATE','isGrantable':False})
    elif selected=='nonnull-template-version':before['profile']=copy.deepcopy(profile);before['profile']['template']['collationVersion']='1'
    if selected in ('owner-profile','nonnull-template-version'):
        pre['profile']=copy.deepcopy(before['profile']);after['profile']=copy.deepcopy(before['profile'])
    if selected=='present-name':pre['names']=copy.deepcopy(before['names'])
    if selected=='scope-change':
        pre['scope']=copy.deepcopy(before['scope']);after['scope']=copy.deepcopy(before['scope'])
    return before,pre,ack,target,after


def case(work,folder,selected='positive'):
    # Subject modules run from exact private work copies; every process is inert.
    for name in ('controller','policy','sql','journal'):sys.modules.pop(name,None)
    p=load(work/'policy.py','policy');s=load(work/'sql.py','sql');j=load(work/'journal.py','journal');c=load(work/'controller.py','controller')
    source_scope=c.SCOPE
    folder.mkdir(mode=0o700)
    packet=folder/'packet';packet.mkdir(mode=0o700)
    root=folder/'runtime-allocation-v1';root.mkdir(mode=0o700)
    c.ROOT,c.PACKET,c.HERE=root,packet,work
    before,pre,ack,target,after=fixture(c,folder,selected)
    # Only the immutable predecessor path is supplied as sealed metadata. No authority from old admissions.
    def pin(path):
        st=path.stat();return {'sha256':sha(path.read_bytes()),'bytes':st.st_size,'mode':st.st_mode&0o777,'uid':st.st_uid,'gid':st.st_gid}
    runtime={name:pin(work/name) for name in NAMES}
    for name in NAMES:put(packet/'runtime'/name,(work/name).read_bytes())
    original=json.loads((Path(__file__).parent/'runtime-allocation-v1/plan.json').read_bytes())
    plan=copy.deepcopy(original)
    # Full donor source binding stays real and read-only; case metadata is explicitly synthetic.
    contract=json.loads((Path(__file__).parent/'runtime-allocation-v1/allocation-input.contract.json').read_bytes());contract['sqlSourceSHA256']=sha((work/'sql.py').read_bytes())
    for name,value in [('plan.json',plan),('allocation-input.contract.json',contract)]:
        put(packet/name,wire(value));put(root/name,wire(value))
    capsule={'references':{},'donorCapsule':plan['donorCapsule'],'runtime':runtime,'outer':{},
        'bindings':{name:pin(packet/name) for name in ('plan.json','allocation-input.contract.json')}}
    put(packet/'source-capsule.json',wire(capsule))
    for name in ('admissions','reviews','windows','publications','stages'):(root/name).mkdir(mode=0o700)
    admission={'schema':2,'stage':'allocate','source':p.SOURCE,'app':p.APP,'target':p.TARGET,
        'packageSHA256':sha((packet/'source-capsule.json').read_bytes()),'planSHA256':sha((root/'plan.json').read_bytes()),
        'predecessorSHA256':sha((c.OBSERVE/'complete.json').read_bytes()),'exclusive':True,'nativeOperationGranted':True,
        'uid':os.getuid(),'notBefore':1,'notAfter':601,'authority':'root-published-exclusive-budget-operation',
        'inputSHA256':sha((root/'allocation-input.contract.json').read_bytes()),
        'observeAcceptanceSHA256':sha((c.DECISION/'acceptance.json').read_bytes()),
        'observeProofSHA256':sha((c.DECISION/'native-proof-manifest.json').read_bytes()),
        'unitName':p.ALLOCATE_UNIT,'catalogIdentity':p.CATALOG,'originalScopeSHA256':p.SCOPE_SHA,
        'oracle':'PROSPECTIVE_LIBC_C_TEMPLATE0_V1','fixtureOnly':True}
    put(root/'reviews/allocate.md',b'SYNTHETIC INERT FIXTURE ONLY\n')
    admission['reviewSHA256']=sha((root/'reviews/allocate.md').read_bytes())
    for name in ('windows','publications'):put(root/name/'allocate.json',wire(admission))
    admission['windowSHA256']=sha((root/'windows/allocate.json').read_bytes())
    admission['publicationSHA256']=sha((root/'publications/allocate.json').read_bytes())
    put(root/'admissions/allocate.json',wire(admission))
    supplied={'pid':os.getpid(),'uid':os.getuid(),'uids':[os.getuid()]*4,'invocation':INV,
        'controlGroup':'/user.slice/user-'+str(os.getuid())+'.slice/user@'+str(os.getuid())+'.service/app.slice/'+p.ALLOCATE_UNIT+'.service',
        'resources':{'memoryMax':536870912,'swapMax':0,'cpuMax':'50000 100000','tasksMax':64}}
    manager={'Id':p.ALLOCATE_UNIT+'.service','InvocationID':INV,'MainPID':str(os.getpid()),
        'ControlGroup':supplied['controlGroup'],'ActiveState':'active','SubState':'running','RuntimeMaxUSec':'5min',
        'MemoryMax':'536870912','MemorySwapMax':'0','CPUQuotaPerSecUSec':'500ms','TasksMax':'64'}
    manager_raw=''.join(k+'='+v+'\n' for k,v in manager.items()).encode()
    calls=[];threads=[];thread_errors=[]
    class Process:
        def __init__(self,argv,**kwargs):
            index=len(calls)+1;calls.append(argv);self.pid=8000+index;self.returncode=None
            need(kwargs['close_fds'] is True,'fd-close-policy')
            need(kwargs['env']==(p.manager_env() if index==1 else p.ENV),'native-clear-env')
            if index==1:need(argv==p.manager_argv(p.ALLOCATE_UNIT),'fixed-own-manager')
            elif index in (2,3,4):
                expected={2:['/usr/bin/git','-C',str(c.REPO),'merge-base','--is-ancestor',p.SOURCE,'HEAD'],
                    3:['/usr/bin/git','-C',str(c.REPO),'rev-parse','HEAD:openplan'],
                    4:['/usr/bin/git','-C',str(c.REPO),'diff','--quiet','HEAD','--','openplan']}
                need(argv==expected[index],'fixed-git-group')
            elif index in (5,7,9,11,13):need(argv[:2]==['/usr/bin/docker','inspect'] and argv[-1]==p.CONTAINER,'fixed-inspect-group')
            elif index==6:need(argv==p.absence_argv(),'fixed-absence-intent')
            else:need(index in (8,10,12,14) and argv==p.argv('sql',p.TARGET if index==12 else 'postgres'),'four-fixed-sql-phases')
            base=root/'stages/allocate'/('request-%03d'%index)
            need((base/'intent.json').is_file() and (base/'input.bin').is_file(),'durable-input-before-popen')
            if index==12:
                need((root/'stages/allocate/create-ack.json').is_file(),'actual-ack-before-target-popen')
                payload=(base/'input.bin').read_bytes()
                need(str(SUPPLIED_OID).encode() in payload,'target-payload-actual-oid')
                meta=json.loads((root/'stages/allocate/target-input.json').read_bytes())
                need(meta['inputSHA256']==sha(payload) and meta['targetOid']==SUPPLIED_OID,'target-final-bytes-before-popen')
            rin,win=os.pipe();rout,wout=os.pipe();rerr,werr=os.pipe()
            self.stdin=os.fdopen(win,'wb',buffering=0);self.stdout=os.fdopen(rout,'rb',buffering=0);self.stderr=os.fdopen(rerr,'rb',buffering=0)
            def worker():
                try:
                    with os.fdopen(rin,'rb',buffering=0) as inp:payload=inp.read()
                    need(payload==(base/'input.bin').read_bytes(),'actual-stdin-equals-journal')
                    if index==1:output=manager_raw
                    elif index==3:output=(p.APP+'\n').encode()
                    elif index in (2,4,6):output=b''
                    elif index in (5,7,9,11,13):output=wire({'Id':p.CONTAINER,'Image':p.IMAGE,'Name':'/supabase_db_'+p.PROJECT,'Project':p.PROJECT,'NetworkID':p.NETWORK_ID,'Running':True,'Paused':False,'Restarting':False})
                    elif index==8:output=wire(before)
                    elif index==10:output=wire(pre)+(wire(ack) if ack is not None else b'')
                    elif index==12:output=wire(target)
                    else:output=wire(after)
                    if index in (8,12,14):
                        need(b'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;' in payload and payload.endswith(b'ROLLBACK;\n'),'readonly-phase-intent')
                    if index==10:
                        need(payload.count(s.CREATE.encode())==1 and b'BEGIN ISOLATION LEVEL' not in payload,'one-top-level-create-intent')
                        need(b'allocation-fresh-precreate-profile-scope-absence' in payload,'same-backend-fresh-guard-intent')
                    if index==12:need(b'budget-protected-catalog-v2' not in payload,'scope-maintenance-only')
                    with os.fdopen(wout,'wb',buffering=0) as out:out.write(output)
                    os.close(werr);self.returncode=0
                except BaseException as error:
                    thread_errors.append(error)
                    for fd in (wout,werr):
                        try:os.close(fd)
                        except OSError:pass
                    self.returncode=99
            thread=threading.Thread(target=worker,daemon=True);threads.append(thread);thread.start()
        def wait(self,timeout=None):
            threads[-1].join(timeout)
            if threads[-1].is_alive():raise AssertionError('inert-worker-terminal')
            return self.returncode
        def poll(self):return self.returncode
    old_popen=j.subprocess.Popen;old_self=j.self_identity;oldtime=c.time.time;oldargv=sys.argv[:];oldinv=os.environ.get('INVOCATION_ID')
    try:
        j.subprocess.Popen=Process;j.self_identity=lambda:copy.deepcopy(supplied);c.time.time=lambda:2
        os.environ['INVOCATION_ID']=INV;sys.argv=['controller.py','--run','allocate']
        c.main()
        need(not thread_errors,'inert-worker-no-error')
        complete=json.loads((root/'stages/allocate/complete.json').read_bytes())
        need(len(calls)==14 and complete['targetOid']==SUPPLIED_OID,'positive-fourteen-actual-controller')
        return 'PASS'
    finally:
        j.subprocess.Popen=old_popen;j.self_identity=old_self;c.time.time=oldtime;sys.argv=oldargv
        if oldinv is None:os.environ.pop('INVOCATION_ID',None)
        else:os.environ['INVOCATION_ID']=oldinv
        for t in threads:t.join(2)
        if thread_errors:raise thread_errors[0]


REFUSALS = [('ack-backend','create-ack-same-backend'),('missing-ack','allocation-exact-envelope-count'),('missing-oid','actual-create-ack-positive-oid'),
 ('bool-oid','actual-create-ack-positive-oid'),('owner-profile','profile-owner'),
 ('zero-acl-entry','schema-raw-two-nonnull-entries'),('present-name','catalog-exact-name-difference'),
 ('scope-change','protected-complete-original-scope'),('property-mismatch','target-prospective-properties'),
 ('null-schema-acl','schema-raw-two-nonnull-entries'),('public-create','schema-exact-effective-acl'),
 ('nonnull-template-version','profile-template-stored-version-null')]


def expect(work,folder,selected,reason):
    try:case(work,folder,selected)
    except ValueError as error:
        need(str(error)==reason,'exact-refusal:'+selected+':'+str(error))
        return
    raise AssertionError('refusal-not-raised:'+selected)


def run(work,root,mutations):
    root.mkdir(mode=0o700)
    originals={name:((work/name).read_bytes(),(work/name).stat().st_mode&0o777) for name in NAMES}
    results=[]
    try:
        # A deliberate no-op must survive before the ordinary baseline.
        path=work/'controller.py';path.write_bytes(originals[path.name][0]+b'\n# harmless allocation annotation\n')
        case(work,root/'harmless');results.append({'harmless':'SURVIVED'})
        path.write_bytes(originals[path.name][0])
        case(work,root/'baseline');results.append({'baseline':'PASS'})
        for selected,reason in REFUSALS:
            expect(work,root/('typed-'+selected),selected,reason)
            results.append({'typed':selected,'reason':reason})
        for index,mutation in enumerate(mutations):
            path=work/mutation['file'];raw=originals[path.name][0];old=mutation['old'].encode();new=mutation['new'].encode()
            need(raw.count(old)==1,'unique-anchor:'+mutation['name'])
            path.write_bytes(raw.replace(old,new,1))
            try:
                try:expect(work,root/('fault-%02d'%index),mutation['selected'],mutation['refusal'])
                except AssertionError as error:
                    need(str(error)==mutation['assertion'],'named-mutation-reason:'+mutation['name']+':'+str(error))
                else:raise AssertionError('mutation-survived:'+mutation['name'])
                results.append({'fault':mutation['name'],'result':'KILLED','assertion':mutation['assertion']})
            finally:path.write_bytes(raw);os.chmod(path,originals[path.name][1])
        case(work,root/'restored');results.append({'restored':'PASS'})
    finally:
        for name,(raw,mode) in originals.items():
            (work/name).write_bytes(raw);os.chmod(work/name,mode)
        exact=all((work/name).read_bytes()==raw and (work/name).stat().st_mode&0o777==mode for name,(raw,mode) in originals.items())
        put(root/'restoration.json',wire({'exactRestoration':exact,'suppliedIdentitiesNotActual':True}))
    need(exact,'finally-exact-restoration')
    put(root/'complete.json',wire({'results':results,'sourceExact':True,'nativeOperations':0,
        'blind':'Supplied responses do not execute SQL, CREATE, manager or container semantics.'}))
