"""Held parent for one root-admitted catalogue. No subject import or successor."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import sys
import time

ROOT=Path('/home/nathaniel/.local/state/openplan/a0-trigger-catalogue-operation-proposal-20261016')
SUBJECT=ROOT.with_name('a0-catalogue-trigger-completeness-correction-20261016')
COLLECTOR=ROOT.with_name('budget-catalog-outer-transport-20261016')/'collector.py'
COLLECTOR_SHA='05bc862604ebc65bf52ae5f58565cf30f765080d8df5bc14b142ba481d8066cc'
LOCK=ROOT.parent/'compiler-repair-checks-20261015.lock'
UNIT='openplan-a0-catalogue-trigger-completeness-20261016'
SOURCE_REPORT_SHA='88e9167af288f647f23327903ed0638423c5bc1967bfcc64e466cbafe7988ce0'
SOURCE='f8a571bb0a18b8b6501870acb5ef1e760d487e1c'
APP='d577a9cd955018b3253f42b3d9af2a96a9a10b53'
CONNECTOR='228ce912b1cf63dba408445422dc6e2b690d91f4'
TARGET='openplan_a0_limit_c730358675ac8bb47ac15fdd'
DEADLINE=205
BOUNDS={'stdout':1048576,'stderr':65536}
ENTRY='exec /usr/bin/env -i PATH=/usr/bin:/bin HOME=/nonexistent LANG=C.UTF-8 PYTHONDONTWRITEBYTECODE=1 INVOCATION_ID="$INVOCATION_ID" /usr/bin/python3 -B '+str(SUBJECT/'runtime/catalogue.py')+' --capture-once'
ARGV=['/usr/bin/systemd-run','--user','--wait','--pipe','--collect','--unit='+UNIT,
      '-p','RuntimeMaxSec=180','-p','MemoryMax=512M','-p','MemorySwapMax=0',
      '-p','CPUQuota=50%','-p','TasksMax=64','-p','UMask=0077','/bin/sh','-c',ENTRY]


def need(value,reason):
    if not value:raise ValueError(reason)


def equal(expected,actual):
    if type(expected) is not type(actual):return False
    if type(expected) is dict:return expected.keys()==actual.keys() and all(equal(expected[k],actual[k]) for k in expected)
    if type(expected) is list:return len(expected)==len(actual) and all(equal(a,b) for a,b in zip(expected,actual))
    return expected==actual


def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()


def private(path,directory=False):
    info=path.lstat()
    need(not path.is_symlink() and info.st_uid==os.getuid() and info.st_mode&0o777==(0o700 if directory else 0o600)
         and (path.is_dir() if directory else path.is_file()),'operation-private-path')


def read(path):
    private(path);need(0<path.stat().st_size<=1048576,'operation-record-bound')
    def pairs(items):
        value={}
        for key,item in items:need(key not in value,'operation-duplicate-key');value[key]=item
        return value
    return json.loads(path.read_bytes(),object_pairs_hook=pairs)


def source_pins():
    path=ROOT/'operation-source-pins.json';pins=read(path)
    for name,expected in pins['files'].items():
        file=Path(name);info=file.lstat()
        need(file.is_file() and not file.is_symlink(),'operation-source-kind')
        actual={'sha256':sha(file),'bytes':info.st_size,'mode':info.st_mode&0o777,'uid':info.st_uid,'gid':info.st_gid}
        need(equal(expected,actual),'operation-source-pin')
    need(sha(COLLECTOR)==COLLECTOR_SHA,'retained-generic-collector')
    return sha(path)


def ready():
    private(ROOT,True)
    need((ROOT/'root-operation-intent.json').is_file(),'MISSING_ROOT_OPERATION_INTENT')
    need((SUBJECT/'catalogue-admission.json').is_file(),'MISSINGROOTADMISSION')
    pins_sha=source_pins();intent=read(ROOT/'root-operation-intent.json')
    admission=read(SUBJECT/'catalogue-admission.json');preflight=read(ROOT/'root-preflight.json')
    expected={'schema':1,'stage':'catalogue','target':TARGET,'oid':6227945,'systemIdentifier':'7683856985084612646',
        'source':SOURCE,'app':APP,'connector':CONNECTOR,'unit':UNIT,'uid':os.getuid(),
        'nativeOperationGranted':True,'exclusive':True,'memoryBytes':536870912,'swapBytes':0,
        'cpuPercent':50,'tasksMax':64,'runtimeSeconds':180,'operationProposalPinsSHA256':pins_sha}
    for key,value in expected.items():need(equal(value,admission.get(key)),'operation-admission-'+key)
    now=int(time.time());start=admission.get('notBefore');end=admission.get('notAfter')
    need(type(start) is int and type(end) is int and start<=now<end and 0<end-start<=300,'operation-fresh-window')
    joins={'admissionSHA256':sha(SUBJECT/'catalogue-admission.json'),'sourceReviewSHA256':sha(SUBJECT/'source-review.md'),
        'operationReviewSHA256':sha(SUBJECT/'operation-review.md'),'bindingsSHA256':sha(SUBJECT/'catalogue-bindings.json'),
        'preflightSHA256':sha(ROOT/'root-preflight.json'),'operationProposalPinsSHA256':pins_sha,
        'parentSourceSHA256':sha(Path(__file__)),'collectorSHA256':COLLECTOR_SHA,'argv':ARGV,
        'deadlineSeconds':DEADLINE,'stdoutLimit':BOUNDS['stdout'],'stderrLimit':BOUNDS['stderr'],
        'unit':UNIT,'uid':os.getuid(),'nativeOperationGranted':True,'exclusive':True,
        'notBefore':start,'notAfter':end,'retry':'FORBIDDEN'}
    private(SUBJECT/'source-review.md');private(SUBJECT/'operation-review.md')
    need(joins['sourceReviewSHA256']==SOURCE_REPORT_SHA,'accepted-source-review')
    for key in ['sourceReviewSHA256','operationReviewSHA256','bindingsSHA256','preflightSHA256']:
        need(equal(joins[key],admission.get(key)),'operation-admission-join-'+key)
    for key,value in joins.items():need(equal(value,intent.get(key)),'root-operation-intent-'+key)
    for key in ['sourceExact','runtimeExact','externalAuthorityExact','priorScopeAndActual18Exact',
                'singleUsePathsAbsent','capacityAccepted','containerExact','unitAvailable','compilerWindowExclusive',
                'canonicalFencesUnchanged','readOnlyFootprintAccepted','nativeReadOnlyLimitsAccepted']:
        need(preflight.get(key) is True,'root-preflight-'+key)
    need(type(preflight.get('at')) is int and 0<=now-preflight['at']<=60,'root-preflight-fresh')
    need(not os.path.lexists(SUBJECT/'catalogue-attempt') and not os.path.lexists(ROOT/'catalogue-parent-attempt'),'operation-no-replay')
    return joins


def collector():
    # Definitions only. Old ready/main/correlate confer no A0 authority.
    namespace=runpy.run_path(str(COLLECTOR),run_name='a0_catalogue_generic_collector_definitions')
    collect=namespace['collect'];globs=collect.__globals__
    globs['ARGV']=list(ARGV);globs['DEADLINE']=DEADLINE;globs['BOUNDS']=dict(BOUNDS)
    return namespace,collect


def correlation(folder,namespace):
    raw=(folder/'stderr.bin').read_text()
    matches=re.findall(r'Running as unit: '+re.escape(UNIT)+r'\.service; invocation ID: ([a-f0-9]{32})',raw)
    need(len(matches)==1 and matches[0]!='0'*32,'one-actual-catalogue-invocation')
    need('Finished with result: success' in raw and 'Main processes terminated with: code=exited, status=0/SUCCESS' in raw,'catalogue-manager-wait-success')
    attempt=SUBJECT/'catalogue-attempt';ack=read(attempt/'manager-ack.json');complete=read(attempt/'complete.json')
    need(ack['unitName']==UNIT and ack['entry']['invocation']==matches[0] and ack['properties']['InvocationID']==matches[0],'catalogue-actual-invocation-join')
    pid=ack['entry']['pid'];need(type(pid) is int and pid>0 and type(ack['properties']['MainPID']) is int and ack['properties']['MainPID']==pid,'catalogue-controller-pid')
    need(complete.get('stage')=='catalogue' and complete.get('status')=='capture-complete'
         and complete.get('source')==SOURCE and complete.get('app')==APP
         and complete.get('sourceClosureComplete') is False and complete.get('fixtureLaunchable') is False,'catalogue-held-complete')
    return {'invocation':matches[0],'controllerPID':pid,'managerAckSHA256':sha(attempt/'manager-ack.json'),
        'controllerCompleteSHA256':sha(attempt/'complete.json'),'nativeAcceptance':'UNASSESSED_ROOT_RAW_AUDIT_REQUIRED',
        'sourceClosureComplete':False,'fixtureLaunchable':False,'successorGranted':False}


def main():
    os.umask(0o077);need(sys.argv[1:]==['--record-once'],'fixed-catalogue-parent-entry')
    facts=ready();namespace,collect=collector()
    # One NB EX acquisition. Hold it through wait, durable terminal and final joins.
    with os.fdopen(os.open(LOCK,os.O_RDWR|os.O_NOFOLLOW),'a') as lock:
        info=os.fstat(lock.fileno())
        need(info.st_mode&0o170000==0o100000 and info.st_uid==os.getuid(),'operation-lock-file')
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        need(equal(facts,ready()),'root-operation-recheck')
        folder=ROOT/'catalogue-parent-attempt';folder.mkdir(mode=0o700);namespace['sync'](ROOT)
        namespace['record'](folder/'intent.json',dict(facts,parentPID=os.getpid(),environment=namespace['manager_env'](),
            rootIntentSHA256=sha(ROOT/'root-operation-intent.json'),retry='FORBIDDEN'))
        try:
            terminal=collect(folder)
            namespace['record'](folder/'terminal-custody.json',{'sha256':sha(folder/'terminal.json'),
                'returncode':terminal.get('returncode'),'failure':terminal.get('failure'),'lockHeld':True})
            need(terminal.get('returncode')==0 and terminal.get('failure') is None,'catalogue-parent-transport-refused')
            result=correlation(folder,namespace)
            need(source_pins()==facts['operationProposalPinsSHA256'],'catalogue-parent-source-drift')
            need(sha(SUBJECT/'catalogue-admission.json')==facts['admissionSHA256'],'catalogue-parent-admission-drift')
            need(sha(ROOT/'root-operation-intent.json')==read(folder/'intent.json')['rootIntentSHA256'],'catalogue-parent-intent-drift')
            namespace['record'](folder/'result.json',dict(result,status='RECORDED_WAIT_AND_CONTROLLER_ACK_ONLY',
                terminalSHA256=sha(folder/'terminal.json'),lockHeldThroughTerminalCustody=True))
        except BaseException as error:
            namespace['record'](folder/'failure.json',{'type':type(error).__name__,'reason':str(error),
                'classification':'UNKNOWN_STOP_ROOT_DECISION','backendDeath':'UNASSESSED','retry':'FORBIDDEN'})
            raise


if __name__=='__main__':
    try:main()
    except BaseException:
        print('STOP: retain actual intent/streams/PIDs; no replay or successor',file=sys.stderr)
        raise SystemExit(1)
