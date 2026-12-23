"""Held exact positive/negative reader. Captured binary bodies are never opened."""
import hashlib
import json
import math
import os
from pathlib import Path
import stat
import traceback

from m1_harness_finalization import finish_owned
import full_positive_adapter as A


class FullPositiveReportRefusal(RuntimeError):
    pass


def require(value, message):
    if not value:
        raise FullPositiveReportRefusal(message)


def exact(value, wanted, reason):
    require(type(value) is type(wanted),reason+':type')
    if type(wanted) is dict:
        require(set(value)==set(wanted),reason+':keys')
        for k in wanted:
            exact(value[k],wanted[k],reason+'.'+k)
    elif type(wanted) in (list,tuple):
        require(len(value)==len(wanted),reason+':length')
        for i in range(len(wanted)):
            exact(value[i],wanted[i],reason+'.'+str(i))
    else:
        require(value==wanted,reason+':value')


def keys(value, wanted, reason):
    require(type(value) is dict and set(value)==set(wanted),reason)


def frames(error):
    result=[];tb=error.__traceback__
    while tb is not None:
        result.append(dict(file=tb.tb_frame.f_code.co_filename,function=tb.tb_frame.f_code.co_name,line=tb.tb_lineno))
        tb=tb.tb_next
    return result


def negative(error, expected):
    require(type(error).__module__+'.'+type(error).__qualname__==expected['fullClass'], 'full-positive-report:error-class')
    require(str(error)==expected['message'],'full-positive-report:error-message')
    exact(frames(error),expected['frames'],'full-positive-report:error-frames')
    require(error.__cause__ is None and error.__context__ is None,'full-positive-report:unexpected-chain')
    raw=''.join(traceback.format_exception(error))
    require(raw.startswith(expected['tracePrefix']) and raw.endswith(expected['traceSuffix']),
            'full-positive-report:error-framing')
    return dict(fullClass=expected['fullClass'],message=str(error),frames=frames(error),traceback=raw)


def read_record(name):
    require(name in A.RECORDS,'full-positive-report:record-read-scope')
    path=Path(A.OUT)/name
    s=path.lstat()
    require(stat.S_ISREG(s.st_mode) and stat.S_IMODE(s.st_mode)==0o600 and s.st_uid==s.st_gid==1000,
            'full-positive-report:record-metadata')
    fd=None;primary=saved=None;raw=b''
    try:
        fd=os.open(path,os.O_RDONLY|os.O_CLOEXEC|os.O_NOFOLLOW)
        f=os.fstat(fd)
        require((f.st_dev,f.st_ino,f.st_size)==(s.st_dev,s.st_ino,s.st_size),'full-positive-report:record-open-identity')
        chunks=[];used=0
        while True:
            piece=os.read(fd,min(65536,2097153-used))
            if not piece:break
            used+=len(piece)
            require(used<=2097152,'full-positive-report:record-cap')
            chunks.append(piece)
        raw=b''.join(chunks)
        identity=lambda a:(a.st_dev,a.st_ino,a.st_size,a.st_mode,a.st_uid,a.st_gid,a.st_mtime_ns,a.st_ctime_ns)
        require(len(raw)==s.st_size and identity(os.fstat(fd))==identity(f) and identity(path.lstat())==identity(s),
                'full-positive-report:record-changed')
    except BaseException as error:
        primary,saved=error,error.__traceback__
        raise
    finally:
        finish_owned(primary,saved,[] if fd is None else [('reader.record.close:'+name,lambda:os.close(fd))])
    def pairs(items):
        result={}
        for key,value in items:
            require(key not in result,'full-positive-report:duplicate-key')
            result[key]=value
        return result
    def constant(unused):
        raise FullPositiveReportRefusal('full-positive-report:nonfinite')
    value=json.loads(raw.decode('utf-8'),object_pairs_hook=pairs,parse_constant=constant)
    return value,dict(path=name,bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest(),
                     writeFsyncCloseLinkDirectoryFsyncCloseReturned=True)


def positive(model, result):
    keys(result,('terminal','terminalCommitAcknowledgment','managerExit','assessmentExit','history','accepted'),
         'full-positive-report:result-shape')
    for k,v in dict(managerExit=0,assessmentExit=2,history='UNASSESSED',accepted=False).items():
        exact(result[k],v,'full-positive-report:result:'+k)
    term=result['terminal']
    keys(term,('operationStatus','managerExit','assessmentExit','accepted','history','productionOracleApproval',
        'primaryFailure','entryFinalizationIssues','operationTerminal','outputArtifactAudit','rawCaptureTerminal',
        'recordCallbackFailures','snapshotProgress','rawToolReturncode','committedRecordAcknowledgmentsBeforeThisRecord',
        'terminalRecordAttempted','terminalRecordFailure','retry','parentCustodyAndLockTerminal'), 'full-positive-report:terminal-shape')
    for k,v in dict(operationStatus='CAPTURED_UNASSESSED',managerExit=0,assessmentExit=2,accepted=False,
        history='UNASSESSED',productionOracleApproval=None,primaryFailure=None,entryFinalizationIssues=[],
        recordCallbackFailures={},rawToolReturncode=0,terminalRecordAttempted=True,terminalRecordFailure=None,retry=False,
        parentCustodyAndLockTerminal='ROOT_OUTER_REQUIRED_NOT_SELF_ATTESTED').items():
        exact(term[k],v,'full-positive-report:terminal:'+k)
    op=term['operationTerminal'];raw=term['rawCaptureTerminal']
    keys(op,('operationStatus','managerExit','rawToolReturncode','rawCaptureTerminal','assessment','primaryFailure',
        'finalizationAttempts','finalizationIssues','terminalRecordAttempted','terminalRecordFailure','productionApproval',
        'history','retry'),'full-positive-report:operation-shape')
    for k,v in dict(operationStatus='CAPTURED_UNASSESSED',managerExit=0,rawToolReturncode=0,primaryFailure=None,
        finalizationAttempts=['archive.postparse-readback','archive.close','final.input-source-readback','final.mount-security-readback'],
        finalizationIssues=[],terminalRecordAttempted=True,terminalRecordFailure=None,productionApproval=None,
        history='UNASSESSED',retry=False).items():exact(op[k],v,'full-positive-report:operation:'+k)
    require(op['rawCaptureTerminal'] is raw,'full-positive-report:raw-object-identity')
    keys(raw,('pid','returncode','elapsedSeconds','retainedBytes','observedBytes','partialFailure','cleanupAttempts',
        'cleanupIssues','status','terminalRecordAttempted','terminalRecordFailure','streams','retry'), 'full-positive-report:raw-shape')
    for k,v in dict(pid=4242,returncode=0,retainedBytes=dict(stdout=8,stderr=0),observedBytes=dict(stdout=8,stderr=0),
        partialFailure=None,cleanupAttempts=['selector.close','stdout.flush','stdout.fsync','stdout.close','stderr.flush',
        'stderr.fsync','stderr.close','stdout.pipe.close','stderr.pipe.close'],cleanupIssues=[],status='CAPTURED',
        terminalRecordAttempted=True,terminalRecordFailure=None,retry=False).items():exact(raw[k],v,'full-positive-report:raw:'+k)
    require(type(raw['elapsedSeconds']) is float and math.isfinite(raw['elapsedSeconds'])
        and raw['elapsedSeconds']>=0,'full-positive-report:elapsed')
    exact(raw['streams'],dict(stdout=dict(path='history.stdout.bin',sha256='e99c0d5b87451bf5ef2ca658470790b410c73e604bf9c83368b749ea5d3f3d2a'),
        stderr=dict(path='history.stderr.bin',sha256='e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')),
        'full-positive-report:stream-digests')
    assess=op['assessment']
    keys(assess,('rawCaptureRecorded','rawToolReturncode','rawStreams','accepted','envelope','history','assessmentExit',
        'toolFailure','fullClass','message','traceback'),'full-positive-report:assessment-shape')
    require(assess['rawStreams'] is raw['streams'],'full-positive-report:stream-object-identity')
    for k,v in dict(rawCaptureRecorded=True,rawToolReturncode=0,accepted=False,envelope='UNASSESSED',history='UNASSESSED',
        assessmentExit=2,toolFailure=False,fullClass='history_core.HistoryUnassessed',message='history-oracle-absent').items():
        exact(assess[k],v,'full-positive-report:assessment:'+k)
    trace=assess['traceback']
    require(type(trace) is str and trace.startswith('Traceback (most recent call last):\n')
        and trace.endswith('history_core.HistoryUnassessed: history-oracle-absent\n'), 'full-positive-report:assessment-framing')
    headers=[line for line in trace.splitlines() if line.startswith('  File ')]
    exact(headers,[
        '  File "/m1/source/operation_caller.py", line 111, in capture_after_separate_root_admission',
        '  File "/m1/source/history_core.py", line 162, in assess_production',
        '  File "/m1/source/history_core.py", line 141, in _assess'], 'full-positive-report:absent-oracle-frames')
    model.verify_context()
    require(not model.active and len(model.processes)==1 and model.processes[0].returncode==0
        and len(model.processes[0].waits)==1 and model.peak==6,'full-positive-report:owned-resources')
    require([o.label for o in model.owners].count('selector')==1,'full-positive-report:selector-count')
    from collections import Counter
    opens=Counter(v['path'] for v in model.opens)
    for path,pin in model.candidate['files'].items():
        exact(opens[path],3,'full-positive-report:runtime-passes')
        exact(model.bytes_read[path],3*pin['bytes'],'full-positive-report:runtime-bytes')
    for name,pin in A.PINS.items():
        path=A.SOURCE+'/'+name+'.py'
        exact(opens[path],4,'full-positive-report:source-passes')
        exact(model.bytes_read[path],4*pin[0],'full-positive-report:source-bytes')
    for path,size in ((A.CANDIDATE,310591),(A.SELECTION,146),(A.TOC,706854)):
        exact(opens[path],4,'full-positive-report:data-passes');exact(model.bytes_read[path],4*size,'full-positive-report:data-bytes')
    exact(opens[A.ARCHIVE],1,'full-positive-report:archive-open')
    exact(model.bytes_read[A.ARCHIVE],32464610,'full-positive-report:archive-two-hashes')
    for path in A.RAW_PATHS:exact(opens[path],4,'full-positive-report:raw-passes')
    for name in A.AUTH_NAMES:exact(opens['/m1/authority/'+name+'.json'],4,'full-positive-report:authority-passes')
    exact(sum(opens.values()),3934,'full-positive-report:tracked-open-count')
    exact(len(model.owners),3941,'full-positive-report:fd-acquisitions')
    records={};acks={}
    for name in A.RECORDS:
        records[name],acks[name]=read_record(name)
    exact(records['entry.terminal.json'],term,'full-positive-report:terminal-prewrite-record')
    exact(result['terminalCommitAcknowledgment'],acks['entry.terminal.json'],'full-positive-report:durable-terminal-ack')
    exact(term['committedRecordAcknowledgmentsBeforeThisRecord'],{n:acks[n] for n in A.RECORDS[:-1]},'full-positive-report:all16-acks')
    exact(records['operation.terminal.json'],op,'full-positive-report:operation-record')
    exact(records['history.terminal.json'],raw,'full-positive-report:raw-record')
    exact(records['history.assessment.json'],assess,'full-positive-report:assessment-record')
    exact(records['history.intent.json'],dict(argv=list(A.ARGV),seconds=10,stdoutLimit=67108864,
        stderrLimit=131072,retry=False),'full-positive-report:capture-intent')
    exact(records['history.returned.json'],dict(pid=4242,ack='process-returned-only'),
        'full-positive-report:supplied-returned-not-native')
    exact(records['entry.subject-import-intent.json'],dict(sourceHashes={A.SOURCE+'/'+n+'.py':pin[1] for n,pin in A.PINS.items()},
        moduleOrder=list(A.MODULES[1:]),actualPID=os.getpid(),historyOracleApproval=None),'full-positive-report:actual-import-intent')
    exact(records['entry.intent.json'],dict(actualPID=os.getpid(),argc=8,
        argvSHA256=hashlib.sha256(json.dumps(model.local_sys.argv).encode()).hexdigest(),
        source=A.SOURCE+'/operation_entry.py',retry=False),'full-positive-report:entry-intent')
    raw_keys={'mountinfo','status','uid_map','gid_map','cgroup','namespaces','actualPID','resUID','resGID',
        'environmentNames','environmentSHA256','issues'}|{'resource.'+n for n in A.RESOURCE_NAMES}
    initial_mounts=records['entry.raw.initial.json']['mountinfo']
    for stage in ('initial','preopen','before-tool','final'):
        observed=records['entry.raw.'+stage+'.json']
        keys(observed,raw_keys,'full-positive-report:raw-observation-shape')
        exact(observed['issues'],[],'full-positive-report:raw-observation-issues')
        exact(observed['mountinfo'],initial_mounts,'full-positive-report:model-mount-stability')
        exact(observed['namespaces'],model.namespace_links,'full-positive-report:supplied-namespace-links')
        exact(observed['actualPID'],os.getpid(),'full-positive-report:actual-inner-pid')
        exact(observed['resUID'],list(os.getresuid()),'full-positive-report:actual-uids')
        exact(observed['resGID'],list(os.getresgid()),'full-positive-report:actual-gids')
    keys(term['snapshotProgress'],('initial','before-tool','final'),'full-positive-report:three-progress-stages')
    identities=None
    all_paths=set(model.candidate['files'])|{A.SOURCE+'/'+n+'.py' for n in A.MODULES}|{A.CANDIDATE,A.SELECTION,A.TOC}
    for stage in ('initial','before-tool','final'):
        snap=records['source.'+stage+'.json']
        keys(snap,('stage','runtimeFilesHashed','runtimeBytesHashed','files','aliases','progressBeforeRecordAcknowledgment','systemOwnerParity'),
             'full-positive-report:snapshot-shape')
        exact(snap['stage'],stage,'full-positive-report:snapshot-stage')
        exact(snap['runtimeFilesHashed'],1261,'full-positive-report:runtime-count')
        exact(snap['runtimeBytesHashed'],96262681,'full-positive-report:runtime-count-bytes')
        require(set(snap['files'])==all_paths and set(snap['aliases'])==set(model.candidate['aliases']),
                'full-positive-report:full-snapshot-sets')
        expected=dict(stage=stage,phase='record',currentPath=None,runtimeFilesCompleted=1261,runtimeBytesCompleted=96262681,
            sourceFilesCompleted=5,dataFilesCompleted=3,aliasesCompleted=51,readbacksComplete=True,
            recordAcknowledged=False,unfinishedInputBytes='UNKNOWN_NOT_INFERRED')
        exact(snap['progressBeforeRecordAcknowledgment'],expected,'full-positive-report:preack-progress')
        expected['recordAcknowledged']=True
        exact(term['snapshotProgress'][stage],expected,'full-positive-report:acknowledged-progress')
        require(snap['systemOwnerParity']=='UNPROVED_UNMAPPED_HOST_ROOT_NOT_TRANSLATED','full-positive-report:owner-limit')
        pins={path:dict(bytes=pin['bytes'],sha256=pin['sha256']) for path,pin in model.candidate['files'].items()}
        pins.update({A.SOURCE+'/'+n+'.py':dict(bytes=pin[0],sha256=pin[1]) for n,pin in A.PINS.items()})
        pins.update({A.CANDIDATE:dict(bytes=310591,sha256='5b91089c6cf99876e45592ab127a701fc6af624e09d1108e5326be43d4d1bcc2'),
            A.SELECTION:dict(bytes=146,sha256='1d734465ad89f4d6cbdac4392bef29d748ae2e2e71c004440496869a131c52ab'),
            A.TOC:dict(bytes=706854,sha256='802b17ac728118d4245b5aa61ca6ccf92045157a12a508f0eb46e8be08e0d9a1')})
        for path,found in snap['files'].items():
            keys(found,('bytes','sha256','metadata'),'full-positive-report:snapshot-file-shape')
            exact({k:found[k] for k in ('bytes','sha256')},pins[path],'full-positive-report:actual-snapshot-hash')
            metadata=found['metadata']
            keys(metadata,('bytes','mode','uid','gid','device','inode','mtimeNs','ctimeNs','regularFile'),
                 'full-positive-report:snapshot-metadata-shape')
            for key in ('bytes','mode','uid','gid','device','inode','mtimeNs','ctimeNs'):
                require(type(metadata[key]) is int,'full-positive-report:metadata-integer')
            exact(metadata['regularFile'],True,'full-positive-report:metadata-regular')
        for path,pin in model.candidate['aliases'].items():
            link=snap['aliases'][path]
            keys(link,('target','metadata'),'full-positive-report:alias-shape')
            exact(link['target'],pin['target'],'full-positive-report:alias-target')
            exact(link['metadata']['mode'],pin['mode'],'full-positive-report:alias-mode')
            exact(link['metadata']['regularFile'],False,'full-positive-report:alias-file-type')
            if path.startswith('/home/nathaniel/'):
                exact(link['metadata']['uid'],1000,'full-positive-report:private-alias-uid')
                exact(link['metadata']['gid'],1000,'full-positive-report:private-alias-gid')
        current={k:v['metadata'] for k,v in snap['files'].items()}
        if identities is None:identities=(current,snap['aliases'])
        else:exact((current,snap['aliases']),identities,'full-positive-report:stable-source-identities')
    for name in ('archive.preparse.json','archive.postparse.json'):
        rec=records[name]
        exact(rec['binaryBytesRead'],16232305,'full-positive-report:archive-readback-bytes')
        exact(rec['binarySHA256'],'181caa01d5ebe66b50da9dcba1242b225e75cfdc8bd0fe03e3c4a9ae86e4d398','full-positive-report:archive-sha')
        exact(rec['archiveTextDecoded'],False,'full-positive-report:archive-not-decoded')
    exact(records['archive.preparse.json'],records['archive.postparse.json'],'full-positive-report:archive-stability')
    entries={q.name:q.lstat().st_size for q in Path(A.OUT).iterdir()}
    require(set(entries)==set(A.RECORDS)|{'history.stdout.bin','history.stderr.bin'},'full-positive-report:no-partials-or-extra')
    exact(entries['history.stdout.bin'],8,'full-positive-report:stdout-stat')
    exact(entries['history.stderr.bin'],0,'full-positive-report:stderr-stat')
    for path in Path(A.OUT).iterdir():
        st=path.lstat()
        require(stat.S_ISREG(st.st_mode) and stat.S_IMODE(st.st_mode)==0o600 and st.st_uid==st.st_gid==1000,
                'full-positive-report:all-output-metadata')
    audit=term['outputArtifactAudit']
    keys(audit,('entries','bytesBeforeEntryTerminal','entryTerminalReserveBytes','kernelQuota','parentAggregateAudit'),
         'full-positive-report:output-audit-shape')
    prior={k:v for k,v in entries.items() if k!='entry.terminal.json'}
    exact(audit,dict(entries=prior,bytesBeforeEntryTerminal=sum(prior.values()),entryTerminalReserveBytes=2097152,
        kernelQuota=False,parentAggregateAudit='REQUIRED_SEPARATELY_NOT_SELF_ATTESTED'), 'full-positive-report:actual-flat-audit')
    require(sum(entries.values())<=100663296,'full-positive-report:subject-artifact-audit')
    return dict(tier=A.TIER,accepted=False,history='UNASSESSED',productionOracleApproval=None,managerExit=0,assessmentExit=2,
        records=17,actualSubjectFDsClosed=True,actualModuleLoop=4,nativeToolCalls=0,capturedBodyRead=False,
        parentAggregateAudit='ROOT_REQUIRED_SEPARATELY',identityBoundary='ORIGINAL_VALIDATE_RESULT_IS_PREDICATE_EXECUTED')


def check_report(report, specs):
    keys(report,('tier','rows','observations','completeEntryConstructions','originalModuleDefinitions','sourceOmissionDefinitions',
        'oldCohortsReplayed','accepted','history','productionOracleApproval','nativeToolCalls','firstR3Report','parentAggregateAudit'),
        'full-positive-report:five-report-shape')
    for k,v in dict(tier=A.TIER,observations=5,completeEntryConstructions=1,originalModuleDefinitions=5,
        sourceOmissionDefinitions=1,oldCohortsReplayed=False,accepted=False,history='UNASSESSED',productionOracleApproval=None,
        nativeToolCalls=0,firstR3Report='ABSENT_NOT_CONSTRUCTED',parentAggregateAudit='ROOT_REQUIRED_SEPARATELY').items():
        exact(report[k],v,'full-positive-report:five-report:'+k)
    require(type(report['rows']) is list and [r['id'] for r in report['rows']]==list(specs['ids']),
            'full-positive-report:five-population')
    for row in report['rows']:
        keys(row,('id','status','value','error'),'full-positive-report:five-row-shape')
        wanted=specs['rows'][row['id']]
        exact(row['status'],wanted['status'],'full-positive-report:five-status')
        exact(row['value'],wanted['value'],'full-positive-report:five-value')
        if wanted['error'] is None:
            exact(row['error'],None,'full-positive-report:five-unexpected-error')
        else:
            found=row['error'];expected=specs[row['id']]
            keys(found,('fullClass','message','frames','traceback'),'full-positive-report:five-error-shape')
            for k in ('fullClass','message','frames'):exact(found[k],expected[k],'full-positive-report:five-error:'+k)
            require(type(found['traceback']) is str and found['traceback'].startswith(expected['tracePrefix'])
                and found['traceback'].endswith(expected['traceSuffix']),'full-positive-report:five-trace')
    return report
