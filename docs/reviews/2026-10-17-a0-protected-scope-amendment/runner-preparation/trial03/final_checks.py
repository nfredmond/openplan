"""Independent bounded saved-DATA joins. Never import a subject or old parent."""
import hashlib
import json
import math
from pathlib import Path


def canonical(value):
    return (json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=True,allow_nan=False)+'\n').encode('ascii')


def sha(raw): return hashlib.sha256(raw).hexdigest()


def expect(w, expected, actual, label): w.need(w.same(expected,actual),label)


def read(w, path, limit=None): return w.loads(w.raw(path,w.FILE_MAX if limit is None else limit))


def identity(model, n):
    return {'database':'openplan_a0_limit_c730358675ac8bb47ac15fdd','oid':6227945,
        'systemIdentifier':'7683856985084612646','sessionRole':'supabase_admin','currentRole':'supabase_admin',
        'adminSuperuser':True,'postgresSuperuser':False,'scs':'on','clientEncoding':'UTF8','serverEncoding':'UTF8',
        'readOnly':'on','namespaceReady':True,'version':'170006','pid':730000+n,
        'sessionOid':10,'currentOid':10,'postgresOid':16384}


def request_audit(w, root, model, spec, wanted, reference):
    n=wanted['number']; folder=root/('request-%03d'%n)
    raw_input=w.raw(folder/'input.bin',2097152)
    expect(w,w.raw(Path(wanted['inputSource']),2097152),raw_input,'final-fixed-initial-input')
    intent=read(w,folder/'intent.json')
    expect(w,{'argv':wanted['argv'],'environment':wanted['environment'],'purpose':wanted['purpose'],
        'timeout':wanted['timeout'],'streamByteLimit':wanted['streamByteLimit'],
        'inputSHA256':sha(raw_input),'inputFile':None,'uid':1000,'controllerPID':710001,'retry':'FORBIDDEN'},
        intent,'final-full-request-intent')
    expect(w,{'pid':710100+n,'ack':'process-returned-only'},read(w,folder/'returned-process.json'),'final-returned-fake-pid')
    stdout=w.raw(folder/'stdout.bin',8388608); stderr=w.raw(folder/'stderr.bin',65536)
    expect(w,b'',stderr,'final-zero-child-stderr')
    terminal=read(w,folder/'terminal.json')
    fields={'returncode','errorType','elapsedSeconds','timeoutSeconds','classification','backend','commitACK',
        'observedStdoutBytes','observedStderrBytes','stdoutBytes','stderrBytes','stdoutSHA256','stderrSHA256'}
    expect(w,fields,set(terminal),'final-terminal-fields')
    elapsed=terminal['elapsedSeconds']
    w.need(type(elapsed) in (int,float) and math.isfinite(elapsed) and 0<=elapsed<wanted['timeout'],
           'final-child-time-bound')
    expect(w,{'returncode':0,'errorType':None,'timeoutSeconds':wanted['timeout'],'classification':'terminal',
        'backend':'unassessed','commitACK':'unassessed','observedStdoutBytes':len(stdout),'observedStderrBytes':0,
        'stdoutBytes':len(stdout),'stderrBytes':0,'stdoutSHA256':sha(stdout),'stderrSHA256':sha(stderr)},
        {k:v for k,v in terminal.items() if k!='elapsedSeconds'},'final-terminal-stream-custody')
    body=None
    if n==1:
        values={}
        for line in stdout.decode('ascii').splitlines():
            key,value=line.split('=',1); w.need(key not in values,'final-manager-duplicate'); values[key]=value
        expect(w,{'Id':model['nativeUnitInSuppliedModels']+'.service','InvocationID':model['suppliedINV'],
            'MainPID':'710001','ControlGroup':'/INERT_A0/'+model['nativeUnitInSuppliedModels']+'.service',
            'ActiveState':'active','SubState':'running','RuntimeMaxUSec':'180s','MemoryMax':'536870912',
            'MemorySwapMax':'0','CPUQuotaPerSecUSec':'500ms','TasksMax':'64'},values,'final-supplied-manager-properties')
    elif n in (2,7):
        expect(w,{'Id':'a4181e334bb0da63e213aaea5966d163e24faab58ddb3e6122665b3c41042cce',
            'Image':'sha256:ca7871b587ca2c401ac0f325df6249c9aa0d25647ded34631158efc51176767f',
            'Name':'/supabase_db_openplan-restore-target-2026091050','Project':'openplan-restore-target-2026091050',
            'NetworkID':'a095943e3f3c26f3c41fb1df0054bf455c210eafc17a5f650e48e35b2bd2b154',
            'Running':True,'Paused':False,'Restarting':False},w.loads(stdout),'final-supplied-container')
    elif n==3: expect(w,b'',stdout,'final-supplied-absence')
    else:
        lines=stdout.splitlines(); w.need(len(lines)==2 and stdout.endswith(b'\n'),'final-two-phase-wire')
        first=w.loads(lines[0]); expect(w,identity(model,n),first,'final-supplied-backend-identity')
        expect(w,canonical(first),w.raw(folder/'ready.stdout'),'final-ready-raw')
        expect(w,first,read(w,folder/'ready.json'),'final-ready-record')
        dependent=w.raw(folder/'dependent.sql',2097152)
        expect(w,w.raw(Path(wanted['dependentSource']),2097152),dependent,'final-fixed-dependent-input')
        expect(w,{'sha256':sha(dependent),'backendPID':730000+n,'retry':'FORBIDDEN',
            'effect':'READ ONLY catalogue; no fixture'},read(w,folder/'dependent-intent.json'),'final-phase-intent')
        body=w.loads(lines[1]); fields={'map','inventory','history','exact','functions','scope'}
        expect(w,fields|({'catalogue','absence'} if n==5 else set()),set(body),'final-envelope-fields')
        for key in ['map','history','exact','functions']: expect(w,reference[key],body[key],'final-retained-'+key)
        expect(w,model['originalScope'] if spec['wrongScope'] else model['amendedScope'],body['scope'],
               'final-independent-literal-scope')
        inventory=[]
        for i,(label,value) in enumerate(sorted(reference['map'].items())):
            if label=='__pg_sequences__': continue
            schema,name=label.split('.')
            inventory.append({'oid':7201000+i,'schema':schema,'name':name,
                'kind':'S' if set(value)=={'last_value','log_cnt','is_called'} else 'r'})
        expect(w,inventory,body['inventory'],'final-full-supplied-inventory')
        if n==5:
            expect(w,{k:True for k in ['actors','workspaces','project','connection','turn','member']},body['absence'],
                   'final-supplied-absence-fields')
            w.need(type(body['catalogue']) is dict and len(body['catalogue'])==20,'final-model-section-count')
            expect(w,{'count':0,'limit':64,'rows':[]},body['catalogue']['functions'],'final-model-unresolved-functions')
    joined={'request':n,'stdoutSHA256':sha(stdout),'stdoutBytes':len(stdout),
        'inputSHA256':sha(raw_input),'terminalSHA256':sha(w.raw(folder/'terminal.json'))}
    return joined,body


def audit(config, w, scratch, attempt_dir, record_result):
    model=read(w,w.ROOT/'MODEL_EXPECTATIONS.json')
    original_record=w.raw(Path(model['subjectRoot'])/'scope-amendment-record.json',65536)
    w.need(len(original_record)==17760 and sha(original_record)==
           'baa3c0895d6a6170728c9042538be91d316f38880b961dbf11100cee6af715a6','final-original-record')
    expect(w,original_record[:1]+b'\t'+original_record[2:],w.raw(scratch/'shared/bad-record.json',65536),
           'final-shared-bad-record-exact')
    result=read(w,scratch/'results.json')
    fields={'observations','count','survivors','intactRefusals','namedVariants','logicalBoundaries',
            'readers','fakePopen','native','sourceClosureComplete','fixtureLaunchable'}
    expect(w,fields,set(result),'final-selection-fields')
    expect(w,{'count':18,'survivors':3,'intactRefusals':4,'namedVariants':5,'logicalBoundaries':4,'readers':6,
        'fakePopen':36,'native':0,'sourceClosureComplete':False,'fixtureLaunchable':False},
        {k:v for k,v in result.items() if k!='observations'},'final-selection-fixed-counts')
    rows=result['observations']; w.need(type(rows) is list and len(rows)==18,'final-observation-count')
    expect(w,[x['id'] for x in model['models']], [x['id'] for x in rows[:12]],'final-model-order')
    reference={k:read(w,Path(v['path'])) for k,v in model['retained'].items()}
    reference={'map':reference['map']['snapshot'],'history':reference['history'],
               'exact':reference['exact'],'functions':reference['definitions']}
    all_joined=[]; restorations=[]; survivors=0; named=0
    for spec,row in zip(model['models'],rows[:12]):
        case=scratch/spec['id']; folder=case/'source-root'; capture=folder/'catalogue-attempt'
        outcome_path=case/'outcome.json'
        expect(w,{'id','expected','actual','outcome','outcomeSHA256','outcomeBytes','fakePopenCount',
                  'cleanupIssues','sourceRestored','native'},set(row),'final-compact-outcome-fields')
        expect(w,{'id':spec['id'],'expected':spec['expected'],'actual':spec['expected'],
            'outcome':str(w.SCRATCH/spec['id']/'outcome.json'),'outcomeSHA256':sha(w.raw(outcome_path)),
            'outcomeBytes':outcome_path.stat().st_size,'fakePopenCount':spec['expectedFakeRequests'],
            'cleanupIssues':[],'sourceRestored':True,'native':False},row,'final-exact-outcome')
        outcome=read(w,outcome_path)
        expect(w,{'id','expected','actual','primaryTraceback','cleanupIssues','constructorObservations',
            'jsonObservations','fakePopen','requestCustody','ownedFDEvents','sourceRestored','setupComplete','native'},
            set(outcome),'final-full-outcome-fields')
        for key in ['id','expected','actual','cleanupIssues','sourceRestored','native']:
            expect(w,row[key],outcome[key],'final-full-outcome-'+key)
        expect(w,True,outcome['setupComplete'],'final-no-partial-setup-acceptance')
        if spec['expected'] is None:
            expect(w,None,outcome['primaryTraceback'],'final-survivor-no-primary'); survivors+=1
        else:
            text=outcome['primaryTraceback']; w.need(type(text) is str and text.strip(),'final-primary-traceback')
            kind,message=spec['expected'].split(':',1)
            expect(w,kind+': '+message,text.splitlines()[-1],'final-full-primary-exception-line')
            if spec['id']=='T5': w.need('ValueError: amended-protected-scope' in text.splitlines(),'final-t5-source-cause')
            if spec['id'].startswith('T'): named+=1
        events=outcome['jsonObservations']
        if spec['id'] in ['intact-bad-record','T1']: expect(w,[],events,'final-no-unhashed-json')
        elif spec['id']=='T2':
            expect(w,[{'rawSHA256':sha(w.raw(scratch/'shared/bad-record.json')),
                'actualParserDelegatedFirst':True,'counterfactual':None}],events,'final-t2-real-parser-first')
        else:
            change='version-int-to-bool' if spec['record']=='version-bool' else 'event-false-to-true' if spec['record']=='event-true' else None
            expect(w,[{'rawSHA256':'baa3c0895d6a6170728c9042538be91d316f38880b961dbf11100cee6af715a6',
                'actualParserDelegatedFirst':True,'counterfactual':change}],events,'final-narrow-json-facade')
        constructors=outcome['constructorObservations']
        wanted_constructor=[] if spec['expectedFakeRequests']==0 and spec['id'] not in ['T1','T3'] else [
            {'classModule':'catalogue_transport','className':'Transport','args':[model['subjectRoot']+'/catalogue-attempt'],
             'kwargs':{},'delegated':spec['id'] not in ['T1','T3']}]
        expect(w,wanted_constructor,constructors,'final-exact-actual-class-observer')
        w.need(type(outcome['ownedFDEvents']) is list and len(outcome['ownedFDEvents'])>0,'final-real-owned-fd-events')
        for event in outcome['ownedFDEvents']:
            w.need(type(event) is dict and set(event)=={'kind','fd','label'}
                and event['kind'] in ['raw-open','file'] and type(event['fd']) is int and event['fd']>=0
                and type(event['label']) is str,'final-owned-fd-event-shape')
        for name,pin in model['originalRuntimeSHA256'].items():
            current=folder/'runtime'/name
            expect(w,pin,sha(w.raw(current)),'final-restored-overlay-sha')
            info=current.lstat(); w.need((info.st_mode&0o777,info.st_uid,info.st_gid)==(0o600,1000,1000),'final-restored-overlay-custody')
        for name in ['catalogue_policy','catalogue_transport','catalogue']:
            expected={'module':name,'logicalFile':model['subjectRoot']+'/runtime/'+name+'.py',
                'sourceSHA256':spec['activeRuntimeSHA256'][name+'.py'],
                'effect':'INERT_MODULE_LOCAL_FACADES_ONLY','native':False}
            expect(w,expected,read(w,case/('subject-import-intent-'+name+'.json')),'final-active-import-source')
        restored_binding=w.raw(folder/'catalogue-bindings.json')
        expect(w,model['originalCanonicalBindingsSHA256'],sha(restored_binding),'final-restored-model-binding')
        admission=read(w,folder/'catalogue-admission.json')
        w.need(type(admission['notBefore']) is int and type(admission['notAfter']) is int
            and admission['notAfter']-admission['notBefore']==180,'final-inert-model-window')
        expect(w,True,admission['INERT_MODEL_ONLY'],'final-inert-authority-label')
        expect(w,sha(restored_binding),admission['bindingsSHA256'],'final-restored-model-admission')
        expect(w,{'schema':1,'stage':'catalogue','target':'openplan_a0_limit_c730358675ac8bb47ac15fdd',
            'oid':6227945,'systemIdentifier':'7683856985084612646','source':model['source'],'app':model['app'],
            'connector':'228ce912b1cf63dba408445422dc6e2b690d91f4','unit':model['nativeUnitInSuppliedModels'],
            'uid':1000,'nativeOperationGranted':True,'exclusive':True,'memoryBytes':536870912,'swapBytes':0,
            'cpuPercent':50,'tasksMax':64,'runtimeSeconds':180,'INERT_MODEL_ONLY':True,
            'notBefore':admission['notBefore'],'notAfter':admission['notAfter'],
            'sourceReviewSHA256':sha(b'INERT_SOURCE_REVIEW_NOT_AUTHORITY\n'),
            'operationReviewSHA256':sha(b'INERT_OPERATION_REVIEW_NOT_AUTHORITY\n'),
            'bindingsSHA256':sha(restored_binding)},admission,'final-full-inert-admission-shape')
        count=spec['expectedFakeRequests']
        names=sorted(p.name for p in capture.glob('request-*')) if capture.exists() else []
        expect(w,['request-%03d'%n for n in range(1,count+1)],names,'final-exact-request-directories')
        if count or spec['id'] in ['T1','T3']:
            active_admission=dict(admission); active_admission['bindingsSHA256']=spec['activeBindingsSHA256']
            expect(w,{'stage':'catalogue','admissionSHA256':sha(canonical(active_admission)),'retry':'FORBIDDEN'},
                   read(w,capture/'intent.json'),'final-scratch-stage-intent')
        else: w.need(not capture.exists(),'final-early-refusal-no-attempt')
        joined=[]; bodies={}
        for wanted in model['requests'][:count]:
            item,body=request_audit(w,capture,model,spec,wanted,reference); joined.append(item)
            if body is not None: bodies[wanted['number']]=body
        expect(w,joined,outcome['requestCustody'],'final-all-request-joins')
        expect(w,[{'request':n,'pid':710100+n,'argv':model['requests'][n-1]['argv'],
            'intentSHA256':sha(w.raw(capture/('request-%03d'%n)/'intent.json'))} for n in range(1,count+1)],
            outcome['fakePopen'],'final-all-fake-popen-joins')
        all_joined.extend({'model':spec['id'],**x} for x in joined)
        source_failure=spec['id'] in ['T1','T3','T5','intact-old-live-scope']
        if source_failure:
            expect(w,{'type':'AssertionError' if spec['id'] in ['T1','T3'] else 'ValueError',
                'status':'FENCED_NO_REPLAY','backend':'UNKNOWN'},read(w,capture/'failure.json'),'final-source-failure-receipt')
        else: w.need(not (capture/'failure.json').exists(),'final-no-invented-source-failure')
        if count==7:
            for name,n in [('before.json',4),('catalogue.json',5),('verification.json',6)]:
                expect(w,bodies[n],read(w,capture/name),'final-output-raw-custody')
            expect(w,{'stage':'catalogue','status':'capture-complete','source':model['source'],'app':model['app'],
                'sourceClosureComplete':False,'fixtureLaunchable':False,'priorPhysicalKindOrOIDEquivalence':'UNPROVED',
                'unresolvedFunctionOIDs':[],
                'claim':'READ ONLY current catalogue observations only. Root must accept structural/source/permission findings separately.'},
                read(w,capture/'complete.json'),'final-full-model-complete-flags')
        else:
            w.need(not any((capture/name).exists() for name in ['complete.json','before.json','catalogue.json','verification.json']),
                   'final-no-invented-completion')
        if count:
            ack=read(w,capture/'manager-ack.json')
            expect(w,{name:sha(w.raw(capture/'request-001'/name)) for name in
                ['intent.json','input.bin','returned-process.json','stdout.bin','stderr.bin','terminal.json']},
                ack['custody'],'final-ack-raw-custody')
            expect(w,model['suppliedINV'],ack['entry']['invocation'],'final-supplied-not-actual-inv')
        restorations.append({'model':spec['id'],'overlayFiles':3,'mode':0o600,'cleanupIssues':[],
            'sourceRestored':True,'independentKernelFDScanPerformed':False})
    reader_names=['reader-exact','reader-harmless','reader-wrong-reason','reader-suffix','reader-value-error','reader-json-error']
    expect(w,[{'id':n,'accepted':i==0,'expected':i==0,'native':False} for i,n in enumerate(reader_names)],
           rows[12:],'final-six-exact-readers')
    expect(w,36,len(all_joined),'final36-journals'); expect(w,3,survivors,'final-three-survivors'); expect(w,5,named,'final-five-named')
    entry=read(w,scratch/'control-entry.json'); terminal=read(w,scratch/'control-entry-terminal.json')
    expect(w,{'pid':entry['pid'],'uid':1000,'importNext':'controls','selection':18,'native':0,
        'tier':'FUTURE_GRANTED_PURE_ONLY'},entry,'final-durable-control-entry')
    w.need(type(entry['pid']) is int and 0<entry['pid']<=8,'final-real-control-entry-pid')
    expect(w,read(w,attempt_dir/'inner-entry.json')['pid'],entry['pid'],'final-control-inner-pid-join')
    expect(w,{'pid':entry['pid'],'primaryType':None,'primaryMessage':None,
        'result':{'observations':18,'fakePopen':36,'native':0},'moduleSlotsRestored':True,'pathRestored':True,'native':0},
        terminal,'final-entry-module-restoration')
    wrapper=read(w,attempt_dir/'wrapper-controls.json')
    expect(w,{'cases','selectedGuardCalls','cleanupIssues','sourceBytesAndModeUnchanged','native',
        'actualFilesystemFailureCoverageProved','wholeWrapperFailureCoverageProved'},set(wrapper),
        'final-wrapper-fields')
    expect(w,[{'name':'harmlessFIRST','outcome':'SURVIVED','guardCalls':4},
        {'name':'identity','outcome':'KILLED','fullClass':'builtins.AssertionError','message':'wrapper-identity-missing-refusal','guardCalls':2},
        {'name':'stream','outcome':'KILLED','fullClass':'builtins.AssertionError','message':'wrapper-stream-missing-refusal','guardCalls':4},
        {'name':'restored','outcome':'SURVIVED','guardCalls':4}],wrapper['cases'],'final-four-wrapper-cases')
    expect(w,[],wrapper['cleanupIssues'],'final-wrapper-cleanup')
    expect(w,14,wrapper['selectedGuardCalls'],'final-wrapper-finite-calls')
    expect(w,True,wrapper['sourceBytesAndModeUnchanged'],'final-wrapper-source-custody')
    for key in ['native','actualFilesystemFailureCoverageProved','wholeWrapperFailureCoverageProved']:
        expect(w,False,wrapper[key],'final-wrapper-unproved-'+key)
    report={'observations':18,'subjectConstructions':12,'survivors':3,'intactRefusals':4,'namedVariants':5,
        'logicalChangedBoundaries':4,'readers':6,'fakeJournals':36,'requestJoins':all_joined,'restorations':restorations,
        'wrapperCases':4,'wrapperGuardCalls':14,'native':0,'sourceClosureComplete':False,'fixtureLaunchable':False,
        'tier':'INERT_SAVED_DATA_CUSTODY_ONLY_NO_NATIVE_ACCEPTANCE','complete':True}
    if record_result: w.write(attempt_dir/'final-checks.json',report,w.FILE_MAX)
    else: expect(w,report,read(w,attempt_dir/'final-checks.json'),'host-independent-final-custody')
    return report


def run(config, window): audit(config,window,window.SCRATCH,window.ATTEMPT,True)
